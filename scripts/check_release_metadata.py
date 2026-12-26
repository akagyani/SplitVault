"""Check two mechanical distribution prerequisites; not a security or rights review."""

from pathlib import Path
import subprocess
import sys

LEGACY_RAW_LOG = "artifacts/splitvault-audit/logs/anvil.log"


def release_metadata_blockers(root: Path) -> list[str]:
    tracked = set(
        subprocess.check_output(
            ["git", "-C", str(root), "ls-files", "-z"], stderr=subprocess.DEVNULL
        ).decode("utf-8", errors="surrogateescape").split("\0")
    )
    blockers = []
    license_path = root / "LICENSE"
    if (
        "LICENSE" not in tracked
        or not license_path.is_file()
        or license_path.is_symlink()
        or not license_path.read_bytes().strip()
    ):
        blockers.append("Missing nonempty tracked root LICENSE; obtain rights approval first.")
    if LEGACY_RAW_LOG in tracked or (root / LEGACY_RAW_LOG).exists():
        blockers.append("Legacy raw Anvil log present; remove it and review history privately.")
    return blockers


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    blockers = release_metadata_blockers(root)
    for blocker in blockers:
        print("BLOCKED:", blocker)
    if blockers:
        return 1
    print("Mechanical metadata checks passed; human rights and security review still required.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
