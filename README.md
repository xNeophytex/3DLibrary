# 3DLibrary

**Sprache wählen / Choose language:** [<kbd>English</kbd>](#english) · [<kbd>Deutsch</kbd>](#deutsch)

## English

Local library for 3D printing files on Windows: scans your folders for STL, 3MF,
OBJ, STEP/STP and AMF files, shows previews and dimensions, and hands models
straight to the slicer. No cloud, no accounts – everything stays on your machine.

- **Version:** 1.0.10
- **Platform:** Windows 10/11 (x64), WebView2
- **Author:** xNeophytex
- **License:** MIT (see [LICENSE](LICENSE))

### Features

- Connect folders (subfolders included automatically), exclude folders, missing folders are flagged
- Cards with a 3D preview for STL, 3MF and OBJ, plus dimensions and file size
- STEP/STP and AMF are found and handed to the slicer, but not shown in 3D
- 360° detail view with drag to rotate, 3MF plate selection
- Search across names, notes and collection names; filter by format, favorites, new, large, printed/unprinted
- Sort by name, date or size, tile or row view, number of columns
- Dark and light theme, font size Small / Normal / Large
- Create, rename and delete collections; assign models by drag & drop or multi-selection
- Notes per model, print history ("Recently printed"), favorites, history
- Send to the slicer individually or in bulk, custom start arguments per slicer, slicer detection
- Rename, move, recycle bin (bulk actions included)
- Tray operation, autostart, Explorer context menu, optional update check
- Interface in German or English, plus "System default" (follows the system language)
- Settings, favorites and collections survive renaming and moving files
- Previews are cached on disk (and reused on the next start)

### Requirements

- Windows 10/11 with the WebView2 runtime
- To build: Rust (stable) and Node with the project dependencies and the Tauri CLI

### Building

```bash
npm install
npm run dev      # development window
npm run build    # build the release
```

Clippy runs over the Rust part before every build; a warning aborts the build.
Run `rustup component add clippy` once to enable it. Check separately with
`npm run lint:rust`.

Result:

- `src-tauri/target/release/3dlibrary.exe`
- `src-tauri/target/release/bundle/nsis/3DLibrary_1.0.10_x64-setup.exe`

For the portable variant, rename the EXE so that "portable" appears in the name
(e.g. `3DLibrary-portable.exe`); it then keeps its `config.json` next to the EXE.

### Where the data lives

- Settings: `%APPDATA%\de.3dlibrary.app\config.json`
- Previews: `%LOCALAPPDATA%\de.3dlibrary.app\thumbs`
- Portable: `config.json` next to the EXE

The identifier `de.3dlibrary.app` stays unchanged on purpose, so settings
and previews survive renaming the program.

### Notes

- The 3D preview loads files up to 120 MB automatically; larger ones can still be
  generated in the detail pane on purpose, hard-limited to 512 MB.
- Updates are only downloaded over `https://`. There is no signature check – the
  only thing that matters is that the sole source is the own release at
  `github.com/xNeophytex/3DLibrary`.
- The update check reads the latest release from the GitHub API
  (`https://api.github.com/repos/xNeophytex/3DLibrary/releases/latest`):
  version and notes come from the release, the download is its setup asset. No
  extra `update.json` is needed. The unauthenticated API allows 60 requests per
  hour and IP, which is plenty for one check per start. A different address can be
  entered in the settings.
- The Windows EXE files are not signed. SmartScreen can show a warning on first start.
- The language is set under Settings → Program: German, English or system
  default. German applies only with a German system language, otherwise English;
  the interface reloads once after switching. Numbers, dimensions and dates follow
  the chosen language.

### License

MIT – see [LICENSE](LICENSE).

[![Ko-fi](https://img.shields.io/badge/Ko--fi-Support%20me-FF5E5B?style=for-the-badge&logo=ko-fi&logoColor=white)](https://ko-fi.com/xneophytex)

---

## Deutsch

Lokale Bibliothek für 3D-Druckdateien unter Windows: durchsucht deine Ordner nach
STL-, 3MF-, OBJ-, STEP/STP- und AMF-Dateien, zeigt Vorschaubilder und Maße und
übergibt Modelle direkt an den Slicer. Keine Cloud, keine Konten – alles bleibt
auf dem Rechner.

- **Version:** 1.0.10
- **Plattform:** Windows 10/11 (x64), WebView2
- **Autor:** xNeophytex
- **Lizenz:** MIT (siehe [LICENSE](LICENSE))

### Funktionen

- Ordner verbinden (Unterordner automatisch), Ordner ausschließen, fehlende Ordner werden markiert
- Karten mit 3D-Vorschau für STL, 3MF und OBJ, dazu Maße und Dateigröße
- STEP/STP und AMF werden gefunden und an den Slicer übergeben, aber nicht in 3D angezeigt
- 360°-Detailansicht mit Ziehen zum Drehen, 3MF-Plattenauswahl
- Suche über Namen, Notizen und Sammlungsnamen; Filter nach Format, Favoriten, Neu, Groß, Gedruckt/Ungedruckt
- Sortierung nach Name, Datum oder Größe, Kachel- oder Zeilenansicht, Spaltenzahl
- Dunkles und helles Design, Schriftgröße Klein / Normal / Groß
- Sammlungen anlegen, umbenennen, löschen; Modelle per Drag & Drop oder Mehrfachauswahl zuordnen
- Notizen je Modell, Druckverlauf („Zuletzt gedruckt"), Favoriten, Verlauf
- Slicer-Übergabe einzeln oder gesammelt, eigene Startargumente je Slicer, Slicer-Erkennung
- Umbenennen, Verschieben, Papierkorb (Sammelaktionen inklusive)
- Tray-Betrieb, Autostart, Explorer-Kontextmenü, optionale Update-Prüfung
- Oberfläche auf Deutsch oder Englisch, dazu „Systemstandard“ (folgt der Systemsprache)
- Einstellungen, Favoriten und Sammlungen überleben Umbenennen und Verschieben von Dateien
- Vorschaubilder werden auf Platte zwischengespeichert (und beim nächsten Start wiederverwendet)

### Voraussetzungen

- Windows 10/11 mit WebView2-Runtime
- Zum Bauen: Rust (stable) sowie Node mit den Projektabhängigkeiten und der Tauri-CLI

### Bauen

```bash
npm install
npm run dev      # Entwicklungsfenster
npm run build    # Release bauen
```

Vor jedem Build läuft Clippy über den Rust-Teil; eine Warnung bricht den Build ab.
Dafür einmalig `rustup component add clippy` ausführen. Separat prüfen:
`npm run lint:rust`.

Ergebnis:

- `src-tauri/target/release/3dlibrary.exe`
- `src-tauri/target/release/bundle/nsis/3DLibrary_1.0.10_x64-setup.exe`

Für die portable Variante die EXE so umbenennen, dass „portable" im Namen steht
(z. B. `3DLibrary-portable.exe`); sie legt ihre `config.json` dann neben die EXE.

### Wo die Daten liegen

- Einstellungen: `%APPDATA%\de.3dlibrary.app\config.json`
- Vorschaubilder: `%LOCALAPPDATA%\de.3dlibrary.app\thumbs`
- Portable: `config.json` neben der EXE

Der Identifier `de.3dlibrary.app` bleibt absichtlich unverändert, damit
Einstellungen und Vorschaubilder beim Umbenennen des Programms erhalten bleiben.

### Hinweise

- Die 3D-Vorschau lädt Dateien bis 120 MB automatisch; größere lassen sich im
  Detailbereich bewusst trotzdem erzeugen, hart begrenzt auf 512 MB.
- Updates werden nur über `https://` geladen. Eine Signaturprüfung gibt es nicht –
  maßgeblich ist, dass nur das eigene Release unter
  `github.com/xNeophytex/3DLibrary` als Quelle dient.
- Die Update-Prüfung liest das neueste Release über die GitHub-API
  (`https://api.github.com/repos/xNeophytex/3DLibrary/releases/latest`):
  Version und Hinweise kommen von dort, der Download ist das Setup-Asset des
  Releases. Eine eigene `update.json` ist nicht nötig. Die API ohne Anmeldung
  erlaubt 60 Abfragen pro Stunde und IP, für eine Prüfung pro Start reicht das
  leicht. Eine abweichende Adresse lässt sich in den Einstellungen eintragen.
- Die Windows-EXE-Dateien sind nicht signiert. SmartScreen kann beim ersten Start
  eine Warnung zeigen.
- Die Sprache steht in den Einstellungen unter „Programm“: Deutsch, English oder
  Systemstandard. Deutsch gilt nur bei deutscher Systemsprache, sonst Englisch;
  die Oberfläche lädt nach dem Wechsel einmal neu. Zahlen, Maße und Datumsangaben
  folgen der gewählten Sprache.

### Lizenz

MIT – siehe [LICENSE](LICENSE).

[![Ko-fi](https://img.shields.io/badge/Ko--fi-Support%20me-FF5E5B?style=for-the-badge&logo=ko-fi&logoColor=white)](https://ko-fi.com/xneophytex)
