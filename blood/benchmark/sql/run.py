"""Benchmark the checked-in PostgreSQL projects. Run with just bench-sql."""

import argparse
import hashlib
import json
import os
import platform
import re
import statistics
import subprocess
import sys
import tempfile
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from time import perf_counter_ns

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
JOBS = 16
WIDTH = 1024


def text(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def invoke(args, payload):
    return json.loads(
        subprocess.check_output(args, cwd=ROOT, input=json.dumps(payload).encode())
    )


def digest(obj):
    return hashlib.sha256(
        json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def check(ok, message):
    if not ok:
        raise ValueError(message)


def diagnostics(sql, issues):
    found = []
    raw = sql.encode()
    for issue in issues:
        check(issue["code"].startswith("LINT_"), f"Unexpected diagnostic: {issue}")
        _, group, number = issue["code"].split("_")
        prefix = raw[: issue.get("span", {}).get("start", 0)].decode()
        line, column = prefix.count("\n") + 1, len(prefix.rsplit("\n", 1)[-1]) + 1
        found.append([group + number[-2:], line, column, issue["message"]])
    return sorted(found)


def leaves(graph):
    """Trace output columns through value edges, ignoring row-only dependencies."""
    nodes = {node["id"]: node for node in graph["nodes"]}
    owners, inputs = {}, defaultdict(list)
    for edge in graph["edges"]:
        source, target = edge["from"], edge["to"]
        if edge["type"] == "ownership":
            owners[target] = nodes[source]
        elif (
            edge["type"] in ("data_flow", "derivation")
            and nodes[source]["type"] == "column"
        ):
            inputs[target].append(source)

    def walk(col):
        owner = owners[col]
        if owner["type"] == "table":
            return {owner["qualifiedName"] + "." + nodes[col]["label"]}
        return {leaf for source in inputs[col] for leaf in walk(source)}

    return {
        nodes[col]["label"]: sorted(walk(col))
        for col, owner in owners.items()
        if owner["type"] == "output"
    }


def native(driver, files, views, rounds, samples):
    def call(operation, **args):
        return invoke([driver], dict(operation=operation, rounds=rounds, **args))

    rows = call("audit", files=files)
    statements = [r["statements"] for r in rows]
    check(all(statements), "Missing statements")
    issues = [diagnostics(sql, r["issues"]) for sql, r in zip(files, rows, strict=True)]
    fixed = [r["fixed"] for r in rows]
    remaining = [diagnostics(r["fixed"], r["remaining"]) for r in rows]
    queries = [
        {
            "sql": sql,
            "dialect": "postgres",
            "schema": {"allowImplied": True},
            "options": {
                "enableColumnLineage": True,
                "hideCtes": False,
                "lint": {"enabled": False},
            },
        }
        for sql in views
    ]
    graphs = call("graphs", queries=queries)
    sources = [leaves(g) for g in graphs]
    check(len(sources) == len(views) and all(sources), "Missing view outputs")

    def measure(name, count, batch=None):
        result = call("lineage", queries=batch) if batch else call(name, files=files)
        check(result["count"] == count, f"Unexpected native {name} count")
        samples["flowscope." + name] = result["ns"]

    fixed_bytes = sum(len(sql.encode()) for sql in fixed)
    measure("parse", sum(statements))
    measure("lint", sum(map(len, issues)))
    measure("fix", fixed_bytes)
    measure("fix-and-lint", fixed_bytes + sum(map(len, remaining)))
    measure("lineage", sum(g["summary"]["columnCount"] for g in graphs), queries)
    columns = [{"name": f"c{i}", "dataType": "INTEGER"} for i in range(WIDTH)]
    schema = {"allowImplied": False, "tables": [{"name": "t", "columns": columns}]}
    for name, projection in (
        ("star", "*"),
        ("list", ", ".join(f"t.c{i}" for i in range(WIDTH))),
    ):
        query = {
            "sql": f"SELECT {projection} FROM t",
            "dialect": "postgres",
            "schema": schema,
        }
        measure("wide-" + name, WIDTH * 2, [query])
    return {
        "statements": statements,
        "issues": issues,
        "fixed": fixed,
        "remaining": remaining,
        "sources": sources,
    }


def cli(folder, paths, files, audit, rounds, samples):
    command = [
        ROOT / "cli/flowscope",
        "--lint",
        "--quiet",
        "--template",
        "raw",
        "--dialect",
        "postgres",
        "--format",
        "json",
        "--compact",
    ]

    def run(args, expected):
        start = perf_counter_ns()
        result = subprocess.run(
            [*command, *args, *expected], cwd=folder, capture_output=True, check=False
        )
        elapsed = perf_counter_ns() - start
        check(
            result.returncode == int(any(expected.values())) and not result.stderr,
            f"CLI exited {result.returncode}: {result.stderr!r}",
        )
        rows = json.loads(result.stdout)
        check([r["file"] for r in rows] == list(expected), "CLI file order changed")
        for row in rows:
            found = sorted(
                [v["code"], v["line"], v["column"], v["message"]]
                for v in row["violations"]
            )
            check(
                found == expected[row["file"]],
                f"CLI diagnostics differ for {row['file']}",
            )
        return elapsed

    for parent in {path.parent for path in paths}:
        (folder / parent).mkdir()
    mid = sorted(range(len(files)), key=lambda i: len(files[i].encode()))[
        len(files) // 2
    ]
    (folder / paths[mid]).write_bytes(files[mid].encode())
    one = {str(paths[mid]): audit["issues"][mid]}
    run([], one)
    samples["cli.single-lint"] = [run([], one) for _ in range(rounds)]
    expected = dict(sorted(zip(map(str, paths), audit["remaining"], strict=True)))
    modes = [("cli.fix", []), ("cli.fix-batch", ["--batch-directory-sync"])]
    for i in range(-1, rounds):
        for name, flags in modes if i % 2 else reversed(modes):
            for path, sql in zip(paths, files, strict=True):
                (folder / path).write_bytes(sql.encode())
            elapsed = run(["--fix", "--jobs", str(JOBS), *flags], expected)
            for path, sql in zip(paths, audit["fixed"], strict=True):
                check(
                    (folder / path).read_bytes() == sql.encode(),
                    f"Different CLI fix for {path}",
                )
            check(
                {p.relative_to(folder) for p in folder.rglob("*") if p.is_file()}
                == set(paths),
                "Unexpected file left after CLI fixes",
            )
            if i >= 0:
                samples.setdefault(name, []).append(elapsed)


def reference(files, views, audit, rounds, accelerated, report):
    args = ["uv", "run", "--python", "3.13"]
    if accelerated:
        args.extend(["--with", "sqlglotc==30.41.0", "--with", "sqlfluffrs==4.6.1"])
    print(
        "Checking accelerated libraries"
        if accelerated
        else "Checking Python libraries",
        flush=True,
    )
    ref = invoke(
        [*args, "--script", HERE / "references.py"],
        {"files": files, "views": views, "rounds": rounds, "accelerated": accelerated},
    )
    for key in ("statements", "issues", "fixed"):
        for i, (x, y) in enumerate(zip(audit[key], ref[key], strict=True)):
            check(x == y, f"{key} differ from reference on document {i + 1}")
    matches = 0
    for x, y in zip(audit["sources"], ref["sources"], strict=True):
        check(x.keys() == y.keys(), "Lineage output names differ")
        matches += sum(x[k] == y[k] for k in x)
    checks = report["checks"]
    check(
        checks.setdefault("matching_sources", matches) == matches,
        "Lineage agreement changed across backends",
    )
    fingerprint = digest(ref["sources"])
    check(
        checks.setdefault("reference_sources_sha256", fingerprint) == fingerprint,
        "SQLGlot backends disagree",
    )
    report["samples_ns"].update(ref["samples"])
    report["versions"].update(ref["versions"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rounds", type=int, default=7)
    parser.add_argument(
        "--report",
        required=True,
        type=Path,
        help="New JSON path. Existing files are preserved.",
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--flowscope-only", action="store_true", help="Skip both Python environments"
    )
    group.add_argument(
        "--accelerated",
        action="store_true",
        help="Also time SQLGlot C and SQLFluff Rust parser wheels",
    )
    args = parser.parse_args()
    if args.rounds < 1 or args.report.exists() or not args.report.parent.is_dir():
        parser.error(
            "Use positive rounds and a new report path in an existing directory"
        )
    os.environ.update(
        PYTHONHASHSEED="0",
        RAYON_NUM_THREADS="1",
        OMP_NUM_THREADS="1",
        OPENBLAS_NUM_THREADS="1",
    )
    projects = json.loads(text("node", HERE / "projects.mjs"))
    files = [sql for group in projects.values() for sql in group]
    paths = [
        Path(group) / f"q{i:03}.sql"
        for group, docs in projects.items()
        for i in range(len(docs))
    ]
    views = []
    for sql in projects["market"]:
        header, body = sql.split("\n", 1)
        check(
            re.fullmatch(r"CREATE VIEW mart\.\w+ AS", header),
            "Unexpected Marketplace view format",
        )
        views.append(body)
    cpu = platform.processor() or platform.machine()
    if sys.platform == "linux":
        match = re.search(
            r"^model name\s*:\s*(.+)", Path("/proc/cpuinfo").read_text(), re.MULTILINE
        )
        if match:
            cpu = match[1]
    samples = {}
    report = {
        "format": 1,
        "started": datetime.now(UTC).isoformat(),
        "revision": text("git", "rev-parse", "HEAD"),
        "dirty": bool(text("git", "status", "--porcelain")),
        "host": {
            "cpu": cpu,
            "os": platform.system(),
            "kernel": platform.release(),
            "arch": platform.machine(),
            "logical_cpus": os.process_cpu_count(),
        },
        "versions": {
            "python": platform.python_version(),
            "node": text("node", "--version"),
            "blood": text("blood", "--version"),
        },
        "workload": {
            "sha256": digest(list(projects.items())),
            "files": len(files),
            "bytes": sum(len(sql.encode()) for sql in files),
            "views": len(views),
            "jobs": JOBS,
            "width": WIDTH,
        },
        "rounds": args.rounds,
        "samples_ns": samples,
    }
    with tempfile.TemporaryDirectory(prefix="flowscope-sql-") as tmp:
        folder = Path(tmp)
        if sys.platform == "linux":
            report["host"]["filesystem"] = text("stat", "-f", "-c", "%T", folder)
        driver = folder / "native"
        subprocess.run(
            [
                "blood",
                "build",
                "flowscope.benchmark.sql.main",
                "--release",
                "-o",
                driver,
            ],
            cwd=ROOT,
            env={**os.environ, "BLOOD_CPU": "generic"},
            check=True,
        )
        audit = native(driver, files, views, args.rounds, samples)
        report["checks"] = {
            "statements": sum(audit["statements"]),
            "findings": sum(map(len, audit["issues"])),
            "changed": sum(x != y for x, y in zip(files, audit["fixed"], strict=True)),
            "remaining": sum(map(len, audit["remaining"])),
            "outputs": sum(map(len, audit["sources"])),
            "output_sha256": digest(audit),
        }
        print("Checking CLI saves and WASM exports", flush=True)
        scratch = folder / "projects"
        scratch.mkdir()
        cli(scratch, paths, files, audit, args.rounds, samples)
        wasm = json.loads(text("node", HERE / "projects.mjs", str(args.rounds)))
        samples.update(wasm["samples"])
        report["workload"]["wasm_sha256"] = wasm["inputs"]
        report["checks"]["wasm_sha256"] = wasm["outputs"]
    if not args.flowscope_only:
        reference(files, views, audit, args.rounds, False, report)
        if args.accelerated:
            reference(files, views, audit, args.rounds, True, report)
    report["finished"] = datetime.now(UTC).isoformat()
    with args.report.open("x") as stream:
        json.dump(report, stream, indent=2, sort_keys=True)
        stream.write("\n")
    for name, times in samples.items():
        print(f"{name:28s} {statistics.median(times) / 1e6:10.2f} ms")
    print(f"Saved {args.report}")


if __name__ == "__main__":
    main()
