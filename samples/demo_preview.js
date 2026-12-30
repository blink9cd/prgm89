/**
 * Standalone hand-verification preview bootstrap for `<prgm89-player>`.
 *
 * Registers the `<prgm89-player>` Web Component, populates its catalog with the
 * bundled `demo_snake89.89p` (default interactive demo) and `demo_hello.89p`
 * samples using location-independent relative URLs, supports `?game=<name>`
 * deep-linking, and auto-loads on startup.
 */

import { definePlayer } from "../src/index.js";
import { findCatalogGameByQuery } from "../src/player/index.js";

definePlayer();

const SNAKE_URL = new URL("./demo_snake89.89p", import.meta.url).href;
const HELLO_URL = new URL("./demo_hello.89p", import.meta.url).href;

const player =
  /** @type {InstanceType<typeof import("../src/index.js").Prgm89PlayerElement> | null} */ (
    document.getElementById("player")
  );

if (player) {
  const games = [
    {
      name: "Snake89 (demo_snake89.89p)",
      url: SNAKE_URL,
      controls: "Arrow keys to steer · ENTER to restart · ESC to end",
    },
    {
      name: "Hello Demo (demo_hello.89p)",
      url: HELLO_URL,
      controls: "Press ENTER to continue · click Keypad for digits",
    },
  ];
  player.games = games;

  const query = new URLSearchParams(window.location.search).get("game");
  const idx = findCatalogGameByQuery(games, query);
  const chosenIdx = idx >= 0 ? idx : 0;
  const chosen = games[chosenIdx];
  const gameSelect = player.shadowRoot?.querySelector(".prgm89-game-select");
  if (gameSelect instanceof HTMLSelectElement) {
    gameSelect.value = String(chosenIdx);
  }
  player.setControlsHint(chosen.controls ?? "");
  void player.loadFromUrl(chosen.url);
}
