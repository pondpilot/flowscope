# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = ["sqlglot==30.41.0", "sqlfluff==4.6.1"]
# ///
"""Run each Python configuration in a separate uv environment."""

import gc
import json
import sys
from importlib.machinery import EXTENSION_SUFFIXES
from importlib.metadata import version
from time import perf_counter_ns

import sqlglot
from sqlfluff.core import FluffConfig, Linter
from sqlfluff.core.errors import SQLLintError
from sqlfluff.core.parser import lexer, rust_parser
from sqlglot import exp
from sqlglot.lineage import lineage


def leaves(root):
    return sorted(
        {
            ".".join(
                [*(p.name for p in node.expression.parts), node.name.rsplit(".", 1)[-1]]
            )
            for node in root.walk()
            if isinstance(node.expression, exp.Table)
        }
    )


def run(files, views, rounds, accelerated):
    config = FluffConfig(
        overrides={
            "dialect": "postgres",
            "templater": "raw",
            "large_file_skip_byte_limit": 0,
        },
        ignore_local_config=True,
    )
    linter = Linter(config=config)
    backends = (
        sqlglot.parser.__file__.endswith(tuple(EXTENSION_SUFFIXES)),
        lexer._HAS_RUST_LEXER,
        rust_parser._HAS_RUST_PARSER,
        config.rust_parser_enabled() and rust_parser.RustParser is not None,
    )
    if any(bool(active) != accelerated for active in backends) or config.get(
        "use_rust_rules"
    ):
        raise RuntimeError(f"Unexpected SQLGlot or SQLFluff backend: {backends}")
    glot, fluff = ("sqlglotc", "sqlfluffrs") if accelerated else ("sqlglot", "sqlfluff")
    versions = {name: version(name) for name in {"sqlglot", "sqlfluff", glot, fluff}}

    def graph(sql):
        return lineage(
            None, sql, {}, dialect="postgres", copy=False, trim_selects=False
        )

    def lint(sql, fix):
        result = linter.lint_string(sql, fix=fix)
        for v in result.get_violations():
            if not isinstance(v, SQLLintError) or v.desc().startswith(
                "Unexpected exception"
            ):
                raise ValueError(f"SQLFluff error on input: {v!r}")
        return result

    # One untimed pass validates the actual outputs and warms both libraries.
    statements, issues, fixed = [], [], []
    for sql in files:
        trees = [
            tree
            for tree in sqlglot.parse(sql, read="postgres")
            if tree is not None and not isinstance(tree, exp.Semicolon)
        ]
        parsed = linter.parse_string(sql)
        if (
            not trees
            or any(t.find(exp.Command) for t in trees)
            or parsed.violations
            or not parsed.root_variant()
        ):
            raise ValueError("Empty, unsupported or invalid input")
        count = sum(
            1 for _ in parsed.tree.recursive_crawl("statement", recurse_into=False)
        )
        if count != len(trees):
            raise ValueError("Reference parsers disagree on statement count")
        statements.append(count)
        issues.append(
            sorted(
                [v.rule_code(), v.line_no, v.line_pos, v.desc()]
                for v in lint(sql, False).get_violations()
            )
        )
        fixed.append(lint(sql, True).fix_string()[0])
    sources = [{key: leaves(node) for key, node in graph(sql).items()} for sql in views]

    samples = {}

    def measure(name, inputs, call, expected):
        times = []
        for _ in range(rounds):
            gc.collect()
            start = perf_counter_ns()
            count = sum(call(sql) for sql in inputs)
            times.append(perf_counter_ns() - start)
            if count != expected:
                raise ValueError(f"{name} output changed between rounds")
        samples[name] = times
        print(f"Finished {name}", file=sys.stderr)

    measure(
        f"{glot}.parse",
        files,
        lambda sql: bool(sqlglot.parse(sql, read="postgres")),
        len(files),
    )
    measure(
        f"{glot}.lineage", views, lambda sql: len(graph(sql)), sum(map(len, sources))
    )
    measure(
        f"{fluff}.parse",
        files,
        lambda sql: linter.parse_string(sql).root_variant() is not None,
        len(files),
    )
    measure(
        f"{fluff}.lint",
        files,
        lambda sql: len(linter.lint_string(sql).get_violations()),
        sum(map(len, issues)),
    )
    measure(
        f"{fluff}.fix",
        files,
        lambda sql: len(linter.lint_string(sql, fix=True).fix_string()[0].encode()),
        sum(len(text.encode()) for text in fixed),
    )
    return {
        "samples": samples,
        "versions": versions,
        "statements": statements,
        "issues": issues,
        "fixed": fixed,
        "sources": sources,
    }


if __name__ == "__main__":
    json.dump(run(**json.load(sys.stdin)), sys.stdout)
