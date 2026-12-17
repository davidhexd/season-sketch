"""season-sketch build's own output: what it says when the optional 3D tools are missing, and the
engine's developer lines (timings, file sizes) kept for --verbose. No page is built here."""
import os
import unittest
from unittest import mock

from season_sketch import engine


def which(present):
    return lambda name: f"/usr/bin/{name}" if name in present else None


class Missing3D(unittest.TestCase):
    def check(self, present, chrome_app, mac):
        with mock.patch.object(engine.shutil, "which", which(present)), \
                mock.patch.object(engine.os.path, "exists", lambda p: chrome_app and p == engine.MAC_CHROME), \
                mock.patch.dict(os.environ, {"GOLF_CHROME": ""}):
            return engine.missing_3d(mac=mac)

    def test_all_there(self):
        self.assertIsNone(self.check(set(engine.IMAGE_TOOLS), True, True))
        self.assertIsNone(self.check({*engine.IMAGE_TOOLS, "chromium"}, False, False))

    def test_names_chrome_and_the_image_tools(self):
        self.assertEqual(self.check(set(), False, True),
                         "install Google Chrome and run `brew install libavif webp`")
        self.assertEqual(self.check(set(), True, True), "run `brew install libavif webp`")
        self.assertEqual(self.check(set(engine.IMAGE_TOOLS), False, True), "install Google Chrome")
        self.assertIn("apt install libavif-bin webp", self.check({"chromium"}, False, False))

    def test_one_image_tool_missing_counts(self):
        self.assertIsNotNone(self.check({"avifenc", "avifdec", "cwebp"}, True, True))


class DeveloperLines(unittest.TestCase):
    def test_hidden_without_verbose(self):
        for line in ("build-page: timing: total 0.39 s",
                     "build-page: timing: fonts (subset) and css 0.06 s",
                     "build-page: link previews: 0 past rounds with their own image (0 with a clip) of 1",
                     "build-page: out/index.html 153 KB, golf.cae5037014.js 39.2 KB, 7 assets checked"):
            self.assertTrue(engine._DEV_LINE.match(line), line)

    def test_warnings_and_render_lines_stay(self):
        for line in ("build-page: WARNING: 2 penalty tee shot(s) break the drop rule",
                     "build-page: rendered No. 4 unusable (bad): 2D sketch",
                     "no 3D holes: OSM has too little golf geometry for example",
                     "best: No. 14 flyover clip 600x338, 90 frames, 812 KB in 6.1 s"):
            self.assertIsNone(engine._DEV_LINE.match(line), line)


if __name__ == "__main__":
    unittest.main()
