#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufRead, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::ipc::Response;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::Emitter;
use tauri::Manager;

mod clean;

const MODEL_EXTS: [&str; 6] = ["stl", "3mf", "step", "stp", "obj", "amf"];
const MAX_FILES: usize = 40_000;
const MAX_READ_BYTES: u64 = 512 * 1024 * 1024;
const MAX_DEPTH: usize = 14;
const SKIP_DIRS: [&str; 7] = [
    "node_modules",
    "system volume information",
    "$recycle.bin",
    ".git",
    "windows",
    "winsxs",
    "appdata",
];

/* ---------------------------------------------------------------------- Datenmodell */

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct Config {
    #[serde(default)]
    folders: Vec<FolderCfg>,
    #[serde(default)]
    favorites: Vec<String>,
    #[serde(default)]
    recents: Vec<String>,
    #[serde(default)]
    slicers: Vec<Slicer>,
    #[serde(default)]
    active_slicer: Option<String>,
    #[serde(default)]
    excluded: Vec<String>,
    #[serde(default = "default_sort")]
    sort: String,
    #[serde(default = "default_sort_dir")]
    sort_dir: String,
    #[serde(default = "default_true")]
    close_to_tray: bool,
    #[serde(default = "default_true")]
    watch: bool,
    #[serde(default = "default_true")]
    context_menu: bool,
    #[serde(default)]
    history: Vec<HistoryEntry>,
    #[serde(default)]
    notes: HashMap<String, String>,
    #[serde(default)]
    prints: Vec<HistoryEntry>,
    #[serde(default)]
    collections: Vec<Collection>,
    // Gewählte 3MF-Platte je Modell (1-basiert).
    #[serde(default)]
    plates: HashMap<String, u32>,
    #[serde(default = "default_view")]
    view: String,
    #[serde(default)]
    columns: u32,
    #[serde(default = "default_window_width")]
    window_width: f64,
    #[serde(default = "default_window_height")]
    window_height: f64,
    #[serde(default)]
    window_maximized: bool,
    #[serde(default = "default_update_url")]
    update_url: String,
    // Version, für die der Start-Dialog mit „Später“ weggeklickt wurde.
    #[serde(default)]
    skipped_update: String,
    // "system", "de" oder "en" – was in den Einstellungen gewählt ist.
    #[serde(default = "default_language")]
    language: String,
    // Aufgelöste Sprache für Tray und Systemdialoge ("de" oder "en").
    #[serde(default = "default_language_resolved")]
    language_resolved: String,
    // Bereinigen: letzte Sicherung je Datei (für "Rückgängig").
    #[serde(default)]
    clean_undo: HashMap<String, CleanUndo>,
    // Leer = Standardordner unter "Dokumente".
    #[serde(default)]
    clean_backup_dir: String,
    #[serde(default)]
    clean_aux: bool,
}

fn default_update_url() -> String {
    // GitHub liefert Version, Hinweise und Assets des neuesten Releases als JSON.
    "https://api.github.com/repos/xNeophytex/3DLibrary/releases/latest".to_string()
}

fn default_language() -> String {
    "system".to_string()
}

fn default_language_resolved() -> String {
    "de".to_string()
}

fn language_is_english(config: &Config) -> bool {
    config.language_resolved == "en"
}

fn language_is_english_for(app: &tauri::AppHandle) -> bool {
    app.state::<AppState>()
        .config
        .lock()
        .map(|config| language_is_english(&config))
        .unwrap_or(false)
}

fn default_sort() -> String {
    "date".to_string()
}

fn default_sort_dir() -> String {
    "desc".to_string()
}

fn default_true() -> bool {
    true
}

fn default_view() -> String {
    "grid".to_string()
}

fn default_window_width() -> f64 {
    1400.0
}

fn default_window_height() -> f64 {
    880.0
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct HistoryEntry {
    path: String,
    at: u64,
    count: u32,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CleanUndo {
    backup: String,
    at: u64,
    size: u64,
    mtime: f64,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Collection {
    id: String,
    name: String,
    #[serde(default)]
    paths: Vec<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SettingsPayload {
    autostart: bool,
    close_to_tray: bool,
    watch: bool,
    context_menu: bool,
    excluded: Vec<String>,
    sort: String,
    sort_dir: String,
    config_path: String,
    portable: bool,
    version: String,
    view: String,
    columns: u32,
    update_url: String,
    skipped_update: String,
    language: String,
    clean_backup_dir: String,
    clean_aux: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DuplicateGroup {
    size: u64,
    hash: String,
    paths: Vec<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct OpenPathPayload {
    path: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct FolderCfg {
    path: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Slicer {
    id: String,
    name: String,
    exe: String,
    #[serde(default = "default_args")]
    args: Vec<String>,
}

fn default_args() -> Vec<String> {
    vec!["{file}".to_string()]
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ModelInfo {
    path: String,
    file: String,
    name: String,
    ext: String,
    size: u64,
    mtime: f64,
    folder: String,
    folder_name: String,
    dir_name: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FolderInfo {
    path: String,
    name: String,
    files: u32,
    bytes: u64,
    exists: bool,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct Stats {
    files: u32,
    bytes: u64,
    scanned_at: u64,
    truncated: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct StatePayload {
    models: Vec<ModelInfo>,
    folders: Vec<FolderInfo>,
    stats: Stats,
    favorites: Vec<String>,
    recents: Vec<String>,
    slicers: Vec<Slicer>,
    active_slicer: Option<String>,
    history: Vec<HistoryEntry>,
    notes: HashMap<String, String>,
    prints: Vec<HistoryEntry>,
    collections: Vec<Collection>,
    plates: HashMap<String, u32>,
    clean_undo: HashMap<String, CleanUndo>,
    settings: SettingsPayload,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct OpenResult {
    state: StatePayload,
    slicer_name: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DetectedSlicer {
    name: String,
    exe: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DriveEntry {
    name: String,
    path: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct BrowseListing {
    path: String,
    parent: Option<String>,
    drives: Vec<DriveEntry>,
    dirs: Vec<DriveEntry>,
}

#[derive(Default)]
struct Library {
    models: Vec<ModelInfo>,
    folders: Vec<FolderInfo>,
    stats: Stats,
}

struct AppState {
    config_path: PathBuf,
    config: Mutex<Config>,
    library: Mutex<Library>,
    portable: bool,
    pending_open: Mutex<Option<String>>,
    pending_add_folder: Mutex<Option<String>>,
    // Registry-Abfrage nur einmal, nicht bei jedem Zustandsaufbau.
    autostart: Mutex<Option<bool>>,
    handle: tauri::AppHandle,
}

/* ------------------------------------------------------------------- Konfiguration */

fn load_config(path: &Path) -> Config {
    let mut config = fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Config>(&raw).ok())
        // Ohne Datei ein leeres Objekt deserialisieren, damit die serde-Standardwerte
        // greifen (Config::default() liefert für die Schalter dagegen false).
        .unwrap_or_else(|| serde_json::from_str::<Config>("{}").unwrap_or_default());
    // Auch bestehende Konfigurationen ohne eingetragene Adresse bekommen die
    // Standard-Adresse, damit die automatische Prüfung beim Start greift.
    if config.update_url.trim().is_empty() {
        config.update_url = default_update_url();
    }
    // Frühere Versionen lasen eine update.json; jetzt kommt dieselbe Auskunft
    // direkt von der GitHub-API, ohne zusätzliche Datei im Release.
    let old_update_url = config.update_url.trim();
    if old_update_url
        == "https://github.com/xNeophytex/3DLibrary/releases/latest/download/update.json"
        || old_update_url
            == "https://api.github.com/repos/xNeophytex/3DLibrary/releases/latest"
    {
        config.update_url = default_update_url();
    }
    config
}

fn save_config(state: &AppState) -> Result<(), String> {
    let config = state.config.lock().unwrap().clone();
    let json = serde_json::to_string_pretty(&config)
        .map_err(|error| format!("Einstellungen nicht serialisierbar: {error}"))?;
    if let Some(parent) = state.config_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Konfigurationsordner nicht anlegbar: {error}"))?;
    }
    let temp = state.config_path.with_extension("json.tmp");
    fs::write(&temp, json).map_err(|error| format!("Einstellungen nicht schreibbar: {error}"))?;
    fs::rename(&temp, &state.config_path)
        .map_err(|error| format!("Einstellungen nicht speicherbar: {error}"))?;
    Ok(())
}

fn persist(state: &AppState) {
    static LAST: OnceLock<Mutex<Option<String>>> = OnceLock::new();
    let last = LAST.get_or_init(|| Mutex::new(None));

    match save_config(state) {
        Ok(()) => {
            *last.lock().unwrap() = None;
        }
        Err(message) => {
            let fresh = {
                let mut guard = last.lock().unwrap();
                let fresh = guard.as_deref() != Some(message.as_str());
                *guard = Some(message.clone());
                fresh
            };
            if fresh {
                let _ = state.handle.emit("save-error", message);
            }
        }
    }
}

fn new_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{:x}{:x}", std::process::id(), nanos)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/* -------------------------------------------------------------------------- Scan */

fn scan_all(config: &Config) -> Library {
    let mut models: Vec<ModelInfo> = Vec::new();
    let mut folders: Vec<FolderInfo> = Vec::new();
    let mut seen_roots: HashSet<String> = HashSet::new();
    let mut seen_files: HashSet<String> = HashSet::new();
    let mut limited = false;
    let excluded: Vec<String> = config
        .excluded
        .iter()
        .map(|entry| normalized(Path::new(entry)))
        .filter(|entry| !entry.is_empty())
        .collect();

    for entry in &config.folders {
        if entry.path.trim().is_empty() {
            continue;
        }
        let root = PathBuf::from(&entry.path);
        let key = root.to_string_lossy().to_lowercase();
        if !seen_roots.insert(key) {
            continue;
        }

        let mut info = FolderInfo {
            path: root.to_string_lossy().to_string(),
            name: file_name(&root),
            files: 0,
            bytes: 0,
            exists: root.is_dir(),
        };

        if info.exists && !is_excluded(&excluded, &root) {
            walk(
                &root,
                0,
                &mut info,
                &mut models,
                &mut seen_files,
                &excluded,
                &mut limited,
            );
        }
        folders.push(info);
    }

    models.sort_by(|a, b| {
        b.mtime
            .partial_cmp(&a.mtime)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let bytes = folders.iter().map(|folder| folder.bytes).sum();
    Library {
        stats: Stats {
            files: models.len() as u32,
            bytes,
            scanned_at: now_ms(),
            truncated: limited,
        },
        models,
        folders,
    }
}

fn walk(
    dir: &Path,
    depth: usize,
    info: &mut FolderInfo,
    models: &mut Vec<ModelInfo>,
    seen: &mut HashSet<String>,
    excluded: &[String],
    limited: &mut bool,
) {
    if models.len() >= MAX_FILES {
        *limited = true;
        return;
    }

    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };

    for entry in entries.flatten() {
        if models.len() >= MAX_FILES {
            *limited = true;
            return;
        }

        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }

        let path = entry.path();
        let meta = match entry.metadata() {
            Ok(meta) => meta,
            Err(_) => continue,
        };

        if meta.is_dir() {
            if SKIP_DIRS.contains(&name.to_lowercase().as_str()) {
                continue;
            }
            if depth + 1 > MAX_DEPTH {
                continue;
            }
            if is_excluded(excluded, &path) {
                continue;
            }
            walk(&path, depth + 1, info, models, seen, excluded, limited);
            continue;
        }

        if !meta.is_file() {
            continue;
        }

        let ext = path
            .extension()
            .map(|value| value.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if !MODEL_EXTS.contains(&ext.as_str()) {
            continue;
        }

        let key = path.to_string_lossy().to_lowercase();
        if !seen.insert(key) {
            continue;
        }

        let stem = path
            .file_stem()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_else(|| name.clone());

        let mtime = meta
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs_f64() * 1000.0)
            .unwrap_or(0.0);

        info.files += 1;
        info.bytes += meta.len();

        models.push(ModelInfo {
            path: path.to_string_lossy().to_string(),
            file: name,
            name: stem,
            ext,
            size: meta.len(),
            mtime,
            folder: info.path.clone(),
            folder_name: info.name.clone(),
            dir_name: path.parent().map(file_name).unwrap_or_else(|| info.name.clone()),
        });
    }
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

/* ---------------------------------------------------------------------- Zustand */

fn build_state(state: &AppState) -> StatePayload {
    let config = state.config.lock().unwrap().clone();
    let library = state.library.lock().unwrap();

    let existing: HashSet<String> = library.models.iter().map(|m| m.path.clone()).collect();

    StatePayload {
        favorites: config
            .favorites
            .iter()
            .filter(|path| existing.contains(*path))
            .cloned()
            .collect(),
        recents: config
            .recents
            .iter()
            .filter(|path| existing.contains(*path))
            .cloned()
            .collect(),
        models: library.models.clone(),
        folders: library.folders.clone(),
        stats: library.stats.clone(),
        history: config
            .history
            .iter()
            .filter(|entry| existing.contains(&entry.path))
            .cloned()
            .collect(),
        notes: config
            .notes
            .iter()
            .filter(|(path, _)| existing.contains(*path))
            .map(|(path, text)| (path.clone(), text.clone()))
            .collect(),
        prints: config
            .prints
            .iter()
            .filter(|entry| existing.contains(&entry.path))
            .cloned()
            .collect(),
        collections: config
            .collections
            .iter()
            .map(|collection| Collection {
                id: collection.id.clone(),
                name: collection.name.clone(),
                paths: collection
                    .paths
                    .iter()
                    .filter(|path| existing.contains(*path))
                    .cloned()
                    .collect(),
            })
            .collect(),
        plates: config
            .plates
            .iter()
            .filter(|(path, _)| existing.contains(*path))
            .map(|(path, plate)| (path.clone(), *plate))
            .collect(),
        clean_undo: config
            .clean_undo
            .iter()
            .filter(|(path, _)| existing.contains(*path))
            .map(|(path, record)| (path.clone(), record.clone()))
            .collect(),
        settings: SettingsPayload {
            autostart: autostart_status(state),
            close_to_tray: config.close_to_tray,
            watch: config.watch,
            context_menu: config.context_menu,
            excluded: config.excluded.clone(),
            sort: config.sort.clone(),
            sort_dir: config.sort_dir.clone(),
            config_path: state.config_path.to_string_lossy().to_string(),
            portable: state.portable,
            version: env!("CARGO_PKG_VERSION").to_string(),
            view: config.view.clone(),
            columns: config.columns,
            update_url: config.update_url.clone(),
            skipped_update: config.skipped_update.clone(),
            language: config.language.clone(),
            clean_backup_dir: clean_backup_dir(state, &config)
                .to_string_lossy()
                .to_string(),
            clean_aux: config.clean_aux,
        },
        slicers: config.slicers,
        active_slicer: config.active_slicer,
    }
}

fn rescan(state: &AppState) -> StatePayload {
    let config = state.config.lock().unwrap().clone();
    let library = scan_all(&config);
    *state.library.lock().unwrap() = library;
    build_state(state)
}

fn is_inside_folders(config: &Config, target: &Path) -> bool {
    let target = normalized(target);
    config.folders.iter().any(|folder| {
        let root = normalized(Path::new(&folder.path));
        !root.is_empty() && (target == root || target.starts_with(&format!("{root}\\")) || target.starts_with(&format!("{root}/")))
    })
}

fn normalized(path: &Path) -> String {
    path.canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .to_lowercase()
        .trim_end_matches(['\\', '/'])
        .to_string()
}

fn is_excluded(excluded: &[String], dir: &Path) -> bool {
    if excluded.is_empty() {
        return false;
    }
    let target = normalized(dir);
    excluded.iter().any(|entry| {
        target == *entry
            || target.starts_with(&format!("{entry}\\"))
            || target.starts_with(&format!("{entry}/"))
    })
}

fn is_model_path(config: &Config, target: &Path) -> bool {
    let ext = target
        .extension()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    MODEL_EXTS.contains(&ext.as_str()) && is_inside_folders(config, target)
}

/* ------------------------------------------------------------------------ 3MF-ZIP */

struct ZipEntry {
    name: String,
    method: u16,
    compressed: usize,
    offset: usize,
}

fn read_u16(buf: &[u8], at: usize) -> u16 {
    if at + 2 > buf.len() {
        return 0;
    }
    u16::from_le_bytes([buf[at], buf[at + 1]])
}

fn read_u32(buf: &[u8], at: usize) -> u32 {
    if at + 4 > buf.len() {
        return 0;
    }
    u32::from_le_bytes([buf[at], buf[at + 1], buf[at + 2], buf[at + 3]])
}

fn find_eocd(buf: &[u8]) -> Option<usize> {
    if buf.len() < 22 {
        return None;
    }
    let min = buf.len().saturating_sub(65557 + 4);
    let mut index = buf.len() - 22;
    loop {
        if read_u32(buf, index) == 0x0605_4b50 {
            return Some(index);
        }
        if index == min {
            return None;
        }
        index -= 1;
    }
}

fn zip_entries(buf: &[u8]) -> Vec<ZipEntry> {
    let mut entries = Vec::new();
    let eocd = match find_eocd(buf) {
        Some(value) => value,
        None => return entries,
    };

    let count = read_u16(buf, eocd + 10) as usize;
    let mut pointer = read_u32(buf, eocd + 16) as usize;

    for _ in 0..count {
        if pointer + 46 > buf.len() || read_u32(buf, pointer) != 0x0201_4b50 {
            break;
        }
        let method = read_u16(buf, pointer + 10);
        let compressed = read_u32(buf, pointer + 20) as usize;
        let name_len = read_u16(buf, pointer + 28) as usize;
        let extra_len = read_u16(buf, pointer + 30) as usize;
        let comment_len = read_u16(buf, pointer + 32) as usize;
        let offset = read_u32(buf, pointer + 42) as usize;

        let name_end = (pointer + 46 + name_len).min(buf.len());
        let name = String::from_utf8_lossy(&buf[pointer + 46..name_end]).to_string();

        entries.push(ZipEntry {
            name,
            method,
            compressed,
            offset,
        });

        pointer += 46 + name_len + extra_len + comment_len;
    }

    entries
}

fn zip_read(buf: &[u8], entry: &ZipEntry) -> Option<Vec<u8>> {
    let offset = entry.offset;
    if offset + 30 > buf.len() || read_u32(buf, offset) != 0x0403_4b50 {
        return None;
    }

    let name_len = read_u16(buf, offset + 26) as usize;
    let extra_len = read_u16(buf, offset + 28) as usize;
    let start = offset + 30 + name_len + extra_len;
    let end = start.checked_add(entry.compressed)?;
    if end > buf.len() {
        return None;
    }

    let data = &buf[start..end];
    match entry.method {
        0 => Some(data.to_vec()),
        8 => {
            let mut out = Vec::new();
            flate2::read::DeflateDecoder::new(data)
                .read_to_end(&mut out)
                .ok()?;
            Some(out)
        }
        _ => None,
    }
}

fn analyze_3mf(path: &Path) -> (u32, Option<Vec<u8>>) {
    let Ok(meta) = fs::metadata(path) else {
        return (1, None);
    };
    if meta.len() > 300 * 1024 * 1024 {
        return (1, None);
    }
    let Ok(buf) = fs::read(path) else {
        return (1, None);
    };

    let entries = zip_entries(&buf);
    let mut plates: HashSet<u32> = HashSet::new();
    let mut candidates: Vec<(u32, &ZipEntry)> = Vec::new();

    for entry in &entries {
        let lower = entry.name.to_lowercase();
        if lower == "metadata/thumbnail.png" {
            candidates.push((0, entry));
        } else if let Some(rest) = lower.strip_prefix("metadata/plate_") {
            if let Some(number) = rest.strip_suffix(".png") {
                if let Ok(value) = number.parse::<u32>() {
                    plates.insert(value);
                    candidates.push((10 + value, entry));
                }
            }
        }
    }

    candidates.sort_by_key(|(rank, _)| *rank);

    let mut png = None;
    for (_, entry) in candidates {
        if let Some(data) = zip_read(&buf, entry) {
            if data.len() > 64 && data.len() < 8 * 1024 * 1024 {
                png = Some(data);
                break;
            }
        }
    }

    ((plates.len() as u32).max(1), png)
}

/// Einzelne Plattenvorschau aus der 3MF-Datei (ohne den großen Zwischenspeicher).
fn three_mf_plate_png(path: &Path, plate: u32) -> Option<Vec<u8>> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() > 300 * 1024 * 1024 {
        return None;
    }
    let buf = fs::read(path).ok()?;
    let entries = zip_entries(&buf);

    let ok = |data: Vec<u8>| data.len() > 64 && data.len() < 8 * 1024 * 1024;
    let wanted = format!("metadata/plate_{plate}.png");

    for entry in &entries {
        if entry.name.to_lowercase() == wanted {
            return zip_read(&buf, entry).filter(|data| ok(data.clone()));
        }
    }

    for entry in &entries {
        if entry.name.to_lowercase() == "metadata/thumbnail.png" {
            return zip_read(&buf, entry).filter(|data| ok(data.clone()));
        }
    }

    None
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CachedThumb {
    png: String,
    dims: Option<Vec<f64>>,
}

#[derive(Clone)]
struct ThumbCacheEntry {
    mtime: f64,
    size: u64,
    plates: u32,
    png: Option<Vec<u8>>,
}

fn thumb_cache() -> &'static Mutex<HashMap<String, ThumbCacheEntry>> {
    static CACHE: OnceLock<Mutex<HashMap<String, ThumbCacheEntry>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn analyze_3mf_cached(path: &Path) -> (u32, Option<Vec<u8>>) {
    let key = path.to_string_lossy().to_lowercase();
    let (mtime, size) = fs::metadata(path)
        .ok()
        .map(|meta| {
            let mtime = meta
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map(|duration| duration.as_secs_f64() * 1000.0)
                .unwrap_or(0.0);
            (mtime, meta.len())
        })
        .unwrap_or((0.0, 0));

    if let Ok(cache) = thumb_cache().lock() {
        if let Some(entry) = cache.get(&key) {
            if (entry.mtime - mtime).abs() < 1.0 && entry.size == size {
                return (entry.plates, entry.png.clone());
            }
        }
    }

    let (plates, png) = analyze_3mf(path);
    if let Ok(mut cache) = thumb_cache().lock() {
        if cache.len() > 400 {
            cache.clear();
        }
        cache.insert(
            key,
            ThumbCacheEntry {
                mtime,
                size,
                plates,
                png: png.clone(),
            },
        );
    }

    (plates, png)
}

fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);

    for chunk in data.chunks(3) {
        let first = chunk[0] as u32;
        let second = *chunk.get(1).unwrap_or(&0) as u32;
        let third = *chunk.get(2).unwrap_or(&0) as u32;
        let value = (first << 16) | (second << 8) | third;

        out.push(TABLE[((value >> 18) & 63) as usize] as char);
        out.push(TABLE[((value >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((value >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(value & 63) as usize] as char
        } else {
            '='
        });
    }

    out
}

/* ------------------------------------------------------------------------- Slicer */

fn friendly_name(exe: &str) -> String {
    let file = exe.rsplit(['\\', '/']).next().unwrap_or(exe).to_lowercase();
    match file.as_str() {
        "prusa-slicer.exe" => "PrusaSlicer".to_string(),
        "orca-slicer.exe" => "OrcaSlicer".to_string(),
        "bambu-studio.exe" => "Bambu Studio".to_string(),
        "ultimaker-cura.exe" => "UltiMaker Cura".to_string(),
        "cura.exe" => "Cura".to_string(),
        "simplify3d.exe" => "Simplify3D".to_string(),
        "ideamaker.exe" => "ideaMaker".to_string(),
        "slic3r.exe" => "Slic3r".to_string(),
        _ => exe
            .rsplit(['\\', '/'])
            .next()
            .unwrap_or(exe)
            .rsplit_once('.')
            .map(|(stem, _)| stem.to_string())
            .unwrap_or_else(|| exe.to_string()),
    }
}

fn is_slicer_exe(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("slic")
        || lower.starts_with("prusa")
        || lower.starts_with("orca")
        || lower.starts_with("bambu")
        || lower.starts_with("cura")
        || lower.starts_with("simplify")
        || lower.starts_with("ideamaker")
}

fn find_slicer_exes(dir: &Path, depth: usize, found: &mut Vec<String>) {
    if depth == 0 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            find_slicer_exes(&path, depth - 1, found);
        } else if let Some(name) = path.file_name().map(|value| value.to_string_lossy().to_string()) {
            if name.to_lowercase().ends_with(".exe") && is_slicer_exe(&name) {
                found.push(path.to_string_lossy().to_string());
            }
        }
    }
}

fn detect_slicers() -> Vec<DetectedSlicer> {
    let mut bases: Vec<PathBuf> = Vec::new();
    for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Ok(value) = std::env::var(variable) {
            bases.push(PathBuf::from(value));
        }
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        bases.push(PathBuf::from(local).join("Programs"));
    }

    let mut exes: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for base in bases {
        let Ok(entries) = fs::read_dir(&base) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let name = file_name(&path).to_lowercase();
            let interesting = ["slic", "prusa", "orca", "bambu", "cura", "simplify", "ideamaker", "slice"]
                .iter()
                .any(|needle| name.contains(needle));
            if !interesting {
                continue;
            }

            let mut found = Vec::new();
            find_slicer_exes(&path, 3, &mut found);
            for exe in found {
                if seen.insert(exe.to_lowercase()) {
                    exes.push(exe);
                }
            }
        }
    }

    exes.into_iter()
        .map(|exe| DetectedSlicer {
            name: friendly_name(&exe),
            exe,
        })
        .collect()
}

/* ------------------------------------------------------- System: Fenster, Autostart */

const SINGLE_PORT: u16 = 47831;
// Windows PowerShell 5.1 nutzt sonst noch TLS 1.0 gegen moderne Server.
const PS_TLS: &str =
    "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; ";
const RUN_KEY: &str = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_VALUE: &str = "3DLibrary";
const CONTEXT_EXTS: [&str; 6] = ["stl", "3mf", "obj", "amf", "step", "stp"];

fn hidden_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command
}

fn show_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn normalize_open_path(path: &str) -> String {
    let trimmed = path.trim().trim_matches('"');
    #[cfg(windows)]
    {
        trimmed.replace('/', "\\")
    }
    #[cfg(not(windows))]
    {
        trimmed.to_string()
    }
}

fn pending_open_from_args() -> Option<String> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--open" {
            return args
                .next()
                .map(|value| normalize_open_path(&value))
                .filter(|value| !value.is_empty());
        }
        if let Some(value) = arg.strip_prefix("--open=") {
            let value = normalize_open_path(value);
            if !value.is_empty() {
                return Some(value);
            }
        }
    }
    None
}

fn pending_add_folder_from_args() -> Option<String> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--add-folder" {
            return args
                .next()
                .map(|value| normalize_open_path(&value))
                .filter(|value| !value.is_empty());
        }
        if let Some(value) = arg.strip_prefix("--add-folder=") {
            let value = normalize_open_path(value);
            if !value.is_empty() {
                return Some(value);
            }
        }
    }
    None
}

fn notify_running_instance() -> bool {
    let Ok(mut stream) = TcpStream::connect(("127.0.0.1", SINGLE_PORT)) else {
        return false;
    };

    let message = if let Some(path) = pending_add_folder_from_args() {
        format!("addfolder:{path}")
    } else {
        match pending_open_from_args() {
            Some(path) => format!("open:{path}"),
            None => "show".to_string(),
        }
    };

    let _ = stream.write_all(message.as_bytes());
    let _ = stream.flush();
    true
}

fn start_single_instance(app: tauri::AppHandle, listener: TcpListener) {
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut line = String::new();
            let mut reader = std::io::BufReader::new(stream);
            let _ = reader.read_line(&mut line);
            let line = line.trim().to_string();
            if let Some(path) = line.strip_prefix("open:") {
                let _ = app.emit(
                    "open-path",
                    OpenPathPayload {
                        path: normalize_open_path(path),
                    },
                );
            } else if let Some(path) = line.strip_prefix("addfolder:") {
                let _ = app.emit(
                    "add-folder",
                    OpenPathPayload {
                        path: normalize_open_path(path),
                    },
                );
            }
            show_window(&app);
        }
    });
}

fn tray_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let english = language_is_english_for(app);
    let open = MenuItemBuilder::with_id("open", if english { "Open" } else { "Öffnen" }).build(app)?;
    let quit = MenuItemBuilder::with_id("quit", if english { "Quit" } else { "Beenden" }).build(app)?;
    MenuBuilder::new(app).items(&[&open, &quit]).build()
}

fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let menu = tray_menu(app)?;

    let mut builder = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("3DLibrary")
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

// Sprachwechsel: das Menü des bereits vorhandenen Tray-Symbols austauschen.
fn update_tray(app: &tauri::AppHandle) {
    let Ok(menu) = tray_menu(app) else {
        return;
    };
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_menu(Some(menu));
    }
}

fn autostart_value() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    Some(format!("\"{}\" --minimized", exe.display()))
}

fn autostart_enabled() -> bool {
    hidden_command("reg")
        .args(["query", RUN_KEY, "/v", RUN_VALUE])
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

fn autostart_status(state: &AppState) -> bool {
    let mut cache = state.autostart.lock().unwrap();
    if let Some(value) = *cache {
        return value;
    }
    let value = autostart_enabled();
    *cache = Some(value);
    value
}

fn apply_autostart(enabled: bool) -> bool {
    if enabled {
        if let Some(value) = autostart_value() {
            let _ = hidden_command("reg")
                .args([
                    "add",
                    RUN_KEY,
                    "/v",
                    RUN_VALUE,
                    "/t",
                    "REG_SZ",
                    "/d",
                    value.as_str(),
                    "/f",
                ])
                .output();
        }
    } else {
        let _ = hidden_command("reg")
            .args(["delete", RUN_KEY, "/v", RUN_VALUE, "/f"])
            .output();
    }
    autostart_enabled()
}

fn apply_context_menu(enabled: bool) -> bool {
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    let exe = exe.to_string_lossy().to_string();

    for ext in CONTEXT_EXTS {
        let key = format!(
            "HKCU\\Software\\Classes\\SystemFileAssociations\\.{ext}\\shell\\3DLibrary"
        );
        if enabled {
            let _ = hidden_command("reg")
                .args([
                    "add",
                    key.as_str(),
                    "/v",
                    "MUIVerb",
                    "/t",
                    "REG_SZ",
                    "/d",
                    "In 3DLibrary anzeigen",
                    "/f",
                ])
                .output();
            let _ = hidden_command("reg")
                .args([
                    "add",
                    key.as_str(),
                    "/v",
                    "Icon",
                    "/t",
                    "REG_SZ",
                    "/d",
                    exe.as_str(),
                    "/f",
                ])
                .output();
            let command_key = format!("{key}\\command");
            let command = format!("\"{exe}\" --open \"%1\"");
            let _ = hidden_command("reg")
                .args([
                    "add",
                    command_key.as_str(),
                    "/ve",
                    "/t",
                    "REG_SZ",
                    "/d",
                    command.as_str(),
                    "/f",
                ])
                .output();
        } else {
            let _ = hidden_command("reg")
                .args(["delete", key.as_str(), "/f"])
                .output();
        }
    }

    // Ordner im Explorer-Kontextmenü (Hintergrund und Ordner selbst).
    let folder_keys = [
        (
            "HKCU\\Software\\Classes\\Directory\\shell\\3DLibrary",
            "\"%1\"",
        ),
        (
            "HKCU\\Software\\Classes\\Directory\\Background\\shell\\3DLibrary",
            "\"%V\"",
        ),
    ];

    for (key, placeholder) in folder_keys {
        if enabled {
            let _ = hidden_command("reg")
                .args([
                    "add",
                    key,
                    "/v",
                    "MUIVerb",
                    "/t",
                    "REG_SZ",
                    "/d",
                    "In 3DLibrary aufnehmen",
                    "/f",
                ])
                .output();
            let _ = hidden_command("reg")
                .args([
                    "add",
                    key,
                    "/v",
                    "Icon",
                    "/t",
                    "REG_SZ",
                    "/d",
                    exe.as_str(),
                    "/f",
                ])
                .output();
            let command_key = format!("{key}\\command");
            let command = format!("\"{exe}\" --add-folder {placeholder}");
            let _ = hidden_command("reg")
                .args([
                    "add",
                    command_key.as_str(),
                    "/ve",
                    "/t",
                    "REG_SZ",
                    "/d",
                    command.as_str(),
                    "/f",
                ])
                .output();
        } else {
            let _ = hidden_command("reg")
                .args(["delete", key, "/f"])
                .output();
        }
    }

    enabled
}

/* ------------------------------------------------------- Portable Konfiguration */

fn resolve_config(app: &tauri::AppHandle) -> (PathBuf, bool) {
    let exe = std::env::current_exe().ok();
    let exe_dir = exe
        .as_ref()
        .and_then(|path| path.parent())
        .map(|dir| dir.to_path_buf());
    let named_portable = exe
        .as_ref()
        .and_then(|path| path.file_stem())
        .map(|stem| stem.to_string_lossy().to_lowercase().contains("portable"))
        .unwrap_or(false);

    let portable_path = exe_dir.map(|dir| dir.join("config.json"));
    let roaming_path = app
        .path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("config.json"));

    if let Some(candidate) = portable_path.as_ref() {
        if candidate.is_file() {
            return (candidate.clone(), true);
        }
    }

    if named_portable {
        // Erster Start der portablen Version: bestehende Einstellungen übernehmen.
        if let (Some(target), Some(source)) = (portable_path.as_ref(), roaming_path.as_ref()) {
            if source.is_file() {
                let _ = fs::copy(source, target);
            }
        }
        if let Some(target) = portable_path.clone() {
            if target.is_file() {
                return (target, true);
            }
            if let Some(parent) = target.parent() {
                if fs::create_dir_all(parent).is_ok() && fs::write(&target, "{}").is_ok() {
                    return (target, true);
                }
            }
        }
    }

    if let Some(candidate) = roaming_path {
        return (candidate, false);
    }

    (
        portable_path.unwrap_or_else(|| PathBuf::from("config.json")),
        true,
    )
}

/* --------------------------------------------------------------- Ordner-Überwachung */

fn tree_signature(config: &Config) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;

    for folder in &config.folders {
        let root = PathBuf::from(&folder.path);
        if !root.is_dir() {
            continue;
        }

        let mut stack: Vec<(PathBuf, usize)> = vec![(root, 0)];
        let mut visited = 0usize;

        while let Some((dir, depth)) = stack.pop() {
            visited += 1;
            if visited > 20_000 {
                break;
            }

            if let Ok(meta) = fs::metadata(&dir) {
                if let Ok(modified) = meta.modified() {
                    let stamp = modified
                        .duration_since(UNIX_EPOCH)
                        .map(|duration| duration.as_millis() as u64)
                        .unwrap_or(0);
                    hash ^= stamp;
                    hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
                }
            }

            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                let Ok(meta) = entry.metadata() else {
                    continue;
                };

                if meta.is_dir() {
                    if depth + 1 > MAX_DEPTH {
                        continue;
                    }
                    let name = entry.file_name().to_string_lossy().to_lowercase();
                    if SKIP_DIRS.contains(&name.as_str()) {
                        continue;
                    }
                    stack.push((path, depth + 1));
                    continue;
                }

                // Auch Dateien zählen: ersetzte Modelle (gleicher Name, neue Version)
                // ändern den Ordner-Zeitstempel oft nicht.
                let ext = path
                    .extension()
                    .map(|value| value.to_string_lossy().to_lowercase())
                    .unwrap_or_default();
                if !MODEL_EXTS.contains(&ext.as_str()) {
                    continue;
                }

                let stamp = meta
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                    .map(|duration| duration.as_millis() as u64)
                    .unwrap_or(0);
                hash ^= stamp;
                hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
                hash ^= meta.len();
                hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
                fnv_update(&mut hash, entry.file_name().to_string_lossy().as_bytes());
            }
        }
    }

    hash
}

fn start_watcher(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let mut last = {
            let config = state.config.lock().unwrap().clone();
            tree_signature(&config)
        };

        loop {
            std::thread::sleep(Duration::from_millis(9000));

            let (watch, config) = {
                let config = state.config.lock().unwrap();
                (config.watch, config.clone())
            };
            if !watch {
                continue;
            }

            // Im Hintergrund (Fenster versteckt) nicht alle 9 s den ganzen Baum ablaufen.
            if let Some(window) = app.get_webview_window("main") {
                if !window.is_visible().unwrap_or(true) {
                    continue;
                }
            }

            let signature = tree_signature(&config);
            if signature == last {
                continue;
            }
            last = signature;

            let payload = rescan(state.inner());
            let _ = app.emit("library-changed", payload);
        }
    });
}

fn start_open_emitter(app: tauri::AppHandle) {
    let (pending_open, pending_folder) = {
        let state = app.state::<AppState>();
        let open = state.pending_open.lock().unwrap().take();
        let folder = state.pending_add_folder.lock().unwrap().take();
        (open, folder)
    };

    if pending_open.is_none() && pending_folder.is_none() {
        return;
    }

    std::thread::spawn(move || {
        // Kurz warten, bis das Fenster seine Listener registriert hat.
        std::thread::sleep(Duration::from_millis(1500));
        if let Some(path) = pending_open {
            let _ = app.emit("open-path", OpenPathPayload { path });
        }
        if let Some(path) = pending_folder {
            let _ = app.emit("add-folder", OpenPathPayload { path });
        }
    });
}

fn start_window_memory(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut pending = false;
        let mut last_saved = 0u64;

        loop {
        std::thread::sleep(Duration::from_millis(3000));

        let Some(window) = app.get_webview_window("main") else {
            continue;
        };
        if window.is_minimized().unwrap_or(false) {
            continue;
        }

        let maximized = window.is_maximized().unwrap_or(false);
        let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
        let state = app.state::<AppState>();
        let mut changed = false;

        {
            let mut config = state.config.lock().unwrap();
            if config.window_maximized != maximized {
                config.window_maximized = maximized;
                changed = true;
            }
            if !maximized {
                if let Ok(size) = window.inner_size() {
                    let width = (size.width as f64 / scale).round();
                    let height = (size.height as f64 / scale).round();
                    if width >= 900.0
                        && height >= 600.0
                        && ((config.window_width - width).abs() > 1.0
                            || (config.window_height - height).abs() > 1.0)
                    {
                        config.window_width = width;
                        config.window_height = height;
                        changed = true;
                    }
                }
            }
        }

            if changed {
                pending = true;
            }

            // Höchstens alle 10 s schreiben, statt bei jeder Größenänderung.
            if pending {
                let now = now_ms();
                if last_saved == 0 || now.saturating_sub(last_saved) >= 10_000 {
                    persist(state.inner());
                    last_saved = now;
                    pending = false;
                }
            }
        }
    });
}

/* ------------------------------------------------------- Verlauf und Thumbnail-Cache */

fn record_recent(config: &mut Config, path: &str) {
    config.recents.retain(|entry| entry != path);
    config.recents.insert(0, path.to_string());
    config.recents.truncate(40);
}

fn record_history(config: &mut Config, path: &str) {
    let at = now_ms();
    if let Some(entry) = config.history.iter_mut().find(|entry| entry.path == path) {
        entry.at = at;
        entry.count = entry.count.saturating_add(1);
    } else {
        config.history.push(HistoryEntry {
            path: path.to_string(),
            at,
            count: 1,
        });
    }
    config.history.sort_by_key(|a| std::cmp::Reverse(a.at));
    config.history.truncate(200);
}

fn fnv_update(hash: &mut u64, bytes: &[u8]) {
    for byte in bytes {
        *hash ^= *byte as u64;
        *hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
}

fn thumb_dir() -> Option<PathBuf> {
    let base = std::env::var("LOCALAPPDATA").ok()?;
    Some(
        PathBuf::from(base)
            .join("de.3dlibrary.app")
            .join("thumbs"),
    )
}

fn thumb_file_for(path: &str) -> Option<PathBuf> {
    let dir = thumb_dir()?;
    fs::create_dir_all(&dir).ok()?;
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    fnv_update(&mut hash, path.to_lowercase().as_bytes());
    Some(dir.join(format!("{hash:016x}.json")))
}

fn prune_thumbs() {
    let Some(dir) = thumb_dir() else {
        return;
    };
    let Ok(entries) = fs::read_dir(&dir) else {
        return;
    };

    let mut files: Vec<(u64, PathBuf)> = entries
        .flatten()
        .filter_map(|entry| {
            let meta = entry.metadata().ok()?;
            if !meta.is_file() {
                return None;
            }
            let modified = meta
                .modified()
                .ok()?
                .duration_since(UNIX_EPOCH)
                .ok()?
                .as_millis() as u64;
            Some((modified, entry.path()))
        })
        .collect();

    if files.len() <= 4000 {
        return;
    }

    files.sort_by_key(|(modified, _)| *modified);
    let remove = files.len() - 3500;
    for (_, path) in files.iter().take(remove) {
        let _ = fs::remove_file(path);
    }
}

fn fingerprint(path: &Path) -> Option<(u64, String)> {
    use std::io::{Seek, SeekFrom};

    let mut file = fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut buffer = vec![0u8; 262_144];

    let head = file.read(&mut buffer).ok()?;
    fnv_update(&mut hash, &buffer[..head]);

    if len > 262_144 {
        file.seek(SeekFrom::Start(len - 262_144)).ok()?;
        let tail = file.read(&mut buffer).ok()?;
        fnv_update(&mut hash, &buffer[..tail]);
    }

    Some((len, format!("{hash:016x}")))
}

fn fingerprint_full(path: &Path) -> Option<(u64, String)> {
    let mut file = fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut buffer = vec![0u8; 1 << 20];

    loop {
        let read = file.read(&mut buffer).ok()?;
        if read == 0 {
            break;
        }
        fnv_update(&mut hash, &buffer[..read]);
    }

    Some((len, format!("{hash:016x}")))
}

/* ------------------------------------------------------------------------ Befehle */

#[tauri::command]
async fn get_state(app: tauri::AppHandle) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    Ok(build_state(&state))
}

#[tauri::command]
async fn refresh_library(app: tauri::AppHandle) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    Ok(rescan(&state))
}

#[tauri::command]
async fn add_folder(app: tauri::AppHandle, path: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    let raw = path.trim().trim_matches('"');
    if raw.is_empty() {
        return Err("Bitte einen Ordner angeben".to_string());
    }

    let folder = PathBuf::from(raw);
    if !folder.is_dir() {
        return Err(format!("Ordner nicht gefunden: {}", folder.display()));
    }

    let folder_string = folder.to_string_lossy().to_string();
    {
        let mut config = state.config.lock().unwrap();
        let exists = config
            .folders
            .iter()
            .any(|entry| entry.path.eq_ignore_ascii_case(&folder_string));
        if !exists {
            config.folders.push(FolderCfg {
                path: folder_string,
            });
        }
    }

    persist(&state);
    Ok(rescan(&state))
}

#[tauri::command]
async fn remove_folder(app: tauri::AppHandle, path: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config
            .folders
            .retain(|entry| !entry.path.eq_ignore_ascii_case(path.trim()));
    }
    persist(&state);
    Ok(rescan(&state))
}

#[tauri::command]
async fn set_favorite(
    app: tauri::AppHandle,
    path: String,
    on: bool,
) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config.favorites.retain(|entry| entry != &path);
        if on {
            config.favorites.insert(0, path);
            config.favorites.truncate(500);
        }
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn open_in_slicer(app: tauri::AppHandle, path: String) -> Result<OpenResult, String> {
    let state = app.state::<AppState>();
    let target = PathBuf::from(&path);

    {
        let config = state.config.lock().unwrap();
        if !is_model_path(&config, &target) {
            return Err("Datei liegt außerhalb der Bibliothek".to_string());
        }
    }

    if !target.is_file() {
        return Err("Datei nicht gefunden".to_string());
    }

    let (slicer, mut config) = {
        let config = state.config.lock().unwrap();
        let slicer = config
            .slicers
            .iter()
            .find(|item| Some(&item.id) == config.active_slicer.as_ref())
            .cloned();
        (slicer, config.clone())
    };

    let slicer = slicer.ok_or_else(|| "Noch kein Slicer verbunden".to_string())?;
    if !Path::new(&slicer.exe).is_file() {
        return Err(format!("Slicer-Programm nicht gefunden: {}", slicer.exe));
    }

    let args: Vec<String> = if slicer.args.is_empty() {
        vec!["{file}".to_string()]
    } else {
        slicer.args.clone()
    };

    Command::new(&slicer.exe)
        .args(args.iter().map(|arg| arg.replace("{file}", &path)))
        .spawn()
        .map_err(|error| format!("Slicer konnte nicht gestartet werden: {error}"))?;

    record_recent(&mut config, &path);
    record_history(&mut config, &path);
    *state.config.lock().unwrap() = config;
    persist(&state);

    Ok(OpenResult {
        state: build_state(&state),
        slicer_name: slicer.name,
    })
}

#[tauri::command]
async fn reveal_in_explorer(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    let target = PathBuf::from(&path);

    {
        let config = state.config.lock().unwrap();
        if !is_inside_folders(&config, &target) {
            return Err("Datei liegt außerhalb der Bibliothek".to_string());
        }
    }

    if !target.exists() {
        return Err("Datei nicht gefunden".to_string());
    }

    if path.contains(',') {
        Command::new("explorer.exe")
            .arg(target.parent().unwrap_or(Path::new(".")))
            .spawn()
            .map_err(|error| error.to_string())?;
    } else {
        Command::new("explorer.exe")
            .arg(format!("/select,{path}"))
            .spawn()
            .map_err(|error| error.to_string())?;
    }

    Ok(())
}

#[tauri::command]
async fn detect_slicers_command() -> Result<Vec<DetectedSlicer>, String> {
    Ok(detect_slicers())
}

#[tauri::command]
async fn add_slicer(
    app: tauri::AppHandle,
    exe: String,
    name: String,
) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    let program = PathBuf::from(exe.trim().trim_matches('"'));
    if !program.is_file() {
        return Err(format!("Programm nicht gefunden: {}", program.display()));
    }

    let exe_string = program.to_string_lossy().to_string();
    {
        let mut config = state.config.lock().unwrap();
        let already = config
            .slicers
            .iter()
            .any(|item| item.exe.eq_ignore_ascii_case(&exe_string));

        if !already {
            let id = new_id();
            let display = if name.trim().is_empty() {
                friendly_name(&exe_string)
            } else {
                name.trim().to_string()
            };
            config.slicers.push(Slicer {
                id: id.clone(),
                name: display,
                exe: exe_string,
                args: default_args(),
            });
            if config.active_slicer.is_none() {
                config.active_slicer = Some(id);
            }
        }
    }

    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn set_active_slicer(app: tauri::AppHandle, id: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        if !config.slicers.iter().any(|item| item.id == id) {
            return Err("Slicer nicht gefunden".to_string());
        }
        config.active_slicer = Some(id);
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn remove_slicer(app: tauri::AppHandle, id: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config.slicers.retain(|item| item.id != id);
        if config.active_slicer.as_deref() == Some(id.as_str()) {
            config.active_slicer = config.slicers.first().map(|item| item.id.clone());
        }
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn set_slicer_args(
    app: tauri::AppHandle,
    id: String,
    args: Vec<String>,
) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();

    let cleaned: Vec<String> = args
        .iter()
        .map(|arg| arg.trim().to_string())
        .filter(|arg| !arg.is_empty())
        .collect();

    {
        let mut config = state.config.lock().unwrap();
        let slicer = config
            .slicers
            .iter_mut()
            .find(|item| item.id == id)
            .ok_or_else(|| "Slicer nicht gefunden".to_string())?;
        slicer.args = if cleaned.is_empty() {
            default_args()
        } else {
            cleaned
        };
    }

    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn browse_directory(path: Option<String>) -> Result<BrowseListing, String> {
    let requested = path.unwrap_or_default();
    if requested.trim().is_empty() {
        let mut drives = Vec::new();
        for letter in "CDEFGHIJKLMNOPQRSTUVWXYZ".chars() {
            let drive = format!("{letter}:\\");
            if Path::new(&drive).is_dir() {
                drives.push(DriveEntry {
                    name: drive.clone(),
                    path: drive,
                });
            }
        }
        return Ok(BrowseListing {
            path: String::new(),
            parent: None,
            drives,
            dirs: Vec::new(),
        });
    }

    let dir = PathBuf::from(requested.trim());
    if !dir.is_dir() {
        return Err(format!("Ordner nicht gefunden: {}", dir.display()));
    }

    let mut dirs: Vec<DriveEntry> = fs::read_dir(&dir)
        .map_err(|error| error.to_string())?
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            !name.starts_with('.') && !name.starts_with('$')
        })
        .map(|entry| DriveEntry {
            name: entry.file_name().to_string_lossy().to_string(),
            path: entry.path().to_string_lossy().to_string(),
        })
        .collect();

    dirs.sort_by_key(|a| a.name.to_lowercase());

    let parent = dir.parent().map(|value| value.to_string_lossy().to_string());

    Ok(BrowseListing {
        path: dir.to_string_lossy().to_string(),
        parent,
        drives: Vec::new(),
        dirs,
    })
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let english = language_is_english_for(&app);
    Ok(rfd::FileDialog::new()
        .set_title(if english {
            "Choose a folder for 3DLibrary"
        } else {
            "Ordner für die 3DLibrary wählen"
        })
        .pick_folder()
        .map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
async fn pick_exe(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let english = language_is_english_for(&app);
    Ok(rfd::FileDialog::new()
        .set_title(if english {
            "Choose the slicer program"
        } else {
            "Slicer-Programm wählen"
        })
        .add_filter(if english { "Programs" } else { "Programme" }, &["exe"])
        .pick_file()
        .map(|path| path.to_string_lossy().to_string()))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ThreeMfInfo {
    plates: u32,
    has_thumb: bool,
}

#[tauri::command]
async fn three_mf_info(app: tauri::AppHandle, path: String) -> Result<ThreeMfInfo, String> {
    let state = app.state::<AppState>();
    let target = PathBuf::from(&path);
    {
        let config = state.config.lock().unwrap();
        if !is_model_path(&config, &target) {
            return Err("Datei liegt außerhalb der Bibliothek".to_string());
        }
    }

    let (plates, png) = analyze_3mf_cached(&target);
    Ok(ThreeMfInfo {
        plates,
        has_thumb: png.is_some(),
    })
}

#[tauri::command]
async fn three_mf_thumbnail(
    app: tauri::AppHandle,
    path: String,
    plate: Option<u32>,
) -> Result<Option<String>, String> {
    let state = app.state::<AppState>();
    let target = PathBuf::from(&path);
    {
        let config = state.config.lock().unwrap();
        if !is_model_path(&config, &target) {
            return Err("Datei liegt außerhalb der Bibliothek".to_string());
        }
    }

    let png = match plate.filter(|value| *value >= 1) {
        Some(number) => three_mf_plate_png(&target, number),
        None => analyze_3mf_cached(&target).1,
    };

    Ok(png.map(|data| format!("data:image/png;base64,{}", base64_encode(&data))))
}

#[tauri::command]
async fn set_plate(
    app: tauri::AppHandle,
    path: String,
    plate: Option<u32>,
) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    let target = PathBuf::from(&path);

    {
        let config = state.config.lock().unwrap();
        if !is_model_path(&config, &target) {
            return Err("Datei liegt außerhalb der Bibliothek".to_string());
        }
    }
    if !target.is_file() {
        return Err("Datei nicht gefunden".to_string());
    }

    {
        let mut config = state.config.lock().unwrap();
        config.plates.retain(|key, _| !key.eq_ignore_ascii_case(&path));
        if let Some(number) = plate.filter(|value| *value >= 1) {
            config.plates.insert(path.clone(), number);
        }
    }

    // Altes Kartenbild verwerfen, sonst bleibt die vorherige Platte sichtbar.
    if let Some(file) = thumb_file_for(&path) {
        let _ = fs::remove_file(file);
    }

    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn read_model_file(app: tauri::AppHandle, path: String) -> Result<Response, String> {
    let state = app.state::<AppState>();
    let target = PathBuf::from(&path);
    {
        let config = state.config.lock().unwrap();
        if !is_model_path(&config, &target) {
            return Err("Datei liegt außerhalb der Bibliothek".to_string());
        }
    }

    let meta = fs::metadata(&target).map_err(|error| error.to_string())?;
    if meta.len() > MAX_READ_BYTES {
        return Err(
            "Datei ist größer als 512 MB – die 3D-Vorschau kann sie nicht laden, bitte im Slicer öffnen"
                .to_string(),
        );
    }

    let bytes = fs::read(&target).map_err(|error| error.to_string())?;
    Ok(Response::new(bytes))
}

/* ------------------------------------------------------------------- Einstellungen */

#[tauri::command]
async fn set_sort(app: tauri::AppHandle, field: String, dir: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config.sort = match field.as_str() {
            "name" | "size" | "date" => field.clone(),
            _ => "date".to_string(),
        };
        config.sort_dir = if dir == "asc" {
            "asc".to_string()
        } else {
            "desc".to_string()
        };
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn set_watch(app: tauri::AppHandle, enabled: bool) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config.watch = enabled;
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn set_close_to_tray(app: tauri::AppHandle, enabled: bool) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config.close_to_tray = enabled;
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<StatePayload, String> {
    let installed = apply_autostart(enabled);
    {
        let state = app.state::<AppState>();
        *state.autostart.lock().unwrap() = Some(installed);
    }
    if enabled && !installed {
        return Err("Autostart konnte nicht eingetragen werden".to_string());
    }
    let state = app.state::<AppState>();
    Ok(build_state(&state))
}

#[tauri::command]
async fn set_context_menu(app: tauri::AppHandle, enabled: bool) -> Result<StatePayload, String> {
    let applied = apply_context_menu(enabled);
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config.context_menu = applied;
    }
    persist(&state);
    Ok(build_state(&state))
}

/* ----------------------------------------------------------------- Bereinigen */

fn clean_backup_dir(state: &AppState, config: &Config) -> PathBuf {
    let raw = config.clean_backup_dir.trim();
    if !raw.is_empty() {
        return PathBuf::from(raw);
    }
    state
        .handle
        .path()
        .document_dir()
        .map(|dir| dir.join("3DLibrary").join("Sicherung"))
        .unwrap_or_else(|_| PathBuf::from("Sicherung"))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CleanItem {
    path: String,
    file: String,
    status: String,
    code: String,
    detail: String,
    size_before: u64,
    size_after: u64,
    saved: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CleanReport {
    items: Vec<CleanItem>,
    state: StatePayload,
}

fn clean_item(
    path: &str,
    file: String,
    status: &str,
    code: &str,
    detail: String,
    before: u64,
    after: u64,
) -> CleanItem {
    CleanItem {
        path: path.to_string(),
        file,
        status: status.to_string(),
        code: code.to_string(),
        detail,
        size_before: before,
        size_after: after,
        saved: before.saturating_sub(after),
    }
}

fn restore_copy(backup: &Path, target: &Path) -> Result<(), String> {
    let parent = target.parent().ok_or("Zielordner fehlt")?;
    let name = target
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "modell.3mf".to_string());
    let temp = parent.join(format!(".{name}.restore-{}.tmp", std::process::id()));

    fs::copy(backup, &temp).map_err(|error| error.to_string())?;
    if let Err(error) = fs::rename(&temp, target) {
        let _ = fs::remove_file(&temp);
        return Err(error.to_string());
    }
    Ok(())
}

#[tauri::command]
async fn clean_models(app: tauri::AppHandle, paths: Vec<String>) -> Result<CleanReport, String> {
    let english = language_is_english_for(&app);
    let state = app.state::<AppState>();
    let (config, backup_dir) = {
        let config = state.config.lock().unwrap().clone();
        let dir = clean_backup_dir(&state, &config);
        (config, dir)
    };

    if is_inside_folders(&config, &backup_dir) {
        return Err(if english {
            "The backup folder must not be inside a library folder.".to_string()
        } else {
            "Der Sicherungsordner darf nicht in einem Bibliotheksordner liegen.".to_string()
        });
    }

    let options = clean::Options {
        backup_dir,
        remove_auxiliaries: config.clean_aux,
    };

    let mut items: Vec<CleanItem> = Vec::new();
    let mut records: Vec<(String, CleanUndo)> = Vec::new();

    for raw in paths {
        let path = PathBuf::from(&raw);
        let file = path
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_else(|| raw.clone());
        let extension = path
            .extension()
            .map(|value| value.to_string_lossy().to_lowercase())
            .unwrap_or_default();

        if extension != "3mf" || !is_model_path(&config, &path) {
            items.push(clean_item(
                &raw,
                file,
                "skipped",
                "not_3mf",
                String::new(),
                0,
                0,
            ));
            continue;
        }

        let outcome = clean::clean_file(&path, &options);

        if outcome.status == "cleaned" {
            if let Ok(meta) = fs::metadata(&path) {
                let mtime = meta
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                    .map(|duration| duration.as_secs_f64() * 1000.0)
                    .unwrap_or(0.0);
                records.push((
                    raw.clone(),
                    CleanUndo {
                        backup: outcome.backup.clone(),
                        at: now_ms(),
                        size: meta.len(),
                        mtime,
                    },
                ));
            }
        }

        items.push(clean_item(
            &raw,
            file,
            outcome.status,
            &outcome.code,
            outcome.detail,
            outcome.size_before,
            outcome.size_after,
        ));
    }

    if !records.is_empty() {
        {
            let mut config = state.config.lock().unwrap();
            for (path, record) in records {
                config.clean_undo.insert(path, record);
            }
        }
        persist(&state);
    }

    let payload = rescan(&state);
    Ok(CleanReport {
        items,
        state: payload,
    })
}

#[tauri::command]
async fn undo_clean(app: tauri::AppHandle, paths: Vec<String>) -> Result<CleanReport, String> {
    let state = app.state::<AppState>();
    let records: HashMap<String, CleanUndo> = state.config.lock().unwrap().clean_undo.clone();
    let mut items: Vec<CleanItem> = Vec::new();
    let mut done: Vec<String> = Vec::new();

    for raw in paths {
        let path = PathBuf::from(&raw);
        let file = path
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_else(|| raw.clone());

        let Some(record) = records.get(&raw) else {
            items.push(clean_item(&raw, file, "error", "nothing", String::new(), 0, 0));
            continue;
        };

        let meta = match fs::metadata(&path) {
            Ok(meta) => meta,
            Err(error) => {
                items.push(clean_item(
                    &raw,
                    file,
                    "error",
                    "missing",
                    error.to_string(),
                    0,
                    0,
                ));
                continue;
            }
        };
        let mtime = meta
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs_f64() * 1000.0)
            .unwrap_or(0.0);

        if meta.len() != record.size || (mtime - record.mtime).abs() > 1.0 {
            items.push(clean_item(
                &raw,
                file,
                "error",
                "changed",
                String::new(),
                meta.len(),
                meta.len(),
            ));
            continue;
        }

        let backup = PathBuf::from(&record.backup);
        if !backup.is_file() {
            items.push(clean_item(
                &raw,
                file,
                "error",
                "no_backup",
                record.backup.clone(),
                meta.len(),
                meta.len(),
            ));
            continue;
        }

        match restore_copy(&backup, &path) {
            Ok(()) => {
                let size_after = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
                items.push(clean_item(
                    &raw,
                    file,
                    "restored",
                    "",
                    String::new(),
                    meta.len(),
                    size_after,
                ));
                done.push(raw);
            }
            Err(error) => {
                items.push(clean_item(
                    &raw,
                    file,
                    "error",
                    "replace",
                    error,
                    meta.len(),
                    meta.len(),
                ));
            }
        }
    }

    if !done.is_empty() {
        {
            let mut config = state.config.lock().unwrap();
            for path in &done {
                config.clean_undo.remove(path);
            }
        }
        persist(&state);
    }

    let payload = rescan(&state);
    Ok(CleanReport {
        items,
        state: payload,
    })
}

#[tauri::command]
async fn set_clean_backup_dir(app: tauri::AppHandle, path: String) -> Result<StatePayload, String> {
    let english = language_is_english_for(&app);
    let raw = path.trim().trim_matches('"').to_string();
    if raw.is_empty() {
        return Err(if english {
            "Please choose a folder.".to_string()
        } else {
            "Bitte einen Ordner angeben".to_string()
        });
    }

    let dir = PathBuf::from(&raw);
    let state = app.state::<AppState>();
    {
        let config = state.config.lock().unwrap();
        if is_inside_folders(&config, &dir) {
            return Err(if english {
                "The backup folder must not be inside a library folder.".to_string()
            } else {
                "Der Sicherungsordner darf nicht in einem Bibliotheksordner liegen.".to_string()
            });
        }
    }

    fs::create_dir_all(&dir).map_err(|error| {
        if english {
            format!("Backup folder cannot be created: {error}")
        } else {
            format!("Sicherungsordner nicht anlegbar: {error}")
        }
    })?;

    {
        let mut config = state.config.lock().unwrap();
        config.clean_backup_dir = raw;
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn set_clean_aux(app: tauri::AppHandle, enabled: bool) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config.clean_aux = enabled;
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn add_excluded(app: tauri::AppHandle, path: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    let raw = path.trim().trim_matches('"');
    if raw.is_empty() {
        return Err("Bitte einen Ordner angeben".to_string());
    }

    let folder = PathBuf::from(raw);
    if !folder.is_dir() {
        return Err(format!("Ordner nicht gefunden: {}", folder.display()));
    }

    let folder_string = folder.to_string_lossy().to_string();
    {
        let mut config = state.config.lock().unwrap();
        if !config
            .excluded
            .iter()
            .any(|entry| entry.eq_ignore_ascii_case(&folder_string))
        {
            config.excluded.push(folder_string);
        }
    }

    persist(&state);
    Ok(rescan(&state))
}

#[tauri::command]
async fn remove_excluded(app: tauri::AppHandle, path: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config
            .excluded
            .retain(|entry| !entry.eq_ignore_ascii_case(path.trim()));
    }
    persist(&state);
    Ok(rescan(&state))
}

/* ------------------------------------------------------------------- Mehrfach/Suche */

#[tauri::command]
async fn open_many_in_slicer(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<OpenResult, String> {
    let state = app.state::<AppState>();

    if paths.is_empty() {
        return Err("Keine Modelle ausgewählt".to_string());
    }

    {
        let config = state.config.lock().unwrap();
        for path in &paths {
            if !is_model_path(&config, Path::new(path)) {
                return Err(format!("Datei liegt außerhalb der Bibliothek: {path}"));
            }
        }
    }

    for path in &paths {
        if !Path::new(path).is_file() {
            return Err(format!("Datei nicht gefunden: {path}"));
        }
    }

    let slicer = {
        let config = state.config.lock().unwrap();
        config
            .slicers
            .iter()
            .find(|item| Some(&item.id) == config.active_slicer.as_ref())
            .cloned()
    }
    .ok_or_else(|| "Noch kein Slicer verbunden".to_string())?;

    if !Path::new(&slicer.exe).is_file() {
        return Err(format!("Slicer-Programm nicht gefunden: {}", slicer.exe));
    }

    let template: Vec<String> = if slicer.args.is_empty() {
        vec!["{file}".to_string()]
    } else {
        slicer.args.clone()
    };

    let mut args: Vec<String> = Vec::new();
    if template.iter().any(|arg| arg.contains("{file}")) {
        for path in &paths {
            for arg in &template {
                args.push(arg.replace("{file}", path));
            }
        }
    } else {
        args.extend(template.iter().cloned());
        args.extend(paths.iter().cloned());
    }

    Command::new(&slicer.exe)
        .args(&args)
        .spawn()
        .map_err(|error| format!("Slicer konnte nicht gestartet werden: {error}"))?;

    {
        let mut config = state.config.lock().unwrap();
        for path in &paths {
            record_recent(&mut config, path);
            record_history(&mut config, path);
        }
    }
    persist(&state);

    Ok(OpenResult {
        state: build_state(&state),
        slicer_name: slicer.name,
    })
}

#[tauri::command]
async fn add_dropped_folders(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();

    {
        let mut config = state.config.lock().unwrap();
        for raw in &paths {
            let path = PathBuf::from(raw.trim().trim_matches('"'));
            let folder = if path.is_dir() {
                path
            } else {
                match path.parent() {
                    Some(parent) => parent.to_path_buf(),
                    None => continue,
                }
            };
            if !folder.is_dir() {
                continue;
            }

            let folder_string = folder.to_string_lossy().to_string();
            let exists = config
                .folders
                .iter()
                .any(|entry| entry.path.eq_ignore_ascii_case(&folder_string));
            if !exists {
                config.folders.push(FolderCfg {
                    path: folder_string,
                });
            }
        }
    }

    persist(&state);
    Ok(rescan(&state))
}

#[tauri::command]
async fn find_duplicates(
    app: tauri::AppHandle,
    full: Option<bool>,
) -> Result<Vec<DuplicateGroup>, String> {
    let state = app.state::<AppState>();
    let models = state.library.lock().unwrap().models.clone();

    // Standard: Größe + Kopf/Ende (schnell). Auf Wunsch: ganze Datei vergleichen.
    let hash_of: fn(&Path) -> Option<(u64, String)> = if full.unwrap_or(false) {
        fingerprint_full
    } else {
        fingerprint
    };

    let mut by_size: HashMap<u64, Vec<String>> = HashMap::new();
    for model in &models {
        by_size.entry(model.size).or_default().push(model.path.clone());
    }

    let mut groups: Vec<DuplicateGroup> = Vec::new();
    for (size, paths) in by_size {
        if paths.len() < 2 || size == 0 {
            continue;
        }

        let mut by_hash: HashMap<String, Vec<String>> = HashMap::new();
        for path in paths {
            if let Some((_, hash)) = hash_of(Path::new(&path)) {
                by_hash.entry(hash).or_default().push(path);
            }
        }

        for (hash, same) in by_hash {
            if same.len() > 1 {
                groups.push(DuplicateGroup {
                    size,
                    hash,
                    paths: same,
                });
            }
        }
    }

    groups.sort_by_key(|a| std::cmp::Reverse(a.size));
    Ok(groups)
}

/* --------------------------------------------------------------- Thumbnail auf Platte */

#[tauri::command]
async fn thumb_cache_get(
    app: tauri::AppHandle,
    path: String,
    mtime: f64,
    size: u64,
) -> Result<Option<CachedThumb>, String> {
    let state = app.state::<AppState>();
    {
        let config = state.config.lock().unwrap();
        if !is_model_path(&config, Path::new(&path)) {
            return Ok(None);
        }
    }

    let Some(file) = thumb_file_for(&path) else {
        return Ok(None);
    };
    let Ok(raw) = fs::read_to_string(&file) else {
        return Ok(None);
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return Ok(None);
    };

    let cached_mtime = value.get("mtime").and_then(|item| item.as_f64()).unwrap_or(-1.0);
    let cached_size = value.get("size").and_then(|item| item.as_u64()).unwrap_or(0);
    if (cached_mtime - mtime).abs() > 1.0 || cached_size != size {
        return Ok(None);
    }

    let png = value
        .get("png")
        .and_then(|item| item.as_str())
        .unwrap_or_default()
        .to_string();
    if png.is_empty() {
        return Ok(None);
    }

    // Maße mitliefern: sonst wird für die Kartenmaße die ganze Datei erneut gelesen.
    let dims = value
        .get("dims")
        .and_then(|item| item.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|item| item.as_f64())
                .collect::<Vec<f64>>()
        })
        .filter(|dims| dims.len() >= 3);

    Ok(Some(CachedThumb { png, dims }))
}

#[tauri::command]
async fn thumb_cache_put(
    app: tauri::AppHandle,
    path: String,
    mtime: f64,
    size: u64,
    data: String,
    dims: Option<Vec<f64>>,
) -> Result<(), String> {
    let state = app.state::<AppState>();
    {
        let config = state.config.lock().unwrap();
        if !is_model_path(&config, Path::new(&path)) {
            return Ok(());
        }
    }

    let Some(file) = thumb_file_for(&path) else {
        return Ok(());
    };

    let body = serde_json::json!({ "mtime": mtime, "size": size, "png": data, "dims": dims });
    let _ = fs::write(file, body.to_string());
    Ok(())
}

/* ------------------------------------------------------------ Notizen, Sammlungen */

#[tauri::command]
async fn set_note(app: tauri::AppHandle, path: String, text: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        let trimmed = text.trim().to_string();
        if trimmed.is_empty() {
            config.notes.retain(|key, _| !key.eq_ignore_ascii_case(&path));
        } else {
            config.notes.insert(path, trimmed);
        }
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn record_print(app: tauri::AppHandle, path: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let config = state.config.lock().unwrap();
        if !is_model_path(&config, Path::new(&path)) {
            return Err("Datei liegt außerhalb der Bibliothek".to_string());
        }
    }

    {
        let mut config = state.config.lock().unwrap();
        let at = now_ms();
        let mut found = false;
        for entry in config.prints.iter_mut() {
            if entry.path.eq_ignore_ascii_case(&path) {
                entry.at = at;
                entry.count = entry.count.saturating_add(1);
                found = true;
            }
        }
        if !found {
            config.prints.push(HistoryEntry {
                path,
                at,
                count: 1,
            });
        }
        config.prints.sort_by_key(|a| std::cmp::Reverse(a.at));
        config.prints.truncate(500);
    }

    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn record_prints(app: tauri::AppHandle, paths: Vec<String>) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    if paths.is_empty() {
        return Err("Keine Modelle ausgewählt".to_string());
    }

    {
        let config = state.config.lock().unwrap();
        for path in &paths {
            if !is_model_path(&config, Path::new(path)) {
                return Err(format!("Datei liegt außerhalb der Bibliothek: {path}"));
            }
        }
    }

    {
        let mut config = state.config.lock().unwrap();
        let at = now_ms();
        for path in &paths {
            let found = config
                .prints
                .iter_mut()
                .find(|entry| entry.path.eq_ignore_ascii_case(path));
            match found {
                Some(entry) => {
                    entry.at = at;
                    entry.count = entry.count.saturating_add(1);
                }
                None => config.prints.push(HistoryEntry {
                    path: path.clone(),
                    at,
                    count: 1,
                }),
            }
        }
        config.prints.sort_by_key(|a| std::cmp::Reverse(a.at));
        config.prints.truncate(500);
    }

    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn create_collection(app: tauri::AppHandle, name: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    let label = name.trim().to_string();
    if label.is_empty() {
        return Err("Bitte einen Namen angeben".to_string());
    }

    let id = new_id();
    {
        let mut config = state.config.lock().unwrap();
        config.collections.push(Collection {
            id,
            name: label,
            paths: Vec::new(),
        });
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn rename_collection(
    app: tauri::AppHandle,
    id: String,
    name: String,
) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    let label = name.trim().to_string();
    if label.is_empty() {
        return Err("Bitte einen Namen angeben".to_string());
    }

    {
        let mut config = state.config.lock().unwrap();
        let collection = config
            .collections
            .iter_mut()
            .find(|item| item.id == id)
            .ok_or_else(|| "Sammlung nicht gefunden".to_string())?;
        collection.name = label;
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn delete_collection(app: tauri::AppHandle, id: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config.collections.retain(|item| item.id != id);
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn set_collection_member(
    app: tauri::AppHandle,
    id: String,
    path: String,
    on: bool,
) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();

    {
        let config = state.config.lock().unwrap();
        if !config.collections.iter().any(|item| item.id == id) {
            return Err("Sammlung nicht gefunden".to_string());
        }
        if !is_model_path(&config, Path::new(&path)) {
            return Err("Datei liegt außerhalb der Bibliothek".to_string());
        }
    }

    {
        let mut config = state.config.lock().unwrap();
        if let Some(collection) = config.collections.iter_mut().find(|item| item.id == id) {
            collection.paths.retain(|entry| !entry.eq_ignore_ascii_case(&path));
            if on {
                collection.paths.push(path);
            }
        }
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn set_collection_members(
    app: tauri::AppHandle,
    id: String,
    paths: Vec<String>,
) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    if paths.is_empty() {
        return Err("Keine Modelle ausgewählt".to_string());
    }

    {
        let config = state.config.lock().unwrap();
        if !config.collections.iter().any(|item| item.id == id) {
            return Err("Sammlung nicht gefunden".to_string());
        }
        for path in &paths {
            if !is_model_path(&config, Path::new(path)) {
                return Err("Datei liegt außerhalb der Bibliothek".to_string());
            }
        }
    }

    {
        let mut config = state.config.lock().unwrap();
        if let Some(collection) = config.collections.iter_mut().find(|item| item.id == id) {
            for path in &paths {
                if !collection
                    .paths
                    .iter()
                    .any(|entry| entry.eq_ignore_ascii_case(path))
                {
                    collection.paths.push(path.clone());
                }
            }
        }
    }

    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn set_view(app: tauri::AppHandle, view: String, columns: u32) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config.view = if view == "list" {
            "list".to_string()
        } else {
            "grid".to_string()
        };
        config.columns = columns.min(8);
    }
    persist(&state);
    Ok(build_state(&state))
}

/* --------------------------------------------------------------- Dateiaktionen */

const RESERVED_NAMES: [&str; 22] = [
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7",
    "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

fn sanitize_name(raw: &str) -> Option<String> {
    let collected: String = raw.trim().chars().filter(|c| !c.is_control()).collect();
    let mut trimmed = collected.trim().to_string();

    // Windows ignoriert Punkte und Leerzeichen am Ende eines Dateinamens.
    loop {
        let next = trimmed.trim_end_matches([' ', '.']);
        if next == trimmed {
            break;
        }
        trimmed = next.to_string();
    }

    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return None;
    }
    if trimmed.chars().any(|c| "<>:\"/\\|?*".contains(c)) {
        return None;
    }
    if trimmed.chars().count() > 120 {
        return None;
    }

    let base = trimmed
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_lowercase();
    if RESERVED_NAMES.contains(&base.as_str()) {
        return None;
    }

    Some(trimmed)
}

fn strip_known_extension(name: &str, extension: &str) -> String {
    if extension.is_empty() {
        return name.to_string();
    }

    let chars: Vec<char> = name.chars().collect();
    let tail_len = extension.chars().count();
    if chars.len() > tail_len + 1 {
        let cut = chars.len() - tail_len - 1;
        if chars[cut] == '.' {
            let tail: String = chars[cut + 1..].iter().collect();
            if tail.eq_ignore_ascii_case(extension) {
                let stem: String = chars[..cut].iter().collect();
                return stem
                    .trim_end_matches([' ', '.'])
                    .to_string();
            }
        }
    }

    name.to_string()
}

fn replace_path(config: &mut Config, old: &str, new: &str) {
    for entry in config.favorites.iter_mut() {
        if entry.eq_ignore_ascii_case(old) {
            *entry = new.to_string();
        }
    }
    for entry in config.recents.iter_mut() {
        if entry.eq_ignore_ascii_case(old) {
            *entry = new.to_string();
        }
    }
    for entry in config.history.iter_mut() {
        if entry.path.eq_ignore_ascii_case(old) {
            entry.path = new.to_string();
        }
    }
    for entry in config.prints.iter_mut() {
        if entry.path.eq_ignore_ascii_case(old) {
            entry.path = new.to_string();
        }
    }

    let note = config
        .notes
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(old))
        .map(|(_, value)| value.clone());
    if let Some(note) = note {
        config.notes.retain(|key, _| !key.eq_ignore_ascii_case(old));
        config.notes.insert(new.to_string(), note);
    }

    for collection in config.collections.iter_mut() {
        for path in collection.paths.iter_mut() {
            if path.eq_ignore_ascii_case(old) {
                *path = new.to_string();
            }
        }
    }
}

fn forget_path(config: &mut Config, target: &str) {
    config
        .favorites
        .retain(|entry| !entry.eq_ignore_ascii_case(target));
    config
        .recents
        .retain(|entry| !entry.eq_ignore_ascii_case(target));
    config
        .history
        .retain(|entry| !entry.path.eq_ignore_ascii_case(target));
    config
        .prints
        .retain(|entry| !entry.path.eq_ignore_ascii_case(target));
    config
        .notes
        .retain(|key, _| !key.eq_ignore_ascii_case(target));
    for collection in config.collections.iter_mut() {
        collection
            .paths
            .retain(|path| !path.eq_ignore_ascii_case(target));
    }
}

#[tauri::command]
async fn rename_model(
    app: tauri::AppHandle,
    path: String,
    name: String,
) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    let source = PathBuf::from(&path);

    {
        let config = state.config.lock().unwrap();
        if !is_model_path(&config, &source) {
            return Err("Datei liegt außerhalb der Bibliothek".to_string());
        }
    }
    if !source.is_file() {
        return Err("Datei nicht gefunden".to_string());
    }

    let stem =
        sanitize_name(&name).ok_or_else(|| "Bitte einen gültigen Dateinamen angeben".to_string())?;
    let extension = source
        .extension()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default();
    let stem = strip_known_extension(&stem, &extension);
    if stem.is_empty() {
        return Err("Bitte einen gültigen Dateinamen angeben".to_string());
    }
    let file = if extension.is_empty() {
        stem
    } else {
        format!("{stem}.{extension}")
    };

    let parent = source
        .parent()
        .ok_or_else(|| "Ordner nicht gefunden".to_string())?;
    let target = parent.join(&file);
    if target == source {
        return Ok(build_state(&state));
    }
    if target.exists() {
        return Err(format!("Datei gibt es schon: {file}"));
    }

    fs::rename(&source, &target).map_err(|error| format!("Umbenennen fehlgeschlagen: {error}"))?;

    let old = source.to_string_lossy().to_string();
    let new = target.to_string_lossy().to_string();
    if let Some(file) = thumb_file_for(&old) {
        let _ = fs::remove_file(file);
    }
    {
        let mut config = state.config.lock().unwrap();
        replace_path(&mut config, &old, &new);
    }
    persist(&state);
    Ok(rescan(&state))
}

fn recycle(path: &Path) -> Result<(), String> {
    let literal = path.to_string_lossy().replace('\'', "''");
    let script = format!(
        "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('{literal}', 'OnlyErrorDialogs', 'SendToRecycleBin')"
    );
    let output = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script.as_str()])
        .output()
        .map_err(|error| format!("Papierkorb nicht erreichbar: {error}"))?;

    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if message.is_empty() {
            "Datei konnte nicht in den Papierkorb verschoben werden".to_string()
        } else {
            message
        });
    }
    Ok(())
}

/// Verschiebt viele Dateien in einem PowerShell-Aufruf.
/// Liefert die Pfade, die danach noch existieren (also nicht verschoben wurden).
fn recycle_many(paths: &[String]) -> HashSet<String> {
    // Windows begrenzt die Befehlszeile – deshalb in Blöcken arbeiten.
    for chunk in paths.chunks(40) {
        let mut script = String::from(
            "Add-Type -AssemblyName Microsoft.VisualBasic; $ErrorActionPreference='SilentlyContinue'; foreach ($p in @(",
        );
        for (index, path) in chunk.iter().enumerate() {
            if index > 0 {
                script.push(',');
            }
            script.push('\'');
            script.push_str(&path.replace('\'', "''"));
            script.push('\'');
        }
        script.push_str(
            ")) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') }",
        );

        let _ = hidden_command("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script.as_str()])
            .output();
    }

    paths
        .iter()
        .filter(|path| Path::new(path.as_str()).exists())
        .cloned()
        .collect()
}

#[tauri::command]
async fn trash_model(app: tauri::AppHandle, path: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    let target = PathBuf::from(&path);

    {
        let config = state.config.lock().unwrap();
        if !is_model_path(&config, &target) {
            return Err("Datei liegt außerhalb der Bibliothek".to_string());
        }
    }
    if !target.is_file() {
        return Err("Datei nicht gefunden".to_string());
    }

    recycle(&target)?;

    let path_string = target.to_string_lossy().to_string();
    {
        let mut config = state.config.lock().unwrap();
        forget_path(&mut config, &path_string);
    }
    if let Some(file) = thumb_file_for(&path_string) {
        let _ = fs::remove_file(file);
    }

    persist(&state);
    Ok(rescan(&state))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct BulkResult {
    state: StatePayload,
    done: u32,
    failed: Vec<String>,
}

#[tauri::command]
async fn trash_models(app: tauri::AppHandle, paths: Vec<String>) -> Result<BulkResult, String> {
    let state = app.state::<AppState>();
    if paths.is_empty() {
        return Err("Keine Modelle ausgewählt".to_string());
    }

    {
        let config = state.config.lock().unwrap();
        for path in &paths {
            if !is_model_path(&config, Path::new(path)) {
                return Err("Datei liegt außerhalb der Bibliothek".to_string());
            }
            if !Path::new(path).is_file() {
                return Err(format!("Datei nicht gefunden: {path}"));
            }
        }
    }

    let stuck = recycle_many(&paths);
    let failed: Vec<String> = paths
        .iter()
        .filter(|path| stuck.contains(*path))
        .cloned()
        .collect();
    let done = (paths.len() - failed.len()) as u32;

    for path in &paths {
        if stuck.contains(path) {
            continue;
        }
        if let Some(file) = thumb_file_for(path) {
            let _ = fs::remove_file(file);
        }
        let mut config = state.config.lock().unwrap();
        forget_path(&mut config, path);
    }

    persist(&state);
    Ok(BulkResult {
        state: rescan(&state),
        done,
        failed,
    })
}

#[tauri::command]
async fn move_model(
    app: tauri::AppHandle,
    path: String,
    folder: String,
) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    let source = PathBuf::from(&path);
    let target_dir = PathBuf::from(folder.trim().trim_matches('"'));

    {
        let config = state.config.lock().unwrap();
        if !is_model_path(&config, &source) {
            return Err("Datei liegt außerhalb der Bibliothek".to_string());
        }
        if !is_inside_folders(&config, &target_dir) {
            return Err("Zielordner liegt außerhalb der Bibliothek".to_string());
        }
    }
    if !source.is_file() {
        return Err("Datei nicht gefunden".to_string());
    }
    if !target_dir.is_dir() {
        return Err("Zielordner nicht gefunden".to_string());
    }

    let file = file_name(&source);
    let target = target_dir.join(&file);
    if target.exists() {
        return Err(format!("Im Zielordner gibt es schon: {file}"));
    }

    fs::rename(&source, &target)
        .or_else(|_| fs::copy(&source, &target).map(|_| ()))
        .and_then(|_| {
            if source.exists() {
                fs::remove_file(&source)
            } else {
                Ok(())
            }
        })
        .map_err(|error| format!("Verschieben fehlgeschlagen: {error}"))?;

    let old = source.to_string_lossy().to_string();
    let new = target.to_string_lossy().to_string();
    if let Some(file) = thumb_file_for(&old) {
        let _ = fs::remove_file(file);
    }
    {
        let mut config = state.config.lock().unwrap();
        replace_path(&mut config, &old, &new);
    }

    persist(&state);
    Ok(rescan(&state))
}

/* ---------------------------------------------------------------------- Updates */

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct UpdateInfo {
    available: bool,
    version: String,
    current: String,
    notes: String,
    url: String,
}

/* Erster Satz des Release-Textes – im Dialog steht nur eine Zeile. */
fn first_line(text: &str) -> String {
    text.lines()
        .map(|line| {
            line.trim()
                .trim_start_matches('#')
                .trim_start_matches('*')
                .trim()
        })
        .find(|line| !line.is_empty())
        .unwrap_or_default()
        .to_string()
}

/* Download-Link zum Setup-Installer aus den Assets des GitHub-Releases. */
fn release_asset_url(value: &serde_json::Value) -> String {
    let mut fallback = String::new();
    let Some(assets) = value.get("assets").and_then(|item| item.as_array()) else {
        return fallback;
    };
    for asset in assets {
        let name = asset
            .get("name")
            .and_then(|item| item.as_str())
            .unwrap_or_default();
        let url = asset
            .get("browser_download_url")
            .and_then(|item| item.as_str())
            .unwrap_or_default();
        if name.ends_with("_x64-setup.exe") {
            return url.to_string();
        }
        if fallback.is_empty() && name.to_lowercase().ends_with(".exe") {
            fallback = url.to_string();
        }
    }
    fallback
}

fn version_parts(value: &str) -> Vec<u64> {
    value
        .trim()
        .trim_start_matches('v')
        .split(['.', '-', '+'])
        .map(|part| {
            part.chars()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
        })
        .map(|part| part.parse::<u64>().unwrap_or(0))
        .collect()
}

fn newer_version(latest: &str, current: &str) -> bool {
    let left = version_parts(latest);
    let right = version_parts(current);
    for index in 0..left.len().max(right.len()) {
        let a = *left.get(index).unwrap_or(&0);
        let b = *right.get(index).unwrap_or(&0);
        if a != b {
            return a > b;
        }
    }
    false
}

fn fetch_text(url: &str) -> Result<String, String> {
    let literal = url.replace('\'', "''");
    let script = format!(
        "{tls}(Invoke-WebRequest -UseBasicParsing -Uri '{literal}' -TimeoutSec 20).Content",
        tls = PS_TLS
    );
    let output = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script.as_str()])
        .output()
        .map_err(|error| format!("Update-Adresse nicht erreichbar: {error}"))?;

    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if message.is_empty() {
            "Update-Adresse nicht erreichbar".to_string()
        } else {
            message
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

#[tauri::command]
async fn set_update_url(app: tauri::AppHandle, url: String) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    let trimmed = url.trim().to_string();
    if !trimmed.is_empty() && !trimmed.to_lowercase().starts_with("https://") {
        return Err("Die Update-Adresse muss mit https:// beginnen".to_string());
    }
    {
        let mut config = state.config.lock().unwrap();
        config.update_url = trimmed;
    }
    persist(&state);
    Ok(build_state(&state))
}

#[tauri::command]
async fn set_skipped_update(app: tauri::AppHandle, version: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    {
        let mut config = state.config.lock().unwrap();
        config.skipped_update = version.trim().to_string();
    }
    persist(&state);
    Ok(())
}

#[tauri::command]
async fn set_language(
    app: tauri::AppHandle,
    language: String,
    resolved: String,
) -> Result<StatePayload, String> {
    let state = app.state::<AppState>();
    let preference = match language.trim() {
        "de" => "de",
        "en" => "en",
        _ => "system",
    };
    let concrete = if resolved.trim() == "en" { "en" } else { "de" };
    {
        let mut config = state.config.lock().unwrap();
        config.language = preference.to_string();
        config.language_resolved = concrete.to_string();
    }
    persist(&state);
    update_tray(&app);
    Ok(build_state(&state))
}

#[tauri::command]
async fn check_update(app: tauri::AppHandle) -> Result<UpdateInfo, String> {
    let state = app.state::<AppState>();
    let url = state.config.lock().unwrap().update_url.trim().to_string();
    if url.is_empty() {
        return Err("Keine Update-Adresse hinterlegt".to_string());
    }
    if !url.to_lowercase().starts_with("https://") {
        return Err("Die Update-Adresse muss mit https:// beginnen".to_string());
    }

    let text = fetch_text(&url)?;
    let value = serde_json::from_str::<serde_json::Value>(text.trim())
        .map_err(|_| "Antwort der Update-Adresse ist kein JSON".to_string())?;

    // GitHub-Release (tag_name/body/assets) oder ein eigener kleiner Aufbau
    // (version/notes/url) – beides wird gelesen.
    let (version, notes, download) = if value.get("tag_name").is_some() {
        (
            value
                .get("tag_name")
                .and_then(|item| item.as_str())
                .unwrap_or_default()
                .trim()
                .trim_start_matches('v')
                .to_string(),
            value
                .get("body")
                .and_then(|item| item.as_str())
                .map(first_line)
                .unwrap_or_default(),
            release_asset_url(&value),
        )
    } else {
        (
            value
                .get("version")
                .and_then(|item| item.as_str())
                .unwrap_or_default()
                .to_string(),
            value
                .get("notes")
                .and_then(|item| item.as_str())
                .unwrap_or_default()
                .to_string(),
            value
                .get("url")
                .and_then(|item| item.as_str())
                .unwrap_or_default()
                .to_string(),
        )
    };

    if version.is_empty() {
        return Err("Im Update fehlt die Version".to_string());
    }

    let current = env!("CARGO_PKG_VERSION").to_string();
    Ok(UpdateInfo {
        available: newer_version(&version, &current),
        version,
        current,
        notes,
        url: download,
    })
}

#[tauri::command]
async fn install_update(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let url = url.trim().to_string();
    if !url.to_lowercase().starts_with("https://") {
        return Err("Update-Download nur über https:// möglich".to_string());
    }

    let target = std::env::temp_dir().join("3DLibrary_update.exe");
    let script = format!(
        "{tls}Invoke-WebRequest -UseBasicParsing -Uri '{source}' -OutFile '{dest}'",
        tls = PS_TLS,
        source = url.replace('\'', "''"),
        dest = target.to_string_lossy().replace('\'', "''")
    );
    let output = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script.as_str()])
        .output()
        .map_err(|error| format!("Download fehlgeschlagen: {error}"))?;

    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if message.is_empty() {
            "Download fehlgeschlagen".to_string()
        } else {
            message
        });
    }

    // Die Adresse aus dem Release zeigt auf den Setup-Installer; dessen Name im
    // temporären Ordner enthält „setup“ nicht mehr, deshalb entscheidet die URL.
    let mut command = Command::new(&target);
    if url.to_lowercase().contains("setup") {
        command.arg("/S");
    }
    command
        .spawn()
        .map_err(|error| format!("Installer konnte nicht gestartet werden: {error}"))?;

    app.exit(0);
    Ok(())
}

/* -------------------------------------------------------------------------- Start */

fn main() {
    // Vor dem Erzeugen des Fensters prüfen: der WebView2-Datenordner lässt sich nur
    // einmal öffnen, sonst bricht der zweite Start mit einem Fehler ab.
    if notify_running_instance() {
        std::process::exit(0);
    }

    let listener = TcpListener::bind(("127.0.0.1", SINGLE_PORT)).ok();

    tauri::Builder::default()
        .setup(move |app| {
            let handle = app.handle().clone();
            if let Some(listener) = listener {
                start_single_instance(handle.clone(), listener);
            }

            let (config_path, portable) = resolve_config(&handle);
            if let Some(parent) = config_path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            // Erster Start: die Voreinstellungen müssen auch im System ankommen.
            let first_run = !config_path.exists();

            let config = load_config(&config_path);
            let library = scan_all(&config);
            let pending = pending_open_from_args();
            let pending_folder = pending_add_folder_from_args();
            let start_width = config.window_width;
            let start_height = config.window_height;
            let start_maximized = config.window_maximized;

            app.manage(AppState {
                config_path,
                config: Mutex::new(config),
                library: Mutex::new(library),
                portable,
                pending_open: Mutex::new(pending),
                pending_add_folder: Mutex::new(pending_folder),
                autostart: Mutex::new(None),
                handle: handle.clone(),
            });

            if first_run {
                // Autostart und Explorer-Menü direkt eintragen, damit die Schalter in
                // den Einstellungen nicht anzeigen, was im System gar nicht gesetzt ist.
                let _ = apply_autostart(true);
                let menu = apply_context_menu(true);
                let state = app.state::<AppState>();
                {
                    let mut config = state.config.lock().unwrap();
                    config.context_menu = menu;
                }
                persist(&state);
            }

            if let Some(window) = app.get_webview_window("main") {
                if start_maximized {
                    let _ = window.maximize();
                } else if start_width >= 900.0 && start_height >= 600.0 {
                    let _ = window.set_size(tauri::LogicalSize::new(start_width, start_height));
                }
            }

            if std::env::args().any(|arg| arg == "--minimized") {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
                // Tauri zeigt das Fenster nach setup noch an – deshalb erneut ausblenden.
                let hidden = handle.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(500));
                    if let Some(window) = hidden.get_webview_window("main") {
                        let _ = window.hide();
                    }
                });
            }

            let _ = build_tray(&handle);
            start_watcher(handle.clone());
            start_open_emitter(handle.clone());
            start_window_memory(handle.clone());
            prune_thumbs();

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let hide = app
                    .state::<AppState>()
                    .config
                    .lock()
                    .map(|config| config.close_to_tray)
                    .unwrap_or(false);
                if hide {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            refresh_library,
            add_folder,
            remove_folder,
            set_favorite,
            open_in_slicer,
            open_many_in_slicer,
            reveal_in_explorer,
            detect_slicers_command,
            add_slicer,
            set_active_slicer,
            remove_slicer,
            set_slicer_args,
            browse_directory,
            pick_folder,
            pick_exe,
            three_mf_info,
            three_mf_thumbnail,
            set_plate,
            read_model_file,
            set_sort,
            set_watch,
            set_close_to_tray,
            set_autostart,
            set_context_menu,
            clean_models,
            undo_clean,
            set_clean_backup_dir,
            set_clean_aux,
            add_excluded,
            remove_excluded,
            add_dropped_folders,
            find_duplicates,
            thumb_cache_get,
            thumb_cache_put,
            set_note,
            record_print,
            record_prints,
            rename_model,
            move_model,
            trash_model,
            trash_models,
            create_collection,
            rename_collection,
            delete_collection,
            set_collection_member,
            set_collection_members,
            set_view,
            set_update_url,
            set_skipped_update,
            set_language,
            check_update,
            install_update
        ])
        .run(tauri::generate_context!())
        .expect("3DLibrary konnte nicht gestartet werden");
}
