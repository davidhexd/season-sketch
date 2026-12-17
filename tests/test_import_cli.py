"""season-sketch import: prints docs/prompts/<app>.txt byte for byte and copies it, never touching the
real clipboard here (copy_to_clipboard is stubbed, or given fake which/run)."""
import contextlib
import io
import subprocess
import unittest
from pathlib import Path
from unittest import mock

from season_sketch import cli, prompts

ROOT = Path(__file__).resolve().parents[1]
APPS = ("garmin", "arccos", "other")


def run(*args, copied="pbcopy"):
    out, err = io.StringIO(), io.StringIO()
    with mock.patch.object(prompts, "copy_to_clipboard", return_value=copied) as copy, \
            contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = cli.main(["import", *args])
    return code, out.getvalue(), err.getvalue(), copy


class ImportCommand(unittest.TestCase):
    def test_prints_the_prompt_file_and_copies_it(self):
        for app in APPS:
            code, out, err, copy = run(app)
            want = (ROOT / f"docs/prompts/{app}.txt").read_text()
            self.assertEqual(code, 0)
            self.assertEqual(out, want, app)
            copy.assert_called_once_with(want)
            self.assertIn("Copied the", err)
            self.assertIn("clipboard", err)

    def test_byte_identical_from_the_script(self):
        r = subprocess.run([str(ROOT / "season-sketch"), "import", "garmin", "--no-copy"], capture_output=True)
        self.assertEqual(r.returncode, 0)
        self.assertEqual(r.stdout, (ROOT / "docs/prompts/garmin.txt").read_bytes())
        self.assertEqual(r.stderr, b"")

    def test_no_copy(self):
        code, out, err, copy = run("arccos", "--no-copy")
        self.assertEqual(code, 0)
        self.assertEqual(out, (ROOT / "docs/prompts/arccos.txt").read_text())
        copy.assert_not_called()
        self.assertEqual(err, "")

    def test_no_clipboard_tool_still_prints(self):
        code, out, err, _ = run("other", copied=None)
        self.assertEqual(code, 0)
        self.assertEqual(out, (ROOT / "docs/prompts/other.txt").read_text())
        self.assertIn("No clipboard tool found", err)

    def test_unknown_app(self):
        code, out, err, copy = run("strava")
        self.assertNotEqual(code, 0)
        self.assertEqual(out, "")
        copy.assert_not_called()
        for app in APPS:
            self.assertIn(app, err)

    def test_lists_apps(self):
        code, out, _, copy = run()
        self.assertEqual(code, 0)
        copy.assert_not_called()
        for app in APPS:
            self.assertTrue(any(line.startswith(app + " ") for line in out.splitlines()), app)


class Clipboard(unittest.TestCase):
    def test_none_installed(self):
        ran = []
        self.assertIsNone(prompts.copy_to_clipboard("x", which=lambda _: None, run=lambda *a, **k: ran.append(a)))
        self.assertEqual(ran, [])

    def test_falls_through_to_a_working_tool(self):
        calls = []

        def fake_run(cmd, **kw):
            calls.append((cmd, kw["input"]))
            return subprocess.CompletedProcess(cmd, 1 if cmd[0] == "wl-copy" else 0)

        tool = prompts.copy_to_clipboard("héllo", which=lambda c: c in ("wl-copy", "xclip"), run=fake_run)
        self.assertEqual(tool, "xclip")
        self.assertEqual(calls, [(["wl-copy"], "héllo".encode()), (["xclip", "-selection", "clipboard"], "héllo".encode())])

    def test_encodings_per_tool(self):
        text = "value × 180 / 2³¹"
        seen = {}

        def fake_run(cmd, **kw):
            seen[cmd[0]] = (kw["input"], kw["env"])
            return subprocess.CompletedProcess(cmd, 0)

        for tool in ("pbcopy", "clip", "xclip", "wl-copy"):
            with mock.patch.dict("os.environ", {"LC_ALL": "C", "LANG": "C"}):
                self.assertEqual(prompts.copy_to_clipboard(text, which=lambda c, t=tool: c == t, run=fake_run), tool)
        data, env = seen["pbcopy"]
        self.assertEqual(data, text.encode("utf-8"))
        self.assertEqual(env["LC_CTYPE"], "en_US.UTF-8")
        self.assertEqual(env["LANG"], "en_US.UTF-8")
        self.assertNotIn("LC_ALL", env)
        data, env = seen["clip"]
        self.assertIn(data[:2], (b"\xff\xfe", b"\xfe\xff"))
        self.assertEqual(data.decode("utf-16"), text)
        self.assertIsNone(env)
        self.assertEqual(seen["xclip"][0], text.encode("utf-8"))

    def test_tool_that_cannot_start(self):
        def boom(*a, **k):
            raise OSError("no display")

        self.assertIsNone(prompts.copy_to_clipboard("x", which=lambda c: c == "pbcopy", run=boom))


if __name__ == "__main__":
    unittest.main()
