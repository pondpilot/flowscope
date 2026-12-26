// Shared by Node and browser workers. Each timed pass processes all requests
// in a workload, including the JSON conversions used by the web client.
export function measure(engines, { method, requests }, rounds, targetMs) {
  function timed(engine, count) {
    const call = engines[engine][method];
    const start = performance.now();
    for (let i = 0; i < count; i++) {
      for (const request of requests) JSON.parse(call(JSON.stringify(request)));
    }
    return performance.now() - start;
  }

  const order = ['rust', 'blood'];
  const times = { rust: [], blood: [] };
  const batch = {};
  for (const engine of order) {
    // Warm the parser, allocator and V8's optimizing WASM compiler.
    let n = 1;
    while (timed(engine, n) < targetMs && n < 65536) n *= 2;
    const elapsed = timed(engine, n);
    batch[engine] = Math.max(1, Math.round((n * targetMs) / Math.max(elapsed, 0.1)));
  }
  for (let i = 0; i < rounds + 2; i++) {
    for (const engine of order) {
      const n = batch[engine];
      const ms = timed(engine, n) / n;
      if (i >= 2) times[engine].push(ms);
    }
    order.reverse();
  }
  return { batch, times };
}
