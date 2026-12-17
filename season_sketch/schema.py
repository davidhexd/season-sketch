"""A small JSON Schema validator for schema/rounds.schema.json, standard library only.

It covers the subset of draft 2020-12 that schema uses: type, enum, const, pattern, minLength,
maxLength, minimum, maximum, required, properties, additionalProperties, patternProperties,
prefixItems, items, minItems, maxItems, oneOf, allOf, not, if/then/else, dependentSchemas and local $ref.
Annotations (description, examples, default, title) are ignored. tests/test_schema.py checks it
agrees with the jsonschema package on every fixture, so the subset can't drift unnoticed.

Each problem is a dict {"path", "rule", "problem"}: a JSON Pointer (zero-based indices, "" for
the document), the schema keyword that failed, and a plain-language sentence for a person or an
agent. Rules R1-R9 that the schema can't express are in check.py.
"""
from __future__ import annotations

import difflib
import json
import re
from pathlib import Path

SCHEMA_PATH = Path(__file__).resolve().parents[1] / "schema" / "rounds.schema.json"

# Common wrong keys and what they should be (named in "unknown field" messages).
ALIASES = {
    "from": "frm", "lat": "[latitude, longitude] in frm, to or location", "lng": "[latitude, longitude] in frm, to or location",
    "lon": "[latitude, longitude] in frm, to or location", "latitude": "[latitude, longitude] in frm, to or location",
    "longitude": "[latitude, longitude] in frm, to or location", "score": "strokes", "hcp": "stroke_index",
    "handicap": "stroke_index (on a hole) or handicap (on the round)", "si": "stroke_index", "date": "start",
    "puts": "putts", "tee_box": "tee", "tees": "tee (format 2) or course.tees", "type": "kind", "end_time": "end",
    "start_time": "start", "par_total": "tee.par", "course_rating": "tee.rating", "slope_rating": "tee.slope",
}

_TYPE_WORDS = {"integer": "a whole number", "number": "a number", "string": "text", "boolean": "true or false",
               "object": "an object {...}", "array": "a list [...]", "null": "null"}

_PATTERN_WORDS = {
    "when": "needs a date (YYYY-MM-DD) or a date and time with a UTC offset, like 2026-05-02T08:10:00-07:00",
    "date": "needs a date, YYYY-MM-DD",
    "provider": "needs lower-case letters, digits or _ (at most 24), like arccos",
    "time_zone": "needs an IANA time zone, like America/Los_Angeles",
}


def load_schema() -> dict:
    return json.loads(SCHEMA_PATH.read_text())


def pointer(*parts) -> str:
    return "".join("/" + str(p).replace("~", "~0").replace("/", "~1") for p in parts)


def _show(v) -> str:
    s = json.dumps(v, ensure_ascii=False)
    return s if len(s) <= 40 else s[:37] + "..."


def _is_type(v, t) -> bool:
    if t == "integer":
        return (isinstance(v, int) and not isinstance(v, bool)) or (isinstance(v, float) and v.is_integer())
    if t == "number":
        return isinstance(v, (int, float)) and not isinstance(v, bool)
    if t == "null":
        return v is None
    return isinstance(v, {"string": str, "boolean": bool, "object": dict, "array": list}[t])


def _eq(a, b) -> bool:
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    return a == b


class Validator:
    def __init__(self, schema: dict | None = None):
        self.root = schema or load_schema()

    def resolve(self, s: dict) -> tuple[dict, str | None]:
        name = None
        while "$ref" in s:
            ref = s["$ref"]
            assert ref.startswith("#/$defs/"), ref
            name = ref.split("/")[-1]
            extra = {k: v for k, v in s.items() if k != "$ref"}
            s = {**self.root["$defs"][name], **{k: v for k, v in extra.items() if k not in ("description", "examples", "default")}}
        return s, name

    def errors(self, doc) -> list[dict]:
        out: list[dict] = []
        self._v(doc, self.root, (), out)
        return out

    def _err(self, out, path, rule, problem):
        out.append({"path": pointer(*path), "rule": rule, "problem": problem})

    def _v(self, v, s, path, out, pattern_name=None):
        s, name = self.resolve(s)
        name = name or pattern_name
        if name == "latlon":  # one clear message for a bad coordinate pair, not one per part
            sub: list[dict] = []
            self._check(v, s, path, sub, name)
            if sub:
                hint = ""
                if isinstance(v, list) and any(isinstance(x, (int, float)) and abs(x) > 180 for x in v):
                    hint = " (Garmin semicircles? multiply by 180 / 2^31)"
                self._err(out, path, sub[0]["rule"], f"expected [latitude, longitude] in decimal degrees, got {_show(v)}{hint}")
            return
        self._check(v, s, path, out, name)

    def _check(self, v, s, path, out, name):
        t = s.get("type")
        if t is not None:
            ts = t if isinstance(t, list) else [t]
            if not any(_is_type(v, x) for x in ts):
                self._err(out, path, "type", f"expected {' or '.join(_TYPE_WORDS[x] for x in ts)}, got {_show(v)}")
                return
        if "const" in s and not _eq(v, s["const"]):
            self._err(out, path, "const", f"expected {_show(s['const'])}, got {_show(v)}")
        if "enum" in s and not any(_eq(v, e) for e in s["enum"]):
            self._err(out, path, "enum", f"expected one of {', '.join(_show(e) for e in s['enum'])}, got {_show(v)}")
            return
        if isinstance(v, str):
            if "minLength" in s and len(v) < s["minLength"]:
                self._err(out, path, "minLength", "is empty" if s["minLength"] == 1 else f"needs at least {s['minLength']} characters")
            if "maxLength" in s and len(v) > s["maxLength"]:
                self._err(out, path, "maxLength", f"is longer than {s['maxLength']} characters")
            if "pattern" in s and not re.search(s["pattern"], v):
                words = _PATTERN_WORDS.get(name or "") or _PATTERN_WORDS.get(path[-1] if path else "") or f"doesn't match {s['pattern']}"
                self._err(out, path, "pattern", f"{words} (got {_show(v)})")
        if _is_type(v, "number"):
            lo, hi = s.get("minimum"), s.get("maximum")
            if (lo is not None and v < lo) or (hi is not None and v > hi):
                rule = "minimum" if lo is not None and v < lo else "maximum"
                rng = f"{lo} to {hi}" if lo is not None and hi is not None else f"at least {lo}" if lo is not None else f"at most {hi}"
                self._err(out, path, rule, f"expected {rng}, got {_show(v)}")
        if isinstance(v, list):
            if "minItems" in s and len(v) < s["minItems"]:
                self._err(out, path, "minItems", "is empty" if s["minItems"] == 1 else f"needs at least {s['minItems']} entries, got {len(v)}")
            if "maxItems" in s and len(v) > s["maxItems"]:
                self._err(out, path, "maxItems", f"has {len(v)} entries; at most {s['maxItems']}")
            pre = s.get("prefixItems", [])
            for i, x in enumerate(v):
                if i < len(pre):
                    self._v(x, pre[i], path + (i,), out)
                elif s.get("items") is False:
                    self._err(out, path + (i,), "items", f"extra entry; expected {len(pre)}")
                elif isinstance(s.get("items"), dict):
                    self._v(x, s["items"], path + (i,), out)
        if isinstance(v, dict):
            props = s.get("properties", {})
            for k in s.get("required", []):
                if k not in v:
                    self._err(out, path + (k,), "required", "missing (required)")
            pats = s.get("patternProperties", {})
            for k, x in v.items():
                if k in props:
                    self._v(x, props[k], path + (k,), out, pattern_name=k if k in _PATTERN_WORDS else None)
                elif any(re.search(p, k) for p in pats):
                    for p, ps in pats.items():
                        if re.search(p, k):
                            self._v(x, ps, path + (k,), out)
                elif s.get("additionalProperties") is False:
                    self._err(out, path + (k,), "additionalProperties", self._unknown(k, props))
                elif isinstance(s.get("additionalProperties"), dict):
                    self._v(x, s["additionalProperties"], path + (k,), out)
            for k, dep in s.get("dependentSchemas", {}).items():
                if k in v:
                    self._dependent(v, k, dep, path, out)
        if "not" in s:
            self._not(v, s["not"], path, out)
        if "if" in s:
            cond: list[dict] = []
            self._v(v, s["if"], path, cond)
            branch = s.get("then") if not cond else s.get("else")
            if branch is not None:
                sub: list[dict] = []
                self._v(v, branch, path, sub)
                if sub and isinstance(v, dict) and v.get("picked_up") is True and "then" in s:
                    self._err(out, path + ("strokes",), "if", "a picked-up hole has no score: leave strokes out")
                else:
                    out.extend(sub)
        for sub in s.get("allOf", []):
            self._v(v, sub, path, out)
        if "oneOf" in s:
            self._one_of(v, s["oneOf"], path, out)

    def _unknown(self, k, props) -> str:
        hint = ALIASES.get(k) or ALIASES.get(k.lower())
        if not hint:
            close = difflib.get_close_matches(k, [p for p in props if p != "$schema"], n=1, cutoff=0.75)
            hint = close[0] if close else None
        return f"unknown field '{k}'" + (f"; did you mean {hint}?" if hint else "") + " (fields starting with _ are ignored)"

    def _not(self, v, s, path, out):
        s, _ = self.resolve(s)
        sub: list[dict] = []
        self._v(v, s, path, sub)
        if not sub:
            req = s.get("required")
            if req == ["yards", "meters"]:
                self._err(out, path + ("meters",), "not", "give yards or meters, not both")
            else:
                self._err(out, path, "not", f"must not match {_show(s)}")

    def _dependent(self, v, key, dep, path, out):
        sub: list[dict] = []
        self._v(v, dep, path, sub)
        if sub:
            if key == "picked_up":
                self._err(out, path + ("strokes",), "dependentSchemas", "a picked-up hole has no score: leave strokes out")
            else:
                out.extend(sub)

    def _one_of(self, v, options, path, out):
        # Report the branch that fits the value's type (a course name, or a course object).
        fits = [o for o in options if self._type_fits(v, o)]
        if not fits:
            kinds = " or ".join(_TYPE_WORDS.get(self.resolve(o)[0].get("type"), "?") for o in options)
            self._err(out, path, "oneOf", f"expected {kinds}, got {_show(v)}")
            return
        results = []
        for o in fits:
            sub: list[dict] = []
            self._v(v, o, path, sub)
            results.append(sub)
        if sum(1 for r in results if not r) == 1:
            return
        if all(results):
            out.extend(min(results, key=len))
        else:
            self._err(out, path, "oneOf", "matches more than one form")

    def _type_fits(self, v, s) -> bool:
        t = self.resolve(s)[0].get("type")
        return t is None or any(_is_type(v, x) for x in (t if isinstance(t, list) else [t]))
