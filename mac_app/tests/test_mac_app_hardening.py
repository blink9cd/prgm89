"""Hardening unit tests for mac_app.py (recursive assets, plist UTIs, build safety)."""

from __future__ import annotations

import plistlib
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import asset_copy
import mac_app
from _helpers import (
    FakeRunner,
    make_fake_project as _make_fake_project,
    write_utf8 as _write_utf8,
)


class TestMacAppHardening(unittest.TestCase):
    """Tests for recursive asset copy, UTI plist, dynamic Swift build, and atomic swap."""

    def test_install_user_assets_recurses_and_disambiguates_collisions(self) -> None:
        """Nested assets are copied recursively and collisions are disambiguated."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            games = root / "games_src"
            (games / "pack_a").mkdir(parents=True)
            (games / "pack_b").mkdir(parents=True)
            (games / "fake_dir.89g").mkdir(parents=True)

            (games / "pack_a" / "quest.89g").write_bytes(b"first")
            (games / "pack_b" / "quest.89g").write_bytes(b"second")
            # Pre-seed files whose names collide with disambiguated & _2 forms.
            (games / "pack_b__quest.89g").write_bytes(b"literal")
            (games / "pack_b__quest_2.89g").write_bytes(b"numbered2")

            support = root / "support"
            skins_n, games_n = mac_app.install_user_assets(
                support, skins_dir=None, games_dir=games
            )
            self.assertEqual((skins_n, games_n), (0, 4))
            copied = sorted(p.name for p in (support / "games").iterdir())
            self.assertEqual(len(copied), 4)
            contents = {(support / "games" / name).read_bytes() for name in copied}
            self.assertEqual(contents, {b"first", b"second", b"literal", b"numbered2"})

        self.assertEqual(
            asset_copy.unique_dest_name(
                Path("pack_b/quest.89g"),
                {"quest.89g", "pack_b__quest.89g", "pack_b__quest_2.89g"},
            ),
            "pack_b__quest_3.89g",
        )

    def test_build_info_plist_utis_and_support_dir_override(self) -> None:
        """Info.plist declares UTImportedTypeDeclarations and optional Prgm89SupportDir."""
        default_plist = plistlib.loads(mac_app.build_info_plist())
        self.assertNotIn("Prgm89SupportDir", default_plist)

        utis = {
            entry["UTTypeIdentifier"]: entry
            for entry in default_plist["UTImportedTypeDeclarations"]
        }
        self.assertEqual(
            set(utis.keys()),
            {"org.prgm89.group", "org.prgm89.program", "org.prgm89.skin"},
        )
        content_types: set[str] = set()
        for doc_type in default_plist["CFBundleDocumentTypes"]:
            content_types.update(doc_type["LSItemContentTypes"])
        self.assertEqual(content_types, set(utis.keys()))

        custom_support = Path("/tmp/custom_prgm89_support")
        custom_plist = plistlib.loads(
            mac_app.build_info_plist(support_dir=custom_support)
        )
        self.assertEqual(custom_plist["Prgm89SupportDir"], str(custom_support))

    def test_compile_swift_app_discovers_all_sources_and_sets_target(self) -> None:
        """compile_swift_app compiles every .swift file in Core/App with -target."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            project = _make_fake_project(root / "proj")
            pkg_dir = project / "mac_app" / "app"
            extra_core = pkg_dir / "Sources" / "Prgm89Core" / "Extra.swift"
            extra_app = pkg_dir / "Sources" / "Prgm89App" / "SchemeHandler.swift"
            _write_utf8(extra_core, "import Foundation\n")
            _write_utf8(extra_app, "import Foundation\n")

            runner = FakeRunner()
            mac_app.compile_swift_app(pkg_dir, root / "Prgm89", runner=runner)
            self.assertEqual(len(runner.calls), 2)
            core_cmd, app_cmd = runner.calls
            self.assertIn(str(extra_core), core_cmd)
            self.assertIn(str(extra_app), app_cmd)
            self.assertIn("-target", core_cmd)
            self.assertIn("-target", app_cmd)
            core_target = core_cmd[core_cmd.index("-target") + 1]
            self.assertTrue(
                core_target.endswith(f"-apple-macos{mac_app.MIN_MACOS_VERSION}")
            )

    def test_codesign_bundle_omits_deprecated_deep_flag(self) -> None:
        """codesign_bundle signs without deprecated --deep."""
        runner = FakeRunner()
        mac_app.codesign_bundle(Path("/tmp/Prgm89.app"), runner=runner)
        self.assertEqual(len(runner.calls), 1)
        self.assertNotIn("--deep", runner.calls[0])
        self.assertIn("--force", runner.calls[0])

    def test_build_and_install_atomic_swap_restores_backup_on_failure(self) -> None:
        """If moving staged bundle into place fails, the prior bundle is restored."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            project = _make_fake_project(root / "proj")
            install_dir = root / "Applications"
            existing = install_dir / mac_app.APP_BUNDLE_NAME
            (existing / "Contents").mkdir(parents=True)
            _write_utf8(existing / "Contents" / "keep.txt", "original")

            real_move = mac_app.shutil.move
            call_count = 0

            def _flaky_move(src: str, dst: str) -> str:
                nonlocal call_count
                call_count += 1
                if call_count == 2:
                    raise OSError("simulated move failure")
                return real_move(src, dst)

            with (
                mock.patch.object(mac_app.shutil, "move", side_effect=_flaky_move),
                self.assertRaises(OSError),
            ):
                mac_app.build_and_install(
                    project_root=project,
                    install_dir=install_dir,
                    runner=FakeRunner(),
                    icon_size=32,
                )
            self.assertTrue((existing / "Contents" / "keep.txt").is_file())

    def test_main_resolves_relative_support_dir_in_info_plist(self) -> None:
        """A relative --support-dir is resolved to an absolute path in Info.plist."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            project = _make_fake_project(root / "proj")
            install_dir = root / "Applications"
            rel_support = Path("relative_prgm89_support")
            rc = mac_app.main(
                [
                    "--install-dir",
                    str(install_dir),
                    "--support-dir",
                    str(rel_support),
                    "--build-only",
                ],
                project_root=project,
                runner=FakeRunner(),
                icon_size=32,
            )
            self.assertEqual(rc, 0)
            plist_path = (
                install_dir / mac_app.APP_BUNDLE_NAME / "Contents" / "Info.plist"
            )
            parsed = plistlib.loads(plist_path.read_bytes())
            self.assertEqual(parsed["Prgm89SupportDir"], str(rel_support.resolve()))
            self.assertTrue(Path(parsed["Prgm89SupportDir"]).is_absolute())

    def test_copy_matching_files_skips_symlinks_and_enforces_size_and_dest(
        self,
    ) -> None:
        """copy_matching_files skips source symlinks, refuses symlink dests, and caps size."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dst = root / "dst"
            outside = root / "secret.89p"
            src.mkdir()
            dst.mkdir()
            outside.write_bytes(b"secret")
            (src / "ok.89p").write_bytes(b"ok")
            (src / "link.89p").symlink_to(outside)

            copied = mac_app.copy_matching_files(
                src, dst, frozenset({".89p"}), "Games", mac_app.BuildError, max_bytes=16
            )
            self.assertEqual(copied, 1)
            self.assertTrue((dst / "ok.89p").is_file())
            self.assertFalse((dst / "link.89p").exists())

            # Oversized source file raises BuildError
            (src / "big.89p").write_bytes(b"x" * 32)
            with self.assertRaises(mac_app.BuildError):
                mac_app.copy_matching_files(
                    src,
                    dst,
                    frozenset({".89p"}),
                    "Games",
                    mac_app.BuildError,
                    max_bytes=16,
                )
            (src / "big.89p").unlink()

            # Pre-existing symlink at destination raises BuildError
            (dst / "ok.89p").unlink()
            (dst / "ok.89p").symlink_to(outside)
            with self.assertRaises(mac_app.BuildError):
                mac_app.copy_matching_files(
                    src, dst, frozenset({".89p"}), "Games", mac_app.BuildError
                )


if __name__ == "__main__":  # pragma: no cover - direct test invocation
    unittest.main()
