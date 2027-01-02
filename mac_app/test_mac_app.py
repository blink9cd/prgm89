"""Unit tests for the Prgm89 macOS Dock app builder (mac_app.py)."""

from __future__ import annotations

import contextlib
import io
import plistlib
import shutil
import struct
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent / "tests"))
import mac_app
from _helpers import (
    FakeRunner,
    make_fake_project as _make_fake_project,
    write_utf8 as _write_utf8,
)
from test_mac_app_hardening import *  # noqa: F403 - grouped hardening suite


class TestMacAppBuilder(unittest.TestCase):
    """Tests covering icon rendering, plist, web bundle, build, install, and CLI."""

    def test_force_utf8_streams_handles_both_reconfigurable_and_plain(self) -> None:
        """force_utf8_streams calls reconfigure when present and skips plain objects."""
        seen: list[tuple[str, str]] = []

        class _Reconfigurable:
            def reconfigure(self, *, encoding: str, errors: str) -> None:
                seen.append((encoding, errors))

        mac_app.force_utf8_streams(_Reconfigurable(), object())
        self.assertEqual(seen, [("utf-8", "replace")])

    def test_render_prgm89_icon_png_valid_signature_and_dimensions(self) -> None:
        """Programmatic icon renderer emits a valid RGBA PNG with exact size."""
        png = mac_app.render_prgm89_icon_png(size=64)
        self.assertTrue(png.startswith(b"\x89PNG\r\n\x1a\n"))
        width, height = struct.unpack(">II", png[16:24])
        self.assertEqual((width, height), (64, 64))

    def test_build_icns_uses_bundled_icon_and_falls_back_when_missing(self) -> None:
        """build_icns prefers the bundled AppIcon.png and falls back when missing."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            runner = FakeRunner()
            mac_app.build_icns(root / "bundled.icns", runner=runner, base_size=32)
            self.assertTrue((root / "bundled.icns").is_file())
            mac_app.build_icns(
                root / "fallback.icns",
                runner=runner,
                base_size=32,
                icon_png=root / "does_not_exist.png",
            )
            self.assertTrue((root / "fallback.icns").is_file())

    def test_build_info_plist_document_types(self) -> None:
        """Generated Info.plist declares Dock app keys and .89g/.89p/.skn types."""
        with tempfile.TemporaryDirectory() as tmp:
            empty_home = Path(tmp)
            raw = mac_app.build_info_plist(about_home=empty_home)
        parsed = plistlib.loads(raw)
        self.assertEqual(parsed["CFBundleIdentifier"], mac_app.BUNDLE_ID)
        self.assertEqual(parsed["CFBundleName"], "PRGM-89")
        self.assertEqual(parsed["CFBundleDisplayName"], "PRGM-89")
        self.assertEqual(parsed["CFBundleVersion"], mac_app.APP_BUILD_YEAR)
        self.assertEqual(parsed["CFBundleExecutable"], mac_app.EXECUTABLE_NAME)
        self.assertEqual(parsed["CFBundleIconFile"], "AppIcon")
        self.assertNotIn("LSUIElement", parsed)
        self.assertNotIn("NSHumanReadableCopyright", parsed)
        extensions: set[str] = set()
        for doc_type in parsed["CFBundleDocumentTypes"]:
            extensions.update(doc_type["CFBundleTypeExtensions"])
        self.assertTrue({"89g", "89p", "skn"} <= extensions)

    def test_build_info_plist_reads_local_about_metadata(self) -> None:
        """Optional about.toml populates copyright and build year; bad inputs are ignored."""
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            cfg = home / ".config" / "menubar_kit" / "about.toml"
            cfg.parent.mkdir(parents=True)
            _write_utf8(
                cfg,
                'credit = "Copyright 2027 Example Author"\nbuild_year = "2027"\n',
            )
            parsed = plistlib.loads(mac_app.build_info_plist(about_home=home))
            self.assertEqual(
                parsed["NSHumanReadableCopyright"], "Copyright 2027 Example Author"
            )
            self.assertEqual(parsed["CFBundleVersion"], "2027")

            # Invalid TOML, oversized files, and invalid values fall back safely
            _write_utf8(cfg, "not = [valid toml")
            self.assertEqual(mac_app.read_local_about_metadata(home), {})
            _write_utf8(cfg, "x" * 5000)
            self.assertEqual(mac_app.read_local_about_metadata(home), {})
            _write_utf8(cfg, 'credit = "bad\\u0007"\nbuild_year = "nope"\n')
            self.assertEqual(mac_app.read_local_about_metadata(home), {})

    def test_copy_web_bundle_copies_expected_files(self) -> None:
        """Web bundle copies .js/.css from src, bundled demos, and app shell."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            project = _make_fake_project(root / "proj")
            dest = root / "web"
            mac_app.copy_web_bundle(project, dest)
            self.assertTrue((dest / "src" / "index.js").is_file())
            self.assertTrue((dest / "src" / "player" / "prgm89-player.css").is_file())
            self.assertFalse((dest / "src" / "README.txt").exists())
            self.assertTrue((dest / "samples" / "demo_snake89.89p").is_file())
            self.assertTrue((dest / "samples" / "demo_hello.89p").is_file())
            self.assertTrue((dest / "mac_app" / "app_page.html").is_file())
            self.assertTrue((dest / "mac_app" / "app_page.css").is_file())
            self.assertTrue((dest / "mac_app" / "app_boot.js").is_file())

    def test_copy_web_bundle_missing_source_raises(self) -> None:
        """Missing required source directory or file raises BuildError."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            empty_project = root / "empty"
            empty_project.mkdir()
            with self.assertRaisesRegex(mac_app.BuildError, "Missing required source"):
                mac_app.copy_web_bundle(empty_project, root / "web")

            partial = _make_fake_project(root / "partial")
            (partial / "samples" / "demo_hello.89p").unlink()
            with self.assertRaisesRegex(mac_app.BuildError, "Missing required file"):
                mac_app.copy_web_bundle(partial, root / "web2")

    def test_build_icns_runs_sips_and_iconutil(self) -> None:
        """Icon builder invokes sips for every iconset size then iconutil."""
        with tempfile.TemporaryDirectory() as tmp:
            runner = FakeRunner()
            out_icns = Path(tmp) / "AppIcon.icns"
            mac_app.build_icns(out_icns, runner=runner, base_size=64)
            self.assertTrue(out_icns.is_file())
            tools = [Path(call[0]).name for call in runner.calls]
            self.assertEqual(tools.count("sips"), len(mac_app.ICONSET_SPECS))
            self.assertEqual(tools[-1], "iconutil")

    def test_build_icns_failure_raises(self) -> None:
        """Failing sips or iconutil raises BuildError."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaisesRegex(mac_app.BuildError, "sips failed"):
                mac_app.build_icns(
                    root / "AppIcon.icns",
                    runner=FakeRunner(fail_tool="sips"),
                    base_size=32,
                )
            with self.assertRaisesRegex(mac_app.BuildError, "iconutil failed"):
                mac_app.build_icns(
                    root / "AppIcon.icns",
                    runner=FakeRunner(fail_tool="iconutil"),
                    base_size=32,
                )

    def test_compile_swift_app_and_codesign_errors(self) -> None:
        """Failing swiftc (core or app), missing source, or codesign raises BuildError."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaisesRegex(mac_app.BuildError, "Missing Swift source"):
                mac_app.compile_swift_app(
                    root / "missing_pkg", root / "Prgm89", runner=FakeRunner()
                )
            project = _make_fake_project(root / "proj")
            pkg_dir = project / "mac_app" / "app"
            with self.assertRaisesRegex(mac_app.BuildError, "swiftc failed \\(core\\)"):
                mac_app.compile_swift_app(
                    pkg_dir,
                    root / "Prgm89",
                    runner=FakeRunner(fail_tool="swiftc", fail_call_index=0),
                )
            with self.assertRaisesRegex(mac_app.BuildError, "swiftc failed \\(app\\)"):
                mac_app.compile_swift_app(
                    pkg_dir,
                    root / "Prgm89",
                    runner=FakeRunner(fail_tool="swiftc", fail_call_index=1),
                )
            with self.assertRaisesRegex(mac_app.BuildError, "codesign failed"):
                mac_app.codesign_bundle(
                    root / "Prgm89.app", runner=FakeRunner(fail_tool="codesign")
                )

    def test_compile_swift_app_passes_swift_version_6(self) -> None:
        """compile_swift_app passes -swift-version 6 to both core and app swiftc calls."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            project = _make_fake_project(root / "proj")
            pkg_dir = project / "mac_app" / "app"
            runner = FakeRunner()
            mac_app.compile_swift_app(pkg_dir, root / "Prgm89", runner=runner)
            self.assertEqual(len(runner.calls), 2)
            for call in runner.calls:
                idx = call.index("-swift-version")
                self.assertEqual(call[idx + 1], "6")

    def test_install_user_assets_filters_extensions(self) -> None:
        """Only .skn and .89g/.89p files are copied into Application Support."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            skins = root / "skins_src"
            skins.mkdir()
            (skins / "ultra_sharp.skn").write_bytes(b"skin")
            _write_utf8(skins / "notes.txt", "ignore")
            (skins / "subdir").mkdir()

            games = root / "games_src"
            games.mkdir()
            (games / "quest.89g").write_bytes(b"game1")
            (games / "demo.89P").write_bytes(b"game2")
            _write_utf8(games / "readme.md", "ignore")

            support = root / "support"
            copied_skins, copied_games = mac_app.install_user_assets(
                support, skins_dir=skins, games_dir=games
            )
            self.assertEqual(copied_skins, 1)
            self.assertEqual(copied_games, 2)
            self.assertTrue((support / "skins" / "ultra_sharp.skn").is_file())
            self.assertFalse((support / "skins" / "notes.txt").exists())
            self.assertTrue((support / "games" / "quest.89g").is_file())
            self.assertTrue((support / "games" / "demo.89P").is_file())
            self.assertFalse((support / "games" / "readme.md").exists())
            self.assertEqual(
                mac_app.install_user_assets(
                    root / "support_skins_only", skins_dir=skins, games_dir=None
                ),
                (1, 0),
            )

    def test_install_user_assets_missing_dir_raises(self) -> None:
        """Non-existent skins or games source directory raises BuildError."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaisesRegex(mac_app.BuildError, "Skins directory"):
                mac_app.install_user_assets(
                    root / "support", skins_dir=root / "nope", games_dir=None
                )
            with self.assertRaisesRegex(mac_app.BuildError, "Games directory"):
                mac_app.install_user_assets(
                    root / "support", skins_dir=None, games_dir=root / "nope"
                )

    def test_build_and_install_replaces_existing_bundle(self) -> None:
        """Full build creates a signed .app bundle and replaces any prior install."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            project = _make_fake_project(root / "proj")
            install_dir = root / "Applications"
            existing = install_dir / mac_app.APP_BUNDLE_NAME
            (existing / "Contents").mkdir(parents=True)
            _write_utf8(existing / "Contents" / "stale.txt", "old")

            runner = FakeRunner()
            bundle = mac_app.build_and_install(
                project_root=project,
                install_dir=install_dir,
                runner=runner,
                icon_size=32,
            )
            self.assertEqual(bundle, existing)
            self.assertTrue(
                (bundle / "Contents" / "MacOS" / mac_app.EXECUTABLE_NAME).is_file()
            )
            self.assertTrue((bundle / "Contents" / "Info.plist").is_file())
            self.assertTrue(
                (bundle / "Contents" / "Resources" / "AppIcon.icns").is_file()
            )
            self.assertTrue(
                (
                    bundle
                    / "Contents"
                    / "Resources"
                    / "web"
                    / "mac_app"
                    / "app_page.html"
                ).is_file()
            )
            self.assertFalse((bundle / "Contents" / "stale.txt").exists())

    def test_uninstall_app_present_and_absent(self) -> None:
        """Uninstall removes an installed bundle and returns False when absent."""
        with tempfile.TemporaryDirectory() as tmp:
            install_dir = Path(tmp) / "Applications"
            self.assertFalse(mac_app.uninstall_app(install_dir))
            bundle = install_dir / mac_app.APP_BUNDLE_NAME
            bundle.mkdir(parents=True)
            self.assertTrue(mac_app.uninstall_app(install_dir))
            self.assertFalse(bundle.exists())

    def test_cli_main_build_install_uninstall_and_errors(self) -> None:
        """CLI main handles build-only, full install with assets, uninstall, errors."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            project = _make_fake_project(root / "proj")
            install_dir = root / "Applications"
            support_dir = root / "Support"
            skins_dir = root / "skins"
            skins_dir.mkdir()
            (skins_dir / "ti89.skn").write_bytes(b"skin")
            games_dir = root / "games"
            games_dir.mkdir()
            (games_dir / "demo.89p").write_bytes(b"game")
            runner = FakeRunner()

            out_buf = io.StringIO()
            err_buf = io.StringIO()
            with (
                contextlib.redirect_stdout(out_buf),
                contextlib.redirect_stderr(err_buf),
            ):
                rc = mac_app.main(
                    [
                        "--install-dir",
                        str(install_dir),
                        "--support-dir",
                        str(support_dir),
                        "--skins-dir",
                        str(skins_dir),
                        "--build-only",
                    ],
                    project_root=project,
                    runner=runner,
                    icon_size=32,
                )
            self.assertEqual(rc, 0)
            self.assertFalse((support_dir / "skins" / "ti89.skn").exists())

            out_buf = io.StringIO()
            with contextlib.redirect_stdout(out_buf):
                rc = mac_app.main(
                    [
                        "--install-dir",
                        str(install_dir),
                        "--support-dir",
                        str(support_dir),
                        "--skins-dir",
                        str(skins_dir),
                        "--games-dir",
                        str(games_dir),
                    ],
                    project_root=project,
                    runner=runner,
                    icon_size=32,
                )
            self.assertEqual(rc, 0)
            self.assertTrue((support_dir / "skins" / "ti89.skn").is_file())
            self.assertTrue((support_dir / "games" / "demo.89p").is_file())

            out_buf = io.StringIO()
            with contextlib.redirect_stdout(out_buf):
                rc = mac_app.main(
                    ["--install-dir", str(install_dir), "--uninstall"],
                    project_root=project,
                    runner=runner,
                )
            self.assertEqual(rc, 0)
            self.assertIn("Removed", out_buf.getvalue())

            out_buf = io.StringIO()
            with contextlib.redirect_stdout(out_buf):
                rc = mac_app.main(
                    ["--install-dir", str(install_dir), "--uninstall"],
                    project_root=project,
                    runner=runner,
                )
            self.assertEqual(rc, 0)
            self.assertIn("Nothing to remove", out_buf.getvalue())

            err_buf = io.StringIO()
            with contextlib.redirect_stderr(err_buf):
                rc = mac_app.main(
                    ["--install-dir", str(install_dir)],
                    project_root=project,
                    runner=FakeRunner(fail_tool="swiftc"),
                    icon_size=32,
                )
            self.assertEqual(rc, 1)
            self.assertIn("swiftc failed", err_buf.getvalue())

    def test_cli_help_includes_defaults_and_prerequisites(self) -> None:
        """--help documents defaults and Prerequisites epilog."""
        out_buf = io.StringIO()
        with contextlib.redirect_stdout(out_buf):
            with self.assertRaises(SystemExit) as ctx:
                mac_app.main(["--help"])
        self.assertEqual(ctx.exception.code, 0)
        out = out_buf.getvalue()
        for token in (
            "--install-dir",
            "--skins-dir",
            "--games-dir",
            "--support-dir",
            "--build-only",
            "--uninstall",
            "Prerequisites:",
        ):
            self.assertIn(token, out)

    def test_default_runner_executes_command(self) -> None:
        """Default subprocess runner executes a real command cleanly."""
        result = mac_app.default_runner(
            [sys.executable, "-c", "print('ok')"], timeout=10.0
        )
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout.strip(), "ok")

    def test_swift_sources_compile_when_swiftc_available(self) -> None:
        """Real swiftc compiles Prgm89Core and Prgm89App cleanly."""
        if shutil.which("swiftc") is None:  # pragma: no cover - non-macOS hosts
            self.skipTest("swiftc not available")
        pkg_dir = Path(__file__).resolve().parent / "app"
        with tempfile.TemporaryDirectory(prefix="prgm89_swift_tc_") as tmp:
            out_bin = Path(tmp) / "Prgm89"
            mac_app.compile_swift_app(pkg_dir, out_bin)
            self.assertTrue(out_bin.is_file())


if __name__ == "__main__":  # pragma: no cover - direct test invocation
    unittest.main()
