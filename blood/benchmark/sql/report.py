"""Compare SQL benchmark reports and reproduce the README from a saved run."""

import argparse
import json
from pathlib import Path
from statistics import median

HERE = Path(__file__).resolve().parent
TASKS = [
    ("parse", "Parse", "sqlglotc", "SQLGlot C"),
    ("lineage", "Column lineage", "sqlglotc", "SQLGlot C"),
    ("lint", "Lint", "sqlfluffrs", "SQLFluff Rust"),
    ("fix", "Auto-fix", "sqlfluffrs", "SQLFluff Rust"),
]
ENGINES = ["flowscope", "sqlglot", "sqlglotc", "sqlfluff", "sqlfluffrs"]


def load(path):
    data = json.loads(path.read_text())
    if (
        not isinstance(data, dict)
        or data.get("format") != 1
        or not isinstance(data.get("workload"), dict)
        or not data["workload"].get("sha256")
    ):
        raise ValueError(f"{path}: unknown report format or missing workload")
    samples = data.get("samples_ns")
    rounds = data.get("rounds")
    if (
        not isinstance(samples, dict)
        or not samples
        or type(rounds) is not int
        or rounds < 1
    ):
        raise ValueError(f"{path}: empty samples or invalid round count")
    for name, times in samples.items():
        if (
            not isinstance(times, list)
            or len(times) != rounds
            or any(type(t) is not int or t <= 0 for t in times)
        ):
            raise ValueError(f"{path}: invalid samples for {name}")
    return data


def medians(data):
    return {name: median(times) / 1e6 for name, times in data["samples_ns"].items()}


def compare(old, new):
    if old["workload"] != new["workload"]:
        raise ValueError(
            "Different inputs or workload settings. Rerun both builds on the same workload."
        )
    before, after = medians(old), medians(new)
    common = before.keys() & after.keys()
    if not common:
        raise ValueError("No benchmarks in common")
    rows = []
    for section in ("host", "versions", "checks"):
        a, b = old[section], new[section]
        changes = sorted(k for k in a.keys() & b.keys() if a[k] != b[k])
        if changes:
            rows.append(f"Warning: {section} changed ({', '.join(changes)})")
    if old["dirty"] or new["dirty"]:
        rows.append("Warning: a run includes uncommitted changes")
    for group, names in (
        ("Only before", before.keys() - common),
        ("Only after", after.keys() - common),
    ):
        if names:
            rows.append(f"{group}: {', '.join(sorted(names))}")
    rows.append(
        f"Median elapsed (ms)          {old['revision'][:8]:>11} {new['revision'][:8]:>11}     change"
    )
    for name in sorted(common):
        a, b = before[name], after[name]
        rows.append(f"{name:28} {a:11.2f} {b:11.2f} {b / a - 1:+10.1%}")
    rows.append("Negative change means less elapsed time.")
    return "\n".join(rows)


def duration(ms):
    return f"{ms / 1000:.2f} s" if ms >= 1000 else f"{ms:.2f} ms"


def chart(data, *, mobile=False):
    columns = 1 if mobile else 2
    w, h = (420, 814) if mobile else (840, 434)
    grid = (
        "M32 56H388 M32 242H388 M32 432H388 M32 622H388"
        if mobile
        else "M32 56H808 M420 78V408 M32 242H808"
    )
    caption = (
        "Shorter is faster" if mobile else "Median time per batch · shorter is faster"
    )
    times = medians(data)
    cells = []
    for i, (op, title, engine, label) in enumerate(TASKS):
        a, b = times[f"flowscope.{op}"], times[f"{engine}.{op}"]
        unit = (
            f"{data['workload']['views']} views"
            if op == "lineage"
            else f"{data['workload']['files']} files"
        )
        cells.append(f"""<g transform="translate({32 + 420 * (i % columns)} {76 + 190 * (i // columns)})">
  <text y="20" class="title">{title}</text>
  <text y="43" class="meta">{unit}</text>
  <text x="356" y="35" text-anchor="end" class="ratio">{b / a:.1f}×</text>""")
        for j, (name, value, fill) in enumerate(
            (("FlowScope", a, "url(#accent)"), (label, b, "var(--ref)"))
        ):
            width = 356 * value / max(a, b)
            cells.append(f"""  <g transform="translate(0 {69 + j * 48})">
    <text class="label">{name}</text>
    <text x="356" text-anchor="end" class="time">{duration(value)}</text>
    <rect y="10" width="356" height="10" rx="5" fill="var(--track)"/>
    <rect y="10" width="{width:.2f}" height="10" rx="5" fill="{fill}"/>
  </g>""")
        cells.append("</g>")
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="title desc">
<title id="title">FlowScope speedup versus SQLGlot C and SQLFluff with its Rust parser</title>
<desc id="desc">Median elapsed time per batch. Each pair has its own linear scale. Shorter is faster.</desc>
<style>
  :root {{ --bg:#f7f8fe; --ink:#181b39; --muted:#505877; --line:#dce0f1; --track:#e3e6f5; --ref:#8490b5; --highlight:#5444cc }}
  @media (prefers-color-scheme:dark) {{
    :root {{ --bg:#15182a; --ink:#f5f6ff; --muted:#b4bdd8; --line:#333952; --track:#313754; --ref:#7585ae; --highlight:#b6a5ff }}
  }}
  text {{ font: 16px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; fill:var(--ink); font-variant-numeric:tabular-nums }}
  .title {{ font-weight:700; font-size:23px; letter-spacing:-.55px }}
  .ratio {{ font-size:38px; font-weight:750; letter-spacing:-1.5px; fill:var(--highlight) }}
  .meta {{ fill:var(--muted); font-size:15px }}
  .label,.time {{ font-weight:600 }}
</style>
<defs>
  <linearGradient id="accent"><stop stop-color="#5764fb"/><stop offset="1" stop-color="#aa7afa"/></linearGradient>
</defs>
<rect width="{w}" height="{h}" rx="18" fill="var(--bg)"/>
<path d="{grid}" fill="none" stroke="var(--line)"/>
<g transform="translate(32 20)">
  <rect x="0" y="9" width="20" height="9" rx="4.5" fill="#6874ff"/>
  <rect x="8" y="0" width="17" height="9" rx="4.5" fill="#a78bfa"/>
  <circle cx="25" cy="11" r="3.5" fill="#f4a462"/>
</g>
<text x="70" y="35" class="label">FlowScope speedup</text>
<text x="{w - 32}" y="35" text-anchor="end" class="meta">{caption}</text>
{chr(10).join(cells)}
</svg>
"""


def markdown(data):
    times = medians(data)
    checks = data["checks"]
    versions = data["versions"]
    workload = data["workload"]
    host = data["host"]
    cpu = host["cpu"].partition(" w/ ")[0]
    storage = f" on {host['filesystem']}" if "filesystem" in host else ""
    alt = []
    rows = []
    for op, title, other, label in TASKS:
        speedup = times[f"{other}.{op}"] / times[f"flowscope.{op}"]
        alt.append(f"{title} {speedup:.1f}× faster than {label}.")
        values = [
            duration(times[key]) if (key := f"{engine}.{op}") in times else "—"
            for engine in ENGINES
        ]
        rows.append("| " + " | ".join([title, *values]) + " |")
    return f"""<picture>
  <source media="(max-width: 600px)" srcset="blood/benchmark/sql/performance-mobile.svg">
  <img src="blood/benchmark/sql/performance.svg" width="840" alt="FlowScope speedups. {" ".join(alt)} Full timings below.">
</picture>

These are medians from **{data["rounds"]} in-memory runs** on {workload["files"]} PostgreSQL files ({checks["statements"]} statements).
Parse and lineage compare native FlowScope with SQLGlot {versions["sqlglot"]} using its C extension.
Lint and auto-fix compare it with SQLFluff {versions["sqlfluff"]} using its Rust parser.
Each pair has its own time scale.

FlowScope and SQLFluff matched on all {checks["findings"]} findings and produced byte-identical fixes across {workload["files"]} files.
Analyzing the {workload["views"]} Marketplace views individually, FlowScope and SQLGlot agreed on the source columns
for **{checks["matching_sources"] / checks["outputs"]:.2%}** of outputs ({checks["matching_sources"]:,}/{checks["outputs"]:,}).
They handle window partition and ordering keys differently.

<details>
<summary>All timings, including the standard Python packages</summary>

| Task | FlowScope | SQLGlot | SQLGlot C | SQLFluff | SQLFluff Rust |
| --- | ---: | ---: | ---: | ---: | ---: |
{chr(10).join(rows)}

The benchmark ran on {host["os"]} ({cpu}, CPython {versions["python"]}) after one warmup per operation.
Library timings exclude startup, file I/O and verification. The parsers build different structures.

**Writing fixes to disk.** With {workload["jobs"]} jobs{storage}, the FlowScope CLI replaced {checks["changed"]} files and
reported {checks["remaining"]} remaining findings in **{duration(times["cli.fix"])}** by default and
**{duration(times["cli.fix-batch"])}** with [`--batch-directory-sync`](cli/README.md#lint-and-auto-fix).
Both modes sync every changed file. Batching delays directory syncs, so a failure
can leave more files replaced. These timings depend on storage and system load.

</details>"""


def update_chart():
    data = load(HERE / "baseline.json")
    readme = HERE.parents[2] / "README.md"
    start, end = "<!-- sql-benchmark:start -->", "<!-- sql-benchmark:end -->"
    prefix, body = readme.read_text().split(start)
    _, suffix = body.split(end)
    svg = chart(data)
    mobile = chart(data, mobile=True)
    content = f"{prefix}{start}\n{markdown(data)}\n{end}{suffix}"
    (HERE / "performance.svg").write_text(svg)
    (HERE / "performance-mobile.svg").write_text(mobile)
    readme.write_text(content)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    diff = commands.add_parser("compare")
    diff.add_argument("old", type=Path)
    diff.add_argument("new", type=Path)
    commands.add_parser("chart")
    args = parser.parse_args()
    try:
        if args.action == "chart":
            update_chart()
        else:
            print(compare(load(args.old), load(args.new)))
    except (ValueError, OSError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
