# /// script
# requires-python = ">=3.10"
# dependencies = ["sqlglot==30.41.0"]
# ///
"""Compare completions with SQLGlot parser additions and upstream SQL fixtures.

Run `just build-blood`, then `uv run --script blood/hints/measure.py`. The default
set is fixed so an older binary can be compared on the same dialects. Use
`--extended` for additional dialects with corresponding SQLGlot parsers.
Pass `--cases` the JSONL exported by scripts/dialect-parity.py to also check
catalog edits in SQLGlot and SQLFluff fixtures. Only direct identifiers whose
spans and owners can be recovered from the SQLGlot AST are eligible.
Add `--clauses` to replay top-level SELECT keywords in full and truncated SQL.
Use `--calls` to replay unqualified function calls at their original locations.

This measures discoverability, not SQL validity. The base parser includes
cross-dialect and internal names. Even the per-dialect differences include
aliases, inherited functions and optional extensions. A missing name can be
intentional. Keep this comparison independent of build and test requirements.
"""

import argparse
import json
import logging
import re
import subprocess
from collections import Counter
from pathlib import Path

from sqlglot import Dialect, exp, parse, tokenize
from sqlglot.errors import SqlglotError
from sqlglot.optimizer.scope import Scope, traverse_scope

DIALECTS = (
    "bigquery",
    "clickhouse",
    "databricks",
    "duckdb",
    "hive",
    "mssql",
    "mysql",
    "oracle",
    "postgres",
    "redshift",
    "snowflake",
    "sqlite",
)
EXTENDED = (
    "athena",
    "doris",
    "dremio",
    "drill",
    "druid",
    "dune",
    "exasol",
    "fabric",
    "materialize",
    "presto",
    "risingwave",
    "singlestore",
    "solr",
    "sparksql",
    "starrocks",
    "teradata",
    "trino",
)
ALIASES = {"mssql": "tsql", "sparksql": "spark"}
CLAUSES = {
    "WITH": "with_",
    "SELECT": "expressions",
    "TOP": "limit",
    "DISTINCT": "distinct",
    "FROM": "from_",
    "JOIN": "joins",
    "PREWHERE": "prewhere",
    "WHERE": "where",
    "GROUP BY": "group",
    "HAVING": "having",
    "QUALIFY": "qualify",
    "WINDOW": "windows",
    "ORDER BY": "order",
    "LIMIT": "limit",
    "FETCH": "limit",
    "OFFSET": "offset",
    "CONNECT BY": "connect",
    "CLUSTER BY": "cluster",
    "DISTRIBUTE BY": "distribute",
    "SORT BY": "sort",
}


def complete(binary: Path, dialect: str, sql: str, cursor: int, **options) -> dict:
    payload = {"sql": sql, "dialect": dialect, "cursorOffset": cursor, **options}
    response = json.loads(
        subprocess.check_output(
            [binary, "completion-items"],
            input=json.dumps(payload),
            text=True,
            timeout=10,
        )
    )
    if error := response.get("error"):
        raise RuntimeError(f"{dialect}: {error}")
    return response


def suggestions(binary: Path, dialect: str, sql: str) -> set[str]:
    response = complete(binary, dialect, sql, len(sql.encode()))
    return {
        item["label"].upper()
        for item in response["items"]
        if item["kind"] == "function"
    }


def write_positions(tree, dialect):
    """Yield the owning table, editable identifier and whether it must be suppressed."""
    if isinstance(tree, (exp.Insert, exp.Update, exp.Delete, exp.Merge)):
        target = tree.this
        if isinstance(target, exp.Schema):
            target = target.this
        if not isinstance(target, exp.Table):
            return
        # SQLGlot can parse the MySQL modifier as the target with a table alias.
        if (
            dialect in {"mysql", "mariadb"}
            and target.name.upper() == "LOW_PRIORITY"
            and target.alias
        ):
            target = exp.Table(this=target.args["alias"].this)
        # SQL Server UPDATE alias SET ... FROM schema.table AS alias.
        source = tree.args.get("from_")
        if (
            dialect in {"mssql", "fabric"}
            and source
            and isinstance(source.this, exp.Table)
            and source.this.alias == target.name
        ):
            target = source.this
        yield target, target.this, False
        actions = [tree]
        if isinstance(tree, exp.Merge):
            actions = [arm.args["then"] for arm in tree.args["whens"].expressions]
        for action in actions:
            if isinstance(action, exp.Insert) and isinstance(
                action.this, (exp.Schema, exp.Tuple)
            ):
                columns = action.this.expressions
                # SQLGlot represents INSERT OPENQUERY(server, 'sql') as
                # a table with two destination columns. Keep testing the
                # server's span, but require catalog edits to be suppressed.
                provider = (
                    dialect in {"mssql", "fabric"}
                    and isinstance(action.this, exp.Schema)
                    and target.name.upper() == "OPENQUERY"
                    and isinstance(target.this, exp.Identifier)
                    and not target.this.quoted
                    and not target.db
                    and not target.catalog
                    and len(columns) == 2
                    and isinstance(columns[0], exp.Identifier)
                    and (columns[1].is_string or isinstance(columns[1], exp.National))
                )
                for column in columns:
                    yield target, column, provider
            if isinstance(action, exp.Update) and isinstance(action.expressions, list):
                owners = {t.alias_or_name: t for t in target.find_all(exp.Table)}
                for pair in action.expressions:
                    if isinstance(pair, exp.EQ) and isinstance(pair.this, exp.Column):
                        yield owners.get(pair.this.table, target), pair.this, False
    elif (
        isinstance(tree, exp.Alter)
        and tree.kind == "TABLE"
        and isinstance(tree.this, exp.Table)
    ):
        yield tree.this, tree.this.this, False
        for action in tree.args["actions"]:
            if isinstance(action, (exp.RenameColumn, exp.AlterColumn)):
                yield tree.this, action.this, False
                if isinstance(action, exp.RenameColumn):
                    yield tree.this, action.args["to"], True
            elif isinstance(action, exp.Drop) and action.kind == "COLUMN":
                for column in action.args["tables"]:
                    yield tree.this, column, False
    elif isinstance(tree, exp.Create) and isinstance(tree.this, exp.Index):
        target = tree.this.args.get("table")
        if isinstance(target, exp.Table):
            yield target, target.this, False
            names = [
                term.this
                for term in tree.this.find_all(exp.Ordered)
                if isinstance(term.this, exp.Column)
            ]
            counts = Counter(column.name for column in names)
            for column in names:
                yield target, column, counts[column.name] > 1
    elif isinstance(tree, exp.TruncateTable) or (
        isinstance(tree, exp.Drop) and tree.kind == "TABLE"
    ):
        for target in tree.args.get("tables", tree.expressions):
            if isinstance(target, exp.Table):
                yield target, target.this, False


def positions(tree, dialect):
    """Resolve physical owners from SQLGlot. The engine must infer CTEs on its own."""
    for table, node, suppress in write_positions(tree, dialect):
        kind = "schemaTable" if node is table.this else "column"
        # SQLGlot models PostgreSQL MERGE ... INSERT DEFAULT VALUES as
        # an INSERT column tuple even though DEFAULT is a keyword here.
        if (
            isinstance(tree, exp.Merge)
            and isinstance(node, exp.Column)
            and not node.this.quoted
            and node.name.upper() == "DEFAULT"
        ):
            kind = "keyword"
        yield "write-" + kind, table, node, kind, suppress
    if not isinstance(tree, exp.Query):
        return
    for scope in traverse_scope(tree):
        if not isinstance(scope.expression, exp.Select):
            continue
        for table in scope.tables:
            if not isinstance(table.parent, (exp.From, exp.Join)):
                continue
            source = scope.sources.get(table.alias_or_name)
            if isinstance(source, Scope) and source.is_cte:
                declaration = source.expression.find_ancestor(exp.CTE)
                # ClickHouse WITH (expression) AS name binds a scalar,
                # even if the expression happens to be a subquery.
                scalar = declaration and declaration.args.get("scalar")
                yield (
                    "scalar-as-table" if scalar else "cte",
                    None,
                    table.this,
                    "table",
                    False,
                )
            elif isinstance(table.parent, exp.Join) and isinstance(source, exp.Table):
                yield "join", table, table.this, "schemaTable", False
        # SQLGlot retains the CTE definition in sources even after a FROM
        # alias hides it. Only the range variable is usable as a qualifier.
        bindings = {table.alias_or_name for table in scope.tables}
        renamed = {table.name for table in scope.tables if table.alias} - bindings
        for col in scope.columns:
            if col.find_ancestor(exp.Select) is not scope.expression:
                continue
            source = scope.sources.get(col.table) if col.table else None
            if col.db and isinstance(source, exp.Table):
                # SQLGlot indexes sources by short name. In db1.t JOIN db2.t
                # that lookup can return db1.t for both sides of the join.
                matches = [
                    table
                    for table in scope.tables
                    if not table.alias
                    and table.name == col.table
                    and table.db == col.db
                    and (not col.catalog or table.catalog == col.catalog)
                ]
                source = matches[0] if len(matches) == 1 else None
            if (
                isinstance(source, Scope)
                and source.is_cte
                and col.name in source.expression.named_selects
            ):
                hidden = col.table in renamed
                yield (
                    "hidden-cte" if hidden else "cte-column",
                    None,
                    col.this,
                    "column",
                    hidden,
                )
            elif isinstance(source, exp.Table) and col.find_ancestor(exp.Join):
                yield "join-column", source, col.this, "column", False
            elif col.find_ancestor(exp.Window):
                if not col.table and len(scope.sources) == 1:
                    source = next(iter(scope.sources.values()))
                if isinstance(source, exp.Table):
                    yield "window", source, col.this, "column", False


def measure_edits(binary: Path, cases: Path) -> None:
    """Check the top five, replacement span and inserted spelling on the full fixture."""
    logging.getLogger("sqlglot").setLevel(logging.ERROR)
    passed, totals, skipped = Counter(), Counter(), Counter()
    for line in cases.read_text().splitlines():
        case = json.loads(line)
        sql, dialect, origin = case["sql"], case["dialect"], case["origin"]
        if origin == "control" or not re.search(
            r"\b(INSERT|UPDATE|DELETE|MERGE|ALTER|DROP|TRUNCATE|INDEX|WITH|JOIN|OVER)\b",
            sql,
            re.IGNORECASE,
        ):
            continue
        # SQLFluff includes dialects without an equivalent SQLGlot parser.
        reader = ALIASES.get(dialect, dialect)
        try:
            trees = parse(sql, read=reader if reader in Dialect.classes else None)
        except (SqlglotError, ValueError, RecursionError):
            skipped["unparsed documents"] += 1
            continue
        seen = set()
        for tree in trees:
            for group, table, node, kind, suppress in positions(tree, dialect):
                column = None
                if isinstance(node, exp.Column):
                    if (
                        isinstance(tree, exp.Alter)
                        and dialect in {"sparksql", "databricks"}
                        and node.table
                    ):
                        # Iceberg column paths address a field of the
                        # enclosing STRUCT, not a second top-level column.
                        column = {
                            "name": node.table,
                            "dataType": f"STRUCT<{node.name}: INT>",
                        }
                    node = node.this
                if (
                    not isinstance(node, exp.Identifier)
                    or table
                    and any(
                        not isinstance(part, exp.Identifier) for part in table.parts
                    )
                ):
                    skipped["computed or dynamic positions"] += 1
                    continue
                name = node.name
                start = node.meta.get("start")
                if start is None or "end" not in node.meta:
                    skipped["missing literal spans"] += 1
                    continue
                # SQLGlot strips the temporary table prefix from the AST.
                if node.args.get("temporary") and start and sql[start - 1] == "#":
                    start -= 1
                    name = "#" + name
                # Never replace the middle of a quoted name or a newly declared
                # column. The span still needs to cover the complete source token.
                suppress |= node.quoted
                token = sql[start : node.meta["end"] + 1]
                if not node.quoted and token != name:
                    skipped["rewritten identifiers"] += 1
                    continue
                if start in seen:
                    continue
                seen.add(start)
                tables = [
                    {"name": "other_table", "columns": [{"name": "unrelated_column"}]}
                ]
                if table:
                    label = name if kind == "schemaTable" else table.name
                    if kind == "column" and table.this.args.get("temporary"):
                        label = "#" + label
                    entry = {
                        "name": label,
                        "columns": [column or {"name": name}]
                        if kind == "column"
                        else [],
                    }
                    if table.db:
                        entry["schema"] = table.db
                    if table.catalog:
                        entry["catalog"] = table.catalog
                    tables.append(entry)
                # SQLGlot offsets count characters, the native API uses UTF-8 bytes.
                offset = len(sql[:start].encode())
                cursor = offset + len(token[: max(1, len(token) // 2)].encode())
                result = complete(
                    binary, dialect, sql, cursor, schema={"tables": tables}
                )
                span = {"start": offset, "end": offset + len(token.encode())}
                valid = result.get("token", {}).get("span") == span
                if suppress:
                    valid &= not result["shouldShow"] and not result["items"]
                elif group == "scalar-as-table":
                    valid &= not any(
                        item["kind"] == kind and item["label"] == name
                        for item in result["items"]
                    )
                else:
                    if kind == "column":
                        valid &= not any(
                            item["label"] == "unrelated_column"
                            for item in result["items"]
                        )
                    if kind == "keyword":
                        name = name.upper()
                    valid &= result["shouldShow"] and any(
                        item["kind"] == kind
                        and item["insertText"]
                        in {name, f'"{name}"', f"`{name}`", f"[{name}]"}
                        for item in result["items"][:5]
                    )
                key = (
                    origin,
                    "suppress" if suppress and group != "hidden-cte" else group,
                )
                totals[key] += 1
                passed[key] += valid
                if not valid:
                    print(
                        f"Miss {case['src']} {dialect} {tree.key} {key[1]} {name!r} at byte {offset}"
                    )
    if not totals:
        raise ValueError("No edit positions found in the supplied JSONL corpus")
    for key in sorted(totals):
        print(f"{key[0]} {key[1]}: {passed[key]}/{totals[key]}")
    print(
        f"Edit positions: {sum(passed.values())}/{sum(totals.values())}. Exclusions: {dict(skipped)}"
    )


def call_positions(sql: str, reader: str | None):
    """Use source spellings, even when SQLGlot normalizes the function name."""
    seen = set()
    for tree in parse(sql, read=reader):
        if tree is None:
            continue
        for node in tree.find_all(exp.Func):
            start, end = node.meta.get("start"), node.meta.get("end")
            if start is None or end is None or start in seen:
                continue
            # SQLGlot also creates function nodes for operators and rewrites.
            name = sql[start : end + 1]
            if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name):
                continue
            if sql[:start].rstrip().endswith(".") or not sql[
                end + 1 :
            ].lstrip().startswith("("):
                continue
            seen.add(start)
            yield len(sql[:start].encode()), name.upper()


def measure_calls(binary: Path, cases: Path) -> None:
    """Test each call at its own position, including context-only suggestions."""
    catalog = {}
    missing, edits, scoped = Counter(), Counter(), Counter()
    observed = unparsed = 0
    for line in cases.read_text().splitlines():
        case = json.loads(line)
        sql, dialect = case["sql"], case["dialect"]
        if (
            case["kind"] in {"document", "invalid"}
            or dialect == "generic"
            or "(" not in sql
        ):
            continue
        reader = ALIASES.get(dialect, dialect)
        try:
            slots = list(
                call_positions(sql, reader if reader in Dialect.classes else None)
            )
        except (SqlglotError, ValueError, RecursionError):
            unparsed += 1
            continue
        for offset, name in slots:
            if dialect not in catalog:
                catalog[dialect] = suggestions(
                    binary, dialect, "SELECT "
                ) | suggestions(binary, dialect, "SELECT * FROM ")
            observed += 1
            # Leave up to three letters to replace. The original argument
            # list must survive, so inserting a second '(' is always a miss.
            cursor = offset + min(len(name), max(3, len(name) - 3))
            result = complete(binary, dialect, sql, cursor)
            span = {"start": offset, "end": offset + len(name)}
            valid = (result.get("token") or {}).get("span") == span
            valid &= result["shouldShow"] and any(
                item["kind"] == "function"
                and item["label"].upper() == name
                and item["insertText"] == item["label"]
                for item in result["items"][:5]
            )
            # Pattern navigation and storage engines have their own scopes.
            listed = name in catalog[dialect]
            counts = edits if listed else scoped
            counts[valid] += 1
            if valid:
                continue
            if listed:
                print(f"Miss {case['src']} {dialect} call {name} at byte {offset}")
            else:
                missing[dialect, name] += 1
    if not observed:
        raise ValueError(
            "No unqualified function calls found in the supplied JSONL corpus"
        )
    for (dialect, name), count in missing.most_common():
        print(f"Unlisted {dialect} {name}: {count}")
    print(f"Observed calls with a catalog entry: {sum(edits.values())}/{observed}")
    print(f"Call edits with a catalog entry: {edits[True]}/{sum(edits.values())}")
    print(f"Call edits outside the catalog: {scoped[True]}/{sum(scoped.values())}")
    print(f"All observed call edits: {edits[True] + scoped[True]}/{observed}")
    print(f"Unparsed call inputs: {unparsed}")


def clause_positions(sql: str, reader: str | None):
    """Take the first top-level spelling of each clause in a single SELECT."""
    trees = parse(sql, read=reader)
    if len(trees) != 1 or not isinstance(trees[0], exp.Select):
        return
    depth = 0
    seen = set()
    for token in tokenize(sql, read=reader):
        kind = token.token_type.name
        depth += (kind == "L_PAREN") - (kind == "R_PAREN")
        if depth or kind in {"VAR", "IDENTIFIER", "STRING"}:
            continue
        clause = token.text.upper()
        if clause in seen or trees[0].args.get(CLAUSES.get(clause)) is None:
            continue
        word = clause.partition(" ")[0]
        if sql[token.start : token.end + 1].upper().startswith(word):
            seen.add(clause)
            yield token.start, word


def measure_clauses(binary: Path, cases: Path) -> None:
    """Check both replacement of a keyword and completion of its first letters."""
    totals, passed = Counter(), Counter()
    unparsed = 0
    for line in cases.read_text().splitlines():
        case = json.loads(line)
        sql, dialect = case["sql"], case["dialect"]
        if case["kind"] in {"document", "invalid"} or not re.search(
            r"\bSELECT\b", sql, re.IGNORECASE
        ):
            continue
        reader = ALIASES.get(dialect, dialect)
        try:
            slots = list(
                clause_positions(sql, reader if reader in Dialect.classes else None)
            )
        except (SqlglotError, ValueError, RecursionError):
            unparsed += 1
            continue
        for start, word in slots:
            offset = len(sql[:start].encode())
            prefix = sql[: start + min(3, len(word))]
            cursor = len(prefix.encode())
            for mode, text, end in (
                ("full", sql, offset + len(word)),
                ("prefix", prefix, cursor),
            ):
                result = complete(binary, dialect, text, cursor)
                span = {"start": offset, "end": end}
                valid = result.get("token", {}).get("span") == span
                valid &= result["shouldShow"] and any(
                    item["kind"] == "keyword" and item["insertText"] == word
                    for item in result["items"][:5]
                )
                totals[mode] += 1
                passed[mode] += valid
                if not valid:
                    print(
                        f"Miss {case['src']} {dialect} {mode} {word} at byte {offset}"
                    )
    if not totals:
        raise ValueError(
            "No SELECT clause positions found in the supplied JSONL corpus"
        )
    for mode in totals:
        print(f"Clause positions ({mode}): {passed[mode]}/{totals[mode]}")
    print(f"Unparsed SELECT inputs: {unparsed}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--binary", type=Path, default=Path(__file__).resolve().parents[1] / "flowscope"
    )
    parser.add_argument("--extended", action="store_true")
    parser.add_argument(
        "--calls", action="store_true", help="Also replay unqualified function calls"
    )
    parser.add_argument(
        "--clauses", action="store_true", help="Also replay SELECT clause keywords"
    )
    parser.add_argument(
        "--cases", type=Path, help="JSONL from scripts/dialect-parity.py --export"
    )
    args = parser.parse_args()
    if args.clauses and not args.cases:
        parser.error("--clauses requires --cases")
    if args.calls and not args.cases:
        parser.error("--calls requires --cases")
    binary = args.binary.resolve(strict=True)
    base = Dialect.parser_class.FUNCTIONS.keys()
    postgres = Dialect.get_or_raise("postgres").parser_class.FUNCTIONS
    selected = from_only = qualified = total = 0
    for name in DIALECTS + (EXTENDED if args.extended else ()):
        dialect = Dialect.get_or_raise(ALIASES.get(name, name))
        names = {key.upper() for key in dialect.parser_class.FUNCTIONS.keys() - base}
        expressions = suggestions(binary, name, "SELECT ")
        tables = suggestions(binary, name, "SELECT * FROM ")
        found = len(names & expressions)
        extra = len((names & tables) - expressions)
        scoped = (
            suggestions(binary, name, "SELECT AI.") if name == "bigquery" else set()
        )
        qualified_only = len((names & scoped) - expressions - tables)
        missing = sorted(names - expressions - tables - scoped)
        detail = ", ".join(missing) or "-"
        if (
            missing
            and name != "postgres"
            and all(
                dialect.parser_class.FUNCTIONS[key] is postgres.get(key)
                for key in missing
            )
        ):
            detail += " (all inherited from PostgreSQL)"
        print(
            f"{name}: SELECT {found}/{len(names)}, FROM only {extra}, qualified only {qualified_only}, missing {detail}"
        )
        selected += found
        from_only += extra
        qualified += qualified_only
        total += len(names)
    print(
        f"SELECT {selected}/{total} ({selected / total:.2%}), including FROM and qualified calls {selected + from_only + qualified}/{total}"
    )
    if args.cases:
        measure_edits(binary, args.cases)
        if args.calls:
            measure_calls(binary, args.cases)
        if args.clauses:
            measure_clauses(binary, args.cases)


if __name__ == "__main__":
    main()
