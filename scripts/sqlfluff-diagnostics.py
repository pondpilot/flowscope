#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["sqlfluff==4.6.1"]
# ///
"""Compare a FlowScope parity report against live SQLFluff diagnostics.

Use only reports from a trusted fixture checkout. SQLFluff loads the templater
and configuration specified in each fixture. This optional step verifies the
fixture verdict and fixed text before comparing positions and descriptions.
"""

import argparse
import json
import logging
import re
import subprocess
import tempfile
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path

import sqlfluff
from sqlfluff.core import FluffConfig, Linter
from sqlfluff.core.errors import SQLLintError
from sqlfluff_cli import UnsupportedDialect, invoke, violations
from sqlfluff_ranges import compare_ranges


def inputs(row):
    return {
        key: row[key] for key in ("file", "name", "rule", "dialect", "cfg", "sql", "expect", "fix")
    }


def reference(row):
    logging.disable(logging.WARNING)
    config = FluffConfig(
        configs=deepcopy(row["cfg"]),
        overrides={"rules": row["rule"], "dialect": row["dialect"]},
        ignore_local_config=True,
    )
    # A fix pass can flag SQL produced by another rule in that same pass.
    # Compare diagnostics on the original input, then validate rewrites separately.
    result = Linter(config=config).lint_string(row["sql"], fix=False)
    issues = result.get_violations()
    errors = [
        e
        for e in issues
        if not isinstance(e, SQLLintError) or e.desc().startswith("Unexpected exception")
    ]
    key = f"{row['file']}::{row['name']}"
    if errors:
        raise ValueError(f"{key} SQLFluff reported {errors!r}")
    if bool(issues) != row["expect"]:
        raise ValueError(f"{key} SQLFluff disagrees with the fixture verdict")
    if row["expect"]:
        expected = row["fix"] if row["fix"] is not None else row["sql"]
        fixed = Linter(config=config).lint_string(row["sql"], fix=True)
        if fixed.fix_string()[0] != expected:
            raise ValueError(f"{key} SQLFluff disagrees with the expected fixed file")
    return dict(row, issues=[v.to_dict() for v in issues])


def references(rows, cache, jobs):
    version = sqlfluff.__version__
    if cache and cache.exists():
        saved = json.loads(cache.read_text(encoding="utf-8"))
        if (
            saved.get("mode") != "lint-only"
            or saved.get("sqlfluff_version") != version
            or [inputs(row) for row in saved["cases"]] != rows
        ):
            raise ValueError("Reference cache does not match these fixtures or SQLFluff version")
        return saved["cases"]
    with ProcessPoolExecutor(max_workers=jobs) as pool:
        cases = list(pool.map(reference, rows, chunksize=8))
    if cache:
        cache.write_text(
            json.dumps({"sqlfluff_version": version, "mode": "lint-only", "cases": cases}),
            encoding="utf-8",
        )
    return cases


def compare(row, ref):
    expected = sorted(
        (v["code"], v["start_line_no"], v["start_line_pos"], v["description"])
        for v in ref["issues"]
    )
    return compare_issues(row, expected)


def compare_issues(row, expected):
    # Order within a file can differ. Keep duplicate findings and positions,
    # including several diagnostics at one point, in each comparison.
    actual = sorted(
        (v["code"], v["line"], v["column"], v["message"]) for v in row.get("issues", [])
    )
    result = {
        "rule": row["rule"],
        "file": row["file"],
        "name": row["name"],
        "expected": expected,
        "actual": actual,
        "status": row["status"],
    }
    for name, length in (("codes", 1), ("positions", 3), ("messages", 4)):
        result[name] = row["status"] == "ok" and [v[:length] for v in actual] == [
            v[:length] for v in expected
        ]
    return result


def engine_issue(issue):
    return issue["code"] != "NOQA" and re.fullmatch(r"[A-Z]{2}[0-9]{2}", issue["code"]) is None


def check_rewrite(args, case, mode):
    # The CLI may edit only this private copy. Start each policy from the
    # original bytes and run twice to detect unstable rewrites.
    with tempfile.TemporaryDirectory(prefix="flowscope-document-") as tmp:
        path = Path(tmp) / "case.sql"
        after = invoke(args, path, case["sql"], mode)
        fixed = path.read_bytes().decode()
        repeated = invoke(args, path, fixed, mode)
        second = path.read_bytes().decode()
        errors = [i for i in after + repeated if engine_issue(i)]
        report = {
            "changed": fixed != case["sql"],
            "exact": not errors and fixed == case["fixed"],
            "stable": not errors and second == fixed,
            "remaining": len(after),
            "errors": errors,
        }
        if not report["exact"]:
            report["fixed"] = fixed
        if not report["stable"]:
            report["second"] = second
        return report


def document(case, binary, modes=()):
    """Run a complete raw dialect fixture with all default rules together."""
    row = {"file": case["file"], "name": case["file"], "rule": case["dialect"], "status": "ok"}
    args = [
        binary,
        "--lint",
        "--format",
        "json",
        "--quiet",
        "--jobs",
        "1",
        "--dialect",
        case["dialect"],
        "--rule-configs",
        '{"core":{"templater":"raw"}}',
    ]
    try:
        run = subprocess.run(
            args, input=case["sql"].encode(), capture_output=True, timeout=30, check=False
        )
        row["issues"] = []
        errors = []
        for issue in violations(run):
            destination = errors if engine_issue(issue) else row["issues"]
            destination.append(issue)
        if errors:
            row["status"] = (
                "parse_error" if all(v["code"] == "PARSE_ERROR" for v in errors) else "engine_error"
            )
            row["errors"] = errors
    except UnsupportedDialect as exc:
        row.update(status="unsupported_dialect", errors=[str(exc)])
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        row.update(status="cli_error", errors=[str(exc)])
    result = compare_issues(row, sorted(tuple(issue) for issue in case["issues"]))
    if "errors" in row:
        result["errors"] = row["errors"]
    if result["status"] == "ok":
        for mode in modes:
            try:
                result[mode] = check_rewrite(args, case, mode)
            except (OSError, ValueError, subprocess.SubprocessError) as exc:
                result[mode] = {"cli_error": str(exc)}
    return result


def document_totals(rows):
    # Only compare findings on documents evaluated by both linters.
    totals = defaultdict(Counter)
    for row in rows:
        if row["status"] != "ok":
            continue
        actual = Counter(row["actual"])
        expected = Counter(row["expected"])
        for name, findings in (
            ("expected", expected),
            ("actual", actual),
            ("exact", expected & actual),
        ):
            for issue, count in findings.items():
                totals[issue[0]][name] += count
        positions = [Counter(item[:3] for item in row[key]) for key in ("actual", "expected")]
        for issue, count in (positions[0] & positions[1]).items():
            totals[issue[0]]["located"] += count
    return dict(sorted(totals.items()))


def rewrite_totals(rows, mode):
    reports = [row[mode] for row in rows if mode in row]
    done = [r for r in reports if "cli_error" not in r]
    return {
        "evaluated": len(done),
        "cli_errors": len(reports) - len(done),
        "engine_errors": sum(bool(r["errors"]) for r in done),
        "changed": sum(r["changed"] for r in done),
        "stable": sum(r["stable"] for r in done),
        "exact": sum(r["exact"] for r in done),
    }


def summarize(rows):
    return dict(
        cases=len(rows),
        **{key: sum(row[key] for row in rows) for key in ("codes", "positions", "messages")},
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "report",
        type=Path,
        help="JSON from sqlfluff-parity-report.py or sqlfluff-statements.py --lint-reference",
    )
    parser.add_argument(
        "--bin", type=Path, help="CLI to run against a whole-document lint reference"
    )
    parser.add_argument(
        "--engine",
        type=Path,
        help="Check UTF-8 and UTF-16 highlights on isolated rules with flowscope.main",
    )
    parser.add_argument(
        "--lint-engine",
        type=Path,
        help="Check standalone lint highlights on isolated rules with flowscope.parity.main",
    )
    parser.add_argument(
        "--fixes",
        choices=("safe", "unsafe", "both"),
        help="Also compare and repeat whole-file rewrites",
    )
    parser.add_argument(
        "--cache", type=Path, help="Save or reuse SQLFluff results for identical inputs"
    )
    parser.add_argument("--json", type=Path, help="Write diagnostics and comparison results")
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Require identical findings, messages and requested rewrites",
    )
    args = parser.parse_args()
    data = json.loads(args.report.read_text(encoding="utf-8"))
    if args.jobs < 1 or not data["cases"] or data["sqlfluff_version"] != sqlfluff.__version__:
        parser.error(
            "Expected a positive job count and a non-empty report for the pinned SQLFluff version"
        )
    documents = data.get("mode") == "raw-documents"
    modes = ("safe", "unsafe") if args.fixes == "both" else (args.fixes,) if args.fixes else ()
    if documents:
        if not args.bin or not args.bin.is_file() or args.cache or args.engine or args.lint_engine:
            parser.error(
                "Document references require --bin and contain their own cached diagnostics"
            )
        if modes and not all(isinstance(c.get("fixed"), str) for c in data["cases"]):
            parser.error("For --fixes generate the reference with --fix-reference")
        binary = args.bin.resolve()
        with ThreadPoolExecutor(max_workers=args.jobs) as pool:
            rows = list(pool.map(lambda c: document(c, binary, modes), data["cases"]))
    else:
        if args.bin or modes:
            parser.error("--bin and --fixes only apply to whole-document lint references")
        if args.engine and not args.engine.is_file():
            parser.error("Expected an analysis executable for --engine")
        if args.lint_engine and not args.lint_engine.is_file():
            parser.error("Expected a standalone lint probe for --lint-engine")
        expected = references([inputs(r) for r in data["cases"]], args.cache, args.jobs)
        rows = [compare(r, ref) for r, ref in zip(data["cases"], expected, strict=True)]
    by_rule = defaultdict(list)
    for row in rows:
        by_rule[row["rule"]].append(row)
    summary = summarize(rows)
    rules = {key: summarize(group) for key, group in sorted(by_rule.items())}
    print(f"SQLFluff {sqlfluff.__version__} exact cases including duplicate findings")
    group = "Dialect" if documents else "Rule"
    print(f"{group:<18} {'Cases':>6} {'Codes':>6} {'+ positions':>12} {'+ messages':>12}")
    for key, metrics in {"All": summary, **rules}.items():
        print(
            f"{key:<18} {metrics['cases']:>6} {metrics['codes']:>6} "
            f"{metrics['positions']:>12} {metrics['messages']:>12}"
        )
    result = {"sqlfluff_version": sqlfluff.__version__, "summary": summary, "cases": rows}
    result["dialects" if documents else "rules"] = rules
    failed = any(r["status"] in ("cli_error", "engine_error") for r in rows)
    differs = summary["messages"] != len(rows)
    for standalone, engine in [(False, args.engine), (True, args.lint_engine)]:
        if not engine:
            continue
        binary = engine.resolve()
        label = "standalone lint" if standalone else "analysis"
        with ThreadPoolExecutor(max_workers=args.jobs) as pool:
            for encoding in ("utf8", "utf16"):
                key = f"lint_{encoding}" if standalone else encoding
                probes = list(
                    pool.map(
                        lambda ref: compare_ranges(binary, ref, encoding, standalone=standalone),
                        expected,
                    )
                )
                for row, probe in zip(rows, probes, strict=True):
                    row[key] = probe
                statuses = Counter(p["status"] for p in probes)
                exact = sum(p["exact"] for p in probes)
                result[key] = {
                    "statuses": dict(statuses),
                    "exact": exact,
                    "matched": sum(p.get("matched", 0) for p in probes),
                    "expected": sum(len(r["issues"]) for r in expected),
                }
                print(f"Full {encoding} {label} ranges", result[key])
                failed |= statuses["engine_error"] > 0
                differs |= exact != len(probes)
    if documents:
        result["statuses"] = dict(Counter(row["status"] for row in rows))
        result["findings"] = document_totals(rows)
        print("Document status", result["statuses"])
        print(
            "Matching findings on successfully evaluated files",
            dict(sum(result["findings"].values(), Counter())),
        )
        for mode in modes:
            stats = rewrite_totals(rows, mode)
            result[mode] = stats
            print(mode, "rewrites", stats)
            failed |= bool(stats["cli_errors"] or stats["engine_errors"])
            differs |= stats["stable"] != len(rows) or stats["exact"] != len(rows)
    if args.json:
        args.json.write_text(
            json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    return int(failed or (args.strict and differs))


if __name__ == "__main__":
    raise SystemExit(main())
