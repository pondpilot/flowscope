"""Validate the single-file JSON output shared by the SQLFluff comparisons."""

import json
import re
import subprocess
from pathlib import Path


class UnsupportedDialect(ValueError):
    pass


def violations(result: subprocess.CompletedProcess) -> list[dict]:
    stderr = result.stderr.decode(errors="replace").strip()[:500]
    if result.returncode not in (0, 1):
        if result.returncode == 2 and re.fullmatch(
            r"(?:flowscope: error: )?Invalid SQL dialect '[^']+'", stderr
        ):
            raise UnsupportedDialect(stderr)
        raise ValueError(f"CLI exited {result.returncode}: {stderr}")
    try:
        reports = json.loads(result.stdout)
        if not isinstance(reports, list) or len(reports) != 1:
            raise ValueError
        issues = reports[0]["violations"]
        if not isinstance(issues, list) or not all(
            isinstance(v, dict)
            and isinstance(v.get("code"), str)
            and isinstance(v.get("message"), str)
            and all(type(v.get(k)) is int and v[k] > 0 for k in ("line", "column"))
            for v in issues
        ):
            raise ValueError
        # Unused noqa directives are informational in FlowScope.
        if any(v["code"] != "NOQA" for v in issues) != bool(result.returncode):
            raise ValueError
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError(
            f"Invalid CLI result (exit {result.returncode}): {stderr or result.stdout[:300]!r}"
        ) from exc
    return issues


def invoke(args: list[str], path: Path, source: str, mode: str | None = None) -> list[dict]:
    # The CLI appends a newline on stdout. Compare the file, preserving every
    # byte (including CRLF and whitespace inside quoted literals) in both modes.
    path.write_bytes(source.encode())
    flags = ["--fix"] if mode else []
    if mode == "unsafe":
        flags.append("--unsafe-fixes")
    result = subprocess.run(
        [*args, *flags, str(path)], capture_output=True, timeout=30, check=False
    )
    return violations(result)
