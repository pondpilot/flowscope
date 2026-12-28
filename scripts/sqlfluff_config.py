"""Map SQLFluff fixture settings to the CLI and analysis request formats."""

import re
from copy import deepcopy


class UnsupportedConfig(ValueError):
    pass


def section(obj: dict, key: str) -> dict:
    value = obj.get(key, {})
    if not isinstance(value, dict):
        raise TypeError(f"Expected an object for {key!r}, got {value!r}")
    return value


def extract_rule_configs(configs: dict) -> dict:
    """Map SQLFluff sections to FlowScope's flat collection of rule configs."""
    result = {}
    for section_name in ("core", "indentation", "layout", "templater"):
        if values := section(configs, section_name):
            result[section_name] = deepcopy(values)

    for key, value in section(configs, "rules").items():
        if isinstance(value, dict):
            result[key] = deepcopy(value)
        elif key in {"allow_scalar", "indent_unit", "tab_space_size"}:
            result.setdefault("rules", {})[key] = value
        else:
            raise ValueError(f"Expected an object for rules.{key}")
    scalars = result.get("rules", {})
    if "allow_scalar" in scalars:
        result.setdefault("aliasing.expression", {}).setdefault(
            "allow_scalar", scalars["allow_scalar"]
        )
    core = result.get("core", {})
    if "max_line_length" in core:
        result.setdefault("layout.long_lines", {}).setdefault(
            "max_line_length", core["max_line_length"]
        )

    # The layout visitors share clause settings under layout.keyword_newline.
    types = section(result.get("layout", {}), "type")
    for key in types:
        options = section(types, key)
        result.setdefault("layout.keyword_newline", {}).setdefault(key, options)
        if (
            key in ("binary_operator", "comparison_operator", "comma")
            and "line_position" in options
        ):
            rule = "layout.commas" if key == "comma" else "layout.operators"
            result.setdefault(rule, {}).setdefault("line_position", options["line_position"])
    return result


def template_config(configs: dict, sql: str) -> dict | None:
    mode = section(configs, "core").get("templater", "jinja")
    templater = section(configs, "templater")
    if mode == "raw":
        return None
    # Parameter modes are selected via the native ruleConfigs sections. Keep
    # the SQL untouched so every edit is still checked against the fixture.
    if mode == "placeholder":
        settings = section(templater, mode)
        if settings.get("param_regex") is not None or "param_style" not in settings:
            raise UnsupportedConfig("placeholder without a built-in param_style")
        return None
    if mode == "python":
        settings = section(templater, mode)
        if extra := settings.keys() - {"context"}:
            raise UnsupportedConfig(f"python {', '.join(sorted(extra))}")
        section(settings, "context")
        return None
    if mode != "jinja":
        raise UnsupportedConfig(f"templater {mode}")
    jinja = section(templater, mode)
    if extra := jinja.keys() - {"context", "macros"}:
        raise UnsupportedConfig(f"jinja {', '.join(sorted(extra))}")
    if not all(isinstance(value, str) for value in section(jinja, "macros").values()):
        raise ValueError("Expected Jinja macro sources to be strings")
    if not jinja and not any(marker in sql for marker in ("{{", "{%", "{#")):
        return None
    # SQLFluff enables dbt builtins in its Jinja templater by default.
    if re.search(r"{[{%][+-]?\s*(?:ref|source|config|var|is_incremental)\s*\(", sql):
        mode = "dbt"
    context = section(jinja, "context").copy()
    if "this" not in context and re.search(r"{[{%][+-]?\s*this\b", sql):
        mode = "dbt"
        # SQLFluff's RelationEmulator supplies this identifier by default.
        context.setdefault("model_name", "this_model")
    return {"mode": mode, "context": context}
