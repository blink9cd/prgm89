"""Construct the XML Info.plist payload for the Prgm89 macOS Dock app."""

from __future__ import annotations

from pathlib import Path
import plistlib


def build_info_plist_bytes(
    *,
    display_name: str,
    executable_name: str,
    bundle_id: str,
    app_version: str,
    min_macos_version: str,
    support_dir: Path | None = None,
    default_support_dir: Path | None = None,
) -> bytes:
    """Return XML ``Info.plist`` bytes with modern UTIs and optional support-dir override."""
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
        "CFBundleVersion": "1",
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
    if support_dir is not None and support_dir != default_support_dir:
        payload["Prgm89SupportDir"] = str(support_dir)
    return plistlib.dumps(payload, fmt=plistlib.FMT_XML)
