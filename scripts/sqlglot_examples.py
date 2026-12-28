"""Read additional SQLGlot examples without importing the upstream test suite.

Only resolve literal collections, tuple bindings and plain substitutions. A
dynamic value is unknown, never an instruction to execute upstream Python.
"""

import ast
from pathlib import Path

UNKNOWN = object()
LIMIT = 2048


def fixture_statements(path: Path):
    """Read SQLGlot fixture records, including the unterminated final record.

    The paired fixtures use a semicolon at the end of a line as the
    separator. This is the upstream test format, not a general SQL splitter.
    """
    dialect = ""
    lines = []
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line or line.startswith("--"):
            continue
        if not lines and line.startswith("#"):
            key, _, value = line[1:].partition(":")
            if key.strip() == "dialect":
                dialect = value.strip()
            continue
        if not lines:
            first = number
        lines.append(line)
        if line.rstrip().endswith(";"):
            yield first, dialect, "\n".join(lines).strip()[:-1].strip()
            lines.clear()
            dialect = ""
    if lines:
        yield first, dialect, "\n".join(lines).strip()


def optimizer_examples(root: Path):
    """Replay paired SQL, keeping type expectations out of the parser corpus."""
    fixtures = root / "tests/fixtures"
    for path in [fixtures / "pretty.sql", *sorted((fixtures / "optimizer").rglob("*.sql"))]:
        if not path.is_file():
            continue
        source = path.relative_to(root).as_posix()
        records = fixture_statements(path)
        for number, dialect, sql in records:
            if path.stem == "qualify_columns__invalid":
                # Invalid name resolution can still be syntactically valid SQL.
                yield dialect, sql, f"{source}:{number}", "sqlglot-resolution"
                continue
            paired = next(records, None)
            if paired is None:
                raise ValueError(f"Missing expected value in {source}:{number}")
            at = f"{source}:{number}"
            if path.stem == "annotate_functions":
                # Only this suite lists multiple dialects. Elsewhere a comma
                # introduces a setting such as postgres, version=14.
                for name in dialect.split(","):
                    yield name.strip(), f"SELECT {sql} FROM tbl", at, "sqlglot-function"
            elif path.stem == "annotate_types":
                yield dialect, sql, at, "sqlglot-type"
            else:
                origin = "sqlglot-pretty" if path.stem == "pretty" else "sqlglot-optimizer"
                yield dialect, sql, at, origin
                line, _, expected = paired
                yield dialect, expected, f"{source}:{line}", origin


def attribute(node):
    return node.attr if isinstance(node, ast.Attribute) else getattr(node, "id", None)


def is_self(node):
    return isinstance(node, ast.Name) and node.id == "self"


def literal(node, env):
    if isinstance(node, ast.Constant):
        return node.value
    if isinstance(node, ast.Name):
        return env.get(node.id, UNKNOWN)
    if (
        isinstance(node, ast.Compare)
        and len(node.ops) == 1
        and isinstance(node.ops[0], (ast.Eq, ast.NotEq))
    ):
        left = literal(node.left, env)
        right = literal(node.comparators[0], env)
        if isinstance(left, str) and isinstance(right, str):
            return (left == right) == isinstance(node.ops[0], ast.Eq)
    if isinstance(node, ast.Attribute) and is_self(node.value):
        return env.get("self." + node.attr, UNKNOWN)
    if isinstance(node, (ast.Tuple, ast.List)) and len(node.elts) <= LIMIT:
        return tuple(literal(item, env) for item in node.elts)
    if isinstance(node, ast.Dict) and len(node.keys) <= LIMIT:
        pairs = [(literal(k, env), literal(v, env)) for k, v in zip(node.keys, node.values)]
        if all(isinstance(k, str) for k, _ in pairs):
            return dict(pairs)
    if isinstance(node, ast.Call) and not node.keywords:
        if isinstance(node.func, ast.Attribute) and not node.args:
            value = literal(node.func.value, env)
            if isinstance(value, dict) and node.func.attr == "items":
                return tuple(value.items())
        if (
            isinstance(node.func, ast.Name)
            and node.func.id == "zip"
            and node.args
            and "zip" not in env
        ):
            seqs = [literal(arg, env) for arg in node.args]
            if all(isinstance(v, tuple) for v in seqs):
                return tuple(zip(*seqs))
    if isinstance(node, ast.JoinedStr):
        parts = []
        for child in node.values:
            if isinstance(child, ast.FormattedValue):
                if child.conversion != -1 or child.format_spec:
                    return UNKNOWN
                child = child.value
            value = literal(child, env)
            if not isinstance(value, (str, int, float)):
                return UNKNOWN
            parts.append(str(value))
        if sum(map(len, parts)) <= 100_000:
            return "".join(parts)
    return UNKNOWN


def bind(env, target, value):
    if isinstance(target, ast.Name):
        env[target.id] = value
    elif isinstance(target, ast.Attribute) and is_self(target.value):
        env["self." + target.attr] = value
    elif isinstance(target, ast.Subscript):
        # Update a private copy. Branches are analyzed with separate environments.
        mapping = literal(target.value, env)
        key = literal(target.slice, env)
        if isinstance(mapping, dict) and isinstance(key, str) and len(mapping) < LIMIT:
            bind(env, target.value, {**mapping, key: value})
        else:
            bind(env, target.value, UNKNOWN)
    elif isinstance(target, ast.Starred):
        bind(env, target.value, UNKNOWN)
    elif isinstance(target, (ast.Tuple, ast.List)):
        if not isinstance(value, tuple) or len(target.elts) != len(value):
            value = (UNKNOWN,) * len(target.elts)
        for name, item in zip(target.elts, value):
            bind(env, name, item)


def raises(call):
    return (
        isinstance(call, ast.Call)
        and attribute(call.func) in {"assertRaises", "assertRaisesRegex"}
        and call.args
        and attribute(call.args[0]) in {"ParseError", "TokenError"}
    )


class Examples(ast.NodeVisitor):
    def __init__(self, src, dialect, skipped):
        self.src = src
        self.env = {"self.dialect": dialect}
        self.skipped = skipped
        self.examples = []
        self.reject = False
        self.budget = 20_000

    def visit_Assign(self, node):
        self.visit(node.value)
        value = literal(node.value, self.env)
        for target in node.targets:
            bind(self.env, target, value)

    def visit_AnnAssign(self, node):
        if node.value is not None:
            self.visit(node.value)
            bind(self.env, node.target, literal(node.value, self.env))

    def visit_AugAssign(self, node):
        self.visit(node.value)
        value = UNKNOWN
        if isinstance(node.op, ast.Add):
            before = literal(node.target, self.env)
            suffix = literal(node.value, self.env)
            if (
                isinstance(before, str)
                and isinstance(suffix, str)
                and len(before) + len(suffix) <= 100_000
            ):
                value = before + suffix
        bind(self.env, node.target, value)

    def visit_NamedExpr(self, node):
        self.visit(node.value)
        bind(self.env, node.target, literal(node.value, self.env))

    def visit_Delete(self, node):
        for target in node.targets:
            bind(self.env, target, UNKNOWN)

    def visit_For(self, node):
        values = literal(node.iter, self.env)
        if not isinstance(values, tuple):
            self.skipped["dynamic loop"] += 1
            values = (UNKNOWN,)
        outer = self.env
        assigned = set()
        for value in values:
            if self.budget <= 0:
                self.skipped["loop expansion limit"] += 1
                break
            self.budget -= 1
            self.env = outer.copy()
            for key in assigned:
                self.env[key] = UNKNOWN
            bind(self.env, node.target, value)
            for item in node.body:
                self.visit(item)
            assigned.update(k for k, v in self.env.items() if outer.get(k, UNKNOWN) != v)
        self.env = outer
        for key in assigned:
            self.env[key] = UNKNOWN
        bind(self.env, node.target, UNKNOWN)
        for item in node.orelse:
            self.visit(item)

    def visit_If(self, node):
        condition = literal(node.test, self.env)
        if isinstance(condition, (bool, int, str)):
            for item in node.body if condition else node.orelse:
                self.visit(item)
            return
        # Analyze the literals in each alternative independently. A branch-
        # dependent assignment cannot resolve a subsequent shared expression.
        outer = self.env
        assigned = set()
        for body in (node.body, node.orelse):
            self.env = outer.copy()
            for item in body:
                self.visit(item)
            assigned.update(k for k, v in self.env.items() if outer.get(k, UNKNOWN) != v)
        self.env = outer
        for key in assigned:
            self.env[key] = UNKNOWN

    def visit_With(self, node):
        outer = self.reject
        self.reject = outer or any(raises(item.context_expr) for item in node.items)
        for item in node.items:
            if item.optional_vars:
                bind(self.env, item.optional_vars, UNKNOWN)
        for item in node.body:
            self.visit(item)
        self.reject = outer

    def visit_Call(self, node):
        name = attribute(node.func)
        if name not in {"validate_identity", "validate_all", "validate_transpile", "parse_one"}:
            self.generic_visit(node)
            return
        kwargs = {arg.arg: arg.value for arg in node.keywords}
        if (
            None in kwargs
            or "into" in kwargs
            or "error_level" in kwargs
            or (name == "parse_one" and len(node.args) > 3)
        ):
            self.skipped["special parser options"] += 1
            return

        def arg(i, key, default=UNKNOWN):
            expr = node.args[i] if i < len(node.args) else kwargs.get(key)
            return literal(expr, self.env) if expr is not None else default

        def add(dialect, sql, origin):
            if not isinstance(dialect, str) or not isinstance(sql, str):
                self.skipped["dynamic " + origin] += 1
                return
            self.examples.append((dialect, sql, f"{self.src}:{node.lineno}", origin))

        dialect = self.env["self.dialect"]
        if isinstance(node.func, ast.Attribute):
            if not is_self(node.func.value):
                return
        elif name == "parse_one":
            if name in self.env:
                return
            dialect = arg(1, "read", arg(2, "dialect", ""))
        else:
            return
        sql = arg(0, "sql")
        if self.reject:
            add(dialect, sql, "sqlglot-reject")
            return
        add(dialect, sql, "sqlglot-expanded")
        if name == "validate_all":
            for i, key, origin in ((1, "read", "sqlglot-expanded"), (2, "write", "sqlglot-write")):
                mapping = arg(i, key, {})
                if isinstance(mapping, dict):
                    for other, query in mapping.items():
                        add(other, query, origin)
        elif name in {"validate_identity", "validate_transpile"} and (
            len(node.args) > 1 or "write_sql" in kwargs
        ):
            other = dialect if name == "validate_identity" else arg(2, "write_dialect", "")
            add(other, arg(1, "write_sql"), "sqlglot-write")


def examples(root: Path, skipped):
    tests = root / "tests"
    paths = sorted((tests / "dialects").glob("test_*.py"))
    paths.append(tests / "test_parser.py")
    for path in paths:
        if not path.is_file():
            continue
        for cls in ast.parse(path.read_text(encoding="utf-8")).body:
            if not isinstance(cls, ast.ClassDef):
                continue
            dialect = ""
            for item in cls.body:
                if isinstance(item, ast.Assign) and any(
                    isinstance(t, ast.Name) and t.id == "dialect" for t in item.targets
                ):
                    dialect = literal(item.value, {}) or ""
            for method in cls.body:
                if isinstance(method, ast.FunctionDef) and method.name.startswith("test_"):
                    visitor = Examples(str(path.relative_to(root)), dialect, skipped)
                    visitor.visit(method)
                    yield from visitor.examples
