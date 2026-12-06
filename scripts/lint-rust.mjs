/* Prüft den Rust-Teil mit Clippy und wertet jede Warnung als Fehler.
   Das Skript findet den Cargo.toml selbst, damit es unabhängig vom
   Arbeitsverzeichnis läuft (npm, tauri build, direkt aufgerufen). */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const here = process.cwd();
const candidates = [
  join(root, "src-tauri", "Cargo.toml"),
  join(root, "Cargo.toml"),
  join(here, "src-tauri", "Cargo.toml"),
  join(here, "Cargo.toml"),
];
const manifest = candidates.find((path) => existsSync(path));

if (!manifest) {
  console.error("Kein Cargo.toml gefunden – Clippy-Prüfung nicht möglich.");
  process.exit(1);
}

const result = spawnSync(
  "cargo",
  ["clippy", "--manifest-path", manifest, "--", "-D", "warnings"],
  { stdio: "inherit", shell: process.platform === "win32" },
);

if (result.error) {
  console.error(`Clippy konnte nicht gestartet werden: ${result.error.message}`);
  console.error("Bitte einmalig ausführen: rustup component add clippy");
  process.exit(1);
}

if (result.status !== 0) {
  console.error("Clippy hat Warnungen oder Fehler gemeldet – Build abgebrochen.");
}

process.exit(result.status ?? 1);
