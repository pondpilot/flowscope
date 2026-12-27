"""Compare analysis and standalone lint ranges with SQLFluff's source locations."""

import json
import re
import subprocess
from collections import Counter

from sqlfluff_config import extract_rule_configs, template_config


def source_offsets(sql, encoding, *, normalize_newlines=True):
    """Map scalar positions to original offsets, optionally collapsing CRLF like SQLFluff."""
    if encoding not in ("utf8", "utf16"):
        raise ValueError(f"Unsupported offset encoding {encoding!r}")
    offsets = [0]
    size = 0
    for i, char in enumerate(sql):
        size += len(char.encode()) if encoding == "utf8" else len(char.encode("utf-16-le")) // 2
        if not normalize_newlines or char != "\r" or sql[i + 1 : i + 2] != "\n":
            offsets.append(size)
    return offsets


def analyze(binary, case, encoding, *, standalone=False):
    sql = case["sql"]
    boundaries = set(source_offsets(sql, encoding, normalize_newlines=False))
    lint = {
        "enabled": True,
        "enabledRules": case["rule"].split(","),
        "ruleConfigs": extract_rule_configs(case["cfg"]),
    }
    request = {
        "sql": sql,
        "dialect": "mssql" if case["dialect"] == "tsql" else case["dialect"],
        "encoding": encoding,
        "options": {"lint": lint},
    }
    if not standalone and not sql.strip():
        # An empty file is valid. An empty inline request means no input.
        request.update(sql="", files=[{"name": "case.sql", "content": sql}])
    template = template_config(case["cfg"], sql)
    if template:
        request["templateConfig"] = template
    run = subprocess.run(
        [binary] if standalone else [binary, "analyze"],
        input=json.dumps(request).encode(),
        capture_output=True,
        check=True,
        timeout=30,
    )
    issues = json.loads(run.stdout)["issues"]
    if not isinstance(issues, list):
        raise TypeError("Expected analysis issues")
    findings = Counter()
    errors = []
    for issue in issues:
        if (
            not isinstance(issue, dict)
            or issue.get("severity") not in ("error", "warning", "info")
            or not isinstance(issue.get("message"), str)
        ):
            raise ValueError(f"Invalid analysis diagnostic {issue!r}")
        match = re.fullmatch(r"LINT_([A-Z]{2})_0(\d\d)", issue["code"])
        if match:
            # Missing highlights are legal, but never equal an explicit source range.
            span = issue.get("span")
            start = end = None
            if span is not None:
                start, end = span["start"], span["end"]
                if (
                    type(start) is not int
                    or type(end) is not int
                    or start > end
                    or start not in boundaries
                    or end not in boundaries
                ):
                    raise ValueError(f"Invalid {encoding} highlight {span!r}")
            findings[(match[1] + match[2], start, end, issue["message"])] += 1
        elif issue["code"].startswith("LINT_"):
            raise ValueError(f"Invalid lint code {issue['code']!r}")
        elif issue["severity"] == "error":
            errors.append(issue["code"])
    return findings, errors


def compare_ranges(binary, case, encoding, *, standalone=False):
    offsets = source_offsets(case["sql"], encoding)
    expected = Counter()
    for issue in case["issues"]:
        start, end = issue["start_file_pos"], issue["end_file_pos"]
        if type(start) is not int or type(end) is not int or not 0 <= start <= end < len(offsets):
            raise ValueError(f"Invalid SQLFluff range {start!r}..{end!r}")
        expected[(issue["code"], offsets[start], offsets[end], issue["description"])] += 1
    try:
        actual, errors = analyze(binary, case, encoding, standalone=standalone)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError) as exc:
        return {"status": "engine_error", "error": str(exc), "exact": False}
    return {
        "status": ("lint_error" if standalone else "analysis_error") if errors else "ok",
        "errors": errors,
        "exact": not errors and expected == actual,
        "expected": expected.total(),
        "actual": actual.total(),
        "matched": (expected & actual).total(),
        "missing": list((expected - actual).elements()),
        "extra": list((actual - expected).elements()),
    }
