#!/usr/bin/env python3
"""Enterprise Code Factory skills supply-chain lock verifier (stdlib only).

Verifies ``<root>/skills-lock.json`` (spec: plans/design-md-integration-spec.md §3.7)::

    python3 hooks/verify_skills_lock.py [--root .] [--json] [--update <entry>]

Algorithm ``sha256-tree-v1``:
  * file      -> sha256(file bytes)
  * directory -> sha256 over ``"<relpath>\\0<sha256(file)>\\n"`` lines (UTF-8),
                 one per regular file, sorted by POSIX relpath; bytes hashed as-is.

Exit codes:
  0  clean
  1  LOCK_HASH_MISMATCH | LOCK_MISSING_TARGET | UNLOCKED_VENDORED_FILE | LICENSE_NOT_ALLOWED
  2  missing / malformed lock file, path escape, unknown --update entry

Read-only unless ``--update`` is passed (human use only; never run inside hooks).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import re
import sys
import tempfile
from typing import Any

LOCK_FILENAME = "skills-lock.json"
ALGORITHM = "sha256-tree-v1"
LOCK_VERSION = 1
ALLOWED_LICENSES = frozenset({"MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC"})
REQUIRED_ENTRY_FIELDS = ("source", "sourcePath", "sourceCommit", "license", "vendoredAs", "sha256")
ENTRY_NAME_RE = re.compile(r"\A[a-z0-9][a-z0-9._-]{0,99}\Z")
VENDORED_MARKER = b"vendored-from:"
HEADER_LINES = 5
MAX_LOCK_BYTES = 1024 * 1024
MAX_HEADER_LINE_BYTES = 4096
SCAN_SKIP_DIRS = frozenset({".git", "node_modules", "__pycache__"})
_CHUNK = 1024 * 1024

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_CONFIG = 2


class LockConfigError(Exception):
    """Malformed/missing lock or unsafe path (exit 2)."""

    def __init__(self, code: str, detail: str, entry: str | None = None) -> None:
        super().__init__(detail)
        self.code = code
        self.detail = detail
        self.entry = entry

    def as_error(self) -> dict[str, str]:
        err: dict[str, str] = {"code": self.code, "detail": self.detail}
        if self.entry is not None:
            err["entry"] = self.entry
        return err


# --------------------------------------------------------------------------- hashing


def _sha256_file(path: pathlib.Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(_CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


def compute_tree_hash(path: pathlib.Path | str) -> str:
    """Return the ``sha256-tree-v1`` digest of a file or directory.

    Symlinks are never followed (a symlink anywhere in the tree raises ValueError)
    so a lock entry cannot be redirected outside the plugin root.
    """
    target = pathlib.Path(path)
    if target.is_symlink():
        raise ValueError(f"symlink not allowed: {target}")
    if target.is_file():
        return _sha256_file(target)
    if not target.is_dir():
        raise FileNotFoundError(str(target))

    lines: list[tuple[str, str]] = []
    for dirpath, dirnames, filenames in os.walk(target, followlinks=False):
        base = pathlib.Path(dirpath)
        for name in dirnames:
            if (base / name).is_symlink():
                raise ValueError(f"symlink not allowed: {base / name}")
        for name in filenames:
            fpath = base / name
            if fpath.is_symlink():
                raise ValueError(f"symlink not allowed: {fpath}")
            if not fpath.is_file():
                continue
            rel = fpath.relative_to(target).as_posix()
            lines.append((rel, _sha256_file(fpath)))
    lines.sort(key=lambda item: item[0].encode("utf-8"))
    digest = hashlib.sha256()
    for rel, file_hash in lines:
        digest.update(f"{rel}\0{file_hash}\n".encode("utf-8"))
    return digest.hexdigest()


# --------------------------------------------------------------------------- lock parsing


def _reject_duplicate_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, value in pairs:
        if key in out:
            raise ValueError(f"duplicate key {key!r}")
        out[key] = value
    return out


def resolve_confined(root: pathlib.Path, rel: str, entry: str | None = None) -> pathlib.Path:
    """Resolve ``rel`` under ``root``; reject absolute paths, backslashes and escapes."""
    if not isinstance(rel, str) or not rel.strip() or "\x00" in rel or "\\" in rel:
        raise LockConfigError("LOCK_PATH_ESCAPE", f"invalid vendoredAs path: {rel!r}", entry)
    pure = pathlib.PurePosixPath(rel)
    if pure.is_absolute() or ".." in pure.parts or re.match(r"\A[A-Za-z]:", rel):
        raise LockConfigError("LOCK_PATH_ESCAPE", f"vendoredAs escapes root: {rel!r}", entry)
    root_real = root.resolve()
    candidate = (root_real / pure)
    try:
        candidate.resolve().relative_to(root_real)
    except ValueError as exc:
        raise LockConfigError(
            "LOCK_PATH_ESCAPE", f"vendoredAs resolves outside root: {rel!r}", entry
        ) from exc
    return candidate


def parse_lock(raw_text: str) -> dict[str, Any]:
    """Parse and structurally validate lock JSON. Raises LockConfigError (exit 2)."""
    try:
        data = json.loads(raw_text, object_pairs_hook=_reject_duplicate_keys)
    except (json.JSONDecodeError, ValueError) as exc:
        raise LockConfigError("LOCK_MALFORMED", f"invalid JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise LockConfigError("LOCK_MALFORMED", "lock root must be an object")
    if data.get("version") != LOCK_VERSION or isinstance(data.get("version"), bool):
        raise LockConfigError("LOCK_MALFORMED", f"version must be {LOCK_VERSION}")
    if data.get("algorithm") != ALGORITHM:
        raise LockConfigError("LOCK_MALFORMED", f"algorithm must be {ALGORITHM!r}")
    entries = data.get("entries")
    if not isinstance(entries, dict):
        raise LockConfigError("LOCK_MALFORMED", "entries must be an object")
    for name, entry in entries.items():
        if not ENTRY_NAME_RE.match(name):
            raise LockConfigError("LOCK_MALFORMED", f"invalid entry name {name!r}", name)
        if not isinstance(entry, dict):
            raise LockConfigError("LOCK_MALFORMED", "entry must be an object", name)
        for field in REQUIRED_ENTRY_FIELDS:
            value = entry.get(field)
            if not isinstance(value, str) or not value.strip():
                raise LockConfigError(
                    "LOCK_MALFORMED", f"field {field!r} must be a non-empty string", name
                )
    return data


def load_lock(root: pathlib.Path) -> dict[str, Any]:
    lock_path = root / LOCK_FILENAME
    if lock_path.is_symlink() or not lock_path.is_file():
        raise LockConfigError("LOCK_MISSING", f"{LOCK_FILENAME} not found under {root}")
    if lock_path.stat().st_size > MAX_LOCK_BYTES:
        raise LockConfigError("LOCK_MALFORMED", f"{LOCK_FILENAME} exceeds {MAX_LOCK_BYTES} bytes")
    try:
        text = lock_path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        raise LockConfigError("LOCK_MALFORMED", f"unreadable lock: {exc}") from exc
    return parse_lock(text)


# --------------------------------------------------------------------------- verification


def _has_vendored_header(path: pathlib.Path) -> bool:
    try:
        with path.open("rb") as fh:
            for _ in range(HEADER_LINES):
                line = fh.readline(MAX_HEADER_LINE_BYTES)
                if not line:
                    return False
                if VENDORED_MARKER in line:
                    return True
    except OSError:
        return False
    return False


def find_vendored_files(root: pathlib.Path) -> list[str]:
    """Return sorted POSIX relpaths (from root) of files under skills/ with a vendored header."""
    skills_dir = root / "skills"
    found: list[str] = []
    if skills_dir.is_symlink() or not skills_dir.is_dir():
        return found
    for dirpath, dirnames, filenames in os.walk(skills_dir, followlinks=False):
        dirnames[:] = sorted(d for d in dirnames if d not in SCAN_SKIP_DIRS)
        base = pathlib.Path(dirpath)
        for name in sorted(filenames):
            fpath = base / name
            if fpath.is_symlink() or not fpath.is_file():
                continue
            if _has_vendored_header(fpath):
                found.append(fpath.relative_to(root).as_posix())
    return sorted(found)


def verify_lock(root: pathlib.Path | str, lock: dict[str, Any] | None = None) -> dict[str, Any]:
    """Verify the lock under ``root``. Returns {status, checked, errors, exit_code}.

    status: "ok" (exit 0) | "fail" (exit 1) | "error" (exit 2).
    """
    root_path = pathlib.Path(root).resolve()
    try:
        data = parse_lock(json.dumps(lock)) if lock is not None else load_lock(root_path)
        entries: dict[str, dict[str, str]] = data["entries"]
        targets = {
            name: resolve_confined(root_path, entry["vendoredAs"], name)
            for name, entry in entries.items()
        }
    except LockConfigError as exc:
        return {"status": "error", "checked": 0, "errors": [exc.as_error()], "exit_code": EXIT_CONFIG}

    errors: list[dict[str, str]] = []
    covered_files: set[str] = set()
    covered_dirs: list[str] = []

    for name in sorted(entries):
        entry = entries[name]
        target = targets[name]
        rel = pathlib.PurePosixPath(entry["vendoredAs"]).as_posix()
        if entry["license"] not in ALLOWED_LICENSES:
            errors.append(
                {
                    "code": "LICENSE_NOT_ALLOWED",
                    "entry": name,
                    "detail": f"license {entry['license']!r} not in {sorted(ALLOWED_LICENSES)}",
                }
            )
        if not target.exists() and not target.is_symlink():
            errors.append(
                {"code": "LOCK_MISSING_TARGET", "entry": name, "detail": f"missing path {rel}"}
            )
            continue
        if target.is_dir() and not target.is_symlink():
            covered_dirs.append(rel.rstrip("/") + "/")
        else:
            covered_files.add(rel)
        try:
            actual = compute_tree_hash(target)
        except (ValueError, OSError) as exc:
            errors.append({"code": "LOCK_HASH_MISMATCH", "entry": name, "detail": str(exc)})
            continue
        if actual != entry["sha256"].strip().lower():
            errors.append(
                {
                    "code": "LOCK_HASH_MISMATCH",
                    "entry": name,
                    "detail": f"{rel}: expected {entry['sha256']}, actual {actual}",
                }
            )

    for rel in find_vendored_files(root_path):
        if rel in covered_files or any(rel.startswith(d) for d in covered_dirs):
            continue
        errors.append(
            {
                "code": "UNLOCKED_VENDORED_FILE",
                "path": rel,
                "detail": f"'{VENDORED_MARKER.decode()}' header without a lock entry",
            }
        )

    status = "fail" if errors else "ok"
    return {
        "status": status,
        "checked": len(entries),
        "errors": errors,
        "exit_code": EXIT_FAIL if errors else EXIT_OK,
    }


def serialize_lock(data: dict[str, Any]) -> str:
    """Deterministic lock serialization: sorted keys, 2-space indent, trailing newline."""
    return json.dumps(data, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def update_entry(root: pathlib.Path | str, entry_name: str) -> dict[str, Any]:
    """Recompute one entry's sha256 and atomically rewrite the lock."""
    root_path = pathlib.Path(root).resolve()
    try:
        data = load_lock(root_path)
        entries = data["entries"]
        if entry_name not in entries:
            raise LockConfigError("LOCK_UNKNOWN_ENTRY", f"no entry named {entry_name!r}", entry_name)
        target = resolve_confined(root_path, entries[entry_name]["vendoredAs"], entry_name)
    except LockConfigError as exc:
        return {"status": "error", "checked": 0, "errors": [exc.as_error()], "exit_code": EXIT_CONFIG}

    if not target.exists():
        return {
            "status": "fail",
            "checked": 1,
            "errors": [
                {
                    "code": "LOCK_MISSING_TARGET",
                    "entry": entry_name,
                    "detail": f"missing path {entries[entry_name]['vendoredAs']}",
                }
            ],
            "exit_code": EXIT_FAIL,
        }
    try:
        new_hash = compute_tree_hash(target)
    except (ValueError, OSError) as exc:
        return {
            "status": "fail",
            "checked": 1,
            "errors": [{"code": "LOCK_HASH_MISMATCH", "entry": entry_name, "detail": str(exc)}],
            "exit_code": EXIT_FAIL,
        }
    entries[entry_name]["sha256"] = new_hash
    lock_path = root_path / LOCK_FILENAME
    fd, tmp_name = tempfile.mkstemp(prefix=".skills-lock.", suffix=".tmp", dir=str(root_path))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(serialize_lock(data))
        os.replace(tmp_name, lock_path)
    except BaseException:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise
    return {"status": "ok", "checked": 1, "errors": [], "exit_code": EXIT_OK, "updated": entry_name, "sha256": new_hash}


# --------------------------------------------------------------------------- CLI


def _emit(report: dict[str, Any], as_json: bool) -> None:
    public = {k: v for k, v in report.items() if k != "exit_code"}
    if as_json:
        print(json.dumps(public, indent=2, sort_keys=True))
        return
    if report["status"] == "ok":
        if "updated" in report:
            print(f"OK: updated {report['updated']} sha256={report['sha256']}")
        else:
            print(f"OK: {report['checked']} skills-lock entr(y/ies) verified")
        return
    label = "CONFIG_ERROR" if report["status"] == "error" else "FAIL"
    print(f"{label}: {len(report['errors'])} issue(s)", file=sys.stderr)
    for err in report["errors"]:
        where = err.get("entry") or err.get("path") or "-"
        print(f"  {err['code']} {where}: {err['detail']}", file=sys.stderr)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify skills-lock.json (sha256-tree-v1)")
    parser.add_argument("--root", default=".", help="Plugin root containing skills-lock.json")
    parser.add_argument("--json", action="store_true", help="Emit JSON report")
    parser.add_argument("--update", metavar="ENTRY", help="Recompute one entry's sha256 (writes)")
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return EXIT_CONFIG if exc.code else EXIT_OK

    root = pathlib.Path(args.root)
    if not root.is_dir():
        report = {
            "status": "error",
            "checked": 0,
            "errors": [{"code": "LOCK_MISSING", "detail": f"root is not a directory: {root}"}],
            "exit_code": EXIT_CONFIG,
        }
    elif args.update is not None:
        report = update_entry(root, args.update)
    else:
        report = verify_lock(root)
    _emit(report, args.json)
    return int(report["exit_code"])


if __name__ == "__main__":
    raise SystemExit(main())
