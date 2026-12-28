# /// script
# requires-python = ">=3.11"
# dependencies = ["sqlglot==30.41.0"]
# ///
"""Check the static SQLGlot reader and the strict engine comparison."""

import ast
import json
import runpy
import subprocess
import tempfile
import textwrap
import unittest
from collections import Counter
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from typing import ClassVar
from unittest.mock import patch

import sqlglot
from sqlglot_examples import Examples, optimizer_examples

runner = runpy.run_path(str(Path(__file__).with_name("dialect-parity.py")))


def extract(source, budget=20_000):
    visitor = Examples("source.py", "postgres", Counter())
    visitor.budget = budget
    visitor.visit(ast.parse(textwrap.dedent(source)))
    return [(d, sql, origin) for d, sql, _, origin in visitor.examples], visitor.skipped


def cases(*rows):
    skipped = Counter()
    results = list(runner["glot_cases"](rows, skipped, set()))
    return results, skipped


class ReaderTests(unittest.TestCase):
    def test_optimizer_pairs_dialects_locations_and_types(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / "tests/fixtures/optimizer"
            folder.mkdir(parents=True)
            (folder / "annotate_functions.sql").write_text(
                "# dialect: hive, spark\nabs(x);\nINT;\n"
            )
            (folder / "annotate_types.sql").write_text("42;\nINT;\n")
            (folder / "optimizer.sql").write_text(
                "-- header\n# dialect: postgres, version=14\nSELECT 1\nFROM t;\nSELECT t.a FROM t\n"
            )
            (folder / "qualify_columns__invalid.sql").write_text("SELECT y.a FROM x;\n")
            rows = list(optimizer_examples(root))
            self.assertEqual(
                [(d, s, src.split(":")[-1]) for d, s, src, _ in rows],
                [
                    ("hive", "SELECT abs(x) FROM tbl", "2"),
                    ("spark", "SELECT abs(x) FROM tbl", "2"),
                    ("", "42", "1"),
                    ("postgres, version=14", "SELECT 1\nFROM t", "3"),
                    ("postgres, version=14", "SELECT t.a FROM t", "5"),
                    ("", "SELECT y.a FROM x", "1"),
                ],
            )
            data, skipped = cases(*rows)
            self.assertEqual(len(data), 6)
            self.assertFalse(skipped)
            self.assertNotIn("expected_tables", data[0])
            self.assertEqual(data[3]["expected_tables"], ["t"])
            (folder / "optimizer.sql").write_text("SELECT 1;\n")
            with self.assertRaisesRegex(ValueError, "Missing expected value"):
                list(optimizer_examples(root))

    def test_loop_variables_and_static_writes(self):
        rows, _ = extract("""
            for (dialect, name), n in zip({"tsql": "first", "spark": "second"}.items(), (1, 2)):
                sql: str = f"SELECT {n} AS {name}"
                if name == "first":
                    sql += " FROM t"
                mapping = {}
                mapping[dialect] = sql
                self.validate_all(sql, write=mapping)
            self.validate_identity(sql)
            self.validate_identity(f"SELECT {n}")
        """)
        self.assertEqual(
            rows,
            [
                ("postgres", "SELECT 1 AS first FROM t", "sqlglot-expanded"),
                ("tsql", "SELECT 1 AS first FROM t", "sqlglot-write"),
                ("postgres", "SELECT 2 AS second", "sqlglot-expanded"),
                ("spark", "SELECT 2 AS second", "sqlglot-write"),
            ],
        )

    def test_no_execution_stale_bindings_or_special_parsers(self):
        rows, skipped = extract("""
            sql = "bad"
            if maybe:
                sql = dynamic()
            self.validate_identity(sql)
            sql = "bad"
            sql += unknown()
            self.validate_all(sql)
            self.validate_identity(f"{call()}")
            self.validate_identity(f"{1:4d}")
            self.validate_identity(other.self.dialect)
            other.self.validate_identity("bad")
            parse_one("bad", into=exp.Table)
            parse_one("bad", "duckdb", None, exp.Table)
            self.parse_one("bad", error_level=ErrorLevel.IGNORE)
            self.validate_identity("bad", **options)
            parse_one = unsupported
            parse_one("bad")
            self.validate_transpile("SELECT 1", "SELECT 2", "trino")
        """)
        self.assertEqual(skipped["special parser options"], 4)
        self.assertEqual(
            rows,
            [
                ("postgres", "SELECT 1", "sqlglot-expanded"),
                ("trino", "SELECT 2", "sqlglot-write"),
            ],
        )

    def test_dynamic_and_nested_loops_are_bounded(self):
        rows, skipped = extract(
            """
            for value in unknown():
                self.parse_one(value)
            for a in ["a", "b", "c"]:
                for b in [1, 2, 3]:
                    self.parse_one(f"SELECT {a}{b}")
        """,
            budget=4,
        )
        self.assertEqual([row[1] for row in rows], ["SELECT a1", "SELECT a2"])
        self.assertEqual(skipped["dynamic loop"], 1)
        self.assertGreater(skipped["loop expansion limit"], 0)

    def test_rejections_must_be_confirmed_in_both_contexts(self):
        rows, _ = extract("""
            with self.assertRaisesRegex(ParseError, "incomplete"):
                self.parse_one("x +")
                parse_one("EXECUTE", read="trino")
                parse_one("REFRESH MATERIALIZED VIEW mv WITH", dialect="starrocks")
            with self.assertRaises(TokenError):
                self.parse_one("SELECT 1")
            self.parse_one("SELECT 2")
        """)
        data, skipped = cases(*((d, s, "src", origin) for d, s, origin in rows))
        self.assertEqual(
            [(r["kind"], r["sql"]) for r in data],
            [
                ("invalid", "SELECT x +"),
                ("invalid", "EXECUTE"),
                ("invalid", "REFRESH MATERIALIZED VIEW mv WITH"),
                ("statement", "SELECT 2"),
            ],
        )
        self.assertEqual(skipped["unconfirmed negative"], 1)
        for outcomes in [[False], [True, False]]:
            with patch.dict(
                runner["glot_cases"].__globals__, rejects=unittest.mock.Mock(side_effect=outcomes)
            ):
                self.assertFalse(cases(("", "value", "src", "sqlglot-reject"))[0])

    def test_sqlglot_acceptance_aliases_and_ordered_tables(self):
        with self.assertLogs("sqlglot", level="WARNING"):
            data, skipped = cases(
                ("tsql", "COUNT(1)", "s:1", "sqlglot"),
                ("tsql", "SELECT COUNT(1)", "s:2", "sqlglot-write"),
                ("spark", "SELECT * FROM db.a x JOIN db.a y ON x.k=y.k", "s:3", "sqlglot"),
                ("", "VACUUM x", "s:4", "sqlglot"),
                ("dax", "bad", "s:5", "sqlglot"),
            )
        self.assertEqual([c["dialect"] for c in data], ["mssql", "sparksql"])
        self.assertEqual((data[0]["kind"], data[0]["sql"]), ("expression", "SELECT COUNT(1)"))
        self.assertEqual(data[1]["expected_tables"], ["db.a", "db.a"])
        self.assertEqual(skipped["duplicate SQLGlot input"], 1)
        self.assertEqual(skipped["empty or command fallback"], 1)
        self.assertEqual(skipped["unmapped dax"], 1)
        for sql in [
            'SELECT * FROM "t"',
            "SELECT 1 FROM (SELECT * FROM t) x",
            "WITH a AS (SELECT 1) SELECT * FROM a",
        ]:
            self.assertIsNone(runner["simple_tables"](sqlglot.parse_one(sql)))


class CompletionReaderTests(unittest.TestCase):
    def test_call_edits_include_scoped_names_and_reject_duplicate_parentheses(self):
        measure = runpy.run_path(
            str(Path(__file__).resolve().parents[1] / "blood" / "hints" / "measure.py")
        )
        sql = "SELECT '東京', abs(x), foo(x), bar(x), baz(x)"

        def complete(binary, dialect, text, cursor):
            self.assertEqual((dialect, text), ("trino", sql))
            start = cursor - 3
            name = text.encode()[start:cursor].decode().upper()
            if name == "BAZ":
                return {"shouldShow": False, "token": None, "items": []}
            return {
                "shouldShow": True,
                "token": {"span": {"start": start, "end": cursor}},
                "items": [
                    {
                        "kind": "function",
                        "label": name,
                        "insertText": "BAR(" if name == "BAR" else name,
                    }
                ],
            }

        check = measure["measure_calls"]
        with tempfile.TemporaryDirectory() as tmp, patch.dict(
            check.__globals__, complete=complete, suggestions=lambda *_: {"ABS"}
        ), redirect_stdout(StringIO()) as output:
            path = Path(tmp, "cases.jsonl")
            case = {"sql": sql, "dialect": "trino", "kind": "statement", "src": "test"}
            path.write_text(json.dumps(case))
            check(Path("engine"), path)
        self.assertIn("Call edits with a catalog entry: 1/1", output.getvalue())
        self.assertIn("Call edits outside the catalog: 1/3", output.getvalue())
        self.assertIn("All observed call edits: 2/4", output.getvalue())
        self.assertNotIn("Unlisted trino FOO", output.getvalue())

    def test_call_spelling_and_byte_offsets_survive_normalization(self):
        measure = runpy.run_path(
            str(Path(__file__).resolve().parents[1] / "blood" / "hints" / "measure.py")
        )
        sql = "SELECT '東京', ifnull(my_udf (x), 1), ns.other(x), a + b, 'sum(2)'"
        self.assertEqual(
            list(measure["call_positions"](sql, "mysql")),
            [
                (len("SELECT '東京', ".encode()), "IFNULL"),
                (len("SELECT '東京', ifnull(".encode()), "MY_UDF"),
            ],
        )

    def test_openquery_server_is_not_a_destination_column(self):
        measure = runpy.run_path(
            str(Path(__file__).resolve().parents[1] / "blood" / "hints" / "measure.py")
        )

        def edit(sql, dialect):
            tree = sqlglot.parse_one(sql, read="tsql")
            return [
                (node.name, suppress)
                for _, node, suppress in measure["write_positions"](tree, dialect)
                if isinstance(node, sqlglot.exp.Identifier)
            ]

        for dialect in ("mssql", "fabric"):
            for literal in ("'SELECT c FROM t'", "N'SELECT c FROM t'"):
                sql = f"INSERT OPENQUERY (linked, {literal}) VALUES (1)"
                self.assertEqual(
                    edit(sql, dialect), [("OPENQUERY", False), ("linked", True)]
                )
            for name in ("dbo.openquery", "[openquery]", "openquery"):
                sql = f"INSERT {name} (linked, other) VALUES (1, 2)"
                self.assertEqual(
                    edit(sql, dialect),
                    [("openquery", False), ("linked", False), ("other", False)],
                )


class EngineTests(unittest.TestCase):
    row: ClassVar[dict] = {
        "origin": "control",
        "dialect": "ansi",
        "sql": "SELECT (",
        "src": "test",
        "kind": "invalid",
    }

    def test_only_parse_errors_reject_a_control(self):
        for payload, status in [
            ({"tables": [], "error": "Parse error: EOF"}, "rejected"),
            ({"tables": []}, "false_accept"),
            ({"tables": [], "error": "Invalid request format: unknown variant"}, "unsupported"),
            ({"tables": [], "error": "Invalid request format: missing field"}, "engine_error"),
            ({"tables": [], "error": ""}, "engine_error"),
            ({"tables": [], "error": "source limit exceeded"}, "engine_error"),
            ({"tables": [1]}, "engine_error"),
            ([], "engine_error"),
            ({}, "engine_error"),
        ]:
            with patch(
                "subprocess.run",
                return_value=subprocess.CompletedProcess([], 0, json.dumps(payload).encode()),
            ):
                self.assertEqual(runner["probe"](Path("engine"), self.row)["status"], status)
        for failure in [
            OSError("missing"),
            subprocess.TimeoutExpired([], 12),
            subprocess.CalledProcessError(1, []),
        ]:
            with patch("subprocess.run", side_effect=failure):
                self.assertEqual(
                    runner["probe"](Path("engine"), self.row)["status"], "engine_error"
                )

    @patch("builtins.print")
    def test_regressions_and_provenance(self, _output):
        accepted = dict(
            self.row,
            kind="statement",
            sql="SELECT 1",
            status="parsed",
            expected_tables=[],
            tables=[],
        )
        rejected = dict(self.row, status="rejected")
        previous = [accepted, rejected]
        current = [dict(accepted, tables=["extra"]), dict(rejected, status="false_accept")]
        self.assertEqual(runner["compare"](current, previous), 2)
        self.assertTrue(all(r["regression"] for r in current))
        self.assertEqual(runner["summary"](current)["tables_correct"], 0)
        for changed in [
            [],
            [dict(accepted, src="new"), rejected],
            [dict(accepted, expected_tables=None), rejected],
        ]:
            with self.assertRaises(ValueError):
                runner["compare"](changed, previous)


if __name__ == "__main__":
    unittest.main()
