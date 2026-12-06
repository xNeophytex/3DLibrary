# 3DLibrary

Lokale Bibliothek für 3D-Druckdateien unter Windows: durchsucht deine Ordner nach
STL-, 3MF-, OBJ-, STEP/STP- und AMF-Dateien, zeigt Vorschaubilder und Maße und
übergibt Modelle direkt an den Slicer. Keine Cloud, keine Konten – alles bleibt
auf dem Rechner.

Erstellt von xNeophytex.

## Funktionen

- Ordner verbinden (Unterordner automatisch), Ordner ausschließen, fehlende Ordner werden markiert
- Karten mit 3D-Vorschau für STL, 3MF und OBJ, dazu Maße und Dateigröße
- STEP/STP und AMF werden gefunden und an den Slicer übergeben, aber nicht in 3D angezeigt
- 360°-Detailansicht mit Ziehen zum Drehen, 3MF-Plattenauswahl
- Suche über Namen, Notizen und Sammlungsnamen; Filter nach Format, Favoriten, Neu, Groß, Gedruckt/Ungedruckt
- Sortierung nach Name, Datum oder Größe, Kachel- oder Zeilenansicht, Spaltenzahl
- Sammlungen anlegen, umbenennen, löschen; Modelle per Drag & Drop oder Mehrfachauswahl zuordnen
- Notizen je Modell, Druckverlauf („Zuletzt gedruckt"), Favoriten, Verlauf
- Slicer-Übergabe einzeln oder gesammelt, eigene Startargumente je Slicer, Slicer-Erkennung
- Umbenennen, Verschieben, Papierkorb (Sammelaktionen inklusive)
- Tray-Betrieb, Autostart, Explorer-Kontextmenü, optionale Update-Prüfung
- Oberfläche auf Deutsch oder Englisch, dazu „Systemstandard“ (folgt der Systemsprache)
- Einstellungen, Favoriten und Sammlungen überleben Umbenennen und Verschieben von Dateien
- Vorschaubilder werden auf Platte zwischengespeichert (und beim nächsten Start wiederverwendet)

## Voraussetzungen

- Windows 10/11 mit WebView2-Runtime
- Zum Bauen: Rust (stable) sowie Node mit den Projektabhängigkeiten und der Tauri-CLI

## Bauen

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
- `src-tauri/target/release/bundle/nsis/3DLibrary_1.0.2_x64-setup.exe`

Für die portable Variante die EXE so umbenennen, dass „portable" im Namen steht
(z. B. `3DLibrary-portable.exe`); sie legt ihre `config.json` dann neben die EXE.

## Wo die Daten liegen

- Einstellungen: `%APPDATA%\de.3dlibrary.app\config.json`
- Vorschaubilder: `%LOCALAPPDATA%\de.3dlibrary.app\thumbs`
- Portable: `config.json` neben der EXE

Der Identifier `de.3dlibrary.app` bleibt absichtlich unverändert, damit
Einstellungen und Vorschaubilder beim Umbenennen des Programms erhalten bleiben.

## Hinweise

- Die 3D-Vorschau lädt Dateien bis 120 MB automatisch; größere lassen sich im
  Detailbereich bewusst trotzdem erzeugen, hart begrenzt auf 512 MB.
- Updates werden nur über `https://` geladen. Eine Signaturprüfung gibt es nicht –
  maßgeblich ist, dass nur das eigene Release unter
  `github.com/xNeophytex/3DLibrary` als Quelle dient.
- Die Update-Adresse ist standardmäßig
  `https://github.com/xNeophytex/3DLibrary/releases/latest/download/update.json`
  (ein leeres Feld bedeutet dasselbe). Beim Release also `update.json` mit
  `version`, `notes` und `url` (Setup-EXE) mit hochladen, dann findet die alte
  Version das Update. Eine abweichende Adresse lässt sich in den Einstellungen
  eintragen.
- Die Sprache steht in den Einstellungen unter „Programm“: Deutsch, English oder
  Systemstandard. Deutsch gilt nur bei deutscher Systemsprache, sonst Englisch;
  die Oberfläche lädt nach dem Wechsel einmal neu. Zahlen, Maße und Datumsangaben
  folgen der gewählten Sprache.
