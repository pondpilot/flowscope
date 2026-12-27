#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["PyYAML==6.0.5"]
# ///
"""Compare real FlowScope CLI results with SQLFluff's standard rule cases.

    uv run scripts/sqlfluff-parity-report.py /path/to/sqlfluff \
        --bin cli/flowscope --rules AL02,LT01 --json report.json

Use a checkout of the pinned SQLFluff release. Only its YAML inputs are read.
The report separates target-rule detection, other engine diagnostics, exact
file contents, and the diagnostics remaining after a fix. For location checks
we compare the rule, line and column exposed by the CLI. Messages and patch
metadata are outside that comparison.
"""

import argparse
import json
import os
import subprocess
import sys
import tempfile
import tomllib
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import yaml
from sqlfluff_cli import UnsupportedDialect, invoke
from sqlfluff_config import (
    UnsupportedConfig,
    extract_rule_configs,
    section,
    template_config,
)

ROOT = Path(__file__).resolve().parents[1]
SQLFLUFF_VERSION = "4.6.1"
MODES = ("safe", "unsafe")


def template_args(configs: dict, sql: str) -> list[str]:
    template = template_config(configs, sql)
    if template is None:
        return []
    args = ["--template", template["mode"]]
    for key, value in template["context"].items():
        args.extend(["--template-var", f"{key}={json.dumps(value)}"])
    return args


def load_cases(directory: Path) -> list[dict]:
    cases = []
    for path in sorted(directory.glob("*.yml")):
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        rule = ",".join(code.strip() for code in data.pop("rule").split(","))
        defaults = data.pop("configs", {})
        for name, fixture in data.items():
            # SQLFluff only inherits file settings when a case omits configs.
            cfg = fixture.get("configs", defaults)
            if ("pass_str" in fixture) == ("fail_str" in fixture):
                raise ValueError(f"{path.name}::{name} needs exactly one pass_str or fail_str")
            case = {
                "file": path.name,
                "name": name,
                "rule": rule,
                "cfg": cfg,
                "sql": fixture.get("pass_str", fixture.get("fail_str")),
                "expect": "fail_str" in fixture,
                "fix": fixture.get("fix_str"),
            }
            for key in ("line_numbers", "violations", "violations_after_fix", "skip"):
                if key in fixture:
                    case[key] = fixture[key]
            try:
                if not isinstance(cfg, dict):
                    raise TypeError("Expected configs to be an object")
                case["dialect"] = section(cfg, "core").get("dialect", "ansi")
                if not isinstance(case["dialect"], str):
                    raise TypeError("Expected core.dialect to be a string")
            except (TypeError, ValueError) as exc:
                case.update(dialect="unknown", status="invalid_config", error=str(exc))
            cases.append(case)
    if not cases:
        raise ValueError(f"No rule fixtures found under {directory}")
    return cases


def command(binary: Path, case: dict, codes: set[str]) -> list[str]:
    dialect = case["dialect"]
    args = [
        str(binary),
        "--lint",
        "--format",
        "json",
        "--quiet",
        "--jobs",
        "1",
        "--dialect",
        "mssql" if dialect == "tsql" else dialect,
    ]
    excluded = sorted(codes.difference(case["rule"].split(",")))
    if excluded:
        args.extend(["--exclude-rules", ",".join(excluded)])
    if configs := extract_rule_configs(case["cfg"]):
        args.extend(["--rule-configs", json.dumps(configs)])
    args.extend(template_args(case["cfg"], case["sql"]))
    return args


def locations_match(rule: str, issues: list[dict], expected: list[dict]) -> bool:
    return [(v["code"], v["line"], v["column"]) for v in issues] == [
        (v.get("code", rule), v["start_line_no"], v["start_line_pos"]) for v in expected
    ]


def evaluate(case: dict, binary: Path, codes: set[str]) -> dict:
    row = case.copy()
    if "status" in row:
        return row
    if row.get("skip"):
        return dict(row, status="skipped")
    try:
        args = command(binary, row, codes)
    except UnsupportedConfig as exc:
        return dict(row, status="unsupported_config", error=str(exc))
    except (TypeError, ValueError) as exc:
        return dict(row, status="invalid_config", error=str(exc))

    rule = row["rule"]
    selected = rule.split(",")
    with tempfile.TemporaryDirectory(prefix="flowscope-sqlfluff-") as tmp:
        path = Path(tmp) / "case.sql"
        try:
            issues = invoke(args, path, row["sql"])
        except UnsupportedDialect as exc:
            return dict(row, status="unsupported_dialect", error=str(exc))
        except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
            return dict(row, status="cli_error", error=str(exc))

        targets = [v for v in issues if v["code"] in selected]
        row["issues"] = issues
        row["status"] = "ok" if len(targets) == len(issues) else "engine_error"
        row["det"] = bool(targets) == row["expect"]
        if "line_numbers" in row:
            row["lines_match"] = row["line_numbers"] == [v["line"] for v in targets]
        if "violations" in row:
            row["locations_match"] = locations_match(rule, targets, row["violations"])

        if not row["expect"]:
            return row
        for mode in MODES:
            try:
                remaining = invoke(args, path, row["sql"], mode)
                row[mode] = path.read_bytes().decode()
                row[mode + "_issues"] = remaining
                row[mode + "_engine_error"] = any(v["code"] not in selected for v in remaining)
                expected = row["sql"] if row["fix"] is None else row["fix"]
                row[mode + "_match"] = (
                    row["status"] == "ok"
                    and not row[mode + "_engine_error"]
                    and row[mode] == expected
                )
                if row["fix"] is not None:
                    row[mode + "_post_match"] = locations_match(
                        rule, remaining, row.get("violations_after_fix", [])
                    )
            except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
                row[mode + "_error"] = str(exc)
    return row


def summarize(rows: list[dict]) -> dict:
    tested = [r for r in rows if "det" in r]
    fixes = [r for r in rows if r["fix"] is not None]
    unchanged = [r for r in rows if r["expect"] and r["fix"] is None]
    result = {
        "cases": len(rows),
        "statuses": dict(Counter(r["status"] for r in rows)),
        "tested": len(tested),
        "verdict_match": sum(r["det"] for r in tested),
        "clean_match": sum(r["det"] and r["status"] == "ok" for r in tested),
        "false_positives": sum(not r["det"] and not r["expect"] for r in tested),
        "false_negatives": sum(not r["det"] and r["expect"] for r in tested),
        "expected_fixes": len(fixes),
        "expected_unchanged": len(unchanged),
        "location_checks": sum("line_numbers" in r or "violations" in r for r in rows),
        "location_matches": sum(
            ("lines_match" in r or "locations_match" in r)
            and r.get("lines_match", True)
            and r.get("locations_match", True)
            for r in tested
        ),
    }
    for mode in MODES:
        result[mode] = {
            "errors": sum(mode + "_error" in r for r in tested),
            "engine_errors": sum(r.get(mode + "_engine_error", False) for r in tested),
            "attempted": sum(mode in r for r in fixes),
            "exact": sum(r.get(mode + "_match", False) for r in fixes),
            "exact_and_post_match": sum(
                r.get(mode + "_match", False) and r[mode + "_post_match"] for r in fixes
            ),
            "unchanged": sum(r.get(mode + "_match", False) for r in unchanged),
        }
    return result


def report(rows: list[dict]) -> dict:
    data = {"sqlfluff_version": SQLFLUFF_VERSION, "summary": summarize(rows)}
    for key in ("rule", "dialect"):
        groups = defaultdict(list)
        for row in rows:
            groups[row[key]].append(row)
        data[key + "s"] = {k: summarize(groups[k]) for k in sorted(groups)}
    return dict(data, cases=rows)


def print_report(data: dict) -> None:
    summary = data["summary"]
    print(f"SQLFluff {SQLFLUFF_VERSION} standard rules, {summary['cases']} cases")
    print("  ".join(f"{k}={v}" for k, v in sorted(summary["statuses"].items())))
    for key in ("unsupported_dialect", "unsupported_config"):
        gaps = Counter(
            r["dialect"] if key == "unsupported_dialect" else r["error"]
            for r in data["cases"]
            if r["status"] == key
        )
        if gaps:
            print(f"{key}  " + "  ".join(f"{k}={v}" for k, v in sorted(gaps.items())))
    print(
        f"Target-rule verdicts {summary['verdict_match']}/{summary['tested']} executed, "
        f"{summary['false_positives']} false positives, "
        f"{summary['false_negatives']} false negatives"
    )
    print(f"Correct verdicts without engine errors {summary['clean_match']}/{summary['cases']}")
    print(f"Explicit line/column checks {summary['location_matches']}/{summary['location_checks']}")
    for mode in MODES:
        metrics = summary[mode]
        print(
            f"{mode} fixes {metrics['exact']}/{summary['expected_fixes']} byte exact "
            f"({metrics['attempted']} executed, {metrics['exact_and_post_match']} also "
            f"match remaining diagnostics), {metrics['unchanged']}/{summary['expected_unchanged']} "
            f"unfixable cases unchanged, {metrics['errors']} CLI errors, "
            f"{metrics['engine_errors']} unexpected diagnostics after fixing"
        )
    print(f"\n{'Rules':<18}{'Clean/cases':>14}{'Safe/fixes':>14}{'Unsafe/fixes':>15}")
    for rule, stats in data["rules"].items():
        clean = f"{stats['clean_match']}/{stats['cases']}"
        fixes = stats["expected_fixes"]
        safe = f"{stats['safe']['exact']}/{fixes}" if fixes else "-"
        unsafe = f"{stats['unsafe']['exact']}/{fixes}" if fixes else "-"
        print(f"{rule:<18}{clean:>14}{safe:>14}{unsafe:>15}")


def select(cases: list[dict], key: str, option: str) -> list[dict]:
    if not option:
        return cases
    selected = {v.strip().upper() for v in option.split(",")}
    found = set()
    result = []
    for case in cases:
        if matches := selected.intersection(case[key].upper().split(",")):
            found.update(matches)
            result.append(case)
    if unknown := selected - found:
        raise ValueError(f"No fixtures for {key} {', '.join(sorted(unknown))}")
    return result


def comparison_failed(summary: dict, strict: bool) -> bool:
    if {"invalid_config", "cli_error", "engine_error"} & summary["statuses"].keys() or any(
        summary[mode]["errors"] or summary[mode]["engine_errors"] for mode in MODES
    ):
        return True
    return strict and (
        summary["clean_match"] != summary["cases"]
        or summary["location_matches"] != summary["location_checks"]
        or any(summary[mode]["unchanged"] != summary["expected_unchanged"] for mode in MODES)
        or summary["unsafe"]["exact_and_post_match"] != summary["expected_fixes"]
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sqlfluff_dir", type=Path, nargs="?", default=os.getenv("SQLFLUFF_DIR"))
    parser.add_argument(
        "--bin", type=Path, help="Use an existing FlowScope CLI, skip just build-cli"
    )
    parser.add_argument(
        "--rules", default="", help="Comma-separated codes, include matching combinations"
    )
    parser.add_argument("--dialects", default="", help="Comma-separated SQLFluff dialects")
    parser.add_argument(
        "--json", type=Path, help="Write all inputs, outputs and diagnostics as JSON"
    )
    parser.add_argument("--jobs", type=int, default=4, help="Concurrent cases (default 4)")
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Require all verdicts, specified locations, unfixable cases and opt-in fixes including post-fix locations to match",
    )
    args = parser.parse_args()
    if not args.sqlfluff_dir or args.jobs < 1:
        parser.error("Provide the SQLFluff source directory and a positive --jobs value")
    try:
        project = tomllib.loads((args.sqlfluff_dir / "pyproject.toml").read_text(encoding="utf-8"))
        version = section(project, "project").get("version")
        if version != SQLFLUFF_VERSION:
            raise ValueError(f"Expected SQLFluff {SQLFLUFF_VERSION}, got {version!r}")
        fixtures = args.sqlfluff_dir / "test" / "fixtures" / "rules" / "std_rule_cases"
        cases = load_cases(fixtures)
        # Collect all rule codes before filtering so the same isolated set runs
        # in a full sweep and a focused single-rule comparison.
        codes = {code for case in cases for code in case["rule"].split(",")}
        cases = select(select(cases, "rule", args.rules), "dialect", args.dialects)
    except (OSError, TypeError, ValueError, yaml.YAMLError) as exc:
        parser.error(str(exc))

    binary = args.bin or ROOT / "cli" / "flowscope"
    if not args.bin:
        subprocess.run(["just", "build-cli"], cwd=ROOT, check=True)
    if not binary.is_file() or not os.access(binary, os.X_OK):
        parser.error(f"Expected an executable CLI at {binary}")
    binary = binary.resolve()
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        data = report(list(pool.map(lambda case: evaluate(case, binary, codes), cases)))
    if args.json:
        args.json.write_text(
            json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    print_report(data)
    summary = data["summary"]
    if comparison_failed(summary, args.strict):
        for row in data["cases"]:
            for key in ("error", "safe_error", "unsafe_error"):
                if key in row and not row["status"].startswith("unsupported"):
                    print(f"{row['file']}::{row['name']} {key} {row[key]}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
