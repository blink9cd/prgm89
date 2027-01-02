"""Build, sign, and install the standalone Prgm89 macOS Dock app."""

from __future__ import annotations

import argparse
from collections.abc import Callable, Sequence
import os
from pathlib import Path
import platform
import shutil
import signal
import subprocess
import sys
import tempfile

_SRC_DIR = str(Path(__file__).resolve().parent / "src")
if _SRC_DIR not in sys.path:  # pragma: no cover - already on path under mypy/reimport
    sys.path.insert(0, _SRC_DIR)

from asset_copy import copy_matching_files  # noqa: E402 - sibling src/ module
from icon_render import render_prgm89_icon_png  # noqa: E402 - sibling src/ module
from plist_builder import (  # noqa: E402 - sibling src/ module
    build_info_plist_bytes,
    read_local_about_metadata,
)

APP_DISPLAY_NAME = "PRGM-89"
APP_BUNDLE_NAME = "Prgm89.app"
EXECUTABLE_NAME = "Prgm89"
BUNDLE_ID = "org.prgm89.app"
APP_VERSION = "0.2.0"
APP_BUILD_YEAR = "2027"
MIN_MACOS_VERSION = "14.0"

DEFAULT_INSTALL_DIR = Path.home() / "Applications"
DEFAULT_SUPPORT_DIR = Path.home() / "Library" / "Application Support" / "Prgm89"
DEFAULT_ICON_PNG = Path(__file__).resolve().parent / "assets" / "AppIcon.png"

SWIFT_TIMEOUT_S = 180.0
TOOL_TIMEOUT_S = 60.0

WEB_SRC_SUFFIXES = frozenset({".js", ".css"})
SKIN_SUFFIXES = frozenset({".skn"})
GAME_SUFFIXES = frozenset({".89g", ".89p"})

ICONSET_SPECS: tuple[tuple[int, int], ...] = tuple(
    (pt, scale) for pt in (16, 32, 128, 256, 512) for scale in (1, 2)
)

Runner = Callable[..., subprocess.CompletedProcess[str]]


class BuildError(RuntimeError):
    """Raised when a build, asset copy, or signing step fails."""


def force_utf8_streams(*streams: object) -> None:
    """Reconfigure standard text streams to UTF-8 when supported."""
    for stream in streams:
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            reconfigure(encoding="utf-8", errors="replace")


def default_runner(
    args: list[str], *, timeout: float
) -> subprocess.CompletedProcess[str]:
    """Run an external tool in its own process group with a strict timeout."""
    with subprocess.Popen(
        args,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        start_new_session=(sys.platform != "win32"),
    ) as proc:
        try:
            stdout, stderr = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired as exc:  # pragma: no cover - timeout safety
            if sys.platform != "win32":
                os.killpg(proc.pid, signal.SIGKILL)
            else:
                proc.kill()
            proc.communicate()
            raise BuildError(
                f"Command timed out after {timeout:.0f}s: {args[0]}"
            ) from exc
        return subprocess.CompletedProcess(
            args, proc.returncode, stdout=stdout, stderr=stderr
        )


def _iconset_filename(points: int, scale: int) -> str:
    """Return Apple's iconset PNG filename for ``points`` and ``scale``."""
    suffix = "@2x" if scale == 2 else ""
    return f"icon_{points}x{points}{suffix}.png"


def build_icns(
    output_icns: Path,
    *,
    runner: Runner = default_runner,
    base_size: int = 1024,
    icon_png: Path | None = None,
) -> None:
    """Generate ``AppIcon.icns`` from ``AppIcon.png`` (or fallback), ``sips``, and ``iconutil``."""
    output_icns.parent.mkdir(parents=True, exist_ok=True)
    source_png = DEFAULT_ICON_PNG if icon_png is None else icon_png
    with tempfile.TemporaryDirectory(prefix="prgm89_icon_") as tmp:
        tmp_dir = Path(tmp)
        base_png = tmp_dir / "base.png"
        if source_png.is_file():
            base_png.write_bytes(source_png.read_bytes())
        else:
            base_png.write_bytes(render_prgm89_icon_png(size=base_size))
        iconset = tmp_dir / "AppIcon.iconset"
        iconset.mkdir()

        for points, scale in ICONSET_SPECS:
            filename = _iconset_filename(points, scale)
            px = str(points * scale)
            proc = runner(
                [
                    "/usr/bin/sips",
                    "-z",
                    px,
                    px,
                    str(base_png),
                    "--out",
                    str(iconset / filename),
                ],
                timeout=TOOL_TIMEOUT_S,
            )
            if proc.returncode != 0:
                raise BuildError(f"sips failed for {filename}: {proc.stderr.strip()}")

        proc = runner(
            ["/usr/bin/iconutil", "-c", "icns", str(iconset), "-o", str(output_icns)],
            timeout=TOOL_TIMEOUT_S,
        )
        if proc.returncode != 0:
            raise BuildError(f"iconutil failed: {proc.stderr.strip()}")


def build_info_plist(
    *, support_dir: Path | None = None, about_home: Path | None = None
) -> bytes:
    """Construct the XML ``Info.plist`` for the PRGM-89 Dock app."""
    about = read_local_about_metadata(Path.home() if about_home is None else about_home)
    return build_info_plist_bytes(
        display_name=APP_DISPLAY_NAME,
        executable_name=EXECUTABLE_NAME,
        bundle_id=BUNDLE_ID,
        app_version=APP_VERSION,
        build_version=about.get("CFBundleVersion", APP_BUILD_YEAR),
        copyright_text=about.get("NSHumanReadableCopyright"),
        min_macos_version=MIN_MACOS_VERSION,
        support_dir=support_dir,
        default_support_dir=DEFAULT_SUPPORT_DIR,
    )


def copy_web_bundle(project_root: Path, dest_web_dir: Path) -> None:
    """Copy the standalone ``<prgm89-player>`` web assets into ``dest_web_dir``."""
    src_dir = project_root / "src"
    if not src_dir.is_dir():
        raise BuildError(f"Missing required source directory: {src_dir}")
    for path in sorted(src_dir.rglob("*")):
        if (
            not path.is_symlink()
            and path.is_file()
            and path.suffix.lower() in WEB_SRC_SUFFIXES
        ):
            target = dest_web_dir / path.relative_to(project_root)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, target)

    required_files = (
        Path("samples") / "demo_snake89.89p",
        Path("samples") / "demo_hello.89p",
        Path("mac_app") / "app_page.html",
        Path("mac_app") / "app_page.css",
        Path("mac_app") / "app_boot.js",
    )
    for rel in required_files:
        src_file = project_root / rel
        if src_file.is_symlink() or not src_file.is_file():
            raise BuildError(f"Missing required file: {src_file}")
        target = dest_web_dir / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_file, target)


def _discover_swift_sources(sources_dir: Path) -> list[Path]:
    """Return sorted ``.swift`` files under ``sources_dir`` or raise ``BuildError``."""
    sources = (
        sorted(p for p in sources_dir.rglob("*.swift") if p.is_file())
        if sources_dir.is_dir()
        else []
    )
    if not sources:
        raise BuildError(f"Missing Swift source files in: {sources_dir}")
    return sources


def _swift_target_triple() -> str:
    """Return the macOS Swift compiler target triple for the host architecture."""
    arch = platform.machine() or "arm64"
    return f"{arch}-apple-macos{MIN_MACOS_VERSION}"


def compile_swift_app(
    app_package_dir: Path,
    output_binary: Path,
    *,
    runner: Runner = default_runner,
) -> None:
    """Compile ``Prgm89Core`` and ``Prgm89App`` into ``output_binary``."""
    core_sources = _discover_swift_sources(app_package_dir / "Sources" / "Prgm89Core")
    app_sources = _discover_swift_sources(app_package_dir / "Sources" / "Prgm89App")
    swiftc = shutil.which("swiftc") or "/usr/bin/swiftc"
    target_triple = _swift_target_triple()

    output_binary.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="prgm89_swift_build_") as build_tmp:
        build_dir = Path(build_tmp)
        cache_dir = str(build_dir / "ModuleCache")
        core_obj = str(build_dir / "Prgm89Core.o")
        core_mod = str(build_dir / "Prgm89Core.swiftmodule")

        core_cmd = [
            swiftc,
            "-swift-version",
            "6",
            "-O",
            "-target",
            target_triple,
            "-parse-as-library",
            "-module-name",
            "Prgm89Core",
            "-emit-module",
            "-emit-module-path",
            core_mod,
            "-emit-object",
            "-o",
            core_obj,
            "-module-cache-path",
            cache_dir,
            *(str(src) for src in core_sources),
        ]
        core_proc = runner(core_cmd, timeout=SWIFT_TIMEOUT_S)
        if core_proc.returncode != 0:
            raise BuildError(f"swiftc failed (core): {core_proc.stderr.strip()}")

        app_cmd = [
            swiftc,
            "-swift-version",
            "6",
            "-O",
            "-target",
            target_triple,
            "-I",
            str(build_dir),
            "-module-cache-path",
            cache_dir,
            *(str(src) for src in app_sources),
            core_obj,
            "-o",
            str(output_binary),
            "-framework",
            "Cocoa",
            "-framework",
            "WebKit",
            "-framework",
            "UniformTypeIdentifiers",
        ]
        app_proc = runner(app_cmd, timeout=SWIFT_TIMEOUT_S)
        if app_proc.returncode != 0:
            raise BuildError(f"swiftc failed (app): {app_proc.stderr.strip()}")


def codesign_bundle(bundle_path: Path, *, runner: Runner = default_runner) -> None:
    """Ad-hoc codesign the assembled ``.app`` bundle."""
    proc = runner(
        ["/usr/bin/codesign", "--force", "--sign", "-", str(bundle_path)],
        timeout=TOOL_TIMEOUT_S,
    )
    if proc.returncode != 0:
        raise BuildError(f"codesign failed: {proc.stderr.strip()}")


def install_user_assets(
    support_dir: Path,
    *,
    skins_dir: Path | None,
    games_dir: Path | None,
) -> tuple[int, int]:
    """Copy runtime-only user ``.skn`` and ``.89g``/``.89p`` files into Application Support."""
    copied_skins = 0
    copied_games = 0
    if skins_dir is not None:
        copied_skins = copy_matching_files(
            skins_dir,
            support_dir / "skins",
            SKIN_SUFFIXES,
            "Skins",
            BuildError,
            max_bytes=4 * 1024 * 1024,
        )
    if games_dir is not None:
        copied_games = copy_matching_files(
            games_dir,
            support_dir / "games",
            GAME_SUFFIXES,
            "Games",
            BuildError,
            max_bytes=512 * 1024,
        )
    return copied_skins, copied_games


def _replace_bundle_atomically(
    staged_bundle: Path, final_bundle: Path, stage_dir: Path
) -> None:
    """Swap ``staged_bundle`` into ``final_bundle``, restoring a backup on error."""
    if not final_bundle.exists():
        shutil.move(str(staged_bundle), str(final_bundle))
        return
    backup_bundle = stage_dir / f".backup_{APP_BUNDLE_NAME}"
    shutil.move(str(final_bundle), str(backup_bundle))
    try:
        shutil.move(str(staged_bundle), str(final_bundle))
    except Exception:
        shutil.move(str(backup_bundle), str(final_bundle))
        raise


def build_and_install(
    *,
    project_root: Path,
    install_dir: Path,
    runner: Runner = default_runner,
    icon_size: int = 1024,
    support_dir: Path | None = None,
) -> Path:
    """Build, sign, and place ``Prgm89.app`` inside ``install_dir``."""
    install_dir.mkdir(parents=True, exist_ok=True)
    app_pkg_dir = project_root / "mac_app" / "app"
    final_bundle = install_dir / APP_BUNDLE_NAME

    with tempfile.TemporaryDirectory(
        prefix=".prgm89_stage_", dir=install_dir
    ) as stage_tmp:
        stage_dir = Path(stage_tmp)
        staged_bundle = stage_dir / APP_BUNDLE_NAME
        contents = staged_bundle / "Contents"
        macos_dir = contents / "MacOS"
        resources_dir = contents / "Resources"
        macos_dir.mkdir(parents=True)
        resources_dir.mkdir(parents=True)

        compile_swift_app(app_pkg_dir, macos_dir / EXECUTABLE_NAME, runner=runner)
        copy_web_bundle(project_root, resources_dir / "web")
        build_icns(resources_dir / "AppIcon.icns", runner=runner, base_size=icon_size)
        (contents / "Info.plist").write_bytes(build_info_plist(support_dir=support_dir))
        codesign_bundle(staged_bundle, runner=runner)
        _replace_bundle_atomically(staged_bundle, final_bundle, stage_dir)
    return final_bundle


def uninstall_app(install_dir: Path) -> bool:
    """Remove ``Prgm89.app`` from ``install_dir`` if present."""
    bundle = install_dir / APP_BUNDLE_NAME
    if not bundle.exists():
        return False
    shutil.rmtree(bundle)
    return True


def build_parser() -> argparse.ArgumentParser:
    """Construct the named-option CLI parser with live defaults and prerequisites."""
    parser = argparse.ArgumentParser(
        description=(
            "Build, ad-hoc codesign, and install the standalone Prgm89 macOS Dock app."
        ),
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
        epilog=(
            "Prerequisites: macOS 14.0+, Python 3.11+, and Apple Command Line "
            "Tools (swiftc, codesign, sips, iconutil)."
        ),
    )
    parser.add_argument(
        "--install-dir",
        type=Path,
        default=DEFAULT_INSTALL_DIR,
        help="Destination folder for Prgm89.app.",
    )
    parser.add_argument(
        "--skins-dir",
        type=Path,
        default=None,
        help="Optional folder of .skn files to copy into Application Support.",
    )
    parser.add_argument(
        "--games-dir",
        type=Path,
        default=None,
        help="Optional folder of .89g/.89p files to copy into Application Support.",
    )
    parser.add_argument(
        "--support-dir",
        type=Path,
        default=DEFAULT_SUPPORT_DIR,
        help="Application Support directory for runtime user skins and games.",
    )
    parser.add_argument(
        "--build-only",
        action="store_true",
        help="Build and sign into --install-dir without copying user skins/games.",
    )
    parser.add_argument(
        "--uninstall",
        action="store_true",
        help="Remove Prgm89.app from --install-dir.",
    )
    return parser


def main(
    argv: Sequence[str] | None = None,
    *,
    project_root: Path | None = None,
    runner: Runner = default_runner,
    icon_size: int = 1024,
) -> int:
    """CLI entry point for building, installing, or uninstalling Prgm89.app."""
    force_utf8_streams(sys.stdout, sys.stderr)
    args = build_parser().parse_args(argv)
    install_dir = args.install_dir.expanduser()
    support_dir = args.support_dir.expanduser().resolve()
    root = (
        project_root
        if project_root is not None
        else Path(__file__).resolve().parent.parent
    )

    if args.uninstall:
        msg = (
            f"Removed {install_dir / APP_BUNDLE_NAME}"
            if uninstall_app(install_dir)
            else f"Nothing to remove at {install_dir / APP_BUNDLE_NAME}"
        )
        print(msg)
        return 0

    try:
        bundle = build_and_install(
            project_root=root,
            install_dir=install_dir,
            runner=runner,
            icon_size=icon_size,
            support_dir=support_dir,
        )
        if not args.build_only and (
            args.skins_dir is not None or args.games_dir is not None
        ):
            skins_dir = args.skins_dir.expanduser() if args.skins_dir else None
            games_dir = args.games_dir.expanduser() if args.games_dir else None
            skins_n, games_n = install_user_assets(
                support_dir, skins_dir=skins_dir, games_dir=games_dir
            )
            print(
                f"Installed {skins_n} skin(s) and {games_n} game(s) into {support_dir}"
            )
    except BuildError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    print(f"Built and signed {bundle}")
    return 0


if __name__ == "__main__":  # pragma: no cover - CLI entry point
    raise SystemExit(main())
