"""Construct the XML Info.plist payload for the PRGM-89 macOS Dock app."""

from __future__ import annotations

import os
from pathlib import Path
import plistlib
import re
import stat
import tomllib

ABOUT_RELPATH = Path(".config") / "menubar_kit" / "about.toml"
MAX_ABOUT_BYTES = 4096
_BUILD_YEAR_RE = re.compile(r"^\d{4}(?:\.\d+)*$", re.ASCII)


def _has_control_char(value: str) -> bool:
    """Return True when ``value`` contains an ASCII control character."""
    return any(ord(ch) <= 0x1F or ord(ch) == 0x7F for ch in value)


def read_local_about_metadata(home: Path) -> dict[str, str]:
    """Read optional user-local About metadata from ``~/.config/menubar_kit/about.toml``.

    Maps ``credit`` to ``NSHumanReadableCopyright`` and ``build_year`` to
    ``CFBundleVersion``. Returns an empty dict when absent or unreadable.
    """
    path = home / ABOUT_RELPATH
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(path, flags)
    except OSError:
        return {}
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_ABOUT_BYTES:
            return {}
        raw = os.read(fd, MAX_ABOUT_BYTES + 1)
    finally:
        os.close(fd)
    if len(raw) > MAX_ABOUT_BYTES:  # pragma: no cover - TOCTOU race guard
        return {}
    try:
        parsed = tomllib.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, tomllib.TOMLDecodeError):
        return {}
    result: dict[str, str] = {}
    credit = parsed.get("credit")
    if isinstance(credit, str) and credit.strip() and not _has_control_char(credit):
        result["NSHumanReadableCopyright"] = credit
    build_year = parsed.get("build_year")
    if isinstance(build_year, str) and _BUILD_YEAR_RE.fullmatch(build_year):
        result["CFBundleVersion"] = build_year
    return result


def build_info_plist_bytes(
    *,
    display_name: str,
    executable_name: str,
    bundle_id: str,
    app_version: str,
    min_macos_version: str,
    build_version: str = "2027",
    copyright_text: str | None = None,
    support_dir: Path | None = None,
    default_support_dir: Path | None = None,
) -> bytes:
    """Return XML ``Info.plist`` bytes with modern UTIs and optional About metadata."""
    payload: dict[str, object] = {
        "CFBundleDevelopmentRegion": "en",
        "CFBundleDisplayName": display_name,
        "CFBundleExecutable": executable_name,
        "CFBundleIconFile": "AppIcon",
        "CFBundleIdentifier": bundle_id,
        "CFBundleInfoDictionaryVersion": "6.0",
        "CFBundleName": display_name,
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": app_version,
        "CFBundleVersion": build_version,
        "LSMinimumSystemVersion": min_macos_version,
        "NSHighResolutionCapable": True,
        "CFBundleDocumentTypes": [
            {
                "CFBundleTypeName": "TI-89 Program or Group",
                "CFBundleTypeExtensions": ["89g", "89p"],
                "LSItemContentTypes": [
                    "org.prgm89.group",
                    "org.prgm89.program",
                ],
                "CFBundleTypeRole": "Viewer",
                "LSHandlerRank": "Alternate",
            },
            {
                "CFBundleTypeName": "TiEmu Calculator Skin",
                "CFBundleTypeExtensions": ["skn"],
                "LSItemContentTypes": ["org.prgm89.skin"],
                "CFBundleTypeRole": "Viewer",
                "LSHandlerRank": "Alternate",
            },
        ],
        "UTImportedTypeDeclarations": [
            {
                "UTTypeIdentifier": "org.prgm89.group",
                "UTTypeDescription": "TI-89 Group File",
                "UTTypeConformsTo": ["public.data"],
                "UTTypeTagSpecification": {
                    "public.filename-extension": ["89g"],
                },
            },
            {
                "UTTypeIdentifier": "org.prgm89.program",
                "UTTypeDescription": "TI-89 Program File",
                "UTTypeConformsTo": ["public.data"],
                "UTTypeTagSpecification": {
                    "public.filename-extension": ["89p"],
                },
            },
            {
                "UTTypeIdentifier": "org.prgm89.skin",
                "UTTypeDescription": "TiEmu Calculator Skin",
                "UTTypeConformsTo": ["public.data"],
                "UTTypeTagSpecification": {
                    "public.filename-extension": ["skn"],
                },
            },
        ],
    }
    if copyright_text:
        payload["NSHumanReadableCopyright"] = copyright_text
    if support_dir is not None and support_dir != default_support_dir:
        payload["Prgm89SupportDir"] = str(support_dir)
    return plistlib.dumps(payload, fmt=plistlib.FMT_XML)
