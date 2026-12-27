#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["sqlfluff==4.6.1"]
# ///
"""Export top-level SQLFluff statement segments for dialect-parity.py --cases.

This is a second measurement alongside whole files. Preserve duplicates and
raw SQL, including comments and procedural bodies with internal semicolons.
"""

import argparse
import json
import logging
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache, partial
from pathlib import Path

import sqlfluff
from sqlfluff.core import FluffConfig, Linter
from sqlfluff.core.errors import SQLLintError
from sqlfluff.core.linter import RenderedFile
from sqlfluff.core.templaters import TemplatedFile


@lru_cache(maxsize=2)
def linter(dialect: str, deep: bool):
    overrides = {"dialect": dialect, "templater": "raw", "large_file_skip_byte_limit": 0}
    if deep:
        # Match SQLFluff's DEEP_PARSE_DEPTH_OVERRIDES in test/conftest.py.
        overrides["max_parse_depth"] = 2000
    return Linter(config=FluffConfig(overrides=overrides, ignore_local_config=True))


def statements(path: Path, *, lint=False, fixes=False):
    dialect = path.parent.name
    source = path.read_bytes().decode("utf-8")
    file = path.relative_to(path.parents[4]).as_posix()
    parser = linter(dialect, (dialect, path.name) == ("ansi", "expression_recursion.sql"))
    # SQLFluff's dialect fixtures are already rendered SQL. Bypass template
    # execution and local configuration, including any inline directives.
    raw = TemplatedFile.from_string(source)
    parsed = parser.parse_rendered(
        RenderedFile(
            templated_variants=[raw],
            templater_violations=[],
            config=parser.config,
            time_dict={},
            fname=raw.fname,
            encoding="utf8",
            source_str=source,
        )
    )
    if parsed.violations or not parsed.tree or parsed.tree.raw != source:
        raise ValueError(f"SQLFluff could not parse {file} intact. {parsed.violations[:1]!r}")
    cases = []
    for part in parsed.tree.recursive_crawl("statement", recurse_into=False):
        if part.raw.strip():
            line, _ = part.pos_marker.source_position()
            cases.append(
                {
                    "origin": "sqlfluff",
                    "kind": "statement",
                    "dialect": "mssql" if dialect == "tsql" else dialect,
                    "sql": part.raw,
                    "src": f"{file}:{line}",
                }
            )
    document = None
    if lint:
        # Run all rules together on the complete file. Running separately
        # on segments would lose file-wide case, indentation and noqa state.
        result = parser.lint_parsed(parsed, rule_pack=parser.get_rulepack(), fix=False)
        issues = []
        for issue in result.get_violations():
            if not isinstance(issue, SQLLintError) or issue.desc().startswith(
                "Unexpected exception"
            ):
                raise ValueError(f"SQLFluff failed while linting {file}. {issue!r}")
            issues.append((issue.rule_code(), issue.line_no, issue.line_pos, issue.desc()))
        document = {
            "file": file,
            "dialect": "mssql" if dialect == "tsql" else dialect,
            "sql": source,
            "issues": issues,
        }
        if fixes:
            # Lint and fix can yield different diagnostics. Keep the original
            # lint-only pass as the source of positions and descriptions.
            fixed = parser.lint_parsed(parsed, rule_pack=parser.get_rulepack(), fix=True)
            for issue in fixed.get_violations():
                if not isinstance(issue, SQLLintError) or issue.desc().startswith(
                    "Unexpected exception"
                ):
                    raise ValueError(f"SQLFluff failed while fixing {file}. {issue!r}")
            document["fixed"] = fixed.fix_string()[0]
    return file, cases, document


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sqlfluff", type=Path, help="Root of the SQLFluff source checkout")
    parser.add_argument("--export", type=Path, required=True)
    parser.add_argument(
        "--lint-reference", type=Path, help="Also export all-rule diagnostics on whole files"
    )
    parser.add_argument(
        "--fix-reference",
        action="store_true",
        help="Include the SQLFluff rewrite for each whole file",
    )
    parser.add_argument("--jobs", type=int, default=4)
    args = parser.parse_args()
    paths = sorted((args.sqlfluff / "test/fixtures/dialects").glob("*/*.sql"))
    if not paths or args.jobs < 1:
        parser.error("Expected the SQLFluff dialect fixtures and a positive job count")
    if args.fix_reference and not args.lint_reference:
        parser.error("--fix-reference requires --lint-reference")
    if args.lint_reference and args.lint_reference.resolve() == args.export.resolve():
        parser.error("Use separate files for the statements and lint reference")
    logging.getLogger("sqlfluff").setLevel(logging.ERROR)
    with ProcessPoolExecutor(args.jobs) as pool:
        inspect = partial(statements, lint=bool(args.lint_reference), fixes=args.fix_reference)
        results = list(pool.map(inspect, paths, chunksize=5))
    count = 0
    with args.export.open("w", encoding="utf-8") as output:
        for name, cases, _ in results:
            if not cases:
                print(f"No statement segments in {name}")
            for case in cases:
                print(json.dumps(case), file=output)
            count += len(cases)
    print(f"SQLFluff {sqlfluff.__version__} extracted {count} statements from {len(paths)} files")
    if args.lint_reference:
        data = {
            "sqlfluff_version": sqlfluff.__version__,
            "mode": "raw-documents",
            "cases": [doc for _, _, doc in results],
        }
        args.lint_reference.write_text(json.dumps(data) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
