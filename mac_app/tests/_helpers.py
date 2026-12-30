"""Shared test fixtures for Prgm89 macOS app builder tests."""

from __future__ import annotations

from pathlib import Path
import subprocess


def write_utf8(path: Path, text: str) -> None:
    """Write UTF-8 text with explicit LF newlines."""
    path.write_text(text, encoding="utf-8", newline="\n")


def make_fake_project(root: Path) -> Path:
    """Create a minimal prgm89 tree under ``root`` for isolated tests."""
    (root / "src" / "player").mkdir(parents=True)
    write_utf8(root / "src" / "index.js", "export {};\n")
    write_utf8(root / "src" / "player" / "prgm89-player.css", ":host {}\n")
    write_utf8(root / "src" / "README.txt", "ignored\n")
    (root / "samples").mkdir()
    (root / "samples" / "demo_snake89.89p").write_bytes(b"**TI89**")
    (root / "samples" / "demo_hello.89p").write_bytes(b"**TI89**")

    mac_dir = root / "mac_app"
    (mac_dir / "app" / "Sources" / "Prgm89Core").mkdir(parents=True)
    (mac_dir / "app" / "Sources" / "Prgm89App").mkdir(parents=True)
    write_utf8(
        mac_dir / "app" / "Sources" / "Prgm89Core" / "Catalog.swift",
        "import Foundation\n",
    )
    write_utf8(
        mac_dir / "app" / "Sources" / "Prgm89App" / "main.swift",
        "import Foundation\n",
    )
    write_utf8(mac_dir / "app_page.html", "<!doctype html>\n")
    write_utf8(mac_dir / "app_page.css", "body {}\n")
    write_utf8(mac_dir / "app_boot.js", "console.log('ok');\n")
    return root


class FakeRunner:
    """Scriptable fake subprocess runner for swiftc, sips, iconutil, and codesign."""

    def __init__(
        self, fail_tool: str | None = None, fail_call_index: int | None = None
    ) -> None:
        self.calls: list[list[str]] = []
        self.fail_tool = fail_tool
        self.fail_call_index = fail_call_index

    def __call__(
        self, args: list[str], *, timeout: float
    ) -> subprocess.CompletedProcess[str]:
        if timeout <= 0:  # pragma: no cover - defensive test invariant
            raise AssertionError("timeout must be positive")
        call_index = len(self.calls)
        self.calls.append(list(args))
        tool = Path(args[0]).name
        if tool == self.fail_tool and (
            self.fail_call_index is None or call_index == self.fail_call_index
        ):
            return subprocess.CompletedProcess(
                args, 1, stdout="", stderr=f"{tool} failed"
            )
        if tool == "swiftc" and "-o" in args:
            out_path = Path(args[args.index("-o") + 1])
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(b"\xcf\xfa\xed\xfe")
        elif tool == "sips" and "--out" in args:
            out_path = Path(args[args.index("--out") + 1])
            out_path.write_bytes(b"\x89PNG\r\n\x1a\n")
        elif tool == "iconutil" and "-o" in args:
            out_path = Path(args[args.index("-o") + 1])
            out_path.write_bytes(b"icns")
        return subprocess.CompletedProcess(args, 0, stdout="", stderr="")
