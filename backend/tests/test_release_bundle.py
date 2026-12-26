"""Release integrity and safe version/metadata validation without Docker."""

import hashlib
import json

import pytest

from release_tools import bundle

VERSION = "v0.1.0-rc.1"
SOURCE = "a" * 40
PG = "postgres@sha256:" + "b" * 64
REVISION = "0004_receipt_history_index"
IDS = {"api": "sha256:" + "c" * 64, "indexer": "sha256:" + "d" * 64}


@pytest.fixture
def candidate(tmp_path, monkeypatch):
    archive = tmp_path / bundle.ARCHIVE
    archive.write_bytes(b"synthetic archive bytes -- not an actual Docker image")

    def inspect(tag):
        role = "api" if tag == bundle.image_tag("api", VERSION) else "indexer"
        return {
            "Id": IDS[role], "Os": "linux", "Architecture": "amd64",
            "Config": {"Labels": {
                "org.opencontainers.image.revision": SOURCE,
                "org.opencontainers.image.version": VERSION,
            }},
        }

    monkeypatch.setattr(bundle, "inspect_image", inspect)
    manifest = bundle.create_manifest(tmp_path, VERSION, SOURCE, PG, REVISION)
    return tmp_path, manifest


@pytest.mark.parametrize("bad", ["latest", "v0.1.0", "v01.1.0-rc.1", "v1.0.0-rc.0",
                                 "v0.1.0-rc.1;echo nope", "v0.1.0-rc.1\n", "../x"])
def test_only_bounded_release_candidate_versions(bad):
    with pytest.raises(ValueError):
        bundle.validate_version(bad)


def test_manifest_checks_archive_and_image_ids(candidate):
    directory, manifest = candidate
    archive = (directory / bundle.ARCHIVE).read_bytes()
    assert manifest["archive"]["sha256"] == hashlib.sha256(archive).hexdigest()
    assert manifest["archive"]["bytes"] == len(archive)
    assert manifest["images"]["indexer"]["id"] == IDS["indexer"]
    assert bundle.verify_bundle(directory, expected_version=VERSION,
                                expected_source=SOURCE, check_images=True) == manifest


def test_tampered_archive_rejected(candidate):
    directory, _ = candidate
    path = directory / bundle.ARCHIVE
    raw = path.read_bytes()
    path.write_bytes(b"!" + raw[1:])  # Changed without changing the size.
    with pytest.raises(ValueError, match="checksum"):
        bundle.verify_bundle(directory)


@pytest.mark.parametrize("field, value", [
    ("source_sha", "main"),
    ("postgres_image", "postgres:16-alpine"),
    ("migration_revision", "wrong release; execute"),
    ("images", {}),
    ("archive", {"filename": "../elsewhere", "sha256": "a" * 64, "bytes": 5}),
])
def test_bad_metadata_rejected(candidate, field, value):
    directory, manifest = candidate
    manifest[field] = value
    (directory / bundle.MANIFEST).write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(ValueError):
        bundle.verify_bundle(directory)


def test_expected_version_source_and_loaded_labels_enforced(candidate, monkeypatch):
    directory, _ = candidate
    with pytest.raises(ValueError, match="version differs"):
        bundle.verify_bundle(directory, expected_version="v0.2.0-rc.1")
    with pytest.raises(ValueError, match="commit differs"):
        bundle.verify_bundle(directory, expected_source="0" * 40)
    inspect = bundle.inspect_image

    def wrong_label(tag):
        record = inspect(tag)
        record["Config"]["Labels"]["org.opencontainers.image.revision"] = "0" * 40
        return record

    monkeypatch.setattr(bundle, "inspect_image", wrong_label)
    with pytest.raises(ValueError, match="source label"):
        bundle.verify_bundle(directory, check_images=True)


def test_wrong_loaded_image_id_rejected(candidate, monkeypatch):
    directory, _ = candidate
    inspect = bundle.inspect_image

    def wrong_id(tag):
        record = inspect(tag)
        record["Id"] = "sha256:" + "0" * 64
        return record

    monkeypatch.setattr(bundle, "inspect_image", wrong_id)
    with pytest.raises(ValueError, match="Loaded image differs"):
        bundle.verify_bundle(directory, check_images=True)


def test_create_refuses_existing_manifest(candidate):
    directory, _ = candidate
    with pytest.raises(FileExistsError):
        bundle.create_manifest(directory, VERSION, SOURCE, PG, REVISION)
