# /// script
# requires-python = ">=3.11"
# dependencies = ["wasmtime==51.0.0"]
# ///
"""Compare the raw Blood ABI with the JavaScript adapter under a fixed clock."""

import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

import wasmtime


def instantiate():
    config = wasmtime.Config()
    config.wasm_relaxed_simd = False
    config.wasm_simd = False
    config.wasm_threads = False
    config.wasm_memory64 = False
    config.wasm_multi_memory = False
    config.wasm_tail_call = False
    config.wasm_gc = False
    config.wasm_function_references = False
    config.wasm_exceptions = False
    config.wasm_stack_switching = False
    config.parallel_compilation = False
    engine = wasmtime.Engine(config)
    store = wasmtime.Store(engine)
    path = Path(__file__).resolve().parents[2] / "packages/core/wasm/flowscope_wasm_bg.wasm"
    module = wasmtime.Module.from_file(engine, str(path))
    if module.imports:
        raise RuntimeError("FlowScope WASM requires host imports")
    api = wasmtime.Instance(store, module, []).exports(store)
    if "__wasm_call_ctors" in api:
        api["__wasm_call_ctors"](store)
    return store, api


def call(store, api, row):
    allocate, free = api["blood_alloc"], api["blood_free"]
    memory = api["memory"]
    data = row["input"].encode()
    size = max(1, len(data))
    source = allocate(store, size, 16)
    if not source:
        raise MemoryError("Input allocation failed")
    try:
        memory.write(store, data, source)
        # Use a much smaller initial buffer than the JS adapter to exercise
        # the exact-size retry contract, even for modest lineage graphs.
        capacity = 2048
        for _ in range(2):
            target = allocate(store, capacity, 16)
            if not target:
                raise MemoryError("Output allocation failed")
            try:
                length = api["flowscope_request"](
                    store,
                    row["operation"],
                    row["now"] * 1_000_000,
                    source,
                    len(data),
                    target,
                    capacity,
                )
                if length <= 0:
                    raise RuntimeError("No response")
                if length <= capacity:
                    return memory.read(store, target, target + length)
            finally:
                free(store, target, capacity)
            capacity = length
        raise RuntimeError("Response grew during retry")
    finally:
        free(store, source, size)


def main():
    store, api = instantiate()
    counts = Counter()
    for line in sys.stdin.buffer:
        row = json.loads(line)
        try:
            response = call(store, api, row)
        except Exception as error:
            raise RuntimeError(f"Failed on {row['id']}") from error
        if hashlib.sha256(response).hexdigest() != row["digest"]:
            raise AssertionError(f"Response mismatch on {row['id']}")
        counts[row["operation"]] += 1
    if set(counts) != set(range(5)):
        raise RuntimeError(f"Expected all five operations, got {dict(counts)}")
    print(f"Node and scalar Wasmtime matched on {counts.total()} requests")


if __name__ == "__main__":
    main()
