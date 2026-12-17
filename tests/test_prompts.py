import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
M = json.loads((ROOT / "prompts/providers.json").read_text())
C = M["common"]


def local(p):
    """The composition prompts/README.md documents, written out independently of prompts.py."""
    convert = C["convert"] + ("\n   " + p["convert"] if p.get("convert") else "")
    return "\n\n".join([p["intro"], "1. Library: " + p["library"], "2. Fetch: " + p["fetch"],
                         "3. Convert: " + convert, "4. Build: " + C["build"], C["rules"]])


class ProviderPrompts(unittest.TestCase):
    def test_local_copies_and_readme(self):
        readme = (ROOT / "README.md").read_text()
        self.assertEqual([p["id"] for p in M["providers"]], ["garmin", "arccos", "other"])
        for p in M["providers"]:
            path = f"docs/prompts/{p['id']}.txt"
            self.assertIn(f"[{p['label']}]({path})", readme)
            text = local(p)
            self.assertEqual((ROOT / path).read_text(), text + "\n")
            self.assertIn("./season-sketch build rounds.json --open", text)
            self.assertIn("./season-sketch build rounds.json --no-3d", text)
            self.assertNotIn("season-sketch check", text)
            self.assertIn("schema/rounds.schema.json", text)
            for hosted_only in ("{{CREATE_KEY}}", "/api/pages", "/api/schema"):
                self.assertNotIn(hosted_only, text)
        self.assertIn(M["disclaimer"]["shared"] + " " + M["disclaimer"]["local"], readme)
        for field in ("instructions", "local"):
            self.assertIn(M["officialGarminExport"][field], readme)
        for target in re.findall(r'(?:\]\(|src=")([^)"\s]+)', readme):
            if "://" not in target:
                self.assertTrue((ROOT / target).is_file(), target)

    def test_local_only(self):
        """Decision 2026-12-16: the repo replaces the hosted service, so the manifest has only the
        local channel: no hosted texts, disclaimers or upload routes. Version 4 (2026-12-16): each
        prompt is an intro, four steps (library, fetch, convert, build) and the shared rules."""
        self.assertEqual(M["version"], 4)
        self.assertNotIn("endings", M)
        self.assertEqual(set(C), {"convert", "build", "rules"})
        self.assertEqual(set(M["disclaimer"]), {"shared", "local"})
        self.assertEqual(set(M["officialGarminExport"]), {"provider", "instructions", "local"})
        for p in M["providers"]:
            self.assertLessEqual({"id", "label", "intro", "library", "fetch"}, set(p), p["id"])
            self.assertLessEqual(set(p), {"id", "label", "intro", "library", "fetch", "convert"}, p["id"])
        # Garmin's own club-types path is a provider API, not a hosted route.
        text = json.dumps(M).replace("/gcs-golfcommunity/api/v2/club/types", "")
        for hosted_only in ("hosted", "{{CREATE_KEY}}", "{{PAGE_KEY}}", "{{PROVIDER}}", "/api/"):
            self.assertNotIn(hosted_only, text)
        self.assertFalse((ROOT / "season_sketch/hosted.py").exists())

    def test_review_fixes(self):
        P = {p["id"]: p for p in M["providers"]}
        garmin, arccos = P["garmin"], P["arccos"]
        # Garmin: the pinned library, the calls the mapper reads, and its quirks.
        self.assertIn("garminconnect==0.3.22", garmin["library"])
        for call in ("get_golf_summary(start, 100)", "get_golf_scorecard(id)", "get_golf_shot_data(id)",
                     "get_golf_club_stats()", "get_golf_user_stats()", "/gcs-golfcommunity/api/v2/club/types"):
            self.assertIn(call, garmin["fetch"])
        for quirk in ("semicircles", "180 / 2³¹", "shotOrder", "clubTypeId", "club type name"):
            self.assertIn(quirk, garmin["convert"])
        # Arccos: the three route families as the working pull uses them: only the list is under /v2.
        fetch = arccos["fetch"]
        self.assertIn("/v2/users/{userId}/rounds?limit=50&offSet=N&roundType=flagship", fetch)
        self.assertIn("/users/{userId}/rounds/{roundId}", fetch)
        self.assertIn("/courses/{courseId}?courseVersion={courseVersion}", fetch)
        self.assertNotIn("/v2/users/{userId}/rounds/{roundId}", fetch)
        self.assertIn("each (courseId, courseVersion) once", fetch)
        # The bag names the clubs (mapper bag.json), and its failure doesn't stop the pull.
        self.assertIn("/users/{userId}/bags/{bagId}", fetch)
        self.assertIn("skip if it fails", fetch)
        # Units: the user's own setting, never a forced imperial; sign-in disclosed as a write.
        self.assertIn("use my answer unchanged", fetch)
        self.assertNotIn('"isMetricUser": "F" (keep it false', fetch)
        self.assertIn("adds an access key to my account", arccos["library"])
        for quirk in ("scoreOverride", "noOfShots", "versioned course", "clubType code", "0 is no club",
                      "account ids"):
            self.assertIn(quirk, arccos["convert"])
        # The corrected code table the library maps with, and the upstream tool (not a fork).
        self.assertIn("CLUB_TYPES in season_sketch/providers/arccos/mapper.py", arccos["convert"])
        self.assertIn("https://github.com/skhavari/arccos-export, commit 1056535", arccos["library"])
        # Credentials go only to the app's own sign-in.
        shared = M["disclaimer"]["shared"]
        self.assertIn("never to Season Sketch", shared)
        self.assertNotIn("never leaves your computer", shared)
        # The shared rules: previews, typed credentials with placeholders, stop, local only.
        for rule in ("Show me each command and script and wait for my OK before you run it.",
                     "I type passwords and codes myself, in my own terminal (e.g. getpass), never in chat.",
                     "<password>", "anywhere but the app's sign-in",
                     "Stop on a failed sign-in or captcha; I enter any verification code myself.",
                     "Upload nothing"):
            self.assertIn(rule, C["rules"])
        self.assertIn("time-zone and coordinate warnings (R7, R8 in docs/rounds.md)", C["build"])
        self.assertIn("Never invent values", C["convert"])
        self.assertIn("ask before replacing one", C["build"])
