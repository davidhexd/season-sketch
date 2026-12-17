"""Write docs/rounds.md's field tables from schema/rounds.schema.json (between the markers).

    python3 tools/schema-docs.py            # rewrite the tables
    python3 tools/schema-docs.py --check    # exit 1 if they're out of date (tests run this)

Edit a field's meaning in the schema's description, never in docs/rounds.md.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = json.loads((ROOT / "schema/rounds.schema.json").read_text())
DOC = ROOT / "docs/rounds.md"
START, END = "<!-- schema-tables -->", "<!-- /schema-tables -->"

SECTIONS = [
    ("Top level", SCHEMA),
    ("A round (`rounds[]`)", SCHEMA["$defs"]["round"]),
    ("A course (`round.course`, as an object)", SCHEMA["$defs"]["course"]),
    ("A course hole (`course.holes[]`)", SCHEMA["$defs"]["course_hole"]),
    ("The tee played (`round.tee`, format 2)", SCHEMA["$defs"]["tee"]),
    ("A hole (`round.holes[]`)", SCHEMA["$defs"]["hole"]),
    ("A shot (`hole.shots[]`)", SCHEMA["$defs"]["shot"]),
    ("A penalty (`hole.penalty_list[]`)", SCHEMA["$defs"]["penalty"]),
]


def resolve(s: dict) -> dict:
    while "$ref" in s:
        name = s["$ref"].split("/")[-1]
        s = {**SCHEMA["$defs"][name], **{k: v for k, v in s.items() if k != "$ref"}}
    return s


def kind(s: dict) -> str:
    s = resolve(s)
    if "oneOf" in s:
        return " or ".join(kind(o) for o in s["oneOf"])
    if "enum" in s:
        return ", ".join(f"`{json.dumps(e)}`" for e in s["enum"])
    t = s.get("type")
    if t == "array":
        if s.get("prefixItems") and len(s["prefixItems"]) == 2 and s["prefixItems"][0].get("maximum") == 90:
            return "[lat, lon]"
        item = s.get("items")
        return f"list of {kind(item)}" if isinstance(item, dict) else "list"
    if t == "string" and s.get("pattern", "").startswith("^\\d{4}-\\d{2}-\\d{2}("):
        return "date or date-time"
    if t == "string" and s.get("pattern", "").startswith("^\\d{4}"):
        return "date"
    if t == "object" and "properties" in s:
        return "object"
    return {"integer": "whole number", "number": "number", "string": "text", "boolean": "true/false", "object": "object"}.get(t, "any")


def bounds(s: dict) -> str:
    s = resolve(s)
    out = []
    if "minimum" in s or "maximum" in s:
        out.append(f"{s.get('minimum', '')}–{s.get('maximum', '')}")
    if "maxItems" in s and s.get("type") == "array" and kind(s) != "[lat, lon]":
        out.append(f"{s.get('minItems', 0)}–{s['maxItems']} entries")
    if "maxLength" in s:
        out.append(f"≤ {s['maxLength']} characters")
    if "default" in s:
        out.append(f"default `{json.dumps(s['default'])}`")
    return "; ".join(out)


def cell(text: str) -> str:
    return text.replace("|", "\\|").replace("<", "&lt;").replace(">", "&gt;").replace("\n", " ")


def table(s: dict) -> str:
    req = set(s.get("required", []))
    rows = ["| Field | Type | Required | Meaning |", "|---|---|---|---|"]
    for name, p in s.get("properties", {}).items():
        if name == "$schema":
            continue
        desc = p.get("description") or resolve(p).get("description", "")
        extra = bounds(p)
        rows.append(f"| `{name}` | {cell(kind(p))} | {'yes' if name in req else 'no'} | {cell(desc)}{' (' + extra + ')' if extra else ''} |")
    return "\n".join(rows)


def render() -> str:
    parts = ["_Generated from [schema/rounds.schema.json](../schema/rounds.schema.json) by `tools/schema-docs.py`; edit the schema, not these tables._"]
    for title, s in SECTIONS:
        parts.append(f"### {title}\n\n{table(s)}")
    return "\n\n".join(parts)


def main() -> int:
    doc = DOC.read_text()
    head, rest = doc.split(START, 1)
    _, tail = rest.split(END, 1)
    new = f"{head}{START}\n{render()}\n{END}{tail}"
    if "--check" in sys.argv:
        if new != doc:
            print("docs/rounds.md is out of date: run python3 tools/schema-docs.py", file=sys.stderr)
            return 1
        return 0
    DOC.write_text(new)
    return 0


if __name__ == "__main__":
    sys.exit(main())
