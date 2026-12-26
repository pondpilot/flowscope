//! Test-only facade. Deliberately keep the Rust engine entry points out of scope.
pub use reference::{types, types::*, LintConfig};

use serde::{de::DeserializeOwned, Serialize};
use std::io::{self, Read, Write};
use std::process::{Command, Output, Stdio};
use std::thread;
use std::time::Duration;
use wait_timeout::ChildExt;

pub fn analyze(request: &AnalyzeRequest) -> AnalyzeResult {
    invoke("analyze", request)
}

pub fn completion_context(request: &CompletionRequest) -> CompletionContext {
    invoke("completion-context", request)
}

pub fn completion_items(request: &CompletionRequest) -> CompletionItemsResult {
    invoke("completion-items", request)
}

fn invoke<T: DeserializeOwned>(command: &str, request: &impl Serialize) -> T {
    let input = serde_json::to_string(request).expect("serialize request");
    // libtest groups captured output by test, including parallel and multi-call tests.
    eprintln!("[blood] {command} {input}");
    let output = run(command, input.as_bytes()).unwrap_or_else(|e| panic!("{command}: {e}"));
    let diagnostic = || {
        format!(
            "stderr: {}\nstdout: {}",
            preview(&output.stderr),
            preview(&output.stdout)
        )
    };
    assert!(
        output.status.success(),
        "{command}: {}\n{}",
        output.status,
        diagnostic()
    );
    // Serde can also read a struct from a positional array. The CLI wire
    // format for all three of these operations requires a named object.
    assert!(
        output.stdout.trim_ascii_start().starts_with(b"{"),
        "{command}: invalid result, expected a JSON object\n{}",
        diagnostic()
    );
    let mut json = serde_json::Deserializer::from_slice(&output.stdout);
    let result = serde_path_to_error::deserialize(&mut json)
        .unwrap_or_else(|e| panic!("{command}: invalid result at {e}\n{}", diagnostic()));
    json.end()
        .unwrap_or_else(|e| panic!("{command}: {e}\n{}", diagnostic()));
    result
}

fn preview(bytes: &[u8]) -> String {
    String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).into_owned()
}

fn read(mut pipe: impl Read) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    pipe.read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn run(command: &str, input: &[u8]) -> io::Result<Output> {
    let executable = std::env::var_os("FLOWSCOPE_BLOOD_BIN").expect("missing FLOWSCOPE_BLOOD_BIN");
    let mut child = Command::new(executable)
        .arg(command)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();

    // Drain both pipes while sending the request, even if the child fails early.
    thread::scope(|scope| {
        let writer = scope.spawn(move || stdin.write_all(input));
        let stdout = scope.spawn(move || read(stdout));
        let stderr = scope.spawn(move || read(stderr));
        let status = match child.wait_timeout(Duration::from_secs(30)) {
            Ok(Some(status)) => status,
            other => {
                let _ = child.kill();
                child.wait()?;
                return Err(other.err().unwrap_or_else(|| {
                    io::Error::new(io::ErrorKind::TimedOut, "timed out after 30s")
                }));
            }
        };
        let sent = writer.join().unwrap();
        let stdout = stdout.join().unwrap()?;
        // An early exit can race the writer. Prefer the exit status or
        // empty-response diagnostic over a nondeterministic broken pipe.
        if status.success() && !stdout.is_empty() {
            sent?;
        }
        Ok(Output {
            status,
            stdout,
            stderr: stderr.join().unwrap()?,
        })
    })
}
