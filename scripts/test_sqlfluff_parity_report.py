# /// script
# requires-python = ">=3.11"
# dependencies = ["PyYAML==6.0.5"]
# ///
"""Focused checks for the SQLFluff fixture runner. Run with uv run."""

import json
import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml

runner = runpy.run_path(str(Path(__file__).with_name("sqlfluff-parity-report.py")))


def case(**overrides):
    row = {
        "rule": "AL02",
        "dialect": "ansi",
        "cfg": {},
        "sql": "SELECT 1 a",
        "expect": True,
        "fix": "SELECT 1 AS a",
    }
    return dict(row, **overrides)


def response(*codes):
    issues = [{"code": code, "line": 1, "column": 10, "message": "Test finding"} for code in codes]
    data = json.dumps([{"violations": issues}]).encode()
    return subprocess.CompletedProcess([], int(bool(issues)), data, b"")


def evaluate(row):
    return runner["evaluate"](row, Path("flowscope"), {"AL02", "LT01", "LT12"})


class ParityTests(unittest.TestCase):
    def test_file_configs_combination_and_empty_inputs(self):
        data = {
            "rule": "AL02, LT01",
            "configs": {"core": {"dialect": "tsql"}},
            "empty": {"pass_str": ""},
            "custom": {"fail_str": " \t", "configs": {"rules": {"indent_unit": "tab"}}},
        }
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            (path / "combined.yml").write_text(yaml.safe_dump(data))
            cases = runner["load_cases"](path)
        self.assertEqual(len(cases), 2)
        empty = next(c for c in cases if c["name"] == "empty")
        custom = next(c for c in cases if c["name"] == "custom")
        self.assertEqual((empty["sql"], empty["dialect"]), ("", "tsql"))
        self.assertEqual((custom["sql"], custom["dialect"]), (" \t", "ansi"))
        self.assertEqual(runner["select"](cases, "rule", "lt01"), cases)
        args = runner["command"](Path("flowscope"), empty, {"AL02", "LT01", "LT12"})
        self.assertEqual(args[args.index("--exclude-rules") + 1], "LT12")
        self.assertEqual(args[args.index("--dialect") + 1], "mssql")

    def test_config_sections_are_preserved_and_typed(self):
        cfg = {
            "core": {"max_line_length": 42},
            "rules": {"allow_scalar": False, "layout.long_lines": {"ignore_comment_lines": True}},
            "layout": {"type": {"comma": {"line_position": "leading"}}},
            "templater": {"jinja": {"context": {"name": "true", "flag": True}}},
        }
        mapped = runner["extract_rule_configs"](cfg)
        self.assertEqual(
            mapped["layout.long_lines"], {"ignore_comment_lines": True, "max_line_length": 42}
        )
        self.assertNotIn("max_line_length", cfg["rules"]["layout.long_lines"])
        self.assertFalse(mapped["aliasing.expression"]["allow_scalar"])
        self.assertEqual(mapped["layout.commas"]["line_position"], "leading")
        self.assertEqual(mapped["layout"], cfg["layout"])
        args = runner["template_args"](cfg, "{{ name }}")
        self.assertIn('name="true"', args)
        self.assertIn("flag=true", args)
        self.assertIn("jinja", args)
        self.assertIn("dbt", runner["template_args"]({}, "{{ ref('customers') }}"))
        self.assertEqual(runner["template_args"]({}, "SELECT source(id) FROM t"), [])
        this = runner["template_args"]({}, "SELECT * FROM {{ this }}")
        self.assertIn("dbt", this)
        self.assertIn('model_name="this_model"', this)

    def test_configured_macros_reach_the_native_renderer(self):
        macro = "{% macro t() %}orders{% endmacro %}"
        cfg = {"templater": {"jinja": {"macros": {"table": macro}}}}
        row = case(cfg=cfg, sql="SELECT * FROM {{ t() }}")
        args = runner["command"](Path("flowscope"), row, {"AL02"})
        self.assertEqual(args[args.index("--template") + 1], "jinja")
        self.assertEqual(json.loads(args[args.index("--rule-configs") + 1]), cfg)
        cfg["templater"]["jinja"]["macros"]["table"] = False
        self.assertEqual(evaluate(row)["status"], "invalid_config")

    def test_parameter_modes_are_native_and_custom_patterns_are_explicit(self):
        for mode, settings, sql in [
            ("placeholder", {"param_style": "colon"}, "SELECT :id"),
            ("python", {"context": {"id": 2}}, "SELECT {id}"),
        ]:
            cfg = {"core": {"templater": mode}, "templater": {mode: settings}}
            args = runner["command"](Path("flowscope"), case(cfg=cfg, sql=sql), {"AL02"})
            self.assertNotIn("--template", args)
            self.assertEqual(json.loads(args[args.index("--rule-configs") + 1]), cfg)
        custom = {
            "core": {"templater": "placeholder"},
            "templater": {"placeholder": {"param_regex": "CUSTOM"}},
        }
        self.assertEqual(evaluate(case(cfg=custom))["status"], "unsupported_config")

    def test_exact_file_bytes_and_safe_and_unsafe_are_independent(self):
        source = "SELECT 'a  b' c\r\n"
        expected = "SELECT 'a  b' AS c\r\n"
        for wrong in [expected.replace("  ", " "), expected.rstrip(), expected.replace("\r", "")]:

            def execute(args, wrong=wrong, **kwargs):
                path = Path(args[-1])
                self.assertEqual(path.read_bytes(), source.encode())
                if "--fix" not in args:
                    return response("AL02")
                path.write_bytes((expected if "--unsafe-fixes" in args else wrong).encode())
                return response()

            with patch("subprocess.run", execute):
                row = evaluate(case(sql=source, fix=expected))
            summary = runner["summarize"]([row])
            self.assertEqual(summary["safe"]["exact"], 0)
            self.assertEqual(summary["unsafe"]["exact_and_post_match"], 1)

    def test_errors_never_count_as_clean_passes(self):
        row = case(expect=False, fix=None)
        for result, status in [
            (response("PARSE_ERROR"), "engine_error"),
            (
                subprocess.CompletedProcess([], 2, b"", b"Invalid SQL dialect 'fake'"),
                "unsupported_dialect",
            ),
            (subprocess.CompletedProcess([], 66, b"", b"bad config"), "cli_error"),
            (subprocess.CompletedProcess([], 1, b"[]", b""), "cli_error"),
            (subprocess.CompletedProcess([], 0, b"not json", b""), "cli_error"),
        ]:
            with patch("subprocess.run", return_value=result):
                evaluated = evaluate(row)
            self.assertEqual(evaluated["status"], status)
            self.assertEqual(runner["summarize"]([evaluated])["clean_match"], 0)
        with patch("subprocess.run", side_effect=subprocess.TimeoutExpired([], 30)):
            self.assertEqual(evaluate(row)["status"], "cli_error")
        self.assertEqual(
            evaluate(case(cfg={"rules": {"aliasing.column": False}}))["status"], "invalid_config"
        )
        templater = {"core": {"templater": "placeholder"}}
        self.assertEqual(evaluate(case(cfg=templater))["status"], "unsupported_config")

    def test_no_fix_expected_and_fix_errors_are_reported(self):
        with patch(
            "subprocess.run",
            side_effect=[response("LT01"), response(), subprocess.TimeoutExpired([], 30)],
        ):
            row = evaluate(case(rule="AL02,LT01", fix=None, line_numbers=[1]))
        summary = runner["summarize"]([row])
        self.assertEqual(summary["clean_match"], 1)
        self.assertEqual(summary["location_matches"], 1)
        self.assertEqual(summary["safe"]["unchanged"], 1)
        self.assertEqual(summary["unsafe"]["errors"], 1)
        self.assertEqual(summary["unsafe"]["unchanged"], 0)

    def test_engine_errors_after_a_fix_are_not_exact(self):
        with patch(
            "subprocess.run",
            side_effect=[response("AL02"), response("PARSE_ERROR"), response("AL02")],
        ):
            row = evaluate(case(fix=None))
        summary = runner["summarize"]([row])
        self.assertEqual(summary["safe"]["unchanged"], 0)
        self.assertEqual(summary["safe"]["engine_errors"], 1)
        self.assertEqual(summary["unsafe"]["unchanged"], 1)
        self.assertTrue(runner["comparison_failed"](summary, False))

    def test_strict_requires_complete_matching_results(self):
        failed = runner["comparison_failed"]
        with patch("subprocess.run", return_value=response("AL02")):
            row = evaluate(case(fix=None))
        summary = runner["summarize"]([row])
        self.assertFalse(failed(summary, True))
        for bad in [
            dict(row, status="skipped"),
            dict(row, det=False),
            dict(row, line_numbers=[2], lines_match=False),
            dict(row, safe_match=False),
            dict(row, fix="a", safe_post_match=False, unsafe_post_match=False),
        ]:
            summary = runner["summarize"]([bad])
            self.assertTrue(failed(summary, True))
            self.assertFalse(failed(summary, False))


if __name__ == "__main__":
    unittest.main()
