"""Recursive asset copying and web bundle staging helpers for mac_app.py."""

from __future__ import annotations

from pathlib import Path
import shutil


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


def copy_matching_files(
    source_dir: Path,
    dest_dir: Path,
    suffixes: frozenset[str],
    label: str,
    error_cls: type[RuntimeError],
) -> int:
    """Recursively copy matching files from ``source_dir`` to ``dest_dir`` safely."""
    if not source_dir.is_dir():
        raise error_cls(f"{label} directory not found: {source_dir}")
    dest_dir.mkdir(parents=True, exist_ok=True)
    seen_lower: set[str] = set()
    copied = 0
    for item in sorted(source_dir.rglob("*")):
        if item.is_file() and item.suffix.lower() in suffixes:
            rel_path = item.relative_to(source_dir)
            dest_name = unique_dest_name(rel_path, seen_lower)
            seen_lower.add(dest_name.lower())
            shutil.copy2(item, dest_dir / dest_name)
            copied += 1
    return copied
