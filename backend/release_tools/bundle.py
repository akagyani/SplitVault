"""Create and verify metadata for a locally loaded backend candidate image pair."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ARCHIVE = "splitvault-backend-images.tar.gz"
MANIFEST = "release-manifest.json"
ROLES = ("api", "indexer")
RC_VERSION = re.compile(r"v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)-rc\.[1-9][0-9]*")
GIT_SHA = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
POSTGRES_DIGEST = re.compile(r"(?:docker\.io/library/)?postgres@sha256:[0-9a-f]{64}")
REVISION = re.compile(r"[a-zA-Z0-9_]{1,32}")


def validate_version(version: str) -> str:
    if len(version) > 64 or not RC_VERSION.fullmatch(version):
        raise ValueError("Use a candidate version such as v0.1.0-rc.1.")
    return version


def image_tag(role: str, version: str) -> str:
    if role not in ROLES:
        raise ValueError("Unknown image role.")
    return f"splitvault-{role}:{validate_version(version)}"


def archive_digest(path: Path) -> tuple[str, int]:
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


def inspect_image(tag: str) -> dict:
    """Read the local image, not a registry. Never echo raw Docker errors."""
    try:
        raw = subprocess.check_output(
            ["docker", "image", "inspect", tag], stderr=subprocess.DEVNULL, timeout=30,
        )
        items = json.loads(raw)
        if len(items) != 1:
            raise ValueError("Expected one local image.")
        return items[0]
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError) as exc:
        raise ValueError("Cannot inspect the expected local Docker image.") from exc


def image_record(role: str, version: str, source: str) -> dict:
    tag = image_tag(role, version)
    image = inspect_image(tag)
    labels = image.get("Config", {}).get("Labels") or {}
    if (labels.get("org.opencontainers.image.version") != version
            or labels.get("org.opencontainers.image.revision") != source):
        raise ValueError("Candidate image version or source label does not match.")
    return {
        "tag": tag,
        "id": image.get("Id"),
        "os": image.get("Os"),
        "architecture": image.get("Architecture"),
    }


def validate_manifest(manifest: dict) -> None:
    if manifest.get("schema_version") != 1:
        raise ValueError("Unsupported manifest schema.")
    version = validate_version(manifest.get("version", ""))
    if not GIT_SHA.fullmatch(manifest.get("source_sha", "")):
        raise ValueError("Expected a full Git commit SHA.")
    if not POSTGRES_DIGEST.fullmatch(manifest.get("postgres_image", "")):
        raise ValueError("Expected an immutable PostgreSQL image digest.")
    if not REVISION.fullmatch(manifest.get("migration_revision", "")):
        raise ValueError("Invalid migration revision.")
    archive = manifest.get("archive", {})
    if (archive.get("filename") != ARCHIVE
            or not re.fullmatch(r"[0-9a-f]{64}", archive.get("sha256", ""))
            or type(archive.get("bytes")) is not int or archive["bytes"] <= 0):
        raise ValueError("Invalid archive metadata.")
    images = manifest.get("images", {})
    if set(images) != set(ROLES):
        raise ValueError("Both backend images must be included.")
    for role in ROLES:
        item = images[role]
        if (item.get("tag") != image_tag(role, version)
                or not DIGEST.fullmatch(item.get("id") or "")
                or item.get("os") != "linux"
                or item.get("architecture") not in ("amd64", "arm64")):
            raise ValueError("Unexpected candidate image identity or platform.")
    if images["api"]["architecture"] != images["indexer"]["architecture"]:
        raise ValueError("Candidate images must share the same platform.")


def create_manifest(directory: Path, version: str, source: str,
                    postgres_image: str, migration_revision: str) -> dict:
    validate_version(version)
    if not GIT_SHA.fullmatch(source):
        raise ValueError("Expected a full Git commit SHA.")
    digest, size = archive_digest(directory / ARCHIVE)
    manifest = {
        "schema_version": 1,
        "version": version,
        "source_sha": source,
        "postgres_image": postgres_image,
        "migration_revision": migration_revision,
        "archive": {"filename": ARCHIVE, "sha256": digest, "bytes": size},
        "images": {role: image_record(role, version, source) for role in ROLES},
    }
    validate_manifest(manifest)
    with (directory / MANIFEST).open("x", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2)
        handle.write("\n")
    return manifest


def verify_bundle(directory: Path, *, expected_version: str | None = None,
                  expected_source: str | None = None, check_images: bool = False) -> dict:
    try:
        manifest = json.loads((directory / MANIFEST).read_text(encoding="utf-8"))
        validate_manifest(manifest)
        if expected_version is not None and manifest["version"] != expected_version:
            raise ValueError("Candidate version differs from the expected release.")
        if expected_source is not None and manifest["source_sha"] != expected_source:
            raise ValueError("Candidate commit differs from the expected source.")
        digest, size = archive_digest(directory / ARCHIVE)
        if digest != manifest["archive"]["sha256"] or size != manifest["archive"]["bytes"]:
            raise ValueError("Archive checksum or size mismatch.")
        if check_images:
            for role in ROLES:
                actual = image_record(role, manifest["version"], manifest["source_sha"])
                if actual != manifest["images"][role]:
                    raise ValueError("Loaded image differs from the tested image.")
        return manifest
    except (AttributeError, KeyError, TypeError, json.JSONDecodeError) as exc:
        raise ValueError("Malformed release manifest.") from exc


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    validate = sub.add_parser("validate-version")
    validate.add_argument("version")
    create = sub.add_parser("create")
    create.add_argument("--directory", type=Path, required=True)
    create.add_argument("--version", required=True)
    create.add_argument("--source", required=True)
    create.add_argument("--postgres-image", required=True)
    create.add_argument("--migration-revision", required=True)
    verify = sub.add_parser("verify")
    verify.add_argument("--directory", type=Path, required=True)
    verify.add_argument("--expected-version")
    verify.add_argument("--expected-source")
    verify.add_argument("--check-images", action="store_true")
    args = parser.parse_args()
    try:
        if args.command == "validate-version":
            print(validate_version(args.version))
            return 0
        if args.command == "create":
            manifest = create_manifest(args.directory, args.version, args.source,
                                       args.postgres_image, args.migration_revision)
        else:
            manifest = verify_bundle(args.directory, expected_version=args.expected_version,
                                     expected_source=args.expected_source, check_images=args.check_images)
    except (ValueError, OSError):
        # Avoid echoing untrusted metadata or machine-specific paths.
        parser.exit(1, "Release bundle validation failed; check version, source, archive and image metadata.\n")
    print(json.dumps(manifest, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
