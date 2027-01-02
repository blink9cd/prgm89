# Hand-Verification Samples

This directory contains self-authored synthetic TI-89 link files for manual
verification of `unpackArchive`, the TI-89 BASIC VM, and
`tools/audit_archive.mjs`.

## `demo_snake89.89p` (Default Interactive Demo)

An original interactive TI-89 BASIC Snake game (`demo\snake89`) rendered on the
160×100 Graph LCD. Press `ENTER` (`13`) on the title screen to start, use the
arrow keys (`getKey()` codes `338`/`344`/`337`/`340`) or on-screen D-pad to
steer, eat food dots to grow and increment the score, and press `ENTER` (`13`)
after Game Over to restart cleanly.

### Hand-Verification Command (`demo_snake89.89p`)

From the repository root:

```sh
node tools/audit_archive.mjs --input samples/demo_snake89.89p
```

### Expected Output (`demo_snake89.89p`)

```text
Archive: **TI89** | defaultFolder=demo | entries=1
Comment: Interactive TI-89 BASIC Snake demo
Entries:
  - demo\snake89 (prgm)
Commands (23): ClrDraw, EndFor, EndIf, EndLoop, EndPrgm, Exit, For, Goto, If, Lbl, Local, Loop, Prgm, PxlLine, PxlOn, PxlText, augment, dim, getKey, pxlTest, rand, right, string
Unknown tags (0): none
```

## `demo_hello.89p`

A minimal synthetic TI-89 BASIC program (`demo\hello`) that clears the I/O
screen, displays `"Hello, TI-89!"`, and pauses. Kept in the Game dropdown as a
compact source-inspection sample.

### Hand-Verification Command (`demo_hello.89p`)

From the repository root:

```sh
node tools/audit_archive.mjs --input samples/demo_hello.89p
```

### Expected Output (`demo_hello.89p`)

```text
Archive: **TI89** | defaultFolder=demo | entries=1
Comment: Synthetic TI-89 BASIC hello sample
Entries:
  - demo\hello (prgm)
Commands (5): ClrIO, Disp, EndPrgm, Pause, Prgm
Unknown tags (0): none
```

To inspect JSON output or export detokenized source files:

```sh
node tools/audit_archive.mjs --input samples/demo_hello.89p --json
```

## Standalone Browser Preview (`index.html`)

To verify `<prgm89-player>` interactively in a browser over loopback (required for
ES modules and strict CSP):

From the repository root:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open `http://127.0.0.1:8000/samples/index.html` in a browser and confirm:

1. Select `Snake89 (demo_snake89.89p)` from the **Game** dropdown (or pass
   `?game=snake89`), press `ENTER` on its title screen to start, and confirm it
   responds to arrow keys and the on-screen D-pad; `Hello Demo (demo_hello.89p)`
   is also selectable from the **Game** dropdown.
2. **Source** opens the **Source & Variables** popover with the detokenized
   TI-BASIC listing.
3. The **Keypad ▾** button toggles the numeric keypad drawer inside the built-in
   Classic calculator chassis and delivers key events.
4. Dragging and dropping any local `.89g`, `.89p`, or TiEmu `.skn` file onto
   the calculator loads it without console or CSP errors.
