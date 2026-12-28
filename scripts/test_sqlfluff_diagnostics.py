# /// script
# requires-python = ">=3.11"
# dependencies = ["sqlfluff==4.6.1"]
# ///
"""Regression checks for SQLFluff reference generation and replay."""

import json
import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import sqlfluff
from sqlfluff.core import Linter
from sqlfluff_cli import UnsupportedDialect, violations
from sqlfluff_ranges import compare_ranges, source_offsets

diagnostics = runpy.run_path(str(Path(__file__).with_name("sqlfluff-diagnostics.py")))
exporter = runpy.run_path(str(Path(__file__).with_name("sqlfluff-statements.py")))
CASE = {
    "file": "alias.yml",
    "name": "name",
    "rule": "AL02",
    "dialect": "ansi",
    "cfg": {},
    "sql": "SELECT 1 a",
    "expect": True,
    "fix": "SELECT 1 AS a",
}


def finding(code="AL02", pos=10, message="Use AS"):
    return {"code": code, "line": 1, "column": pos, "message": message}


def response(*issues):
    data = json.dumps([{"violations": issues}]).encode()
    return subprocess.CompletedProcess([], int(any(i["code"] != "NOQA" for i in issues)), data, b"")


class ReferenceTests(unittest.TestCase):
    def test_original_lint_and_fix_are_independent(self):
        calls = []
        lint = Linter.lint_string

        def record(self, sql, **kwargs):
            calls.append((sql, kwargs["fix"]))
            return lint(self, sql, **kwargs)

        with patch.object(Linter, "lint_string", record):
            result = diagnostics["reference"](CASE)
        self.assertEqual(calls, [(CASE["sql"], False), (CASE["sql"], True)])
        self.assertEqual(result["issues"][0]["start_line_pos"], 10)
        with self.assertRaisesRegex(ValueError, "verdict"):
            diagnostics["reference"](dict(CASE, expect=False))
        with self.assertRaisesRegex(ValueError, "fixed file"):
            diagnostics["reference"](dict(CASE, fix="wrong"))

    def test_cache_requires_same_version_inputs_and_mode(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "ref.json"
            data = {
                "mode": "lint-only",
                "sqlfluff_version": sqlfluff.__version__,
                "cases": [dict(CASE, issues=[])],
            }
            path.write_text(json.dumps(data))
            self.assertEqual(diagnostics["references"]([CASE], path, 1), data["cases"])
            for other in [
                dict(data, mode="fix"),
                dict(data, sqlfluff_version="0"),
                dict(data, cases=[dict(CASE, cfg={"core": {"dialect": "tsql"}})]),
            ]:
                path.write_text(json.dumps(other))
                with self.assertRaisesRegex(ValueError, "cache"):
                    diagnostics["references"]([CASE], path, 1)

    def test_whole_document_and_split_references_retain_duplicates(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "test/fixtures/dialects/tsql/sample.sql"
            path.parent.mkdir(parents=True)
            source = "SELECT  1;\nSELECT  1;\n"
            path.write_bytes(source.encode())
            name, parts, doc = exporter["statements"](path, lint=True, fixes=True)
            self.assertEqual(name, "test/fixtures/dialects/tsql/sample.sql")
            self.assertEqual(
                [(p["sql"], p["src"]) for p in parts],
                [("SELECT  1", name + ":1"), ("SELECT  1", name + ":2")],
            )
            self.assertEqual(doc["dialect"], "mssql")
            self.assertEqual(doc["sql"], source)
            self.assertEqual(doc["fixed"], "SELECT 1;\nSELECT 1;\n")
            self.assertEqual([i[:3] for i in doc["issues"]], [("LT01", 1, 7), ("LT01", 2, 7)])
            self.assertEqual(path.read_bytes(), source.encode())

    def test_multiplicity_positions_and_descriptions(self):
        expected = [("AL02", 1, 10, "Use AS")] * 2
        for extra, flags in [
            ([], (False, False, False)),
            ([finding(pos=12)], (True, False, False)),
            ([finding(message="Other")], (True, True, False)),
            ([finding()], (True, True, True)),
        ]:
            row = dict(CASE, status="ok", issues=[finding(), *extra])
            report = diagnostics["compare_issues"](row, expected)
            self.assertEqual(tuple(report[k] for k in ("codes", "positions", "messages")), flags)
            counts = diagnostics["document_totals"]([report])["AL02"]
            self.assertEqual(counts["exact"], 1 + int(flags[2]))
            self.assertEqual(counts["located"], 1 + int(flags[1]))


class ReplayTests(unittest.TestCase):
    def test_invalid_cli_responses_and_nonfatal_noqa(self):
        notice = finding("NOQA")
        self.assertEqual(violations(response(notice)), [notice])
        self.assertFalse(diagnostics["engine_issue"](notice))
        self.assertTrue(diagnostics["engine_issue"](finding("NOQA_ERROR")))
        with self.assertRaises(UnsupportedDialect):
            violations(
                subprocess.CompletedProcess(
                    [], 2, b"", b"flowscope: error: Invalid SQL dialect 'x'"
                )
            )
        for result in [
            subprocess.CompletedProcess([], 0, response(finding()).stdout, b""),
            subprocess.CompletedProcess([], 1, response().stdout, b""),
            subprocess.CompletedProcess([], 0, b"[{},{}]", b""),
            subprocess.CompletedProcess([], 1, b"null", b"error"),
            response(finding(pos=True)),
            response(finding(pos=0)),
            response(finding(message=None)),
        ]:
            with self.assertRaises(ValueError):
                violations(result)

    def test_errors_never_match_an_empty_reference(self):
        for result, status in [
            (response(finding("PARSE_ERROR")), "parse_error"),
            (response(finding("TEMPLATE_ERROR")), "engine_error"),
            (subprocess.CompletedProcess([], 66, b"", b"oops"), "cli_error"),
            (
                subprocess.CompletedProcess([], 2, b"", b"Invalid SQL dialect 'x'"),
                "unsupported_dialect",
            ),
        ]:
            with patch("subprocess.run", return_value=result):
                row = diagnostics["document"](dict(CASE, issues=[]), Path("flowscope"), ("safe",))
            self.assertEqual(row["status"], status)
            self.assertFalse(row["codes"] or row["positions"] or row["messages"])
            self.assertNotIn("safe", row)

    def test_rewrites_restart_from_original_bytes_and_repeat(self):
        sql = "SELECT  1\r\n"
        fixed = "SELECT 1\r\n"
        calls = []

        def edit(args, **kwargs):
            if "--fix" not in args:
                self.assertEqual(kwargs["input"], sql.encode())
                return response()
            path = Path(args[-1])
            original = path.read_bytes().decode()
            calls.append(original)
            if "--unsafe-fixes" in args and original == fixed:
                path.write_bytes(b"SELECT 1\n")
            else:
                path.write_bytes(fixed.encode())
            return response()

        with patch("subprocess.run", edit):
            row = diagnostics["document"](
                dict(CASE, sql=sql, fixed=fixed, issues=[]), Path("flowscope"), ("safe", "unsafe")
            )
        self.assertEqual(calls, [sql, fixed, sql, fixed])
        self.assertTrue(row["safe"]["stable"] and row["safe"]["exact"])
        self.assertTrue(row["unsafe"]["exact"])
        self.assertFalse(row["unsafe"]["stable"])
        with patch(
            "subprocess.run", side_effect=[response(), response(finding("PARSE_ERROR")), response()]
        ):
            row = diagnostics["document"](
                dict(CASE, sql=sql, fixed=sql, issues=[]), Path("flowscope"), ("safe",)
            )
        self.assertFalse(row["safe"]["exact"])
        self.assertEqual(diagnostics["rewrite_totals"]([row], "safe")["engine_errors"], 1)

    def test_ranges_normalize_only_the_reference_newlines(self):
        sql = "🐟\r\né"
        case = dict(
            CASE,
            sql=sql,
            issues=[
                {"code": "AL02", "description": "Use AS", "start_file_pos": 2, "end_file_pos": 3}
            ],
        )
        for encoding, offsets in [("utf8", [0, 4, 6, 8]), ("utf16", [0, 2, 4, 5])]:
            self.assertEqual(source_offsets(sql, encoding), offsets)
            issue = {
                "code": "LINT_AL_002",
                "severity": "warning",
                "message": "Use AS",
                "span": {"start": offsets[2], "end": offsets[3]},
            }
            for delta in [0, -1]:
                issue["span"]["end"] = offsets[3] + delta
                result = subprocess.CompletedProcess(
                    [], 0, json.dumps({"issues": [issue]}).encode(), b""
                )
                with patch("subprocess.run", return_value=result) as call:
                    checked = compare_ranges(Path("engine"), case, encoding)
                self.assertEqual(checked["exact"], delta == 0)
                self.assertEqual(json.loads(call.call_args.kwargs["input"])["sql"], sql)
        with patch("subprocess.run", return_value=subprocess.CompletedProcess([], 0, b"{}", b"")):
            self.assertEqual(compare_ranges(Path("engine"), case, "utf8")["status"], "engine_error")

    def test_standalone_ranges_keep_empty_input_and_parse_errors_separate(self):
        case = dict(CASE, sql="\r\n", issues=[])
        issue = {"code": "PARSE_ERROR", "severity": "error", "message": "Unexpected token"}
        result = subprocess.CompletedProcess([], 0, json.dumps({"issues": [issue]}).encode(), b"")
        with patch("subprocess.run", return_value=result) as call:
            for standalone, status in [(True, "lint_error"), (False, "analysis_error")]:
                checked = compare_ranges(Path("engine"), case, "utf16", standalone=standalone)
                self.assertFalse(checked["exact"])
                self.assertEqual(checked["status"], status)
                self.assertEqual(checked["errors"], ["PARSE_ERROR"])
                request = json.loads(call.call_args.kwargs["input"])
                self.assertEqual(request["encoding"], "utf16")
                if standalone:
                    self.assertEqual(call.call_args.args[0], [Path("engine")])
                    self.assertEqual(request["sql"], case["sql"])
                    self.assertNotIn("files", request)
                else:
                    self.assertEqual(call.call_args.args[0], [Path("engine"), "analyze"])
                    self.assertEqual(request["files"][0]["content"], case["sql"])

    def test_malformed_highlights_cannot_match(self):
        case = dict(CASE, sql="🐟\r\n", issues=[])
        with self.assertRaisesRegex(ValueError, "encoding"):
            source_offsets(case["sql"], "invalid")
        for encoding in ("utf8", "utf16"):
            for span in [
                None,
                {},
                False,
                [],
                {"start": 0, "end": 1},
                {"start": -1, "end": 2},
                {"start": 0, "end": 13},
                {"start": True, "end": 2},
                {"start": 4, "end": 0},
            ]:
                issue = {
                    "code": "LINT_AL_002",
                    "severity": "warning",
                    "message": "Use AS",
                    "span": span,
                }
                result = subprocess.CompletedProcess(
                    [], 0, json.dumps({"issues": [issue]}).encode(), b""
                )
                with patch("subprocess.run", return_value=result):
                    report = compare_ranges(Path("engine"), case, encoding)
                self.assertFalse(report["exact"])
                self.assertEqual(report["status"], "ok" if span is None else "engine_error")
            reference = {"start_file_pos": -1, "end_file_pos": 1}
            with self.assertRaisesRegex(ValueError, "SQLFluff range"):
                compare_ranges(Path("engine"), dict(case, issues=[reference]), encoding)


if __name__ == "__main__":
    unittest.main()
