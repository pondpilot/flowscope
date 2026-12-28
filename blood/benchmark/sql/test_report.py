"""Small checks for the benchmark tooling, independent of the SQL libraries."""

import json
import tempfile
import unittest
from pathlib import Path
from xml.etree import ElementTree

from report import HERE, TASKS, chart, compare, load, markdown, medians
from run import diagnostics


def run_data():
    return {
        "format": 1,
        "revision": "0123456789",
        "dirty": False,
        "host": {"cpu": "a"},
        "versions": {},
        "checks": {"output_sha256": "output"},
        "workload": {"sha256": "input", "files": 108, "views": 98},
        "rounds": 3,
        "samples_ns": {"flowscope.parse": [1_000_000, 5_000_000, 2_000_000]},
    }


class Reports(unittest.TestCase):
    def test_compare_medians_and_partial_run(self):
        old, new = run_data(), run_data()
        old["samples_ns"]["sqlglot.parse"] = [10, 11, 12]
        new["samples_ns"]["flowscope.parse"] = [1_500_000, 1, 5_000_000]
        new["host"]["cpu"] = "b"
        new["checks"]["output_sha256"] = "other"
        self.assertEqual(medians(new)["flowscope.parse"], 1.5)
        diff = compare(old, new)
        self.assertIn("-25.0%", diff)
        self.assertIn("Only before: sqlglot.parse", diff)
        self.assertIn("host changed (cpu)", diff)
        self.assertIn("checks changed (output_sha256)", diff)

    def test_reject_different_inputs_or_jobs(self):
        for key in ("sha256", "jobs"):
            old, new = run_data(), run_data()
            new["workload"][key] = "different"
            with self.assertRaisesRegex(ValueError, "Different inputs"):
                compare(old, new)

    def test_reject_invalid_samples(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "run.json"
            data = run_data()
            for times in ([], [1], [1, 2, 0], [1, -2, 3], [1, 2, True], [1, 2, "3"]):
                data["samples_ns"]["flowscope.parse"] = times
                path.write_text(json.dumps(data))
                with self.assertRaisesRegex(ValueError, "invalid samples"):
                    load(path)

    def test_chart_scales_each_pair_and_labels_medians(self):
        data = run_data()
        for op, _, other, _ in TASKS:
            data["samples_ns"][f"flowscope.{op}"] = [1_000_000] * 3
            data["samples_ns"][f"{other}.{op}"] = [10_000_000] * 3
        for mobile in (False, True):
            svg = chart(data, mobile=mobile)
            ElementTree.fromstring(svg)
            self.assertEqual(svg.count("10.0×"), 4)
            self.assertEqual(svg.count(">1.00 ms<"), 4)
            self.assertEqual(svg.count('width="35.60"'), 4)

    def test_recorded_charts_and_timing_table_match_samples(self):
        data = load(HERE / "baseline.json")
        for mobile, name in [
            (False, "performance.svg"),
            (True, "performance-mobile.svg"),
        ]:
            self.assertEqual((HERE / name).read_text(), chart(data, mobile=mobile))
        intro = (HERE.parents[2] / "README.md").read_text()
        self.assertIn(markdown(data), intro)

    def test_columns_are_unicode_positions_and_findings_keep_duplicates(self):
        issue = {"code": "LINT_AL_001", "message": "alias", "span": {"start": 7}}
        self.assertEqual(
            diagnostics("x\n🎯 a", [issue, issue]), [["AL01", 2, 3, "alias"]] * 2
        )


if __name__ == "__main__":
    unittest.main()
