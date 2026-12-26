import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.check_release_metadata import LEGACY_RAW_LOG, release_metadata_blockers


class ReleaseMetadataTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)

    def write(self, path: str, text: str, *, track: bool = True):
        file = self.root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")
        if track:
            subprocess.run(["git", "-C", str(self.root), "add", "--", path], check=True)

    def test_missing_license_is_blocked(self):
        self.assertEqual(len(release_metadata_blockers(self.root)), 1)

    def test_untracked_license_is_blocked(self):
        self.write("LICENSE", "fictional fixture", track=False)
        self.assertEqual(len(release_metadata_blockers(self.root)), 1)

    def test_empty_license_is_blocked(self):
        self.write("LICENSE", " \n")
        self.assertEqual(len(release_metadata_blockers(self.root)), 1)

    def test_legacy_tracked_log_is_blocked_without_reading_it(self):
        self.write("LICENSE", "fictional fixture")
        self.write(LEGACY_RAW_LOG, "synthetic log fixture")
        self.assertEqual(len(release_metadata_blockers(self.root)), 1)
        (self.root / LEGACY_RAW_LOG).unlink()
        # Removing a file from disk is not enough if Git still tracks it.
        self.assertEqual(len(release_metadata_blockers(self.root)), 1)

    def test_legacy_untracked_log_is_blocked(self):
        self.write("LICENSE", "fictional fixture")
        self.write(LEGACY_RAW_LOG, "synthetic log fixture", track=False)
        self.assertEqual(len(release_metadata_blockers(self.root)), 1)

    def test_metadata_only_pass(self):
        self.write("LICENSE", "fictional fixture")
        self.assertEqual(release_metadata_blockers(self.root), [])


if __name__ == "__main__":
    unittest.main()
