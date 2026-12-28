#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["sqlglot==30.41.0"]
# ///
"""Measure strict parsing and simple table extraction on SQLGlot and SQLFluff.

Read the reference source trees as data. Never import or execute their tests.
SQLFluff files stay intact so a failure halfway through a batch is visible.
SQLGlot has scalar fixtures too, so record those separately as SELECT probes.
"""

import argparse
import ast
import json
import logging
import re
import subprocess
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import sqlglot
from sqlglot import exp
from sqlglot.errors import ParseError, SqlglotError, TokenError
from sqlglot_examples import examples, is_self, optimizer_examples

ROOT = Path(__file__).resolve().parents[1]
DIALECTS = json.loads((ROOT / "docs/api_schema.json").read_text())["AnalyzeRequest"]["definitions"][
    "Dialect"
]["enum"]
ALIASES = {"": "generic", "tsql": "mssql", "spark": "sparksql", "spark2": "sparksql"}
VALIDATORS = {"validate_all", "validate_identity", "validate_transpile"}
# SQLGlot also accepts expressions outside a statement. Some modifiers
# (IGNORE NULLS, AT TIME ZONE) are AST roots in their own right.
SCALARS = (
    exp.Condition,
    exp.Func,
    exp.Alias,
    exp.Aliases,
    exp.Tuple,
    exp.Star,
    exp.Interval,
    exp.DataType,
    exp.Dot,
    exp.Identifier,
    exp.AtTimeZone,
    exp.IgnoreNulls,
    exp.RespectNulls,
    exp.Introducer,
    exp.National,
    exp.TranslateCharacters,
    exp.ModelAttribute,
    exp.JSONValue,
    exp.TeradataConversion,
    exp.ScopeResolution,
    exp.WithinGroup,
    exp.Filter,
)
STATEMENT_START = re.compile(
    r"\s*(?:SELECT|WITH|VALUES|FROM|INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|"
    r"TRUNCATE|COPY|EXPLAIN|DESC|DESCRIBE|SHOW|GRANT|REVOKE|SET|USE|TABLE|PIVOT|"
    r"REFRESH|EXECUTE|EXEC|OPTIMIZE|LIST|CALL|BEGIN|DECLARE|ATTACH|DETACH|"
    r"COMMIT|ROLLBACK|LOAD|GET|PUT|PRAGMA|UNPIVOT|CACHE|COMMENT)\b",
    re.IGNORECASE,
)
INVALID = (
    "SELECT (",
    "SELECT 1 FROM",
    "SELECT x FROM tbl WHERE x =",
    "SELECT a FROM t JOIN u ON (a =",
    "SELECT CASE WHEN a THEN 1 ELSE",
    "SELECT a FROM t GROUP BY (",
    "SELECT * FROM (SELECT 1",
    "CREATE TABLE t (x INT,",
    "UPDATE t SET x =",
    "INSERT INTO t (x) VALUES (",
    "SELECT 'unterminated",
    "SELECT 1; SELECT (",
)


def literal(node):
    return node.value if isinstance(node, ast.Constant) and isinstance(node.value, str) else None


def candidates(directory: Path, skipped: Counter):
    identity = directory / "tests/fixtures/identity.sql"
    lines = []
    for number, line in enumerate(identity.read_text().splitlines(), 1):
        if not line or line.startswith("--"):
            continue
        lines.append(line)
        if not line.startswith("#"):
            yield "", "\n".join(lines), f"tests/fixtures/identity.sql:{number}"
            lines.clear()

    for path in sorted((directory / "tests/dialects").glob("test_*.py")):
        tree = ast.parse(path.read_text(), filename=str(path))
        for cls in tree.body:
            if not isinstance(cls, ast.ClassDef):
                continue
            dialect = ""
            for item in cls.body:
                if isinstance(item, ast.Assign) and any(
                    isinstance(t, ast.Name) and t.id == "dialect" for t in item.targets
                ):
                    dialect = literal(item.value) or ""
            for call in ast.walk(cls):
                if not isinstance(call, ast.Call) or not isinstance(call.func, ast.Attribute):
                    continue
                name = call.func.attr
                if name not in VALIDATORS or not is_self(call.func.value):
                    continue
                src = f"{path.relative_to(directory)}:{call.lineno}"
                kwargs = {arg.arg: arg.value for arg in call.keywords}
                if None in kwargs or "into" in kwargs or "error_level" in kwargs:
                    skipped["special parser options"] += 1
                    continue
                sql = literal(call.args[0] if call.args else kwargs.get("sql"))
                if sql is not None:
                    yield dialect, sql, src
                else:
                    skipped["dynamic SQL"] += 1
                if name != "validate_all":
                    continue
                sources = call.args[1] if len(call.args) > 1 else kwargs.get("read")
                if isinstance(sources, ast.Dict):
                    for key, value in zip(sources.keys, sources.values):
                        source, query = literal(key), literal(value)
                        if source is not None and query is not None:
                            yield source, query, f"{path.relative_to(directory)}:{value.lineno}"
                        else:
                            skipped["dynamic SQL"] += 1


def simple_tables(query):
    """Compare unquoted, direct SELECT sources including duplicates in join order."""
    if not isinstance(query, exp.Select) or query.args.get("with_"):
        return None
    clause = query.args.get("from_")
    if not clause or query.find(exp.Subquery, exp.Unnest, exp.Lateral):
        return None
    tables = [clause.this, *(j.this for j in query.args.get("joins", []))]
    if len(list(query.find_all(exp.Table))) != len(tables):
        return None
    names = []
    for table in tables:
        if not isinstance(table, exp.Table) or not isinstance(table.this, exp.Identifier):
            return None
        if any(
            not isinstance(part, exp.Identifier)
            or part.quoted
            or not re.fullmatch(r"[a-zA-Z_]\w*", part.name)
            for part in table.parts
        ):
            return None
        names.append(".".join(part.name for part in table.parts))
    return names


def glot_cases(inputs, skipped: Counter, seen):
    for source, sql, src, origin in inputs:
        name = source.partition(",")[0]
        dialect = ALIASES.get(name, name)
        if dialect not in DIALECTS:
            skipped[f"unmapped {source}"] += 1
            continue
        if origin == "sqlglot-reject":
            if not sql.strip():
                skipped["empty negative"] += 1
                continue
            # A failed fragment is not evidence for rejecting a standalone
            # statement. Confirm both the original and the projected context.
            if not STATEMENT_START.match(sql):
                if not rejects(sql, source):
                    skipped["unconfirmed negative"] += 1
                    continue
                sql = "SELECT " + sql
            if not rejects(sql, source):
                skipped["unconfirmed negative"] += 1
                continue
            if (dialect, sql) in seen:
                skipped["duplicate SQLGlot input"] += 1
                continue
            seen.add((dialect, sql))
            yield {"origin": origin, "dialect": dialect, "sql": sql, "src": src, "kind": "invalid"}
            continue
        try:
            trees = [q for q in sqlglot.parse(sql, read=source or None) if q is not None]
            if not trees or any(q.find(exp.Command) for q in trees):
                skipped["empty or command fallback"] += 1
                continue
            kind = "statement"
            if len(trees) == 1 and isinstance(trees[0], SCALARS):
                wrapped = sqlglot.parse("SELECT " + sql, read=source or None)
                if (
                    len(wrapped) != 1
                    or not isinstance(wrapped[0], exp.Select)
                    or wrapped[0].find(exp.Command)
                ):
                    skipped["non-scalar fragment"] += 1
                    continue
                trees = wrapped
                sql = "SELECT " + sql
                kind = "expression"
        except (SqlglotError, ValueError, RecursionError):
            skipped["SQLGlot parse error"] += 1
            continue
        key = (dialect, sql)
        if key in seen:
            skipped["duplicate SQLGlot input"] += 1
            continue
        seen.add(key)
        case = {"origin": origin, "dialect": dialect, "sql": sql, "src": src, "kind": kind}
        # The function annotation harness supplies its own synthetic FROM tbl.
        if (
            origin != "sqlglot-function"
            and len(trees) == 1
            and (tables := simple_tables(trees[0])) is not None
        ):
            case["expected_tables"] = tables
        yield case


def rejects(sql, source):
    try:
        sqlglot.parse(sql, read=source or None)
    except (ParseError, TokenError):
        return True
    except (SqlglotError, ValueError, RecursionError):
        pass
    return False


def corpus(glot: Path, fluff: Path, extended=False):
    skipped = Counter()
    logging.getLogger("sqlglot").setLevel(logging.ERROR)
    inputs = ((*row, "sqlglot") for row in candidates(glot, skipped))
    cases = list(glot_cases(inputs, skipped, set()))
    files = sorted((fluff / "test/fixtures/dialects").glob("*/*.sql"))
    if not cases or not files:
        raise ValueError("Expected both SQLGlot dialect tests and SQLFluff dialect SQL files")
    for path in files:
        name = path.parent.name
        dialect = ALIASES.get(name, name)
        cases.append(
            {
                "origin": "sqlfluff",
                "dialect": dialect,
                "sql": path.read_bytes().decode(),
                "src": str(path.relative_to(fluff)),
                "kind": "document",
            }
        )
    for dialect in DIALECTS:
        for i, sql in enumerate(INVALID, 1):
            cases.append(
                {
                    "origin": "control",
                    "dialect": dialect,
                    "sql": sql,
                    "src": f"invalid:{i}",
                    "kind": "invalid",
                }
            )
    print("SQLGlot exclusions", json.dumps(skipped, sort_keys=True), flush=True)
    if extended:
        skipped = Counter()
        seen = {(row["dialect"], row["sql"]) for row in cases}
        cases.extend(glot_cases(examples(glot, skipped), skipped, seen))
        cases.extend(glot_cases(optimizer_examples(glot), skipped, seen))
        print("Supplement exclusions", json.dumps(skipped, sort_keys=True), flush=True)
    return cases


def probe(binary: Path, case: dict):
    payload = json.dumps({"dialect": case["dialect"], "sql": case["sql"]})
    try:
        result = subprocess.run(
            [binary, "extract-tables"],
            input=payload.encode(),
            capture_output=True,
            timeout=12,
            check=True,
        )
        parsed = json.loads(result.stdout)
        error = parsed.get("error")
        tables = parsed["tables"]
        if not isinstance(tables, list) or not all(isinstance(t, str) for t in tables):
            raise ValueError("Expected an array of table names")
        if error is not None and (not isinstance(error, str) or not error.strip()):
            raise ValueError("Expected a nonempty error string or null")
    except (
        OSError,
        subprocess.SubprocessError,
        TypeError,
        ValueError,
        KeyError,
        AttributeError,
    ) as exc:
        return dict(case, status="engine_error", error=str(exc))
    if error and error.startswith("Invalid request format:"):
        return dict(
            case,
            status="unsupported" if "unknown variant" in error else "engine_error",
            error=error,
        )
    if error and not error.startswith("Parse error:"):
        return dict(case, status="engine_error", error=error)
    if case["kind"] == "invalid":
        return dict(case, status="rejected" if error else "false_accept", error=error)
    return dict(case, status="parse_error" if error else "parsed", error=error, tables=tables)


def summary(rows):
    valid = [r for r in rows if r["kind"] != "invalid"]
    controls = [r for r in rows if r["kind"] == "invalid"]
    simple = [r for r in rows if "expected_tables" in r]
    return {
        "parsed": sum(r["status"] == "parsed" for r in valid),
        "valid": len(valid),
        "rejected": sum(r["status"] == "rejected" for r in controls),
        "invalid": len(controls),
        "tables_correct": sum(
            r["status"] == "parsed" and r["tables"] == r["expected_tables"] for r in simple
        ),
        "tables_checked": len(simple),
        "unsupported": sum(r["status"] == "unsupported" for r in rows),
        "engine_errors": sum(r["status"] == "engine_error" for r in rows),
    }


def compare(rows, prior):
    if len(prior) != len(rows):
        raise ValueError("Different corpora. Replay both binaries with the same inputs.")
    regressions = 0
    for old, new in zip(prior, rows, strict=True):
        if any(old[k] != new[k] for k in ("origin", "dialect", "sql", "src", "kind")) or (
            ("expected_tables" in old) != ("expected_tables" in new)
            or old.get("expected_tables") != new.get("expected_tables")
        ):
            raise ValueError(f"Different corpora at {new['src']}. Replay the same inputs.")
        lost = old["status"] in {"parsed", "rejected"} and new["status"] != old["status"]
        if "expected_tables" in old and old["status"] == "parsed":
            lost |= old["expected_tables"] == old["tables"] != new.get("tables")
        if lost:
            new["regression"] = True
            regressions += 1
            print(f"Regression in {new['dialect']} {new['src']}: {new['sql'][:120]!r}")
    return regressions


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sqlglot", type=Path, nargs="?")
    parser.add_argument("sqlfluff", type=Path, nargs="?")
    parser.add_argument(
        "--cases", type=Path, help="Use an earlier JSONL export instead of source trees"
    )
    parser.add_argument(
        "--extended",
        action="store_true",
        help="Add SQLGlot output, literal loops, parse_one, confirmed errors and optimizer fixtures",
    )
    parser.add_argument("--export", type=Path, help="Write replayable JSONL cases")
    parser.add_argument(
        "--bin",
        type=Path,
        default=ROOT / "blood/flowscope",
        help="flowscope.main JSON executable built by just build-blood",
    )
    parser.add_argument("--dialects", help="Comma-separated list of FlowScope dialect names")
    parser.add_argument(
        "--json", type=Path, help="Write a detailed report including SQL and errors"
    )
    parser.add_argument(
        "--compare",
        type=Path,
        help="Fail if an earlier parsed, rejected or exact table case regresses",
    )
    parser.add_argument("--jobs", type=int, default=4)
    args = parser.parse_args()
    if args.cases and args.extended:
        parser.error(
            "--extended is an extraction option. Replay an extended export with --cases alone."
        )
    if args.cases and not (args.sqlglot or args.sqlfluff):
        with args.cases.open(encoding="utf-8") as stream:
            data = [json.loads(line) for line in stream]
    elif not args.cases and args.sqlglot and args.sqlfluff:
        data = corpus(args.sqlglot, args.sqlfluff, args.extended)
    else:
        parser.error("Pass both source directories or --cases")
    if args.dialects:
        names = set(args.dialects.split(","))
        if unknown := names.difference(DIALECTS):
            parser.error(f"Unknown dialects {sorted(unknown)}")
        data = [c for c in data if c["dialect"] in names]
    if not data or args.jobs < 1 or not args.bin.is_file():
        parser.error("Need a non-empty corpus, positive worker count and an engine executable")
    if args.export:
        with args.export.open("w") as output:
            for c in data:
                print(json.dumps(c), file=output)
    binary = args.bin.resolve()
    with ThreadPoolExecutor(args.jobs) as pool:
        rows = list(pool.map(lambda c: probe(binary, c), data))
    report = {"summary": summary(rows)}
    for field in ("origin", "dialect", "kind"):
        report[field] = {
            name: summary([r for r in rows if r[field] == name])
            for name in sorted({r[field] for r in rows})
        }
    print(
        f"{'Group':<16}{'Parsed':>15}{'Tables exact':>15}{'Invalid rejected':>19}"
        f"{'Unsupported':>13}{'Errors':>9}"
    )
    for group in ({"All": report["summary"]}, report["origin"], report["kind"], report["dialect"]):
        for name, counts in group.items():
            print(
                f"{name:<16}{counts['parsed']:>8}/{counts['valid']:<6}"
                f"{counts['tables_correct']:>8}/{counts['tables_checked']:<6}"
                f"{counts['rejected']:>11}/{counts['invalid']:<7}"
                f"{counts['unsupported']:>13}{counts['engine_errors']:>9}"
            )
    regressions = 0
    if args.compare:
        prior = json.loads(args.compare.read_text())["cases"]
        try:
            regressions = compare(rows, prior)
        except ValueError as error:
            parser.error(str(error))
        report["regressions"] = regressions
        print(f"Regressions {regressions}")
    if args.json:
        args.json.write_text(json.dumps(dict(report, cases=rows), indent=2) + "\n")
    return int(report["summary"]["engine_errors"] > 0 or regressions > 0)


if __name__ == "__main__":
    raise SystemExit(main())
