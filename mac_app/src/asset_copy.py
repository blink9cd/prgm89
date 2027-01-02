"""Recursive asset copying and web bundle staging helpers for mac_app.py."""

from __future__ import annotations

import os
from pathlib import Path
import stat
import tempfile


def unique_dest_name(rel_path: Path, seen_lower: set[str]) -> str:
    """Return a deterministic collision-free destination filename for ``rel_path``."""
    candidate = rel_path.name
    if candidate.lower() not in seen_lower:
        return candidate
    disambiguated = "__".join(rel_path.parts)
    if disambiguated.lower() not in seen_lower:
        return disambiguated
    base = Path(disambiguated)
    index = 2
    while True:
        numbered = f"{base.stem}_{index}{base.suffix}"
        if numbered.lower() not in seen_lower:
            return numbered
        index += 1


def _read_regular_file(
    path: Path,
    max_bytes: int | None,
    error_cls: type[RuntimeError],
) -> bytes:
    """Read a regular non-symlink file, enforcing ``max_bytes`` when set."""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    fd = os.open(path, flags)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):  # pragma: no cover - non-regular race
            raise error_cls(f"Not a regular file: {path}")
        if max_bytes is not None and st.st_size > max_bytes:
            raise error_cls(f"File exceeds {max_bytes}-byte limit: {path}")
        with os.fdopen(fd, "rb") as handle:
            fd = -1
            if max_bytes is None:
                return handle.read()
            data = handle.read(max_bytes + 1)
            if len(data) > max_bytes:  # pragma: no cover - TOCTOU growth after fstat
                raise error_cls(f"File exceeds {max_bytes}-byte limit: {path}")
            return data
    finally:
        if fd >= 0:
            os.close(fd)


def _write_file_atomically(
    dest: Path,
    data: bytes,
    error_cls: type[RuntimeError],
) -> None:
    """Atomically write ``data`` to ``dest``, refusing symlink destinations."""
    if dest.is_symlink():
        raise error_cls(f"Refusing to overwrite symlink destination: {dest}")
    fd, tmp_name = tempfile.mkstemp(prefix=".prgm89_copy_", dir=dest.parent)
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        os.replace(tmp_path, dest)
    except BaseException:  # pragma: no cover - filesystem error cleanup
        tmp_path.unlink(missing_ok=True)
        raise


def copy_matching_files(
    source_dir: Path,
    dest_dir: Path,
    suffixes: frozenset[str],
    label: str,
    error_cls: type[RuntimeError],
    *,
    max_bytes: int | None = None,
) -> int:
    """Recursively copy matching regular files from ``source_dir`` to ``dest_dir``."""
    if not source_dir.is_dir():
        raise error_cls(f"{label} directory not found: {source_dir}")
    dest_dir.mkdir(parents=True, exist_ok=True)
    seen_lower: set[str] = set()
    copied = 0
    for item in sorted(source_dir.rglob("*")):
        if item.is_symlink() or not item.is_file():
            continue
        if item.suffix.lower() not in suffixes:
            continue
        rel_path = item.relative_to(source_dir)
        dest_name = unique_dest_name(rel_path, seen_lower)
        seen_lower.add(dest_name.lower())
        data = _read_regular_file(item, max_bytes, error_cls)
        _write_file_atomically(dest_dir / dest_name, data, error_cls)
        copied += 1
    return copied
