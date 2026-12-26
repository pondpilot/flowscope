//! JSON in and JSON out for both release libraries in one long-lived process.
use flowscope_core::{analyze, completion_items, split_statements};
use std::hint::black_box;
use std::io;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

extern "C" {
    fn blood_thread_enter() -> i32;
    fn blood_thread_leave();
    fn blood_last_trap_code() -> i32;
    fn flowscope_request(
        op: u32,
        now_ns: i64,
        input: *const u8,
        len: usize,
        output: *mut u8,
        capacity: usize,
    ) -> u64;
}

type Engine = fn(u32, &str, &mut Vec<u8>) -> usize;

fn rust(op: u32, input: &str, output: &mut Vec<u8>) -> usize {
    output.clear();
    match op {
        0 => serde_json::to_writer(
            &mut *output,
            &analyze(&serde_json::from_str(input).unwrap()),
        ),
        2 => serde_json::to_writer(
            &mut *output,
            &completion_items(&serde_json::from_str(input).unwrap()),
        ),
        3 => serde_json::to_writer(
            &mut *output,
            &split_statements(&serde_json::from_str(input).unwrap()),
        ),
        _ => panic!("unknown operation"),
    }
    .unwrap();
    output.len()
}

fn blood(op: u32, input: &str, output: &mut Vec<u8>) -> usize {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos() as i64;
    loop {
        // SAFETY: The caller registered this thread. The input and the
        // exclusive output buffer are disjoint and live for the entire call.
        let len = unsafe {
            let n = flowscope_request(
                op,
                now,
                input.as_ptr(),
                input.len(),
                output.as_mut_ptr(),
                output.len(),
            );
            assert_eq!(blood_last_trap_code(), 0);
            usize::try_from(n).unwrap()
        };
        assert!(len > 0);
        if len <= output.len() {
            return len;
        }
        output.resize(len, 0);
    }
}

fn main() {
    type Workloads = Vec<(u32, Vec<String>)>;
    let (rounds, target_ms, cases): (usize, f64, Workloads) =
        serde_json::from_reader(io::stdin().lock()).unwrap();
    let engines: [Engine; 2] = [rust, blood];
    // SAFETY: All Blood calls in this process occur on the main thread.
    unsafe { assert_eq!(blood_thread_enter(), 0) };
    for (op, inputs) in cases {
        let mut buffers = [vec![0; 65536], vec![0; 65536]];
        let mut batch = [1; 2];
        let mut samples = [Vec::new(), Vec::new()];
        for (index, call) in engines.iter().enumerate() {
            // Emit both complete responses for the same parity check as WASM.
            for input in &inputs {
                let n = call(op, input, &mut buffers[index]);
                println!("{}", std::str::from_utf8(&buffers[index][..n]).unwrap());
            }
        }
        let mut timed = |index: usize, count: usize| {
            let start = Instant::now();
            let out = &mut buffers[index];
            for _ in 0..count {
                for input in &inputs {
                    let n = engines[index](op, input, out);
                    black_box(&out[..n]);
                }
            }
            start.elapsed().as_secs_f64() * 1000.0
        };
        for (index, count) in batch.iter_mut().enumerate() {
            while timed(index, *count) < target_ms && *count < 65536 {
                *count *= 2;
            }
            let elapsed = timed(index, *count);
            *count = ((*count as f64 * target_ms / elapsed).round() as usize).max(1);
        }
        for i in 0..rounds + 2 {
            for index in [i % 2, 1 - i % 2] {
                let ms = timed(index, batch[index]) / batch[index] as f64;
                if i >= 2 {
                    samples[index].push(ms);
                }
            }
        }
        println!("{}", serde_json::to_string(&(batch, samples)).unwrap());
    }
    unsafe { blood_thread_leave() };
}
