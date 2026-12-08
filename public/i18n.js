/* Sprache: Deutsch ist der Originaltext der Oberfläche, Englisch kommt aus dem
   Wörterbuch. Die Übersetzung läuft über die sichtbaren Textknoten und die
   Beschriftungen (title, placeholder, aria-label, alt), damit auch neu
   gezeichnete Inhalte sofort mit übersetzt werden. */

const MIRROR_KEY = '3dlibrary.language';

/* Deutsche Textstelle -> englische Fassung. */
const DICT = {
  // Navigation und Leisten
  'Alle': 'All',
  'Neu': 'New',
  'Groß': 'Large',
  'Favoriten': 'Favorites',
  'Notiert': 'Noted',
  'Gedruckt': 'Printed',
  'Ungedruckt': 'Unprinted',
  'Alle Modelle': 'All models',
  'Zuletzt': 'Recent',
  'Verlauf': 'History',
  'SAMMLUNGEN': 'COLLECTIONS',
  'ORDNER': 'FOLDERS',
  'Neue Sammlung': 'New collection',
  'Noch keine Sammlung': 'No collections yet',
  'Anlegen': 'Create',
  'Noch keine Ordner': 'No folders yet',
  'Index aktuell': 'Index up to date',
  'Stand': 'Updated',
  'Bibliothek': 'Library',
  'Slicer verbinden': 'Connect slicer',
  'Verbinden': 'Connect',
  'Einstellungen': 'Settings',
  'Helles Design': 'Light theme',
  'Dunkles Design': 'Dark theme',
  'Darstellung': 'Appearance',
  'Schriftgröße': 'Font size',
  'Klein': 'Small',
  'Gilt für die gesamte Oberfläche.': 'Applies to the whole interface.',
  'Als Favorit markieren': 'Mark as favorite',
  'Ziehen zum Ändern der Breite': 'Drag to change the width',
  'Bereinigen (Metadaten entfernen)': 'Clean up (remove metadata)',
  'Bereinigung rückgängig': 'Undo cleaning',
  'Bereinigung rückgängig gemacht': 'Clean-up undone',
  'Auxiliaries mit entfernen': 'Also remove auxiliaries',
  'Löscht zusätzlich den Ordner Auxiliaries/ in der 3MF.': 'Also deletes the Auxiliaries/ folder inside the 3MF.',
  'Sicherungen': 'Backups',
  'Ordner für Sicherungen': 'Backup folder',
  'Vor jeder Bereinigung wird das Original hierher kopiert.': 'The original is copied here before each clean-up.',
  'Sicherungsordner geändert': 'Backup folder changed',
  'bereinigt': 'cleaned',
  'übersprungen': 'skipped',
  'gespart': 'saved',
  'Fehler': 'error(s)',
  'Sicherung zurückgespielt': 'Backup restored',
  'Enthält GCode – übersprungen': 'Contains GCode – skipped',
  'Nichts zu bereinigen': 'Nothing to clean',
  'Keine 3MF-Datei': 'Not a 3MF file',
  'Zu groß für die Bereinigung': 'Too large to clean',
  'Archiv ist verschlüsselt': 'Archive is encrypted',
  'Kein gültiges 3MF-Archiv': 'Not a valid 3MF archive',
  'Archivformat nicht unterstützt': 'Archive format not supported',
  'Kein 3D-Modell in der Datei': 'No 3D model in the file',
  'Packverfahren nicht unterstützt': 'Compression method not supported',
  'Datei wurde zwischenzeitlich verändert': 'File changed in the meantime',
  'Sicherung fehlgeschlagen': 'Backup failed',
  'Sicherungsordner nicht nutzbar': 'Backup folder unusable',
  'Kein freier Name für die Sicherung': 'No free name for the backup',
  'Prüfung fehlgeschlagen – Original unverändert': 'Verification failed – original unchanged',
  'Datei nicht ersetzbar': 'File cannot be replaced',
  'Datei nicht gefunden': 'File not found',
  'Keine Sicherung vorhanden': 'No backup available',
  'Sicherung fehlt': 'Backup is missing',
  'Datei nicht lesbar': 'File cannot be read',
  'Index aktualisieren': 'Refresh index',
  'Ordner hierher ziehen': 'Drop folders here',
  'Bibliothek wird geladen …': 'Loading library …',

  // Sortierung, Formate, Ansichten
  'Name': 'Name',
  'Datum': 'Date',
  'Größe': 'Size',
  'Geändert': 'Modified',
  'Kacheln': 'Tiles',
  'Zeilen': 'Rows',
  'Kachelansicht': 'Tile view',
  'Zeilenansicht': 'Row view',
  'Mehr Spalten': 'More columns',
  'Weniger Spalten': 'Fewer columns',
  'Aufsteigend': 'Ascending',
  'Absteigend': 'Descending',
  'Aufsteigend sortiert': 'Sorted ascending',
  'Absteigend sortiert': 'Sorted descending',
  'Filter zurücksetzen': 'Reset filter',
  'Suche': 'Search',
  'Suche …': 'Searching …',
  'Vergleiche …': 'Comparing …',
  'Prüfe …': 'Checking …',
  'lädt …': 'loading …',
  'Laufwerke': 'Drives',
  'Keine Unterordner': 'No subfolders',
  'Ordner wählen': 'Choose folder',
  'Diesen Ordner wählen': 'Choose this folder',
  'Zielordner wählen': 'Choose target folder',

  // Modellkarte und Detailbereich
  'Datei': 'File',
  'Dateien': 'Files',
  'Eintrag': 'Entry',
  'Einträge': 'Entries',
  'Ordner': 'Folder',
  'Ordnern': 'folders',
  'Sammlung': 'Collection',
  'Sammlungen': 'Collections',
  'Notiz': 'Note',
  'Notizen': 'Notes',
  'Maße': 'Dimensions',
  'Platte': 'Plate',
  'Platten': 'Plates',
  'Drucke': 'Prints',
  'Aufrufe': 'Opens',
  'Zuletzt gedruckt': 'Last printed',
  'Zuletzt geöffnet': 'Last opened',
  'fehlt': 'missing',
  'Zu groß für die 3D-Vorschau – ': 'Too large for the 3D preview – ',
  'trotzdem erzeugen': 'build anyway',
  'Ziehen zum Drehen': 'Drag to rotate',
  'Im Slicer öffnen': 'Open in slicer',
  'In Slicer öffnen': 'Open in slicer',
  'Im Ordner zeigen': 'Show in folder',
  'In den Papierkorb': 'Move to trash',
  'Als gedruckt': 'Mark as printed',
  'Als gedruckt markieren': 'Mark as printed',
  'Zu Sammlung …': 'To collection …',
  'Verschieben …': 'Move …',
  'Verschieben': 'Move',
  'Umbenennen': 'Rename',
  'Auswahl aufheben': 'Clear selection',
  'Zu Favoriten hinzufügen': 'Add to favorites',
  'Aus Favoriten entfernen': 'Remove from favorites',
  'Notiz zum Modell – Düse, Material, Stützen …': 'Model note – nozzle, material, supports …',

  // Leere Zustände
  'Keine Modelle gefunden': 'No models found',
  'Keine Treffer': 'No results',
  'Noch nichts geöffnet': 'Nothing opened yet',
  'Noch keine Ordner verbunden': 'No folders connected yet',
  'Noch keine Ordner verbunden.': 'No folders connected yet.',
  'Noch kein Slicer verbunden': 'No slicer connected yet',
  'Noch kein Slicer verbunden.': 'No slicer connected yet.',
  'Wähle ein Modell aus, um Vorschau, Maße und Slicer-Aktionen zu sehen.': 'Select a model to see the preview, dimensions and slicer actions.',
  'Doppelklick öffnet ein Modell direkt im Slicer.': 'Double-click opens a model directly in the slicer.',
  'Sobald du ein Modell im Slicer öffnest, erscheint es hier.': 'As soon as you open a model in the slicer, it appears here.',
  'In den verbundenen Ordnern liegen keine STL-, 3MF- oder STEP-Dateien.': 'There are no STL, 3MF or STEP files in the connected folders.',
  'Füge einen Ordner mit STL-, 3MF- oder STEP-Dateien hinzu. Unterordner werden automatisch mit durchsucht.': 'Add a folder with STL, 3MF or STEP files. Subfolders are scanned as well.',
  'Für diese Suche und Filterung gibt es keine Modelle.': 'No models match this search and filter.',
  'Keine doppelten Modelle gefunden.': 'No duplicate models found.',
  'Keine Ordner ausgeschlossen.': 'No folders excluded.',
  'Noch keine Sammlung – lege zuerst eine an': 'No collection yet – create one first',
  'Slicer': 'Slicer',
  'Platzhalter': 'Placeholder',

  // Suchen und Eingaben
  'Modelle, Notizen, Sammlungen oder Ordner suchen': 'Search models, notes, collections or folders',
  'Strg K': 'Ctrl K',
  'Name (z. B. PrusaSlicer)': 'Name (e.g. PrusaSlicer)',
  'Bitte einen Namen angeben': 'Please enter a name',
  'Bitte einen gültigen Dateinamen angeben': 'Please enter a valid file name',
  'Bitte einen Ordner angeben': 'Please choose a folder',
  'Bitte den Pfad zur Slicer-EXE angeben': 'Please enter the path to the slicer EXE',
  'Ordner bitte über „+ Ordner hinzufügen“ wählen': 'Please choose a folder via “+ Add folder”',
  'Neuer Name (ohne Endung)': 'New name (without extension)',
  'Name der Sammlung': 'Collection name',
  'Hinzufügen': 'Add',
  'Übernehmen': 'Apply',
  'Abbrechen': 'Cancel',
  'Schließen': 'Close',
  'Entfernen': 'Remove',
  'Löschen': 'Delete',
  'Ausschließen': 'Exclude',
  'Installieren': 'Install',
  'Minimieren': 'Minimize',
  'Maximieren': 'Maximize',
  'Ordner hinzufügen': 'Add folder',
  '+ Ordner hinzufügen': '+ Add folder',
  'Ordner entfernen': 'Remove folder',
  'Ordner ausschließen': 'Exclude folder',
  'Sammlung umbenennen': 'Rename collection',
  'Sammlung löschen': 'Delete collection',
  'Zu Sammlung hinzufügen': 'Add to collection',

  // Einstellungen
  'Programm': 'Program',
  'Sprache': 'Language',
  'Systemstandard': 'System default',
  'Deutsch': 'German',
  'English': 'English',
  'Folgt der Sprache des Systems; Deutsch nur bei deutscher Systemsprache.': 'Follows the system language; German only if the system language is German.',
  'Die Oberfläche wird nach dem Wechsel neu geladen.': 'The interface reloads after the switch.',
  'Mit Windows starten': 'Start with Windows',
  'Startet die Bibliothek beim Anmelden.': 'Starts the library when you sign in.',
  'Beim Schließen im Hintergrund bleiben': 'Stay in the background when closing',
  'Das Fenster wird ausgeblendet, statt das Programm zu beenden.': 'The window is hidden instead of quitting the app.',
  'Ordner automatisch überwachen': 'Watch folders automatically',
  'Neue Dateien erscheinen ohne manuelles Aktualisieren.': 'New files appear without a manual refresh.',
  'Im Explorer-Kontextmenü eintragen': 'Add to the Explorer context menu',
  'Rechtsklick auf STL/3MF zeigt „In 3DLibrary öffnen“.': 'Right-clicking STL/3MF shows “Open in 3DLibrary”.',
  'Verhalten': 'Behavior',
  'Updates': 'Updates',
  'Ausgeschlossene Ordner': 'Excluded folders',
  'Doppelte Modelle': 'Duplicate models',
  'Duplikate suchen': 'Find duplicates',
  'Genaue Suche': 'Exact search',
  'Slicer suchen': 'Find slicers',
  'Slicer entfernen': 'Remove slicer',
  'Nicht mehr ausschließen': 'Stop excluding',
  'EXE wählen': 'Choose EXE',
  'Adresse speichern': 'Save address',
  'Als Standard': 'Set as default',
  'Ordner für die 3DLibrary wählen': 'Choose a folder for 3DLibrary',
  'Slicer-Programm wählen': 'Choose the slicer program',
  'Nach Updates suchen': 'Check for updates',
  'Die Adresse zeigt auf das neueste GitHub-Release; Version, Hinweise und der Installer werden von dort gelesen.': 'The address points to the latest GitHub release; version, notes and the installer are read from there.',
  'wird beim Öffnen durch den Dateipfad ersetzt.': 'is replaced by the file path when opening.',
  'Version': 'Version',
  'Konfiguration': 'Configuration',
  'Info': 'About',
  'Erstellt von xNeophytex': 'Created by xNeophytex',
  'Update installieren': 'Install update',
  'Update herunterladen und installieren? Die App wird dafür beendet.': 'Download and install the update? The app will close for this.',
  'Update verfügbar': 'Update available',
  'Jetzt installieren': 'Install now',
  'Später': 'Later',

  // Meldungen
  'Ordner hinzugefügt': 'Folder added',
  'Ordner entfernt': 'Folder removed',
  'Ordner wird ignoriert': 'Folder is now ignored',
  'Sammlung angelegt': 'Collection created',
  'Sammlung umbenannt': 'Collection renamed',
  'Slicer verbunden': 'Slicer connected',
  'Umbenannt': 'Renamed',
  'Verschoben': 'Moved',
  'Update-Adresse gespeichert': 'Update address saved',
  'In den Papierkorb verschoben': 'Moved to trash',
  'Als gedruckt vermerkt': 'Marked as printed',
  'Argumente gespeichert': 'Arguments saved',
  'Installer startet – die App beendet sich': 'Installer starting – the app will close',
  'Kein weiterer Slicer gefunden': 'No other slicer found',
  'Aus Favoriten entfernt': 'Removed from favorites',
  'Zu Favoriten hinzugefügt': 'Added to favorites',
  'Zur Sammlung hinzugefügt': 'Added to collection',
  'Aus der Sammlung entfernt': 'Removed from collection',
  'Unbekannter Fehler': 'Unknown error',
  'Tauri-Schnittstelle nicht verfügbar': 'Tauri interface not available',
  'Die Programm-Schnittstelle fehlt. Bitte die App über die EXE starten.': 'The app interface is missing. Please start the app via the EXE.',
  '· Index bei 40.000 Dateien gekürzt': '· Index limited at 40,000 files',
  'Index bei 40.000 Dateien gekürzt': 'Index limited at 40,000 files',

  // Fehlermeldungen aus dem Hintergrund
  'Datei liegt außerhalb der Bibliothek': 'File is outside the library',
  'Datei nicht gefunden': 'File not found',
  'Ordner nicht gefunden': 'Folder not found',
  'Sammlung nicht gefunden': 'Collection not found',
  'Slicer nicht gefunden': 'Slicer not found',
  'Zielordner nicht gefunden': 'Target folder not found',
  'Zielordner liegt außerhalb der Bibliothek': 'Target folder is outside the library',
  'Keine Modelle ausgewählt': 'No models selected',
  'Datei konnte nicht in den Papierkorb verschoben werden': 'Could not move the file to the trash',
  'Datei ist größer als 512 MB – die 3D-Vorschau kann sie nicht laden, bitte im Slicer öffnen': 'File is larger than 512 MB – the 3D preview cannot load it, please open it in the slicer',
  'Autostart konnte nicht eingetragen werden': 'Could not enable autostart',
  'Keine Update-Adresse hinterlegt': 'No update address set',
  'Die Update-Adresse muss mit https:// beginnen': 'The update address must start with https://',
  'Update-Download nur über https:// möglich': 'Update download only possible via https://',
  'Update-Adresse nicht erreichbar': 'Update address not reachable',
  'Antwort der Update-Adresse ist kein JSON': 'The update address did not return JSON',
  'Im Update fehlt die Version': 'The update file is missing the version',
  '3DLibrary konnte nicht gestartet werden': '3DLibrary could not start',
};

/* Textstellen mit wechselnden Werten. */
const PATTERNS = [
  [/^(.+) Modelle ausgewählt$/, '$1 models selected'],
  [/^(.+) Modelle in (.+) geöffnet$/, '$1 models opened in $2'],
  [/^(.+) Modelle im Verlauf$/, '$1 models in history'],
  [/^(.+) Einträge im Verlauf$/, '$1 history entries'],
  [/^1 Eintrag im Verlauf$/, '1 history entry'],
  [/^(.+) Treffer für „(.+)“$/, '$1 results for “$2”'],
  [/^(.+) Modelle$/, '$1 models'],
  [/^(.+) in deinen Favoriten$/, '$1 in your favorites'],
  [/^(.+) in diesem Ordner$/, '$1 in this folder'],
  [/^(.+) in dieser Sammlung$/, '$1 in this collection'],
  [/^(.+) zuletzt im Slicer geöffnet$/, '$1 recently opened in the slicer'],
  [
    /^(.+) (Datei|Dateien) in (.+) (Ordner|Ordnern)$/,
    (match) => `${match[1]} ${match[2] === 'Datei' ? 'file' : 'files'} in ${match[3]} ${match[4] === 'Ordner' ? 'folder' : 'folders'}`,
  ],
  [
    /^Version (.+) ist verfügbar( – (.+))?\.$/,
    (match) => `Version ${match[1]} is available${match[3] ? ` – ${translateCore(match[3])}` : ''}.`,
  ],
  [/^Version (.+) ist aktuell\.$/, 'Version $1 is up to date.'],
  [/^Version (.+) verfügbar – Einstellungen → Updates$/, 'Version $1 available – Settings → Updates'],
  [/^Version (.+) verfügbar$/, 'Version $1 available'],
  [/^Version (.+) ist verfügbar\. Installiert ist Version (.+)\.$/, 'Version $1 is available. Version $2 is installed.'],
  [/^Index aktualisiert – (.+) Modelle$/, 'Index refreshed – $1 models'],
  [/^Platte (.+) als Vorschau$/, 'Plate $1 as preview'],
  [/^Platte (.+)$/, 'Plate $1'],
  [/^In (.+) geöffnet$/, 'Opened in $1'],
  [/^Aktiver Slicer: (.+)$/, 'Active slicer: $1'],
  [/^(.+) als gedruckt vermerkt$/, '$1 marked as printed'],
  [/^(.+) zur Sammlung hinzugefügt$/, '$1 added to collection'],
  [/^(.+) Ordner hinzugefügt$/, '$1 folders added'],
  [/^(.+) in den Papierkorb verschoben$/, '$1 moved to trash'],
  [
    /^Ordner „(.+)“ aus der Bibliothek entfernen\? Die Dateien bleiben auf der Festplatte\.$/,
    'Remove folder “$1” from the library? The files stay on disk.',
  ],
  [/^Datei liegt außerhalb der Bibliothek: (.+)$/, 'File is outside the library: $1'],
  [/^Datei nicht gefunden: (.+)$/, 'File not found: $1'],
  [/^Ordner nicht gefunden: (.+)$/, 'Folder not found: $1'],
  [/^Programm nicht gefunden: (.+)$/, 'Program not found: $1'],
  [/^Slicer-Programm nicht gefunden: (.+)$/, 'Slicer program not found: $1'],
  [/^Datei gibt es schon: (.+)$/, 'File already exists: $1'],
  [/^Im Zielordner gibt es schon: (.+)$/, 'Already in the target folder: $1'],
  [/^Update-Adresse nicht erreichbar: (.+)$/, 'Update address not reachable: $1'],
  [/^Papierkorb nicht erreichbar: (.+)$/, 'Trash not available: $1'],
  [/^Konfigurationsordner nicht anlegbar: (.+)$/, 'Cannot create the configuration folder: $1'],
  [/^Einstellungen nicht schreibbar: (.+)$/, 'Settings not writable: $1'],
  [/^Einstellungen nicht speicherbar: (.+)$/, 'Could not save settings: $1'],
  [/^Einstellungen nicht serialisierbar: (.+)$/, 'Settings not serializable: $1'],
  [/^Einstellungen nicht gespeichert: (.+)$/, 'Could not save settings: $1'],
  [/^Umbenennen fehlgeschlagen: (.+)$/, 'Rename failed: $1'],
  [/^Installer konnte nicht gestartet werden: (.+)$/, 'Could not start the installer: $1'],
  [/^Slicer konnte nicht gestartet werden: (.+)$/, 'Could not start the slicer: $1'],
  [/^Bibliothek konnte nicht geladen werden: (.+)$/, 'Could not load the library: $1'],
];

/* Nutzerdaten (Dateinamen, Pfade, Notizen) bleiben unangetastet. */
const SKIP_SELECTOR = [
  '.mono',
  '.tag',
  '.path',
  '.logo-text',
  '.meta b',
  '.detail-title h2',
  'textarea',
  'script',
  'style',
  '[data-no-i18n]',
  '[data-nav="folder"]',
  '[data-nav="collection"]',
].join(', ');

const ATTRIBUTES = ['title', 'placeholder', 'aria-label', 'alt'];

const options = [
  { key: 'de', label: 'Deutsch' },
  { key: 'en', label: 'English' },
  { key: 'system', label: 'Systemstandard' },
];

let preference = readPreference();
let language = resolveLanguage(preference);
let observer = null;

function readPreference() {
  try {
    const stored = localStorage.getItem(MIRROR_KEY);
    if (stored === 'de' || stored === 'en' || stored === 'system') return stored;
  } catch {
    /* ohne Speicher weiter */
  }
  return 'system';
}

export function getPreference() {
  return preference;
}

export function getLanguage() {
  return language;
}

export function languageOptions() {
  return options.map((item) => ({
    key: item.key,
    // Deutsch und English stehen in ihrer eigenen Sprache, der Systemeintrag nicht.
    // t() übersetzt nur im englischen Modus – im deutschen bleibt „Systemstandard“.
    label: t(item.label),
  }));
}

/* „Systemstandard“ heißt: deutsch nur bei deutscher Systemsprache. */
export function resolveLanguage(value) {
  if (value === 'en') return 'en';
  if (value === 'de') return 'de';
  const candidates = Array.isArray(navigator.languages) && navigator.languages.length
    ? navigator.languages
    : [navigator.language || 'de'];
  const first = String(candidates[0] || 'de').toLowerCase();
  return first.startsWith('de') ? 'de' : 'en';
}

export function setLanguagePreference(value) {
  const next = value === 'de' || value === 'en' ? value : 'system';
  if (next === preference) return preference;
  preference = next;
  try {
    localStorage.setItem(MIRROR_KEY, preference);
  } catch {
    /* ohne Speicher weiter */
  }
  return preference;
}

// Schlüssel ohne Leerzeichen am Rand, weil Textknoten getrimmt nachgeschlagen werden.
const KEYS = new Map(Object.entries(DICT).map(([key, value]) => [key.trim(), value]));

function translateCore(text) {
  const direct = KEYS.get(text.trim());
  if (direct !== undefined) return direct;
  for (const [pattern, replacement] of PATTERNS) {
    if (!pattern.test(text)) continue;
    if (typeof replacement === 'function') return text.replace(pattern, replacement);
    return text.replace(pattern, replacement);
  }
  return text;
}

/* Übersetzt einen einzelnen Text. */
export function t(text) {
  if (text === null || text === undefined) return text;
  const value = String(text);
  if (language !== 'en') return value;
  return translateCore(value);
}

function translateTextNode(node) {
  const raw = node.nodeValue;
  if (!raw) return;
  const core = raw.trim();
  if (!core) return;
  const translated = translateCore(core);
  if (translated === core) return;
  const lead = raw.match(/^\s*/)[0];
  const tail = raw.match(/\s*$/)[0];
  node.nodeValue = lead + translated + tail;
}

function translateAttributes(element) {
  for (const name of ATTRIBUTES) {
    if (!element.hasAttribute(name)) continue;
    const value = element.getAttribute(name);
    if (!value) continue;
    const translated = translateCore(value.trim());
    if (translated !== value.trim()) element.setAttribute(name, translated);
  }
}

function translateTree(node) {
  if (!node) return;
  if (node.nodeType === Node.TEXT_NODE) {
    translateTextNode(node);
    return;
  }
  if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
    for (const child of [...node.childNodes]) translateTree(child);
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;

  translateAttributes(node);
  if (node.matches(SKIP_SELECTOR)) return;
  for (const child of [...node.childNodes]) translateTree(child);
}

function translateQueue(nodes) {
  for (const node of nodes) translateTree(node);
}

export function applyTranslations(root = document.body) {
  if (language !== 'en' || !root) return;
  translateTree(root);
}

/* Neu gezeichnete Inhalte werden sofort mit übersetzt. */
export function initI18n() {
  language = resolveLanguage(readPreference());
  document.documentElement.lang = language;
  applyTranslations(document.body);

  if (observer) observer.disconnect();
  observer = new MutationObserver((records) => {
    if (language !== 'en') return;
    const nodes = [];
    for (const record of records) {
      if (record.type === 'characterData') {
        nodes.push(record.target);
      } else {
        for (const node of record.addedNodes) nodes.push(node);
      }
    }
    if (nodes.length) translateQueue(nodes);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  return language;
}

/* Zahlen, Maße und Datumsangaben passend zur Oberflächensprache. */
export const formats = makeFormats();

function makeFormats() {
  const locale = language === 'en' ? 'en-US' : 'de-DE';
  return {
    locale,
    decimal: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }),
    whole: new Intl.NumberFormat(locale),
    dateFormat: new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric' }),
    stampFormat: new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }),
    collator: new Intl.Collator(locale, { numeric: true, sensitivity: 'base' }),
  };
}
