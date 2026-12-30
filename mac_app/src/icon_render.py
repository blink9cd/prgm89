"""Programmatic Prgm89 calculator RGBA PNG icon renderer (stdlib only)."""

from __future__ import annotations

import math
import struct
import zlib

Rect = tuple[float, float, float, float]

_CHARCOAL_RIM = b"\x46\x4a\x52\xff"
_CHARCOAL_BODY = b"\x2b\x2e\x34\xff"
_GLASS_SURROUND = b"\x1c\x20\x27\xff"
_LCD_FRAME = b"\x14\x18\x1d\xff"
_LCD_SAGE = b"\xb3\xc4\x9c\xff"
_LCD_GRAPH = b"\x63\x72\x54\xff"
_LCD_INK = b"\x23\x2b\x1e\xff"
_STEEL_BLUE = b"\x4b\x65\x91\xff"
_AMBER_GOLD = b"\xd8\x9d\x3e\xff"
_TEAL_ACCENT = b"\x3b\x9e\x92\xff"
_MUTED_PLUM = b"\x7e\x4b\x6d\xff"
_KEY_CHARCOAL = b"\x34\x38\x40\xff"
_DPAD_WELL = b"\x1d\x20\x26\xff"

_GLYPHS_5X5: dict[str, tuple[str, ...]] = {
    "P": ("11110", "10001", "11110", "10000", "10000"),
    "R": ("11110", "10001", "11110", "10010", "10001"),
    "G": ("01111", "10000", "10111", "10001", "01111"),
    "M": ("10001", "11011", "10101", "10001", "10001"),
    "-": ("00000", "00000", "11110", "00000", "00000"),
    "8": ("01110", "10001", "01110", "10001", "01110"),
    "9": ("01110", "10001", "01111", "00001", "01110"),
}

_BODY_LAYERS: tuple[tuple[Rect, float, bytes], ...] = (
    ((0.10, 0.10, 0.90, 0.90), 0.18, _CHARCOAL_RIM),
    ((0.115, 0.115, 0.885, 0.885), 0.17, _CHARCOAL_BODY),
    ((0.15, 0.15, 0.85, 0.615), 0.08, _GLASS_SURROUND),
    ((0.195, 0.21, 0.805, 0.525), 0.025, _LCD_FRAME),
    ((0.21, 0.225, 0.79, 0.51), 0.015, _LCD_SAGE),
)

_MODIFIER_KEYS: tuple[tuple[Rect, float, bytes], ...] = (
    ((0.195, 0.655, 0.305, 0.71), 0.02, _AMBER_GOLD),
    ((0.322, 0.655, 0.432, 0.71), 0.02, _KEY_CHARCOAL),
    ((0.449, 0.655, 0.559, 0.71), 0.02, _KEY_CHARCOAL),
    ((0.195, 0.73, 0.305, 0.785), 0.02, _TEAL_ACCENT),
    ((0.205, 0.738, 0.295, 0.777), 0.014, _KEY_CHARCOAL),
    ((0.238, 0.747, 0.262, 0.768), 0.008, _TEAL_ACCENT),
    ((0.322, 0.73, 0.432, 0.785), 0.02, _MUTED_PLUM),
    ((0.449, 0.73, 0.559, 0.785), 0.02, _STEEL_BLUE),
)

_ACTION_KEYS: tuple[tuple[Rect, float, bytes], ...] = (
    ((0.195, 0.808, 0.305, 0.862), 0.02, _KEY_CHARCOAL),
    ((0.32, 0.808, 0.43, 0.862), 0.02, _KEY_CHARCOAL),
    ((0.445, 0.808, 0.555, 0.862), 0.02, _KEY_CHARCOAL),
    ((0.57, 0.808, 0.68, 0.862), 0.02, _KEY_CHARCOAL),
    ((0.695, 0.808, 0.805, 0.862), 0.02, _STEEL_BLUE),
)


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    """Wrap ``data`` in a length-prefixed, CRC-checked PNG chunk."""
    crc = zlib.crc32(tag + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)


def _fill_span(
    rows: list[bytearray], size: int, y: int, x0: int, x1: int, rgba: bytes
) -> None:
    """Fill horizontal pixel span ``[x0, x1)`` on scanline ``y``."""
    sx0 = max(0, x0)
    sx1 = min(size, x1)
    if 0 <= y < size and sx1 > sx0:
        rows[y][sx0 * 4 : sx1 * 4] = rgba * (sx1 - sx0)


def _fill_round_rect(
    rows: list[bytearray],
    size: int,
    rect: Rect,
    radius: float,
    rgba: bytes,
) -> None:
    """Fill a normalized rounded rectangle in ``rows``."""
    x0, y0 = int(rect[0] * size), int(rect[1] * size)
    x1, y1 = int(rect[2] * size), int(rect[3] * size)
    rad = min(radius * size, (x1 - x0) / 2.0, (y1 - y0) / 2.0)
    for y in range(y0, y1):
        inset = 0
        if rad > 0.0:
            dy = 0.0
            if y < y0 + rad:
                dy = (y0 + rad) - (y + 0.5)
            elif y >= y1 - rad:
                dy = (y + 0.5) - (y1 - rad)
            if dy > 0.0:
                inset = int(rad - math.sqrt(max(0.0, rad * rad - dy * dy)))
        _fill_span(rows, size, y, x0 + inset, x1 - inset, rgba)


def _fill_circle(
    rows: list[bytearray],
    size: int,
    cx: float,
    cy: float,
    radius: float,
    rgba: bytes,
) -> None:
    """Fill a normalized circle in ``rows``."""
    pcx, pcy, pr = cx * size, cy * size, radius * size
    y0, y1 = int(pcy - pr), int(pcy + pr) + 1
    for y in range(y0, y1):
        dy = (y + 0.5) - pcy
        rem = pr * pr - dy * dy
        if rem > 0.0:
            dx = math.sqrt(rem)
            _fill_span(rows, size, y, int(pcx - dx), int(pcx + dx) + 1, rgba)


def _draw_lcd_content(rows: list[bytearray], size: int) -> None:
    """Draw the LCD toolbar rule, sine wave, and ``PRGM-89`` pixel-block text."""
    _fill_round_rect(rows, size, (0.225, 0.27, 0.775, 0.278), 0.0, _LCD_GRAPH)
    _fill_round_rect(rows, size, (0.225, 0.382, 0.775, 0.388), 0.0, _LCD_GRAPH)
    _fill_round_rect(rows, size, (0.497, 0.282, 0.503, 0.492), 0.0, _LCD_GRAPH)

    # Plot a smooth sine wave behind the title across the LCD viewport.
    steps = max(24, size // 6)
    dot = max(0.006, 1.5 / size)
    for idx in range(steps):
        t = idx / (steps - 1)
        x = 0.235 + t * 0.53
        y = 0.385 - 0.078 * math.sin(t * 2.0 * math.pi)
        _fill_round_rect(rows, size, (x, y, x + dot, y + dot), 0.0, _LCD_GRAPH)

    # Render crisp 5x5 pixel-block text for "PRGM-89".
    cell = 0.0125
    start_x, start_y = 0.245, 0.348
    for ch_idx, ch in enumerate("PRGM-89"):
        glyph = _GLYPHS_5X5[ch]
        gx = start_x + ch_idx * cell * 6.0
        for row_idx, bits in enumerate(glyph):
            gy = start_y + row_idx * cell * 1.4
            for col_idx, bit in enumerate(bits):
                if bit == "1":
                    px = gx + col_idx * cell
                    _fill_round_rect(
                        rows, size, (px, gy, px + cell, gy + cell * 1.3), 0.0, _LCD_INK
                    )


def _draw_dpad(rows: list[bytearray], size: int) -> None:
    """Draw the circular 4-way steel-blue directional pad."""
    cx, cy = 0.692, 0.715
    _fill_circle(rows, size, cx, cy, 0.095, _DPAD_WELL)
    for ox, oy in ((0.0, -0.056), (0.0, 0.056), (-0.062, 0.0), (0.062, 0.0)):
        _fill_circle(rows, size, cx + ox, cy + oy, 0.032, _STEEL_BLUE)
    _fill_circle(rows, size, cx, cy, 0.032, _CHARCOAL_BODY)


def render_prgm89_icon_png(*, size: int = 1024) -> bytes:
    """Render a crisp programmatic Prgm89 calculator RGBA PNG of ``size`` px."""
    rows = [bytearray(b"\x00\x00\x00\x00" * size) for _ in range(size)]
    for rect, radius, rgba in _BODY_LAYERS:
        _fill_round_rect(rows, size, rect, radius, rgba)
    _draw_lcd_content(rows, size)

    # Steel-blue F1-F5 function key row below the LCD.
    for col in range(5):
        x0 = 0.20 + col * 0.125
        _fill_round_rect(rows, size, (x0, 0.562, x0 + 0.10, 0.598), 0.014, _STEEL_BLUE)

    for rect, radius, rgba in (*_MODIFIER_KEYS, *_ACTION_KEYS):
        _fill_round_rect(rows, size, rect, radius, rgba)
    _draw_dpad(rows, size)

    raw_scanlines = b"".join(b"\x00" + bytes(row) for row in rows)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", zlib.compress(raw_scanlines, level=6))
        + _png_chunk(b"IEND", b"")
    )
