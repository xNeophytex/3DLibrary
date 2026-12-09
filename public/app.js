import { renderThumbnail, objectDims, DetailViewer } from './thumbs.js';
import {
  applyTranslations,
  formats,
  getLanguage,
  initI18n,
  languageOptions,
  resolveLanguage,
  setLanguagePreference,
  t,
} from './i18n.js';

/* ------------------------------------------------------------------- Grundlagen */

const invoke = window.__TAURI__?.core?.invoke;

const sidebar = document.getElementById('sidebar');
const grid = document.getElementById('grid');
const emptyState = document.getElementById('emptyState');
const detailHost = document.getElementById('detail');
const viewTitle = document.getElementById('viewTitle');
const viewSub = document.getElementById('viewSub');
const extFilter = document.getElementById('extFilter');
const searchInput = document.getElementById('searchInput');
const slicerStatus = document.getElementById('slicerStatus');
const slicerStatusText = document.getElementById('slicerStatusText');
const btnRefresh = document.getElementById('btnRefresh');
const modalRoot = document.getElementById('modalRoot');
const toastRoot = document.getElementById('toastRoot');
const btnSettings = document.getElementById('btnSettings');
const sortCtl = document.getElementById('sortCtl');
const selectionBar = document.getElementById('selectionBar');
const dropOverlay = document.getElementById('dropOverlay');
const quickCtl = document.getElementById('quickCtl');
const viewCtl = document.getElementById('viewCtl');
const contentEl = document.querySelector('.content');
const updateDot = document.getElementById('updateDot');
const btnTheme = document.getElementById('btnTheme');

const ICON = {
  grid: '<svg width="18" height="18"><use href="#i-grid"/></svg>',
  star: '<svg width="18" height="18"><use href="#i-star"/></svg>',
  list: '<svg width="18" height="18"><use href="#i-list"/></svg>',
  clock: '<svg width="18" height="18"><use href="#i-clock"/></svg>',
  folder: '<svg width="18" height="18"><use href="#i-folder"/></svg>',
  cube: '<svg width="18" height="18"><use href="#i-cube"/></svg>',
  close: '<svg width="14" height="14"><use href="#i-close"/></svg>',
  trash: '<svg width="15" height="15"><use href="#i-trash"/></svg>',
  gear: '<svg width="16" height="16"><use href="#i-gear"/></svg>',
  pencil: '<svg width="14" height="14"><use href="#i-pencil"/></svg>',
  print: '<svg width="15" height="15"><use href="#i-print"/></svg>',
  move: '<svg width="15" height="15"><use href="#i-move"/></svg>',
  clean: '<svg width="16" height="16"><use href="#i-clean"/></svg>',
  undo: '<svg width="15" height="15"><use href="#i-undo"/></svg>',
  chevron: '<svg width="14" height="14"><use href="#i-chevron"/></svg>',
};

const SHAPES = ['vase', 'gear', 'bin', 'cone', 'clip', 'stand'];
// Zahlen, Maße und Datumsangaben folgen der eingestellten Sprache.
const { decimal, whole, dateFormat, stampFormat, collator } = formats;

const state = {
  models: [],
  folders: [],
  stats: { files: 0, bytes: 0, scannedAt: 0 },
  favorites: [],
  recents: [],
  slicers: [],
  activeSlicer: null,
  view: { kind: 'all', root: null },
  ext: 'alle',
  query: '',
  selected: null,
  selection: [],
  anchor: null,
  history: [],
  settings: null,
  language: 'system',
  sort: { field: 'date', dir: 'desc' },
  visible: [],
  notes: {},
  prints: [],
  collections: [],
  plates: {},
  plateByPath: new Map(),
  quick: 'alle',
  viewMode: 'grid',
  columns: 0,
  updateUrl: '',
  skippedUpdate: '',
};

const QUICK_FILTERS = [
  { key: 'alle', label: 'Alle' },
  { key: 'new', label: 'Neu' },
  { key: 'big', label: 'Groß' },
  { key: 'fav', label: 'Favoriten' },
  { key: 'noted', label: 'Notiert' },
  { key: 'printed', label: 'Gedruckt' },
  { key: 'unprinted', label: 'Ungedruckt' },
];

const VIRTUAL_MIN = 240;
const PREVIEW_MAX = 120 * 1024 * 1024;
const PREVIEW_EXTS = new Set(['stl', '3mf', 'obj']);
const forcedPreviews = new Set();

function previewAllowed(model) {
  if (!PREVIEW_EXTS.has(model.ext)) return false;
  return model.size <= PREVIEW_MAX || forcedPreviews.has(pathKey(model.path));
}
const virtual = {
  active: false,
  list: [],
  cols: 1,
  rowHeight: 300,
  gridTop: 0,
  firstRow: -1,
  lastRow: -1,
  frame: 0,
};

const thumbCache = new Map();
const thumbDims = new Map();
let cardIndex = new Map();
let detailViewer = null;
let detailToken = 0;

const dimsQueue = [];
let dimsActive = 0;

/* -------------------------------------------------------------------- Hilfsmittel */

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escAttr(value) {
  return esc(value);
}

function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${whole.format(value)} B`;
  if (value < 1024 ** 2) return `${decimal.format(value / 1024)} KB`;
  if (value < 1024 ** 3) return `${decimal.format(value / 1024 ** 2)} MB`;
  return `${decimal.format(value / 1024 ** 3)} GB`;
}

function formatDate(ms) {
  return dateFormat.format(new Date(ms));
}

function formatStamp(ms) {
  return stampFormat.format(new Date(ms));
}

function formatDims(dims) {
  if (!Array.isArray(dims) || dims.length < 3) return '–';
  return `${decimal.format(dims[0])} × ${decimal.format(dims[1])} × ${decimal.format(dims[2])} mm`;
}

function placeholderSvg(model) {
  let hash = 0;
  for (const character of model.name) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  const shape = SHAPES[hash % SHAPES.length];
  return `<svg class="thumb-svg" viewBox="0 0 160 120" aria-hidden="true"><use href="#${shape}"/></svg>`;
}

function modelTags(model) {
  const tags = [];
  const push = (value) => {
    const trimmed = String(value ?? '').trim();
    if (trimmed && !tags.includes(trimmed)) tags.push(trimmed);
  };
  if (model.dirName) push(model.dirName);
  for (const token of model.name.split(/[_\-\s.]+/)) if (token.length > 2) push(token);
  if (model.ext) push(model.ext.toUpperCase());
  return tags.slice(0, 6);
}

function toast(message, kind = 'info') {
  const item = document.createElement('div');
  item.className = `toast ${kind}`;
  item.textContent = message;
  toastRoot.appendChild(item);
  setTimeout(() => {
    item.style.transition = 'opacity .25s';
    item.style.opacity = '0';
    setTimeout(() => item.remove(), 260);
  }, 2600);
}

async function call(command, args) {
  if (!invoke) throw new Error('Tauri-Schnittstelle nicht verfügbar');
  try {
    return await invoke(command, args);
  } catch (error) {
    const message = typeof error === 'string' ? error : error?.message || 'Unbekannter Fehler';
    throw new Error(message);
  }
}

/* ------------------------------------------------------------------------ Zustand */

// Läuft die Oberfläche in einer anderen Sprache als gespeichert, wird sie einmal neu geladen.
let languageChecked = false;
function syncLanguage() {
  setLanguagePreference(state.language);
  if (languageChecked) return;
  languageChecked = true;
  if (resolveLanguage(state.language) !== getLanguage()) location.reload();
}

function applyState(data) {
  if (!data) return;
  state.models = data.models || [];
  state.folders = data.folders || [];
  state.stats = data.stats || { files: 0, bytes: 0, scannedAt: 0 };
  state.favorites = data.favorites || [];
  state.recents = data.recents || [];
  state.slicers = data.slicers || [];
  state.activeSlicer = data.activeSlicer || null;
  state.history = data.history || [];
  state.notes = data.notes || {};
  state.prints = data.prints || [];
  state.collections = data.collections || [];
  state.plates = data.plates || {};
  state.plateByPath = new Map(
    Object.entries(state.plates).map(([path, plate]) => [pathKey(path), plate]),
  );
  state.settings = data.settings || null;
  state.cleanUndo = data.cleanUndo || {};
  state.language = state.settings?.language || 'system';
  syncLanguage();

  if (state.settings) {
    state.viewMode = state.settings.view === 'list' ? 'list' : 'grid';
    state.columns = Number.isFinite(state.settings.columns)
      ? Math.min(8, Math.max(0, state.settings.columns))
      : 0;
    state.updateUrl = state.settings.updateUrl || '';
    state.skippedUpdate = state.settings.skippedUpdate || '';
    state.sort = {
      field: state.settings.sort === 'name' || state.settings.sort === 'size' ? state.settings.sort : 'date',
      dir: state.settings.sortDir === 'asc' ? 'asc' : 'desc',
    };
  }

  const existing = new Set(state.models.map((model) => model.path));
  state.selection = state.selection.filter((path) => existing.has(path));
  if (state.selected && !existing.has(state.selected)) state.selected = null;
  if (!state.selected && state.selection.length === 1) state.selected = state.selection[0];
  if (state.anchor && !existing.has(state.anchor)) state.anchor = null;
}

/* ------------------------------------------------------------------ Filter / Liste */

function filterModels() {
  const favorites = new Set(state.favorites);
  let base = state.models;

  if (state.view.kind === 'fav') {
    base = base.filter((model) => favorites.has(model.path));
  } else if (state.view.kind === 'recent') {
    const byPath = new Map(state.models.map((model) => [model.path, model]));
    base = state.recents.map((item) => byPath.get(item)).filter(Boolean);
  } else if (state.view.kind === 'folder') {
    const root = (state.view.root || '').toLowerCase();
    base = base.filter((model) => model.folder.toLowerCase() === root);
  } else if (state.view.kind === 'history') {
    const byPath = new Map(state.models.map((model) => [model.path, model]));
    base = state.history.map((entry) => byPath.get(entry.path)).filter(Boolean);
  } else if (state.view.kind === 'collection') {
    const collection = state.collections.find((item) => item.id === state.view.root);
    const paths = new Set((collection?.paths || []).map(pathKey));
    base = base.filter((model) => paths.has(pathKey(model.path)));
  }

  const tokens = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length) {
    // Notizen und Sammlungsnamen gehören zur Suche.
    const notes = new Map(
      Object.entries(state.notes || {}).map(([path, text]) => [pathKey(path), text]),
    );
    const collections = new Map();
    for (const collection of state.collections) {
      for (const path of collection.paths) {
        const key = pathKey(path);
        const names = collections.get(key) || [];
        names.push(collection.name);
        collections.set(key, names);
      }
    }

    base = base.filter((model) => {
      const key = pathKey(model.path);
      const haystack = `${model.name} ${model.file} ${model.folderName} ${model.dirName} ${model.ext} ${notes.get(key) || ''} ${(collections.get(key) || []).join(' ')}`.toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    });
  }

  // Verschwindet das Format aus der Auswahl, fällt der Filter auf „Alle“ zurück.
  if (state.ext !== 'alle' && !base.some((model) => model.ext === state.ext)) {
    state.ext = 'alle';
  }

  // Einmal filtern und sortieren – Karten und Zähler teilen sich das Ergebnis.
  let list = base;
  if (state.ext !== 'alle') list = list.filter((model) => model.ext === state.ext);
  list = applyQuickFilter(list);
  if (state.view.kind !== 'recent' && state.view.kind !== 'history') list = sortModels(list);

  return { scope: base, list };
}

function sortModels(list) {
  const field = state.sort?.field || 'date';
  const factor = state.sort?.dir === 'asc' ? 1 : -1;

  return [...list].sort((a, b) => {
    if (field === 'size') return (a.size - b.size) * factor;
    if (field === 'name') return collator.compare(a.name, b.name) * factor;
    return (a.mtime - b.mtime) * factor;
  });
}

function historyEntry(modelPath) {
  return state.history.find((entry) => entry.path === modelPath) || null;
}

function printEntryFor(modelPath) {
  const key = pathKey(modelPath);
  return state.prints.find((entry) => pathKey(entry.path) === key) || null;
}

function noteFor(modelPath) {
  const key = pathKey(modelPath);
  for (const [path, text] of Object.entries(state.notes || {})) {
    if (pathKey(path) === key) return text;
  }
  return '';
}

function printPaths() {
  return new Set(state.prints.map((entry) => pathKey(entry.path)));
}

function applyQuickFilter(list) {
  const prints = printPaths();

  if (state.quick === 'fav') {
    const favorites = new Set(state.favorites);
    return list.filter((model) => favorites.has(model.path));
  }
  if (state.quick === 'noted') {
    const keys = new Set(Object.keys(state.notes || {}).map(pathKey));
    return list.filter((model) => keys.has(pathKey(model.path)));
  }
  if (state.quick === 'printed') {
    return list.filter((model) => prints.has(pathKey(model.path)));
  }
  if (state.quick === 'unprinted') {
    return list.filter((model) => !prints.has(pathKey(model.path)));
  }
  if (state.quick === 'big') return list.filter((model) => model.size >= 50 * 1024 * 1024);
  if (state.quick === 'new') return list.filter((model) => model.mtime >= Date.now() - 7 * 86400 * 1000);
  return list;
}

/* ------------------------------------------------------------------- Vorschaukarten */

const thumbObserver = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      thumbObserver.unobserve(entry.target);
      queueThumb(entry.target);
    }
  },
  { rootMargin: '320px 0px' },
);

const thumbQueue = [];
let thumbActive = 0;

function queueThumb(element) {
  thumbQueue.push(element);
  pumpThumbQueue();
}

function pumpThumbQueue() {
  while (thumbActive < 2 && thumbQueue.length) {
    const element = thumbQueue.shift();
    thumbActive += 1;
    loadThumbInto(element)
      .catch(() => {})
      .finally(() => {
        thumbActive -= 1;
        pumpThumbQueue();
      });
  }
}

function showDims(modelPath, dims) {
  if (!Array.isArray(dims) || dims.length < 3) return;
  thumbDims.set(modelPath, dims);

  const card = cardIndex.get(modelPath);
  if (card) {
    const line = card.querySelector('.card-dims');
    if (line) {
      line.textContent = formatDims(dims);
      line.hidden = false;
    }
  }

  if (state.selected === modelPath) {
    const row = document.getElementById('rowDims');
    if (row) row.innerHTML = `<span>Maße</span><span class="mono">${formatDims(dims)}</span>`;
  }
}

function pumpDimsQueue() {
  while (dimsActive < 1 && dimsQueue.length) {
    const job = dimsQueue.shift();
    dimsActive += 1;
    loadDims(job.model)
      .catch(() => {})
      .finally(() => {
        dimsActive -= 1;
        pumpDimsQueue();
      });
  }
}

function queueDims(model) {
  if (!previewAllowed(model)) return;
  if (Array.isArray(thumbDims.get(model.path))) return;
  if (dimsQueue.some((job) => job.model.path === model.path)) return;
  dimsQueue.push({ model });
  pumpDimsQueue();
}

async function loadDims(model) {
  let dims = thumbDims.get(model.path);
  if (!Array.isArray(dims)) {
    const buffer = await call('read_model_file', { path: model.path });
    dims = objectDims(model.ext, buffer);
    if (!Array.isArray(dims)) return;
  }
  showDims(model.path, dims);
}

async function diskThumb(model) {
  try {
    const data = await call('thumb_cache_get', { path: model.path, mtime: model.mtime, size: model.size });
    if (data && typeof data.png === 'string' && data.png.length > 64) {
      const dims = Array.isArray(data.dims) && data.dims.length >= 3 ? data.dims : null;
      return { url: `data:image/png;base64,${data.png}`, dims };
    }
  } catch {
    /* ohne Platten-Cache weiter */
  }
  return null;
}

function saveDiskThumb(model, url, dims) {
  const marker = 'base64,';
  const at = String(url).indexOf(marker);
  if (at < 0) return;
  call('thumb_cache_put', {
    path: model.path,
    mtime: model.mtime,
    size: model.size,
    data: String(url).slice(at + marker.length),
    dims: Array.isArray(dims) ? dims : null,
  }).catch(() => {});
}

async function buildThumb(model) {
  if (model.ext === '3mf') {
    try {
      const plate = state.plateByPath.get(pathKey(model.path)) || null;
      const dataUrl = await call('three_mf_thumbnail', { path: model.path, plate });
      if (typeof dataUrl === 'string' && dataUrl) return { url: dataUrl, dims: null };
    } catch {
      /* ohne eingebettetes Bild weiter */
    }
  }

  if (!previewAllowed(model)) return null;

  try {
    const buffer = await call('read_model_file', { path: model.path });
    const rendered = renderThumbnail(model.ext, buffer);
    if (!rendered?.url) return null;
    saveDiskThumb(model, rendered.url, rendered.dims);
    return rendered;
  } catch {
    return null;
  }
}

async function loadThumbInto(element) {
  const model = state.models.find((item) => item.path === element.dataset.path);
  if (!model || !element.isConnected) return;

  let entry = thumbCache.get(model.path);
  if (entry === undefined) {
    const cached = await diskThumb(model);
    entry = cached || (await buildThumb(model));
    if (thumbCache.size > 400) thumbCache.delete(thumbCache.keys().next().value);
    thumbCache.set(model.path, entry);
  }

  if (!element.isConnected) return;
  element.classList.remove('loading');

  const media = element.querySelector('.thumb-media');

  // Ohne Vorschau bleibt das Platzhaltermodell stehen, statt leer zu bleiben.
  if (!entry?.url) {
    if (media) media.innerHTML = placeholderSvg(model);
    return;
  }

  if (media) media.innerHTML = `<img alt="" src="${entry.url}">`;

  const dims = entry.dims || thumbDims.get(model.path);
  if (Array.isArray(dims)) showDims(model.path, dims);
  else queueDims(model);
}

function cardHtml(model) {
  const favorite = state.favorites.includes(model.path);
  const kind = PREVIEW_EXTS.has(model.ext) ? model.ext : '';
  const selected = state.selection.includes(model.path);
  const dims = thumbDims.get(model.path);

  return `<article class="card${selected ? ' selected' : ''}" draggable="true" data-path="${escAttr(model.path)}" tabindex="0" role="button" aria-label="${escAttr(model.file)}">
    <div class="thumb${kind ? ' loading' : ''}"${kind ? ` data-kind="${kind}" data-path="${escAttr(model.path)}"` : ''}>
      <div class="thumb-media">${kind ? '' : placeholderSvg(model)}</div>
      <span class="badge">${esc(model.ext.toUpperCase())}</span>
      ${favorite ? `<span class="star">${ICON.star}</span>` : ''}
    </div>
    <div class="meta">
      <b title="${escAttr(model.file)}">${esc(model.name)}</b>
      <span>${esc(model.dirName)} · <span class="mono">${formatSize(model.size)}</span></span>
      <span class="card-dims mono">${Array.isArray(dims) ? formatDims(dims) : ''}</span>
    </div>
  </article>`;
}

/* ------------------------------------------------------------------------- Rendern */

function renderSidebar() {
  // Scrollposition halten, sonst springt die Leiste bei jedem Neuzeichnen nach oben.
  const scrollTop = sidebar.scrollTop;
  const favorites = new Set(state.favorites);
  const favoriteCount = state.models.filter((model) => favorites.has(model.path)).length;
  const totalBytes = state.stats.bytes || 0;
  const fill = Math.min(100, (totalBytes / (3 * 1024 ** 3)) * 100);

  const collectionItems = state.collections.length
    ? state.collections
        .map((collection) => {
          const active = state.view.kind === 'collection' && state.view.root === collection.id;
          return `<div class="folder-row">
            <button class="nav${active ? ' on' : ''}" data-nav="collection" data-root="${escAttr(collection.id)}" title="${escAttr(collection.name)}">
              ${ICON.grid}${esc(collection.name)}<i>${whole.format(collection.paths.length)}</i>
            </button>
            <button class="folder-rename" data-rename-collection="${escAttr(collection.id)}" title="Sammlung umbenennen" aria-label="Sammlung umbenennen">${ICON.pencil}</button>
            <button class="folder-remove" data-remove-collection="${escAttr(collection.id)}" title="Sammlung löschen" aria-label="Sammlung löschen">${ICON.close}</button>
          </div>`;
        })
        .join('')
    : `<div class="sidebar-empty"><svg class="accent" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span>Noch keine Sammlung</span><button type="button" class="link-btn" data-new-collection>Anlegen</button></div>`;

  const folderItems = state.folders.length
    ? state.folders
        .map((folder) => {
          const active = state.view.kind === 'folder' && state.view.root === folder.path;
          return `<div class="folder-row">
            <button class="nav${active ? ' on' : ''}" data-nav="folder" data-root="${escAttr(folder.path)}" title="${escAttr(folder.path)}">
              ${ICON.folder}${esc(folder.name)}${folder.exists ? '' : '<span class="tag" style="font-size:10px;padding:1px 6px">fehlt</span>'}<i>${whole.format(folder.files)}</i>
            </button>
            <button class="folder-remove" data-remove-folder="${escAttr(folder.path)}" title="Ordner entfernen" aria-label="Ordner entfernen">${ICON.close}</button>
          </div>`;
        })
        .join('')
    : `<div class="sidebar-empty">${ICON.folder}<span>Noch keine Ordner</span><button type="button" class="link-btn" data-add-folder>Hinzufügen</button></div>`;

  sidebar.innerHTML = `<div class="logo-row">
      <div class="logo-mark"><img src="logo.png" alt=""></div>
      <div class="logo-text">Bibliothek</div>
    </div>
    <nav class="nav-list">
      <button class="nav${state.view.kind === 'all' ? ' on' : ''}" data-nav="all">${ICON.grid}Alle Modelle<i>${whole.format(state.models.length)}</i></button>
      <button class="nav${state.view.kind === 'fav' ? ' on' : ''}" data-nav="fav">${ICON.star}Favoriten<i>${whole.format(favoriteCount)}</i></button>
      <button class="nav${state.view.kind === 'recent' ? ' on' : ''}" data-nav="recent">${ICON.clock}Zuletzt<i>${whole.format(state.recents.length)}</i></button>
      <button class="nav${state.view.kind === 'history' ? ' on' : ''}" data-nav="history">${ICON.clock}Verlauf<i>${whole.format(state.history.length)}</i></button>
    </nav>
    <nav class="nav-list">
      <div class="section-label">SAMMLUNGEN</div>
      ${collectionItems}
      <button class="nav" data-new-collection>${ICON.star}Neue Sammlung</button>
    </nav>
    <nav class="nav-list">
      <div class="section-label">ORDNER</div>
      ${folderItems}
    </nav>
    <div class="sidebar-foot">
      <div class="index-block">
        <div class="index-row"><span class="index-label"><i class="index-dot"></i>Index aktuell</span><span class="mono">${formatSize(totalBytes)}</span></div>
        <div class="bar"><div style="width:${fill.toFixed(1)}%"></div></div>
        ${state.stats?.scannedAt ? `<div class="index-row"><span>Stand</span><span class="mono">${formatStamp(state.stats.scannedAt)}</span></div>` : ''}
      </div>
      <button class="btn-add" data-add-folder>+ Ordner hinzufügen</button>
    </div>`;

  sidebar.scrollTop = scrollTop;
}

function renderHeading(list) {
  if (state.view.kind === 'all') viewTitle.textContent = 'Alle Modelle';
  else if (state.view.kind === 'fav') viewTitle.textContent = 'Favoriten';
  else if (state.view.kind === 'recent') viewTitle.textContent = 'Zuletzt';
  else if (state.view.kind === 'history') viewTitle.textContent = 'Verlauf';
  else if (state.view.kind === 'collection') {
    const collection = state.collections.find((item) => item.id === state.view.root);
    viewTitle.textContent = collection ? collection.name : 'Sammlung';
  } else {
    const folder = state.folders.find((item) => item.path === state.view.root);
    viewTitle.textContent = folder ? folder.name : 'Ordner';
  }

  if (state.query.trim()) {
    viewSub.textContent = `${whole.format(list.length)} Treffer für „${state.query.trim()}“`;
    return;
  }

  const files = `${whole.format(list.length)} ${list.length === 1 ? 'Datei' : 'Dateien'}`;
  if (state.view.kind === 'all') {
    viewSub.textContent = `${files} in ${whole.format(state.folders.length)} ${state.folders.length === 1 ? 'Ordner' : 'Ordnern'}`;
  } else if (state.view.kind === 'folder') {
    viewSub.textContent = `${files} in diesem Ordner`;
  } else if (state.view.kind === 'fav') {
    viewSub.textContent = `${files} in deinen Favoriten`;
  } else if (state.view.kind === 'history') {
    viewSub.textContent = `${whole.format(state.history.length)} ${state.history.length === 1 ? 'Eintrag' : 'Einträge'} im Verlauf`;
  } else if (state.view.kind === 'collection') {
    viewSub.textContent = `${files} in dieser Sammlung`;
  } else {
    viewSub.textContent = `${files} zuletzt im Slicer geöffnet`;
  }

  if (state.stats?.truncated) viewSub.textContent += ' · Index bei 40.000 Dateien gekürzt';
}

function renderChips(scope) {
  const counts = new Map();
  for (const model of scope) counts.set(model.ext, (counts.get(model.ext) || 0) + 1);

  const exts = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([ext]) => ext);

  const items = [{ key: 'alle', label: 'Alle' }, ...exts.map((ext) => ({ key: ext, label: ext.toUpperCase() }))];
  extFilter.innerHTML = items
    .map(({ key, label }) => `<button data-ext="${escAttr(key)}" class="${state.ext === key ? 'on' : ''}">${esc(label)}</button>`)
    .join('');
}

function renderEmpty() {
  emptyState.hidden = false;

  if (!state.folders.length) {
    emptyState.innerHTML = `<div class="empty-card panel">
      <svg><use href="#i-folder"/></svg>
      <h2>Noch keine Ordner verbunden</h2>
      <p>Füge einen Ordner mit STL-, 3MF- oder STEP-Dateien hinzu. Unterordner werden automatisch mit durchsucht.</p>
      <button class="btn-primary" data-add-folder>+ Ordner hinzufügen</button>
    </div>`;
    return;
  }

  if (!state.models.length) {
    emptyState.innerHTML = `<div class="empty-card panel">
      <svg><use href="#i-cube"/></svg>
      <h2>Keine Modelle gefunden</h2>
      <p>In den verbundenen Ordnern liegen keine STL-, 3MF- oder STEP-Dateien.</p>
      <button class="btn-secondary" data-refresh>Index aktualisieren</button>
    </div>`;
    return;
  }

  emptyState.innerHTML = `<div class="empty-card panel">
    <svg><use href="#i-search"/></svg>
    <h2>Keine Treffer</h2>
    <p>Für diese Suche und Filterung gibt es keine Modelle.</p>
    <button class="btn-secondary" data-reset-filter>Filter zurücksetzen</button>
  </div>`;
}

function renderGrid() {
  const { scope, list } = filterModels();
  state.visible = list;
  renderChips(scope);
  renderQuickChips();
  renderSort();
  renderViewCtl();
  renderHeading(list);
  applyGridLayout();

  if (state.view.kind === 'history') {
    virtual.active = false;
    grid.classList.remove('virtual');
    renderHistoryList();
    renderSelectionBar();
    return;
  }

  if (!list.length) {
    virtual.active = false;
    grid.classList.remove('virtual');
    grid.innerHTML = '';
    cardIndex = new Map();
    renderSelectionBar();
    renderEmpty();
    return;
  }

  emptyState.hidden = true;
  emptyState.innerHTML = '';

  if (list.length > VIRTUAL_MIN) {
    renderVirtual(list);
    renderSelectionBar();
    return;
  }

  virtual.active = false;
  grid.classList.remove('virtual');
  grid.innerHTML = list.map(cardHtml).join('');
  cardIndex = new Map([...grid.querySelectorAll('.card')].map((card) => [card.dataset.path, card]));

  for (const thumb of grid.querySelectorAll('.thumb[data-kind]')) thumbObserver.observe(thumb);
  renderSelectionBar();
}

function applyGridLayout() {
  const listMode = state.viewMode === 'list';
  grid.classList.toggle('list', listMode);
  grid.classList.toggle('virtual', virtual.active);

  if (!listMode && state.columns > 0) {
    grid.style.gridTemplateColumns = `repeat(${state.columns}, minmax(0, 1fr))`;
  } else {
    grid.style.gridTemplateColumns = '';
  }
}

function columnsNow() {
  if (state.viewMode === 'list') return 1;
  const raw = getComputedStyle(grid).gridTemplateColumns;
  const count = raw.split(' ').filter((part) => part && part !== 'none').length;
  return Math.max(1, count);
}

function renderQuickChips() {
  if (!quickCtl) return;
  // „Alle“ erscheint nur, wenn ein Schnellfilter aktiv ist – sonst doppelt zur Navigation.
  quickCtl.innerHTML = QUICK_FILTERS.filter(
    (filter) => filter.key !== 'alle' || state.quick !== 'alle',
  )
    .map(
      (filter) =>
        `<button type="button" data-quick="${filter.key}" class="${state.quick === filter.key ? 'on' : ''}">${filter.label}</button>`,
    )
    .join('');
}

function renderViewCtl() {
  if (!viewCtl) return;
  const gridOn = state.viewMode !== 'list';
  viewCtl.innerHTML = `<button type="button" data-view="grid" class="${gridOn ? 'on' : ''}" title="Kacheln" aria-label="Kachelansicht">${ICON.grid}</button>
    <button type="button" data-view="list" class="${gridOn ? '' : 'on'}" title="Zeilen" aria-label="Zeilenansicht">${ICON.list}</button>
    <button type="button" data-cols="-1" class="col-step" title="Weniger Spalten" aria-label="Weniger Spalten">−</button>
    <button type="button" data-cols="1" class="col-step" title="Mehr Spalten" aria-label="Mehr Spalten">+</button>`;
}

function measureGrid() {
  const card = grid.querySelector('.card');
  if (!card) return;
  const styles = getComputedStyle(grid);
  const gap = parseFloat(styles.rowGap) || 14;
  virtual.rowHeight = Math.max(60, card.getBoundingClientRect().height + gap);
  virtual.cols = columnsNow();
  virtual.gridTop =
    grid.getBoundingClientRect().top - contentEl.getBoundingClientRect().top + contentEl.scrollTop;
}

function renderVirtual(list) {
  virtual.active = true;
  virtual.list = list;
  virtual.firstRow = -1;
  virtual.lastRow = -1;
  grid.classList.add('virtual');

  grid.innerHTML = list.slice(0, 24).map(cardHtml).join('');
  measureGrid();
  cardIndex = new Map([...grid.querySelectorAll('.card')].map((card) => [card.dataset.path, card]));
  paintVirtualRows(true);
}

function paintVirtualRows(force) {
  if (!virtual.active) return;

  const list = virtual.list;
  const cols = Math.max(1, virtual.cols || 1);
  const rowHeight = Math.max(60, virtual.rowHeight || 300);
  const totalRows = Math.ceil(list.length / cols);
  const offset = Math.max(0, contentEl.scrollTop - virtual.gridTop);
  const overscan = 2;
  const firstRow = Math.max(0, Math.floor(offset / rowHeight) - overscan);
  const rows = Math.ceil(contentEl.clientHeight / rowHeight) + overscan * 2;
  const lastRow = Math.min(totalRows, firstRow + rows);

  if (!force && firstRow === virtual.firstRow && lastRow === virtual.lastRow) return;
  virtual.firstRow = firstRow;
  virtual.lastRow = lastRow;

  const start = firstRow * cols;
  const end = Math.min(list.length, lastRow * cols);
  const top = firstRow * rowHeight;
  const bottom = Math.max(0, (totalRows - lastRow) * rowHeight);

  grid.innerHTML = `<div class="grid-pad" style="height:${top}px"></div>${list
    .slice(start, end)
    .map(cardHtml)
    .join('')}<div class="grid-pad" style="height:${bottom}px"></div>`;

  cardIndex = new Map([...grid.querySelectorAll('.card')].map((card) => [card.dataset.path, card]));
  for (const thumb of grid.querySelectorAll('.thumb[data-kind]')) thumbObserver.observe(thumb);
  syncCardSelection();
}

function onContentScroll() {
  if (!virtual.active || virtual.frame) return;
  virtual.frame = requestAnimationFrame(() => {
    virtual.frame = 0;
    paintVirtualRows(false);
  });
}

function resetGridWindow() {
  if (!virtual.active) return;
  virtual.active = false;
  grid.classList.remove('virtual');
  renderGrid();
}

function renderHistoryList() {
  const byPath = new Map(state.models.map((model) => [model.path, model]));
  const entries = state.history.filter((entry) => byPath.has(entry.path));

  if (!entries.length) {
    grid.innerHTML = '';
    cardIndex = new Map();
    emptyState.hidden = false;
    emptyState.innerHTML = `<div class="empty-card panel">
      <svg><use href="#i-clock"/></svg>
      <h2>Noch nichts geöffnet</h2>
      <p>Sobald du ein Modell im Slicer öffnest, erscheint es hier.</p>
    </div>`;
    return;
  }

  emptyState.hidden = true;
  emptyState.innerHTML = '';
  grid.innerHTML = `<div class="history-list">${entries
    .map((entry) => {
      const model = byPath.get(entry.path);
      return `<button type="button" class="history-row${state.selected === model.path ? ' on' : ''}" data-history-path="${escAttr(model.path)}">
        <span class="history-name">${esc(model.name)}</span>
        <span class="history-sub">${esc(model.dirName)} · <span class="mono">${formatSize(model.size)}</span></span>
        <span class="history-meta mono">${formatDate(entry.at)} · ${whole.format(entry.count)}×</span>
      </button>`;
    })
    .join('')}</div>`;
  cardIndex = new Map();
}

function renderSelectionBar() {
  if (!selectionBar) return;
  const count = state.selection.length;
  selectionBar.hidden = count < 2;

  if (count < 2) {
    selectionBar.innerHTML = '';
    return;
  }

  selectionBar.innerHTML = `<span>${whole.format(count)} Modelle ausgewählt</span>
    <button type="button" class="btn-primary small" data-open-selection>In Slicer öffnen</button>
    <button type="button" class="btn-secondary small" data-print-selection>Als gedruckt</button>
    <button type="button" class="btn-secondary small" data-collection-selection>Zu Sammlung …</button>
    <button type="button" class="btn-secondary small danger" data-trash-selection>In den Papierkorb</button>
    <button type="button" class="btn-secondary small" data-clear-selection>Auswahl aufheben</button>`;
}

function renderSort() {
  if (!sortCtl) return;
  const fields = [
    { key: 'name', label: 'Name' },
    { key: 'date', label: 'Datum' },
    { key: 'size', label: 'Größe' },
  ];
  const active = state.sort?.field || 'date';
  const dir = state.sort?.dir === 'asc' ? 'asc' : 'desc';

  sortCtl.innerHTML = `${fields
    .map((field) => `<button type="button" data-sort="${field.key}" class="${active === field.key ? 'on' : ''}">${field.label}</button>`)
    .join('')}<button type="button" class="sort-dir ${dir}" data-sort-dir title="${dir === 'asc' ? 'Aufsteigend' : 'Absteigend'}" aria-label="${dir === 'asc' ? 'Aufsteigend sortiert' : 'Absteigend sortiert'}">${ICON.chevron}</button>`;
}

function refreshFavoriteMarks() {
  const favorites = new Set(state.favorites);
  for (const card of grid.querySelectorAll('.card')) {
    const isFavorite = favorites.has(card.dataset.path);
    const star = card.querySelector('.star');
    if (isFavorite && !star) {
      card.querySelector('.thumb')?.insertAdjacentHTML('beforeend', `<span class="star">${ICON.star}</span>`);
    } else if (!isFavorite && star) {
      star.remove();
    }
  }
}

/* -------------------------------------------------------------------- Detailansicht */

function getViewer() {
  if (!detailViewer) detailViewer = new DetailViewer();
  return detailViewer;
}

function paintPlatePicker(model, count) {
  const picker = document.getElementById('rowPlatePick');
  if (!picker) return;

  if (count < 2) {
    picker.hidden = true;
    picker.innerHTML = '';
    return;
  }

  const current = state.plateByPath.get(pathKey(model.path)) || 1;
  picker.hidden = false;
  picker.innerHTML = `<span class="muted">Platte</span>${Array.from(
    { length: Math.min(count, 24) },
    (_, index) => {
      const number = index + 1;
      const on = number === current;
      return `<button type="button" class="plate-chip${on ? ' on' : ''}" data-plate="${number}" aria-pressed="${on}">${whole.format(number)}</button>`;
    },
  ).join('')}`;
}

function renderDetail() {
  const model = state.selected ? state.models.find((item) => item.path === state.selected) : null;
  const token = ++detailToken;

  if (!model) {
    try {
      detailViewer?.pause();
    } catch {
      /* egal */
    }
    detailHost.innerHTML = `<div class="detail-empty">
      <svg><use href="#i-cube"/></svg>
      <p>Wähle ein Modell aus, um Vorschau, Maße und Slicer-Aktionen zu sehen.</p>
      <p style="font-size:12px;opacity:.8">Doppelklick öffnet ein Modell direkt im Slicer.</p>
    </div>`;
    return;
  }

  const favorite = state.favorites.includes(model.path);
  const tooBig = PREVIEW_EXTS.has(model.ext) && !previewAllowed(model);
  const interactive = previewAllowed(model);
  const tags = modelTags(model);
  const history = historyEntry(model.path);
  const knownDims = thumbDims.get(model.path);
  const printed = printEntryFor(model.path);
  const note = noteFor(model.path);

  detailHost.innerHTML = `<div class="preview">
      <div class="floor"></div>
      ${interactive ? '<div class="detail-canvas-host" id="detailCanvasHost"></div>' : `<div class="placeholder-wrap">${placeholderSvg(model)}</div>`}
      <span class="badge">${interactive ? '360°' : esc(model.ext.toUpperCase())}</span>
      ${tooBig ? `<span class="hint">Zu groß für die 3D-Vorschau – <button type="button" class="link-btn" data-force-preview="${escAttr(model.path)}">trotzdem erzeugen</button></span>` : interactive ? '<span class="hint">Ziehen zum Drehen</span>' : ''}
    </div>
    ${model.ext === '3mf' ? '<div class="plate-row" id="rowPlatePick" hidden></div>' : ''}
    <div class="detail-title">
      <div style="min-width:0">
        <h2>${esc(model.file)}</h2>
        <div class="path mono">${esc(model.path)}</div>
      </div>
      <button class="icon-btn star-btn${favorite ? ' on' : ''}" data-fav="${escAttr(model.path)}" title="${favorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'}" aria-label="${favorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'}">${ICON.star}</button>
    </div>
    <div class="rows">
      <div class="row"><span>Größe</span><span class="mono">${formatSize(model.size)}</span></div>
      <div class="row" id="rowDims"><span>Maße</span><span class="mono">${Array.isArray(knownDims) ? formatDims(knownDims) : interactive ? 'lädt …' : '–'}</span></div>
      ${model.ext === '3mf' ? '<div class="row"><span>Platten</span><span class="mono" id="rowPlates">…</span></div>' : ''}
      <div class="row"><span>Geändert</span><span class="mono">${formatDate(model.mtime)}</span></div>
      ${printed ? `<div class="row"><span>Zuletzt gedruckt</span><span class="mono">${formatDate(printed.at)}</span></div><div class="row"><span>Drucke</span><span class="mono">${whole.format(printed.count)}×</span></div>` : ''}
      ${history ? `<div class="row"><span>Zuletzt geöffnet</span><span class="mono">${formatDate(history.at)}</span></div><div class="row"><span>Aufrufe</span><span class="mono">${whole.format(history.count)}×</span></div>` : ''}
      <div class="row"><span>Ordner</span><span class="mono">${esc(model.dirName)}</span></div>
    </div>
    <textarea class="input note-input" id="detailNote" rows="3" placeholder="Notiz zum Modell – Düse, Material, Stützen …" spellcheck="false">${esc(note)}</textarea>
    <div class="tags">${tags.map((tag) => `<span class="tag">${esc(tag)}</span>`).join('')}</div>
    <div class="detail-actions">
      <button class="btn-primary" data-open-slicer="${escAttr(model.path)}">Im Slicer öffnen</button>
      <button class="btn-secondary" data-reveal="${escAttr(model.path)}">Im Ordner zeigen</button>
      <div class="action-grid">
        <button type="button" class="btn-secondary small" data-print="${escAttr(model.path)}">Als gedruckt markieren</button>
        <button type="button" class="btn-secondary small" data-collection="${escAttr(model.path)}">Zu Sammlung …</button>
        <button type="button" class="btn-secondary small" data-rename="${escAttr(model.path)}">Umbenennen</button>
        <button type="button" class="btn-secondary small" data-move="${escAttr(model.path)}">Verschieben …</button>
        <button type="button" class="btn-secondary small danger" data-trash="${escAttr(model.path)}">In den Papierkorb</button>
      </div>
    </div>`;

  const noteField = document.getElementById('detailNote');
  if (noteField) {
    let noteTimer = null;
    noteField.addEventListener('input', () => {
      clearTimeout(noteTimer);
      noteTimer = setTimeout(async () => {
        try {
          const data = await call('set_note', { path: model.path, text: noteField.value });
          state.notes = data.notes || {};
        } catch (error) {
          toast(error.message, 'error');
        }
      }, 700);
    });
  }

  if (model.ext === '3mf') {
    call('three_mf_info', { path: model.path })
      .then((info) => {
        if (token !== detailToken) return;
        const plates = Math.max(1, Number(info.plates) || 1);
        const row = document.getElementById('rowPlates');
        if (row) row.textContent = String(plates);
        paintPlatePicker(model, plates);
      })
      .catch(() => {
        const row = document.getElementById('rowPlates');
        if (row) row.textContent = '–';
      });
  }

  if (!interactive) {
    try {
      detailViewer?.pause();
    } catch {
      /* egal */
    }
    return;
  }

  const host = document.getElementById('detailCanvasHost');
  if (!host) return;

  let viewer;
  try {
    viewer = getViewer();
    viewer.attach(host);
  } catch {
    host.innerHTML = `<div class="placeholder-wrap">${placeholderSvg(model)}</div>`;
    return;
  }

  const showFallback = async (error) => {
    if (token !== detailToken) return;
    let src = null;
    if (model.ext === '3mf') {
      try {
        src = await call('three_mf_thumbnail', {
          path: model.path,
          plate: state.plateByPath.get(pathKey(model.path)) || null,
        });
      } catch {
        src = null;
      }
      if (typeof src !== 'string' || !src) src = null;
    }
    if (token !== detailToken) return;

    const preview = detailHost.querySelector('.preview');
    if (!preview) return;
    const inner = src
      ? `<div class="floor"></div><img alt="" src="${src}"><span class="badge">${esc(model.ext.toUpperCase())}</span>`
      : `<div class="floor"></div><div class="placeholder-wrap">${placeholderSvg(model)}</div><span class="badge">${esc(model.ext.toUpperCase())}</span>`;
    const note = error?.message ? `<span class="hint">${esc(error.message)}</span>` : '';
    preview.innerHTML = inner + note;

    const row = document.getElementById('rowDims');
    if (row) row.innerHTML = '<span>Maße</span><span class="mono">–</span>';
  };

  call('read_model_file', { path: model.path })
    .then((buffer) => {
      if (token !== detailToken) return;
      viewer.show(model.ext, buffer, {
        onMeta: ({ dims }) => {
          if (token !== detailToken) return;
          showDims(model.path, dims);
        },
        onError: showFallback,
      });
    })
    .catch(showFallback);
}

function renderSlicerStatus() {
  const slicer = state.slicers.find((item) => item.id === state.activeSlicer);
  slicerStatusText.textContent = slicer ? slicer.name : 'Slicer verbinden';
  slicerStatus.classList.toggle('ok', Boolean(slicer));
  slicerStatus.title = slicer ? `Aktiver Slicer: ${slicer.name}\n${slicer.exe}` : 'Slicer verbinden';
}

function renderAll() {
  renderSidebar();
  renderGrid();
  renderDetail();
  renderSlicerStatus();
}

/* ------------------------------------------------------------------ Aktionen */

function selectModel(modelPath) {
  state.selected = modelPath;
  state.selection = modelPath ? [modelPath] : [];
  state.anchor = modelPath;
  syncCardSelection();
  renderSelectionBar();
  renderDetail();
}

function syncCardSelection() {
  const selected = new Set(state.selection);
  for (const card of grid.querySelectorAll('.card')) {
    card.classList.toggle('selected', selected.has(card.dataset.path));
  }
  for (const row of grid.querySelectorAll('[data-history-path]')) {
    row.classList.toggle('on', row.dataset.historyPath === state.selected);
  }
}

function clearSelection() {
  state.selected = null;
  state.selection = [];
  state.anchor = null;
  syncCardSelection();
  renderSelectionBar();
  renderDetail();
}

function toggleSelection(modelPath) {
  const index = state.selection.indexOf(modelPath);
  if (index >= 0) state.selection.splice(index, 1);
  else state.selection.push(modelPath);
  state.selected = state.selection.includes(modelPath)
    ? modelPath
    : state.selection[state.selection.length - 1] || null;
  state.anchor = modelPath;
  syncCardSelection();
  renderSelectionBar();
  renderDetail();
}

function selectRange(fromPath, toPath) {
  const order = state.visible.map((model) => model.path);
  const from = order.indexOf(fromPath);
  const to = order.indexOf(toPath);

  if (from < 0 || to < 0) {
    selectModel(toPath);
    return;
  }

  const [start, end] = from <= to ? [from, to] : [to, from];
  state.selection = order.slice(start, end + 1);
  state.selected = toPath;
  syncCardSelection();
  renderSelectionBar();
  renderDetail();
}

function selectAllVisible() {
  state.selection = state.visible.map((model) => model.path);
  state.selected = state.selection[0] || null;
  state.anchor = state.selected;
  syncCardSelection();
  renderSelectionBar();
  renderDetail();
}

function scrollSelectedIntoView() {
  if (!state.selected) return;

  const card = cardIndex.get(state.selected);
  if (card) {
    card.scrollIntoView({ block: 'nearest' });
    return;
  }

  if (!virtual.active) return;
  const index = state.visible.findIndex((model) => model.path === state.selected);
  if (index < 0) return;

  const cols = Math.max(1, virtual.cols || 1);
  const row = Math.floor(index / cols);
  contentEl.scrollTop = Math.max(
    0,
    virtual.gridTop + row * Math.max(60, virtual.rowHeight) - contentEl.clientHeight / 2,
  );
  paintVirtualRows(true);
}

function moveSelection(key) {
  const order = state.visible.map((model) => model.path);
  if (!order.length) return;

  const current = Math.max(0, order.indexOf(state.selected));
  const columns = virtual.active ? Math.max(1, virtual.cols || 1) : columnsNow();
  let next = current;

  if (key === 'ArrowRight') next = Math.min(order.length - 1, current + 1);
  else if (key === 'ArrowLeft') next = Math.max(0, current - 1);
  else if (key === 'ArrowDown') next = Math.min(order.length - 1, current + columns);
  else if (key === 'ArrowUp') next = Math.max(0, current - columns);

  if (state.selected === null) next = 0;
  selectModel(order[next]);
  scrollSelectedIntoView();
}

async function toggleFavorite(modelPath) {
  const on = !state.favorites.includes(modelPath);
  try {
    const data = await call('set_favorite', { path: modelPath, on });
    state.favorites = data.favorites || [];
    renderSidebar();
    // In der Favoritenansicht muss die Karte selbst verschwinden.
    if (state.view.kind === 'fav') renderGrid();
    else refreshFavoriteMarks();
    renderDetail();
    toast(on ? 'Zu Favoriten hinzugefügt' : 'Aus Favoriten entfernt', 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function openSelectionInSlicer() {
  const paths = [...state.selection];
  if (!paths.length) return;

  if (!state.activeSlicer) {
    toast('Noch kein Slicer verbunden', 'info');
    openSettingsModal('slicer');
    return;
  }

  try {
    const result = await call('open_many_in_slicer', { paths });
    if (result?.state) applyState(result.state);
    renderAll();
    toast(`${whole.format(paths.length)} Modelle in ${result?.slicerName || 'Slicer'} geöffnet`, 'ok');
  } catch (error) {
    toast(error.message, 'error');
    if (/slicer/i.test(error.message)) openSettingsModal('slicer');
  }
}

function pathKey(value) {
  return String(value ?? '').replaceAll('/', '\\').toLowerCase();
}

function splitArgs(value) {
  const args = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = pattern.exec(String(value ?? '')))) {
    const part = match[1] ?? match[2] ?? match[3];
    if (part) args.push(part);
  }
  return args;
}

function selectFromAnywhere(modelPath) {
  const key = pathKey(modelPath);
  const model = state.models.find((item) => pathKey(item.path) === key);
  if (!model) return;

  if (state.view.kind !== 'all') {
    state.view = { kind: 'all', root: null };
    renderSidebar();
  }

  if (state.query) {
    state.query = '';
    searchInput.value = '';
  }

  state.ext = 'alle';
  state.quick = 'alle';
  renderGrid();
  selectModel(model.path);
  scrollSelectedIntoView();
}

async function openInSlicer(modelPath) {
  if (!state.activeSlicer) {
    toast('Noch kein Slicer verbunden', 'info');
    openSettingsModal('slicer');
    return;
  }

  try {
    const result = await call('open_in_slicer', { path: modelPath });
    if (result?.state) applyState(result.state);
    renderAll();
    toast(`In ${result?.slicerName || 'Slicer'} geöffnet`, 'ok');
  } catch (error) {
    toast(error.message, 'error');
    if (/slicer/i.test(error.message)) openSettingsModal('slicer');
  }
}

async function refreshIndex() {
  btnRefresh.classList.add('spinning');
  try {
    applyState(await call('refresh_library'));
    renderAll();
    toast(`Index aktualisiert – ${whole.format(state.models.length)} Modelle`, 'ok');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    btnRefresh.classList.remove('spinning');
  }
}

async function addFolderPath(folderPath) {
  try {
    applyState(await call('add_folder', { path: folderPath }));
    renderAll();
    toast('Ordner hinzugefügt', 'ok');
    return true;
  } catch (error) {
    toast(error.message, 'error');
    return false;
  }
}

function promptText({ title, label, value = '' }) {
  let settle = () => {};
  const modal = openModal({
    title,
    width: 460,
    onClose: () => settle(),
    body: `<label class="modal-hint" for="promptValue">${esc(label)}</label>
      <input class="input" id="promptValue" value="${escAttr(value)}" spellcheck="false">`,
    footer:
      '<button class="btn-secondary" data-close type="button">Abbrechen</button><button class="btn-primary" id="promptOk" type="button">Übernehmen</button>',
  });

  const el = modal.el;
  const input = el.querySelector('#promptValue');

  return new Promise((resolve) => {
    let done = false;
    function finish(result) {
      if (done) return;
      done = true;
      modal.close();
      resolve(result);
    }
    settle = () => finish(null);

    el.querySelector('#promptOk').addEventListener('click', () => finish(input.value.trim()));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(input.value.trim());
      }
    });
    input.focus();
    input.select();
  });
}

function confirmText({ title, message, okLabel = 'OK', danger = false }) {
  let settle = () => {};
  const modal = openModal({
    title,
    onClose: () => settle(),
    width: 460,
    body: `<p class="modal-hint">${esc(message)}</p>`,
    footer: `<button class="btn-secondary" data-close type="button">Abbrechen</button>
      <button class="btn-primary${danger ? ' danger' : ''}" id="confirmOk" type="button">${esc(okLabel)}</button>`,
  });

  const el = modal.el;

  return new Promise((resolve) => {
    let done = false;
    function finish(result) {
      if (done) return;
      done = true;
      modal.close();
      resolve(result);
    }
    settle = () => finish(false);
    el.querySelector('#confirmOk').addEventListener('click', () => finish(true));
  });
}

function chooseFolder({ title = 'Ordner wählen', start = '', confirmLabel = 'Diesen Ordner wählen' } = {}) {
  let settle = () => {};
  const modal = openModal({
    title,
    onClose: () => settle(),
    width: 560,
    body: `<div class="browser">
        <div class="browser-crumbs" id="browseCrumbs"></div>
        <div class="browser-list" id="browseList"></div>
      </div>
      <input class="input mono" id="browsePath" value="" spellcheck="false">`,
    footer: `<button class="btn-secondary" data-close type="button">Abbrechen</button>
      <button class="btn-secondary" id="browseNative" type="button">Durchsuchen …</button>
      <button class="btn-primary" id="browsePick" type="button">${esc(confirmLabel)}</button>`,
  });

  const el = modal.el;
  const crumbs = el.querySelector('#browseCrumbs');
  const list = el.querySelector('#browseList');
  const pathInput = el.querySelector('#browsePath');

  return new Promise((resolve) => {
    let done = false;
    function finish(result) {
      if (done) return;
      done = true;
      modal.close();
      resolve(result);
    }
    settle = () => finish(null);

    async function browse(target) {
      try {
        const data = await call('browse_directory', { path: target || null });
        pathInput.value = data.path || '';
        renderCrumbs(crumbs, data, (next) => browse(next));
        renderBrowseList(list, data, (next) => browse(next));
      } catch (error) {
        list.innerHTML = `<div class="note">${esc(error.message)}</div>`;
      }
    }

    el.querySelector('#browseNative').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const picked = await call('pick_folder');
        if (picked) {
          pathInput.value = picked;
          browse(picked);
        }
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        button.disabled = false;
      }
    });

    el.querySelector('#browsePick').addEventListener('click', () => finish(pathInput.value.trim() || null));
    pathInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(pathInput.value.trim() || null);
      }
    });

    browse(start);
    pathInput.focus();
  });
}

function pickFolderPath(title, startPath = '') {
  return chooseFolder({ title, start: startPath });
}

async function openFolderModal(prefill = '') {
  const folder = await chooseFolder({
    title: 'Ordner hinzufügen',
    start: prefill,
    confirmLabel: 'Hinzufügen',
  });
  if (!folder) return false;
  return addFolderPath(folder);
}

async function renameModel(modelPath) {
  const model = state.models.find((item) => item.path === modelPath);
  const name = await promptText({
    title: 'Umbenennen',
    label: 'Neuer Name (ohne Endung)',
    value: model ? model.name : '',
  });
  if (name === null) return;
  if (!name) {
    toast('Bitte einen Namen angeben', 'error');
    return;
  }

  try {
    applyState(await call('rename_model', { path: modelPath, name }));
    renderAll();
    toast('Umbenannt', 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function moveModel(modelPath) {
  const parent = modelPath.replace(/[\\/][^\\/]+$/, '');
  const folder = await pickFolderPath('Zielordner wählen', parent);
  if (!folder) return;

  try {
    applyState(await call('move_model', { path: modelPath, folder }));
    renderAll();
    toast('Verschoben', 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function trashModel(modelPath) {
  const model = state.models.find((item) => item.path === modelPath);
  const label = model ? model.file : modelPath;
  const proceed = await confirmText({
    title: 'In den Papierkorb',
    message: `„${label}“ in den Papierkorb verschieben? Die Datei lässt sich aus dem Papierkorb wiederherstellen.`,
    okLabel: 'In den Papierkorb',
    danger: true,
  });
  if (!proceed) return;

  try {
    applyState(await call('trash_model', { path: modelPath }));
    state.selected = null;
    state.selection = [];
    renderAll();
    toast('In den Papierkorb verschoben', 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function createCollection() {
  const name = await promptText({ title: 'Neue Sammlung', label: 'Name der Sammlung' });
  if (!name) return;

  try {
    applyState(await call('create_collection', { name }));
    renderAll();
    toast('Sammlung angelegt', 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function renameCollection(id) {
  const collection = state.collections.find((item) => item.id === id);
  if (!collection) return;

  const name = await promptText({
    title: 'Sammlung umbenennen',
    label: 'Name der Sammlung',
    value: collection.name,
  });
  if (name === null) return;
  if (!name) {
    toast('Bitte einen Namen angeben', 'error');
    return;
  }
  if (name === collection.name) return;

  try {
    applyState(await call('rename_collection', { id, name }));
    renderAll();
    toast('Sammlung umbenannt', 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function setPlate(modelPath, plate) {
  if (!modelPath || !Number.isFinite(plate)) return;

  try {
    applyState(await call('set_plate', { path: modelPath, plate }));
    thumbCache.delete(modelPath);
    renderAll();
    toast(`Platte ${whole.format(plate)} als Vorschau`, 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function deleteCollection(id) {
  const collection = state.collections.find((item) => item.id === id);
  const label = collection ? collection.name : 'Sammlung';
  const proceed = await confirmText({
    title: 'Sammlung löschen',
    message: `Sammlung „${label}“ löschen? Die Dateien bleiben unverändert.`,
    okLabel: 'Löschen',
    danger: true,
  });
  if (!proceed) return;

  try {
    applyState(await call('delete_collection', { id }));
    if (state.view.kind === 'collection' && state.view.root === id) {
      state.view = { kind: 'all', root: null };
    }
    renderAll();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function markSelectionPrinted() {
  const paths = [...state.selection];
  if (!paths.length) return;

  try {
    applyState(await call('record_prints', { paths }));
    renderGrid();
    renderDetail();
    toast(`${whole.format(paths.length)} als gedruckt vermerkt`, 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function trashSelection() {
  const paths = [...state.selection];
  if (!paths.length) return;

  const proceed = await confirmText({
    title: 'In den Papierkorb',
    message: `${whole.format(paths.length)} Modelle in den Papierkorb verschieben? Die Dateien lassen sich aus dem Papierkorb wiederherstellen.`,
    okLabel: 'In den Papierkorb',
    danger: true,
  });
  if (!proceed) return;

  try {
    const result = await call('trash_models', { paths });
    applyState(result.state);
    state.selected = null;
    state.selection = [];
    renderAll();
    if (result.failed?.length) {
      toast(
        `${whole.format(result.done)} verschoben, ${whole.format(result.failed.length)} fehlgeschlagen`,
        'error',
      );
    } else {
      toast(`${whole.format(result.done)} in den Papierkorb verschoben`, 'ok');
    }
  } catch (error) {
    toast(error.message, 'error');
  }
}

function openBulkCollectionPicker() {
  const paths = [...state.selection];
  if (!paths.length) return;

  if (!state.collections.length) {
    toast('Noch keine Sammlung – lege zuerst eine an', 'info');
    return;
  }

  const modal = openModal({
    title: 'Zu Sammlung hinzufügen',
    width: 480,
    body: '<div id="bulkCollectionList"></div>',
    footer: '<button class="btn-secondary" data-close type="button">Schließen</button>',
  });

  const list = modal.el.querySelector('#bulkCollectionList');

  list.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-bulk-collection]');
    if (!button) return;
    button.disabled = true;
    try {
      applyState(await call('set_collection_members', { id: button.dataset.bulkCollection, paths }));
      modal.close();
      renderAll();
      toast(`${whole.format(paths.length)} zur Sammlung hinzugefügt`, 'ok');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  list.innerHTML = state.collections
    .map((collection) => {
      const inside = paths.filter((path) =>
        collection.paths.some((entry) => pathKey(entry) === pathKey(path)),
      ).length;
      return `<div class="settings-row${inside === paths.length ? ' on' : ''}">
        <div class="settings-main"><b>${esc(collection.name)}</b><span class="mono">${whole.format(collection.paths.length)} Modelle</span></div>
        <button type="button" class="btn-secondary small" data-bulk-collection="${escAttr(collection.id)}">Hinzufügen</button>
      </div>`;
    })
    .join('');
}

function openCollectionPicker(modelPath) {
  if (!state.collections.length) {
    toast('Noch keine Sammlung – lege zuerst eine an', 'info');
    createCollection();
    return;
  }

  const modal = openModal({
    title: 'Zu Sammlung hinzufügen',
    width: 480,
    body: '<div id="collectionList"></div>',
    footer: '<button class="btn-secondary" data-close type="button">Schließen</button>',
  });

  const list = modal.el.querySelector('#collectionList');
  const key = pathKey(modelPath);

  function paint() {
    list.innerHTML = state.collections
      .map((collection) => {
        const on = collection.paths.some((path) => pathKey(path) === key);
        return `<div class="settings-row${on ? ' on' : ''}">
          <div class="settings-main"><b>${esc(collection.name)}</b><span class="mono">${whole.format(collection.paths.length)} Modelle</span></div>
          <button type="button" class="switch${on ? ' on' : ''}" role="switch" aria-checked="${on ? 'true' : 'false'}" data-toggle-collection="${escAttr(collection.id)}" aria-label="${escAttr(collection.name)}"><span></span></button>
        </div>`;
      })
      .join('');
  }
  paint();

  list.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-toggle-collection]');
    if (!button) return;

    const collection = state.collections.find((item) => item.id === button.dataset.toggleCollection);
    const on = !(collection && collection.paths.some((path) => pathKey(path) === key));

    try {
      applyState(await call('set_collection_member', { id: button.dataset.toggleCollection, path: modelPath, on }));
      renderAll();
      paint();
      toast(on ? 'Zur Sammlung hinzugefügt' : 'Aus der Sammlung entfernt', 'ok');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

async function saveUpdateUrl() {
  const input = document.getElementById('updateUrl');
  if (!input) return;

  try {
    applyState(await call('set_update_url', { url: input.value.trim() }));
    toast('Update-Adresse gespeichert', 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function checkForUpdate() {
  const status = document.getElementById('updateStatus');
  const install = document.querySelector('[data-action="install-update"]');
  if (status) status.textContent = 'Prüfe …';

  try {
    const info = await call('check_update');
    if (status) {
      status.textContent = info.available
        ? `Version ${info.version} ist verfügbar${info.notes ? ` – ${info.notes}` : ''}.`
        : `Version ${info.current} ist aktuell.`;
    }
    if (install) {
      install.hidden = !info.available || !info.url;
      install.dataset.url = info.url || '';
    }
    if (updateDot) {
      updateDot.hidden = !info.available;
      updateDot.title = info.available ? `Version ${info.version} verfügbar` : '';
    }
    if (info.available) toast(`Version ${info.version} verfügbar`, 'info');
  } catch (error) {
    if (status) status.textContent = error.message;
    toast(error.message, 'error');
  }
}

async function startUpdate(url) {
  if (!url) return;
  try {
    await call('install_update', { url });
    toast('Installer startet – die App beendet sich', 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function installUpdate() {
  const button = document.querySelector('[data-action="install-update"]');
  const url = button?.dataset.url;
  if (!url) return;
  const proceed = await confirmText({
    title: 'Update installieren',
    message: 'Update herunterladen und installieren? Die App wird dafür beendet.',
    okLabel: 'Installieren',
    danger: true,
  });
  if (!proceed) return;
  await startUpdate(url);
}

/* Hinweis beim Start: Version nennen und Download direkt anbieten. */
function askUpdate(info) {
  let settle = () => {};
  let decide = () => {};
  const action = info.url
    ? '<button class="btn-primary" id="updateNow" type="button">Jetzt installieren</button>'
    : '';
  const modal = openModal({
    title: 'Update verfügbar',
    onClose: () => settle('later'),
    width: 460,
    body: `<p class="modal-hint">Version ${esc(info.version)} ist verfügbar. Installiert ist Version ${esc(info.current)}.</p>${
      info.notes ? `<p class="modal-hint">${esc(info.notes)}</p>` : ''
    }`,
    footer: `<button class="btn-secondary" id="updateLater" type="button">Später</button>${action}`,
  });

  const el = modal.el;

  return new Promise((resolve) => {
    let done = false;
    function finish(result) {
      if (done) return;
      done = true;
      modal.close();
      resolve(result);
    }
    settle = () => finish('later');
    decide = finish;
    el.querySelector('#updateLater').addEventListener('click', () => decide('later'));
    el.querySelector('#updateNow')?.addEventListener('click', () => decide('install'));
  });
}

/* ------------------------------------------------------------------------ Dialoge */

function focusables(container) {
  return [...container.querySelectorAll(
    'input, textarea, select, button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
  )].filter((element) => !element.hidden && element.offsetParent !== null);
}

function focusFirst(container) {
  const items = focusables(container);
  (items[0] || container).focus?.();
}

const modalStack = [];

function openModal({ title, body, footer = '', width = 520, onClose = null }) {
  const layer = document.createElement('div');
  layer.innerHTML = `<div class="modal-backdrop" data-backdrop>
    <div class="modal" role="dialog" aria-modal="true" aria-label="${escAttr(title)}" style="width:${width}px">
      <div class="modal-head">
        <h2>${esc(title)}</h2>
        <button class="icon-btn" data-close aria-label="Schließen">${ICON.close}</button>
      </div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>
  </div>`;

  // Dialoge können sich stapeln (z. B. Ordner-Auswahl über den Einstellungen).
  const previous = modalStack[modalStack.length - 1];
  if (previous) previous.el.hidden = true;
  const restoreFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  modalRoot.appendChild(layer);
  modalRoot.hidden = false;
  modalStack.push({ el: layer });
  focusFirst(layer);

  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    const index = modalStack.findIndex((entry) => entry.el === layer);
    if (index >= 0) modalStack.splice(index, 1);
    layer.remove();
    const top = modalStack[modalStack.length - 1];
    if (top) {
      top.el.hidden = false;
    } else {
      modalRoot.hidden = true;
      modalRoot.innerHTML = '';
    }
    if (restoreFocus?.isConnected) restoreFocus.focus();
    if (onClose) onClose();
  }

  function onKey(event) {
    if (modalStack[modalStack.length - 1]?.el !== layer) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;

    // Fokus bleibt im obersten Dialog.
    const items = focusables(layer);
    if (!items.length) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  layer.querySelector('[data-backdrop]').addEventListener('mousedown', (event) => {
    if (event.target === event.currentTarget) close();
  });
  layer.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', close));
  document.addEventListener('keydown', onKey);

  return { el: layer, close };
}

function renderCrumbs(container, data, onNavigate) {
  container.innerHTML = '';

  const rootButton = document.createElement('button');
  rootButton.type = 'button';
  rootButton.textContent = 'Laufwerke';
  rootButton.addEventListener('click', () => onNavigate(''));
  container.appendChild(rootButton);

  if (!data.path) return;

  const parts = data.path.split(/[\\/]+/).filter(Boolean);
  let current = '';
  for (const part of parts) {
    const separator = document.createElement('span');
    separator.className = 'sep';
    separator.textContent = '›';
    container.appendChild(separator);

    if (!current) current = part.endsWith(':') ? `${part}\\` : part;
    else current = `${current.replace(/[\\/]+$/, '')}\\${part}`;

    const target = current;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = part;
    button.title = target;
    button.addEventListener('click', () => onNavigate(target));
    container.appendChild(button);
  }
}

function renderBrowseList(container, data, onOpen) {
  container.innerHTML = '';
  const entries = data.path ? data.dirs : data.drives;

  if (!entries || !entries.length) {
    container.innerHTML = '<div class="note">Keine Unterordner</div>';
    return;
  }

  for (const entry of entries) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = entry.path;
    button.innerHTML = `${ICON.folder}<span>${esc(entry.name)}</span>`;
    button.addEventListener('click', () => onOpen(entry.path));
    container.appendChild(button);
  }
}

/* ------------------------------------------------------------------- Einstellungen */

const SETTINGS_TABS = [
  { key: 'bibliothek', label: 'Bibliothek' },
  { key: 'programm', label: 'Programm' },
];

const SETTING_TOGGLES = [
  { key: 'autostart', label: 'Mit Windows starten', hint: 'Startet die Bibliothek beim Anmelden.' },
  { key: 'closeToTray', label: 'Beim Schließen im Hintergrund bleiben', hint: 'Das Fenster wird ausgeblendet, statt das Programm zu beenden.' },
  { key: 'watch', label: 'Ordner automatisch überwachen', hint: 'Neue Dateien erscheinen ohne manuelles Aktualisieren.' },
  { key: 'contextMenu', label: 'Im Explorer-Kontextmenü eintragen', hint: 'Rechtsklick auf STL/3MF zeigt „In 3DLibrary öffnen“.' },
  { key: 'cleanAux', label: 'Auxiliaries mit entfernen', hint: 'Löscht zusätzlich den Ordner Auxiliaries/ in der 3MF.' },
];

const SETTING_COMMANDS = {
  autostart: 'set_autostart',
  closeToTray: 'set_close_to_tray',
  watch: 'set_watch',
  contextMenu: 'set_context_menu',
  cleanAux: 'set_clean_aux',
};

function openSettingsModal(section = '') {
  const { el, close } = openModal({
    title: 'Einstellungen',
    width: 620,
    body: '<div id="settingsBody"></div>',
    footer: '<button class="btn-secondary" data-close type="button">Schließen</button>',
  });

  const body = el.querySelector('#settingsBody');
  let tab = section === 'slicer' ? 'programm' : 'bibliothek';
  let duplicates = null;
  let candidates = [];
  let searching = false;
  let searchingDeep = false;
  let draftName = '';
  let draftExe = '';

  function switchRow(setting) {
    const on = Boolean(state.settings?.[setting.key]);
    return `<div class="settings-row">
      <div class="settings-main"><b>${esc(setting.label)}</b><span>${esc(setting.hint)}</span></div>
      <button type="button" class="switch${on ? ' on' : ''}" role="switch" aria-checked="${on ? 'true' : 'false'}" data-toggle="${escAttr(setting.key)}" aria-label="${escAttr(setting.label)}"><span></span></button>
    </div>`;
  }

  function paint() {
    const settings = state.settings || {};
    const excluded = settings.excluded || [];
    const folders = state.folders || [];
    const slicers = state.slicers || [];

    const folderHtml = folders.length
      ? folders
          .map(
            (folder) => `<div class="settings-row">
              <div class="settings-main"><b>${esc(folder.name)}${folder.exists ? '' : ' <span class="tag">fehlt</span>'}</b><span class="mono">${esc(folder.path)}</span></div>
              <button type="button" class="icon-btn danger" data-action="remove-folder" data-path="${escAttr(folder.path)}" title="Ordner entfernen" aria-label="Ordner entfernen">${ICON.trash}</button>
            </div>`,
          )
          .join('')
      : '<p class="modal-hint">Noch keine Ordner verbunden.</p>';

    const excludedHtml = excluded.length
      ? excluded
          .map(
            (path) => `<div class="settings-row">
              <div class="settings-main"><span class="mono break">${esc(path)}</span></div>
              <button type="button" class="icon-btn danger" data-action="remove-excluded" data-path="${escAttr(path)}" title="Nicht mehr ausschließen" aria-label="Nicht mehr ausschließen">${ICON.trash}</button>
            </div>`,
          )
          .join('')
      : '<p class="modal-hint">Keine Ordner ausgeschlossen.</p>';

    const slicerHtml = slicers.length
      ? slicers
          .map(
            (slicer) => `<div class="settings-item">
              <div class="settings-row${slicer.id === state.activeSlicer ? ' on' : ''}">
                <div class="settings-main"><b>${esc(slicer.name)}</b><span class="mono">${esc(slicer.exe)}</span></div>
                ${
                  slicer.id === state.activeSlicer
                    ? '<span class="badge-active">Standard</span>'
                    : `<button type="button" class="btn-secondary small" data-action="set-active" data-id="${escAttr(slicer.id)}">Als Standard</button>`
                }
                <button type="button" class="icon-btn danger" data-action="remove-slicer" data-id="${escAttr(slicer.id)}" title="Slicer entfernen" aria-label="Slicer entfernen">${ICON.trash}</button>
              </div>
              <div class="field-row">
                <input class="input mono" data-args-for="${escAttr(slicer.id)}" value="${escAttr(slicer.args.join(' '))}" placeholder="{file}" spellcheck="false" aria-label="Start-Argumente">
                <button type="button" class="btn-secondary small" data-action="save-args" data-id="${escAttr(slicer.id)}" style="flex:none">Übernehmen</button>
              </div>
            </div>`,
          )
          .join('')
      : '<p class="modal-hint">Noch kein Slicer verbunden.</p>';

    const candidatesHtml = candidates.length
      ? `<div class="settings-candidates">${candidates
          .map(
            (item) => `<div class="settings-row">
              <div class="settings-main"><b>${esc(item.name)}</b><span class="mono">${esc(item.exe)}</span></div>
              <button type="button" class="btn-secondary small" data-action="add-detected" data-exe="${escAttr(item.exe)}" data-name="${escAttr(item.name)}">Verbinden</button>
            </div>`,
          )
          .join('')}</div>`
      : '';

    const duplicatesHtml =
      duplicates === null
        ? ''
        : duplicates.length
          ? `<div class="settings-dupes">${duplicates
              .map(
                (group) => `<div class="dupe-group">
                  <div class="dupe-head mono">${formatSize(group.size)} · ${whole.format(group.paths.length)}×</div>
                  ${group.paths
                    .map(
                      (path) => `<button type="button" class="dupe-path mono" data-action="select" data-path="${escAttr(path)}" title="${escAttr(path)}">${esc(path)}</button>`,
                    )
                    .join('')}
                </div>`,
              )
              .join('')}</div>`
          : '<p class="modal-hint">Keine doppelten Modelle gefunden.</p>';

    const libraryHtml = `<section class="settings-section">
        <h3>Ordner</h3>
        ${folderHtml}
        <div class="settings-actions">
          <button type="button" class="btn-secondary small" data-action="add-folder">+ Ordner hinzufügen</button>
        </div>
      </section>
      <section class="settings-section">
        <h3>Ausgeschlossene Ordner</h3>
        ${excludedHtml}
        <div class="settings-actions">
          <button type="button" class="btn-secondary small" data-action="add-excluded">Ordner ausschließen</button>
        </div>
      </section>
      <section class="settings-section">
        <h3>Doppelte Modelle</h3>
        <div class="settings-actions">
          <button type="button" class="btn-secondary small" data-action="find-dupes">${searching ? 'Suche …' : 'Duplikate suchen'}</button>
          <button type="button" class="btn-secondary small" data-action="find-dupes-deep">${searchingDeep ? 'Vergleiche …' : 'Genaue Suche'}</button>
        </div>
        ${duplicatesHtml}
      </section>`;

    const fontSizeHtml = `<section class="settings-section">
        <h3>Darstellung</h3>
        <div class="settings-row">
          <div class="settings-main"><b>Schriftgröße</b><span>Gilt für die gesamte Oberfläche.</span></div>
          <div class="segmented" id="fontSizeCtl">${FONT_SIZES.map(
            (item) =>
              `<button type="button" data-font-choice="${item.key}" class="${currentFontSize() === item.key ? 'on' : ''}">${esc(item.label)}</button>`,
          ).join('')}</div>
        </div>
      </section>`;

    const languageHtml = `<section class="settings-section">
        <h3>Sprache</h3>
        <div class="segmented" id="langCtl">${languageOptions()
          .map(
            (item) =>
              `<button type="button" data-language="${item.key}" class="${(state.settings?.language || 'system') === item.key ? 'on' : ''}">${esc(item.label)}</button>`,
          )
          .join('')}</div>
        <p class="modal-hint">Folgt der Sprache des Systems; Deutsch nur bei deutscher Systemsprache.</p>
        <p class="modal-hint">Die Oberfläche wird nach dem Wechsel neu geladen.</p>
      </section>`;

    const programHtml = `<section class="settings-section" data-section="slicer">
        <h3>Slicer</h3>
        ${slicerHtml}
        ${candidatesHtml}
        ${slicers.length ? '<p class="modal-hint">Platzhalter <span class="mono">{file}</span> wird beim Öffnen durch den Dateipfad ersetzt.</p>' : ''}
        <div class="field-row">
          <input class="input" id="settingsName" placeholder="Name (z. B. PrusaSlicer)" value="${escAttr(draftName)}" spellcheck="false">
          <input class="input mono" id="settingsExe" placeholder="C:\\Program Files\\…\\slicer.exe" value="${escAttr(draftExe)}" spellcheck="false">
        </div>
        <div class="settings-actions">
          <button type="button" class="btn-secondary small" data-action="detect-slicers">Slicer suchen</button>
          <button type="button" class="btn-secondary small" data-action="browse-exe">EXE wählen</button>
          <button type="button" class="btn-primary small" data-action="add-custom">Hinzufügen</button>
        </div>
      </section>
      <section class="settings-section">
        <h3>Verhalten</h3>
        ${SETTING_TOGGLES.map((setting) => switchRow(setting)).join('')}
      </section>
      <section class="settings-section">
        <h3>Sicherungen</h3>
        <div class="settings-row">
          <div class="settings-main"><b>Ordner für Sicherungen</b><span class="mono break">${esc(settings.cleanBackupDir || '–')}</span></div>
          <button type="button" class="btn-secondary small" data-action="pick-backup">Ordner wählen</button>
        </div>
        <p class="modal-hint">Vor jeder Bereinigung wird das Original hierher kopiert.</p>
      </section>
      <section class="settings-section">
        <h3>Updates</h3>
        <div class="settings-row">
          <div class="settings-main"><b>Version</b><span class="mono">${esc(settings.version || '1.0.10')}${settings.portable ? ' · portable' : ''}</span></div>
        </div>
        <div class="field-row">
          <input class="input mono" id="updateUrl" placeholder="https://api.github.com/repos/…/releases/latest" value="${escAttr(state.updateUrl || '')}" spellcheck="false">
        </div>
        <div class="settings-actions">
          <button type="button" class="btn-secondary small" data-action="save-update-url">Adresse speichern</button>
          <button type="button" class="btn-secondary small" data-action="check-update">Nach Updates suchen</button>
          <button type="button" class="btn-primary small" data-action="install-update" hidden>Installieren</button>
        </div>
        <p class="modal-hint" id="updateStatus">Die Adresse zeigt auf das neueste GitHub-Release; Version, Hinweise und der Installer werden von dort gelesen.</p>
      </section>
      <section class="settings-section">
        <h3>Info</h3>
        <div class="settings-row">
          <div class="settings-main"><b>3DLibrary</b><span>Erstellt von xNeophytex</span></div>
        </div>
        <div class="settings-row">
          <div class="settings-main"><b>Konfiguration</b><span class="mono break">${esc(settings.configPath || '–')}</span></div>
        </div>
      </section>`;

    const tabHtml = tab === 'bibliothek' ? libraryHtml : `${fontSizeHtml}${languageHtml}${programHtml}`;
    body.innerHTML = `<div class="segmented settings-tabs">${SETTINGS_TABS.map(
      (item) =>
        `<button type="button" data-settings-tab="${item.key}" class="${tab === item.key ? 'on' : ''}">${item.label}</button>`,
    ).join('')}</div>${tabHtml}`;

    body.querySelector('#settingsName')?.addEventListener('input', (event) => {
      draftName = event.target.value;
    });
    body.querySelector('#settingsExe')?.addEventListener('input', (event) => {
      draftExe = event.target.value;
    });
  }

  body.addEventListener('click', async (event) => {
    const tabButton = event.target.closest('[data-settings-tab]');
    if (tabButton) {
      if (tabButton.dataset.settingsTab !== tab) {
        tab = tabButton.dataset.settingsTab;
        paint();
      }
      return;
    }

    const fontSizeButton = event.target.closest('[data-font-choice]');
    if (fontSizeButton) {
      applyFontSize(fontSizeButton.dataset.fontChoice, true);
      paint();
      return;
    }

    const languageButton = event.target.closest('[data-language]');
    if (languageButton) {
      const preference = languageButton.dataset.language;
      languageButton.disabled = true;
      try {
        applyState(
          await call('set_language', { language: preference, resolved: resolveLanguage(preference) }),
        );
        setLanguagePreference(preference);
        location.reload();
      } catch (error) {
        toast(error.message, 'error');
        languageButton.disabled = false;
      }
      return;
    }

    const toggle = event.target.closest('[data-toggle]');
    if (toggle) {
      const key = toggle.dataset.toggle;
      const command = SETTING_COMMANDS[key];
      if (!command) return;

      toggle.disabled = true;
      try {
        applyState(await call(command, { enabled: !state.settings?.[key] }));
        renderAll();
        paint();
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        toggle.disabled = false;
      }
      return;
    }

    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;

    try {
      if (action === 'add-folder') {
        if (await openFolderModal()) paint();
      } else if (action === 'remove-folder') {
        applyState(await call('remove_folder', { path: button.dataset.path }));
        if (state.view.kind === 'folder' && state.view.root === button.dataset.path) {
          state.view = { kind: 'all', root: null };
        }
        renderAll();
        paint();
        toast('Ordner entfernt', 'ok');
      } else if (action === 'pick-backup') {
        const picked = await call('pick_folder');
        if (!picked) return;
        applyState(await call('set_clean_backup_dir', { path: picked }));
        renderAll();
        paint();
        toast('Sicherungsordner geändert', 'ok');
      } else if (action === 'add-excluded') {
        const picked = await chooseFolder({ title: 'Ordner ausschließen', confirmLabel: 'Ausschließen' });
        if (!picked) return;
        applyState(await call('add_excluded', { path: picked }));
        renderAll();
        paint();
        toast('Ordner wird ignoriert', 'ok');
      } else if (action === 'remove-excluded') {
        applyState(await call('remove_excluded', { path: button.dataset.path }));
        renderAll();
        paint();
      } else if (action === 'set-active') {
        applyState(await call('set_active_slicer', { id: button.dataset.id }));
        renderAll();
        paint();
      } else if (action === 'remove-slicer') {
        applyState(await call('remove_slicer', { id: button.dataset.id }));
        renderAll();
        paint();
      } else if (action === 'detect-slicers') {
        const detected = (await call('detect_slicers_command')) || [];
        const known = new Set(state.slicers.map((slicer) => slicer.exe.toLowerCase()));
        candidates = detected.filter((item) => !known.has(item.exe.toLowerCase()));
        paint();
        if (!candidates.length) toast('Kein weiterer Slicer gefunden', 'info');
      } else if (action === 'add-detected') {
        applyState(await call('add_slicer', { exe: button.dataset.exe, name: button.dataset.name }));
        candidates = candidates.filter((item) => item.exe !== button.dataset.exe);
        renderAll();
        paint();
        toast('Slicer verbunden', 'ok');
      } else if (action === 'browse-exe') {
        const picked = await call('pick_exe');
        if (!picked) return;
        draftExe = picked;
        paint();
      } else if (action === 'add-custom') {
        if (!draftExe.trim()) {
          toast('Bitte den Pfad zur Slicer-EXE angeben', 'error');
          return;
        }
        applyState(await call('add_slicer', { exe: draftExe.trim(), name: draftName.trim() }));
        draftName = '';
        draftExe = '';
        renderAll();
        paint();
        toast('Slicer verbunden', 'ok');
      } else if (action === 'save-args') {
        const field = [...body.querySelectorAll('[data-args-for]')].find(
          (node) => node.dataset.argsFor === button.dataset.id,
        );
        applyState(
          await call('set_slicer_args', {
            id: button.dataset.id,
            args: splitArgs(field ? field.value : ''),
          }),
        );
        renderAll();
        paint();
        toast('Argumente gespeichert', 'ok');
      } else if (action === 'find-dupes' || action === 'find-dupes-deep') {
        const deep = action === 'find-dupes-deep';
        if (searching) return;
        searching = true;
        searchingDeep = deep;
        button.disabled = true;
        button.textContent = deep ? 'Vergleiche …' : 'Suche …';
        try {
          duplicates = (await call('find_duplicates', { full: deep })) || [];
        } finally {
          searching = false;
          searchingDeep = false;
        }
        paint();
      } else if (action === 'save-update-url') {
        await saveUpdateUrl();
        paint();
      } else if (action === 'check-update') {
        await checkForUpdate();
      } else if (action === 'install-update') {
        await installUpdate();
      } else if (action === 'select') {
        const modelPath = button.dataset.path;
        close();
        selectFromAnywhere(modelPath);
      }
    } catch (error) {
      if (searching) searching = false;
      toast(error.message, 'error');
    }
  });

  paint();

  if (section) {
    const target = body.querySelector(`[data-section="${section}"]`);
    if (target) target.scrollIntoView({ block: 'start' });
  }
}

/* --------------------------------------------------------------------- Ereignisse */

/* ---------------------------------------------------------------------- Design */

const THEME_KEY = '3dlibrary.theme';

function currentTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function themeLabel(light) {
  if (getLanguage() === 'en') return light ? 'Dark theme' : 'Light theme';
  return light ? 'Dunkles Design' : 'Helles Design';
}

function applyTheme(theme, remember = true) {
  const light = theme === 'light';
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  if (btnTheme) {
    const label = themeLabel(light);
    btnTheme.title = label;
    btnTheme.setAttribute('aria-label', label);
  }
  if (remember) {
    try {
      localStorage.setItem(THEME_KEY, light ? 'light' : 'dark');
    } catch (error) {
      /* Ohne Speicher gilt das Design nur für diesen Lauf. */
    }
  }
}

function toggleTheme() {
  applyTheme(currentTheme() === 'light' ? 'dark' : 'light', true);
}

/* --------------------------------------------------------------- Schriftgröße */

const FONT_SIZE_KEY = '3dlibrary.fontSize';
const FONT_SIZES = [
  { key: 'small', label: 'Klein' },
  { key: 'normal', label: 'Normal' },
  { key: 'large', label: 'Groß' },
];

function currentFontSize() {
  const key = document.documentElement.dataset.fontSize;
  return FONT_SIZES.some((item) => item.key === key) ? key : 'normal';
}

function applyFontSize(key, remember = true) {
  const choice = FONT_SIZES.some((item) => item.key === key) ? key : 'normal';
  document.documentElement.dataset.fontSize = choice;
  if (remember) {
    try {
      localStorage.setItem(FONT_SIZE_KEY, choice);
    } catch (error) {
      /* Ohne Speicher gilt die Größe nur für diesen Lauf. */
    }
  }
}

/* ------------------------------------------------------------- Panel-Breiten */

const SIDEBAR_WIDTH_KEY = '3dlibrary.sidebarWidth';
const DETAIL_WIDTH_KEY = '3dlibrary.detailWidth';

function readWidth(key) {
  try {
    const value = Number(localStorage.getItem(key));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch (error) {
    return 0;
  }
}

function writeWidth(key, value) {
  try {
    localStorage.setItem(key, String(Math.round(value)));
  } catch (error) {
    /* Ohne Speicher gilt die Breite nur für diesen Lauf. */
  }
}

/* Grenzen so wählen, dass für die Karten immer Platz bleibt. */
function clampPanelWidth(target, width) {
  if (target === 'sidebar') {
    const max = Math.max(170, Math.min(420, window.innerWidth - 360));
    return Math.min(max, Math.max(170, width));
  }
  const sidebarWidth = sidebar.getBoundingClientRect().width || 220;
  const max = Math.max(240, Math.min(640, window.innerWidth - sidebarWidth - 320));
  return Math.min(max, Math.max(240, width));
}

function restorePanelWidths() {
  const sidebarWidth = readWidth(SIDEBAR_WIDTH_KEY);
  if (sidebarWidth) {
    sidebar.style.width = `${Math.round(clampPanelWidth('sidebar', sidebarWidth))}px`;
  }
  const detailWidth = readWidth(DETAIL_WIDTH_KEY);
  if (detailWidth) {
    detailHost.style.width = `${Math.round(clampPanelWidth('detail', detailWidth))}px`;
  }
}

function bindResizers() {
  for (const handle of document.querySelectorAll('[data-resize]')) {
    const target = handle.dataset.resize;
    const panel = target === 'sidebar' ? sidebar : detailHost;
    if (!panel) continue;

    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();

      const direction = target === 'sidebar' ? 1 : -1;
      const startX = event.clientX;
      const startWidth = panel.getBoundingClientRect().width;

      handle.classList.add('dragging');
      document.body.classList.add('resizing');

      const move = (moveEvent) => {
        const next = clampPanelWidth(target, startWidth + direction * (moveEvent.clientX - startX));
        panel.style.width = `${Math.round(next)}px`;
      };

      const end = () => {
        handle.classList.remove('dragging');
        document.body.classList.remove('resizing');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
        writeWidth(target === 'sidebar' ? SIDEBAR_WIDTH_KEY : DETAIL_WIDTH_KEY, panel.getBoundingClientRect().width);
      };

      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    });
  }
}

/* --------------------------------------------------------------- Kontextmenü */

const contextMenu = document.getElementById('contextMenu');
let contextTarget = null;

function closeContextMenu() {
  if (!contextMenu || contextMenu.hidden) return;
  contextMenu.hidden = true;
  contextMenu.innerHTML = '';
  contextTarget = null;
}

function menuItem(icon, label, action, extraClass = '') {
  return `<button type="button" role="menuitem" data-menu="${action}"${extraClass ? ` class="${extraClass}"` : ''}>${icon}<span>${label}</span></button>`;
}

function contextTargets(path) {
  return state.selection.includes(path) && state.selection.length > 1 ? [...state.selection] : [path];
}

function openContextMenu(path, x, y) {
  if (!contextMenu) return;
  const favorite = state.favorites.includes(path);
  const model = state.models.find((item) => item.path === path);
  const targets = contextTargets(path);
  const cleanable = Boolean(model) && model.ext === '3mf';
  const canUndo = targets.some((target) => state.cleanUndo?.[target]);
  contextTarget = path;
  contextMenu.innerHTML = `
    ${menuItem(ICON.cube, 'Im Slicer öffnen', 'slicer')}
    ${menuItem(ICON.folder, 'Im Ordner zeigen', 'reveal')}
    <div class="context-sep"></div>
    ${menuItem(ICON.star, favorite ? 'Aus Favoriten entfernen' : 'Als Favorit markieren', 'fav')}
    ${menuItem(ICON.grid, 'Zu Sammlung hinzufügen', 'collection')}
    ${menuItem(ICON.print, 'Als gedruckt markieren', 'print')}
    ${
      cleanable
        ? `<div class="context-sep"></div>
    ${menuItem(ICON.clean, 'Bereinigen (Metadaten entfernen)', 'clean')}
    ${canUndo ? menuItem(ICON.undo, 'Bereinigung rückgängig', 'undo-clean') : ''}`
        : ''
    }
    <div class="context-sep"></div>
    ${menuItem(ICON.pencil, 'Umbenennen', 'rename')}
    ${menuItem(ICON.move, 'Verschieben', 'move')}
    <div class="context-sep"></div>
    ${menuItem(ICON.trash, 'In den Papierkorb', 'trash', 'danger')}`;
  contextMenu.hidden = false;
  contextMenu.style.left = '0px';
  contextMenu.style.top = '0px';

  const rect = contextMenu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
  contextMenu.style.left = `${left}px`;
  contextMenu.style.top = `${top}px`;
}

async function runContextAction(action, path) {
  if (action === 'slicer') {
    await openInSlicer(path);
  } else if (action === 'reveal') {
    try {
      await call('reveal_in_explorer', { path });
    } catch (error) {
      toast(error.message, 'error');
    }
  } else if (action === 'fav') {
    await toggleFavorite(path);
  } else if (action === 'collection') {
    openCollectionPicker(path);
  } else if (action === 'print') {
    try {
      applyState(await call('record_print', { path }));
      renderGrid();
      renderDetail();
      toast('Als gedruckt vermerkt', 'ok');
    } catch (error) {
      toast(error.message, 'error');
    }
  } else if (action === 'rename') {
    await renameModel(path);
  } else if (action === 'move') {
    await moveModel(path);
  } else if (action === 'trash') {
    await trashModel(path);
  } else if (action === 'clean') {
    await cleanModels(contextTargets(path));
  } else if (action === 'undo-clean') {
    await undoClean(contextTargets(path));
  }
}

function cleanNote(item) {
  if (item.status === 'cleaned') return `${formatSize(item.saved || 0)} gespart`;
  if (item.status === 'restored') return 'Sicherung zurückgespielt';
  const notes = {
    gcode: 'Enthält GCode – übersprungen',
    clean: 'Nichts zu bereinigen',
    not_3mf: 'Keine 3MF-Datei',
    too_big: 'Zu groß für die Bereinigung',
    encrypted: 'Archiv ist verschlüsselt',
    bad_zip: 'Kein gültiges 3MF-Archiv',
    zip64: 'Archivformat nicht unterstützt',
    no_model: 'Kein 3D-Modell in der Datei',
    unsupported: 'Packverfahren nicht unterstützt',
    changed: 'Datei wurde zwischenzeitlich verändert',
    backup: 'Sicherung fehlgeschlagen',
    backup_dir: 'Sicherungsordner nicht nutzbar',
    backup_name: 'Kein freier Name für die Sicherung',
    verify: 'Prüfung fehlgeschlagen – Original unverändert',
    replace: 'Datei nicht ersetzbar',
    missing: 'Datei nicht gefunden',
    nothing: 'Keine Sicherung vorhanden',
    no_backup: 'Sicherung fehlt',
    io: 'Datei nicht lesbar',
  };
  return notes[item.code] || item.detail || 'Fehler';
}

function cleanSummary(report) {
  const cleaned = report.items.filter((item) => item.status === 'cleaned');
  const skipped = report.items.filter((item) => item.status === 'skipped');
  const errors = report.items.filter((item) => item.status === 'error');
  const saved = cleaned.reduce((sum, item) => sum + (item.saved || 0), 0);
  const parts = [];
  if (cleaned.length) parts.push(`${whole.format(cleaned.length)} ${t('bereinigt')}`);
  if (skipped.length) parts.push(`${whole.format(skipped.length)} ${t('übersprungen')}`);
  if (errors.length) parts.push(`${whole.format(errors.length)} ${t('Fehler')}`);
  if (saved > 0) parts.push(`${formatSize(saved)} ${t('gespart')}`);
  if (!parts.length) parts.push(t('Nichts zu bereinigen'));
  if (report.items.length === 1 && !cleaned.length) parts.push(cleanNote(report.items[0]));
  return { text: parts.join(' · '), errors: errors.length > 0 };
}

async function cleanModels(paths) {
  try {
    const report = await call('clean_models', { paths });
    applyState(report.state);
    renderAll();
    const summary = cleanSummary(report);
    toast(summary.text, summary.errors ? 'error' : 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function undoClean(paths) {
  try {
    const report = await call('undo_clean', { paths });
    applyState(report.state);
    renderAll();
    const restored = report.items.filter((item) => item.status === 'restored');
    const errors = report.items.filter((item) => item.status === 'error');
    if (errors.length) {
      toast(`${errors[0].file}: ${cleanNote(errors[0])}`, 'error');
    } else if (restored.length) {
      toast(`${whole.format(restored.length)} ${t('Bereinigung rückgängig gemacht')}`, 'ok');
    }
  } catch (error) {
    toast(error.message, 'error');
  }
}

function bindContextMenu() {
  if (!contextMenu) return;

  document.addEventListener('contextmenu', (event) => {
    const card = event.target instanceof Element ? event.target.closest('.card[data-path]') : null;
    if (!card) {
      closeContextMenu();
      return;
    }
    event.preventDefault();
    const path = card.dataset.path;
    if (!state.selection.includes(path)) selectModel(path);
    openContextMenu(path, event.clientX, event.clientY);
  });

  contextMenu.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-menu]') : null;
    if (!button) return;
    const path = contextTarget;
    const action = button.dataset.menu;
    closeContextMenu();
    if (path) runContextAction(action, path);
  });

  document.addEventListener('pointerdown', (event) => {
    if (!contextMenu.hidden && !contextMenu.contains(event.target)) closeContextMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeContextMenu();
  });
  window.addEventListener('blur', closeContextMenu);
  window.addEventListener('resize', closeContextMenu);
  if (contentEl) contentEl.addEventListener('scroll', closeContextMenu, { passive: true });
}

function bindWindowControls() {
  const appWindow = window.__TAURI__?.window?.getCurrentWindow?.();
  if (!appWindow) return;

  document.getElementById('winMin')?.addEventListener('click', () => appWindow.minimize());
  document.getElementById('winMax')?.addEventListener('click', () => appWindow.toggleMaximize());
  document.getElementById('winClose')?.addEventListener('click', () => appWindow.close());
}

function bindEvents() {
  sidebar.addEventListener('click', async (event) => {
    const nav = event.target.closest('[data-nav]');
    if (nav) {
      const kind = nav.dataset.nav;
      const withRoot = kind === 'folder' || kind === 'collection';
      state.view = withRoot ? { kind, root: nav.dataset.root } : { kind, root: null };
      state.ext = 'alle';
      renderAll();
      return;
    }

    if (event.target.closest('[data-add-folder]')) {
      openFolderModal();
      return;
    }

    if (event.target.closest('[data-new-collection]')) {
      createCollection();
      return;
    }

    const renameCollectionButton = event.target.closest('[data-rename-collection]');
    if (renameCollectionButton) {
      renameCollection(renameCollectionButton.dataset.renameCollection);
      return;
    }

    const removeCollection = event.target.closest('[data-remove-collection]');
    if (removeCollection) {
      deleteCollection(removeCollection.dataset.removeCollection);
      return;
    }

    const remove = event.target.closest('[data-remove-folder]');
    if (remove) {
      const target = remove.dataset.removeFolder;
      const folder = state.folders.find((item) => item.path === target);
      const label = folder ? folder.name : target;
      const proceed = await confirmText({
        title: 'Ordner entfernen',
        message: `Ordner „${label}“ aus der Bibliothek entfernen? Die Dateien bleiben auf der Festplatte.`,
        okLabel: 'Entfernen',
        danger: true,
      });
      if (!proceed) return;
      try {
        applyState(await call('remove_folder', { path: target }));
        if (state.view.kind === 'folder' && state.view.root === target) state.view = { kind: 'all', root: null };
        renderAll();
        toast('Ordner entfernt', 'ok');
      } catch (error) {
        toast(error.message, 'error');
      }
    }
  });

  sidebar.addEventListener('dragover', (event) => {
    const target = event.target.closest('[data-nav="collection"]');
    if (!target) return;
    event.preventDefault();
    target.classList.add('drop-on');
  });

  sidebar.addEventListener('dragleave', (event) => {
    const target = event.target.closest('[data-nav="collection"]');
    if (target) target.classList.remove('drop-on');
  });

  sidebar.addEventListener('drop', async (event) => {
    const target = event.target.closest('[data-nav="collection"]');
    if (!target) return;
    event.preventDefault();
    target.classList.remove('drop-on');

    const raw = event.dataTransfer?.getData('application/x-3dlibrary');
    if (!raw) return;
    let paths = [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) paths = parsed.filter((path) => typeof path === 'string');
    } catch {
      paths = [];
    }
    if (!paths.length) return;

    try {
      applyState(await call('set_collection_members', { id: target.dataset.root, paths }));
      renderAll();
      toast(`${whole.format(paths.length)} zur Sammlung hinzugefügt`, 'ok');
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  grid.addEventListener('click', (event) => {
    const historyRow = event.target.closest('[data-history-path]');
    if (historyRow) {
      selectModel(historyRow.dataset.historyPath);
      return;
    }

    const card = event.target.closest('.card');
    if (!card) {
      if (event.target === grid) clearSelection();
      return;
    }

    const modelPath = card.dataset.path;
    if (event.shiftKey && state.anchor) {
      selectRange(state.anchor, modelPath);
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      toggleSelection(modelPath);
      return;
    }
    selectModel(modelPath);
  });

  grid.addEventListener('dblclick', (event) => {
    const historyRow = event.target.closest('[data-history-path]');
    if (historyRow) {
      openInSlicer(historyRow.dataset.historyPath);
      return;
    }

    const card = event.target.closest('.card');
    if (!card) return;
    openInSlicer(card.dataset.path);
  });

  grid.addEventListener('dragstart', (event) => {
    const card = event.target.closest('.card');
    if (!card || !event.dataTransfer) return;
    const modelPath = card.dataset.path;
    const paths =
      state.selection.includes(modelPath) && state.selection.length > 1
        ? [...state.selection]
        : [modelPath];
    event.dataTransfer.setData('application/x-3dlibrary', JSON.stringify(paths));
    event.dataTransfer.setData('text/plain', paths.join('\n'));
    event.dataTransfer.effectAllowed = 'copy';
  });

  detailHost.addEventListener('click', async (event) => {
    const favoriteButton = event.target.closest('[data-fav]');
    if (favoriteButton) {
      await toggleFavorite(favoriteButton.dataset.fav);
      return;
    }

    const forceButton = event.target.closest('[data-force-preview]');
    if (forceButton) {
      forcedPreviews.add(pathKey(forceButton.dataset.forcePreview));
      renderDetail();
      return;
    }

    const plateButton = event.target.closest('[data-plate]');
    if (plateButton) {
      setPlate(state.selected, Number(plateButton.dataset.plate));
      return;
    }

    const openButton = event.target.closest('[data-open-slicer]');
    if (openButton) {
      openInSlicer(openButton.dataset.openSlicer);
      return;
    }

    const revealButton = event.target.closest('[data-reveal]');
    if (revealButton) {
      try {
        await call('reveal_in_explorer', { path: revealButton.dataset.reveal });
      } catch (error) {
        toast(error.message, 'error');
      }
      return;
    }

    const printButton = event.target.closest('[data-print]');
    if (printButton) {
      try {
        applyState(await call('record_print', { path: printButton.dataset.print }));
        renderGrid();
        renderDetail();
        toast('Als gedruckt vermerkt', 'ok');
      } catch (error) {
        toast(error.message, 'error');
      }
      return;
    }

    const collectionButton = event.target.closest('[data-collection]');
    if (collectionButton) {
      openCollectionPicker(collectionButton.dataset.collection);
      return;
    }

    const renameButton = event.target.closest('[data-rename]');
    if (renameButton) {
      await renameModel(renameButton.dataset.rename);
      return;
    }

    const moveButton = event.target.closest('[data-move]');
    if (moveButton) {
      await moveModel(moveButton.dataset.move);
      return;
    }

    const trashButton = event.target.closest('[data-trash]');
    if (trashButton) {
      await trashModel(trashButton.dataset.trash);
    }
  });

  extFilter.addEventListener('click', (event) => {
    const button = event.target.closest('[data-ext]');
    if (!button) return;
    state.ext = button.dataset.ext;
    renderGrid();
  });

  sortCtl?.addEventListener('click', async (event) => {
    const fieldButton = event.target.closest('[data-sort]');
    const dirButton = event.target.closest('[data-sort-dir]');
    if (!fieldButton && !dirButton) return;

    let field = state.sort.field;
    let dir = state.sort.dir;
    if (fieldButton) field = fieldButton.dataset.sort;
    else dir = dir === 'asc' ? 'desc' : 'asc';

    if (field === state.sort.field && dir === state.sort.dir) return;
    state.sort = { field, dir };
    renderSort();
    renderGrid();

    try {
      applyState(await call('set_sort', { field, dir }));
      renderAll();
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  quickCtl?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-quick]');
    if (!button) return;
    state.quick = button.dataset.quick;
    renderGrid();
  });

  viewCtl?.addEventListener('click', async (event) => {
    const viewButton = event.target.closest('[data-view]');
    const colButton = event.target.closest('[data-cols]');
    if (!viewButton && !colButton) return;

    let view = state.viewMode;
    let columns = state.columns;
    if (viewButton) view = viewButton.dataset.view === 'list' ? 'list' : 'grid';
    else columns = Math.max(0, Math.min(8, columns + Number(colButton.dataset.cols)));
    if (view === state.viewMode && columns === state.columns) return;

    state.viewMode = view;
    state.columns = columns;
    virtual.active = false;
    renderGrid();

    try {
      applyState(await call('set_view', { view, columns }));
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  if (contentEl) contentEl.addEventListener('scroll', onContentScroll, { passive: true });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (!virtual.active) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resetGridWindow, 160);
  });

  selectionBar?.addEventListener('click', (event) => {
    if (event.target.closest('[data-open-selection]')) {
      openSelectionInSlicer();
      return;
    }
    if (event.target.closest('[data-print-selection]')) {
      markSelectionPrinted();
      return;
    }
    if (event.target.closest('[data-collection-selection]')) {
      openBulkCollectionPicker();
      return;
    }
    if (event.target.closest('[data-trash-selection]')) {
      trashSelection();
      return;
    }
    if (event.target.closest('[data-clear-selection]')) clearSelection();
  });

  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const value = searchInput.value;
    searchTimer = setTimeout(() => {
      state.query = value;
      renderGrid();
    }, 90);
  });

  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      searchInput.value = '';
      state.query = '';
      renderGrid();
    }
  });

  emptyState.addEventListener('click', (event) => {
    if (event.target.closest('[data-add-folder]')) openFolderModal();
    else if (event.target.closest('[data-refresh]')) refreshIndex();
    else if (event.target.closest('[data-reset-filter]')) {
      state.query = '';
      state.ext = 'alle';
      state.quick = 'alle';
      searchInput.value = '';
      renderGrid();
    }
  });

  btnRefresh.addEventListener('click', refreshIndex);
  slicerStatus.addEventListener('click', () => openSettingsModal('slicer'));
  btnSettings?.addEventListener('click', () => openSettingsModal());
  btnTheme?.addEventListener('click', toggleTheme);

  document.addEventListener('keydown', (event) => {
    const target = event.target;
    const typing = target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]');

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key === ',') {
      event.preventDefault();
      openSettingsModal();
      return;
    }

    if (typing || !modalRoot.hidden) return;

    const onControl =
      target instanceof Element && Boolean(target.closest('button, a[href], summary'));

    if (event.key.startsWith('Arrow')) {
      event.preventDefault();
      moveSelection(event.key);
      return;
    }

    if (event.key === 'Enter' && state.selected && !onControl) {
      event.preventDefault();
      openInSlicer(state.selected);
      return;
    }

    if (event.key === ' ' && state.selected && !onControl) {
      event.preventDefault();
      selectModel(state.selected);
      scrollSelectedIntoView();
      return;
    }

    if (event.key.toLowerCase() === 'f' && state.selected) {
      event.preventDefault();
      toggleFavorite(state.selected);
      return;
    }

    if (event.key === 'Escape') {
      clearSelection();
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      selectAllVisible();
    }
  });
}

function bindDragDrop() {
  const listen = window.__TAURI__?.event?.listen;
  const webview = window.__TAURI__?.webviewWindow?.getCurrentWebviewWindow?.();
  const internalDrag = (event) =>
    [...(event.dataTransfer?.types || [])].includes('application/x-3dlibrary');

  const showOverlay = () => {
    if (dropOverlay) dropOverlay.hidden = false;
  };
  const hideOverlay = () => {
    if (dropOverlay) dropOverlay.hidden = true;
  };

  let dropping = false;
  const handleDrop = async (paths) => {
    hideOverlay();
    if (dropping || !Array.isArray(paths) || !paths.length) return;
    dropping = true;
    try {
      applyState(await call('add_dropped_folders', { paths }));
      renderAll();
      toast(`${whole.format(paths.length)} Ordner hinzugefügt`, 'ok');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      dropping = false;
    }
  };

  if (webview?.onDragDropEvent) {
    try {
      webview.onDragDropEvent((event) => {
        const payload = event?.payload || {};
        if (payload.type === 'enter' || payload.type === 'over') showOverlay();
        else if (payload.type === 'leave') hideOverlay();
        else if (payload.type === 'drop') handleDrop(payload.paths);
      });
      return;
    } catch {
      /* ohne Webview-Ereignisse weiter */
    }
  }

  if (listen) {
    listen('tauri://drag-enter', showOverlay).catch(() => {});
    listen('tauri://drag-over', showOverlay).catch(() => {});
    listen('tauri://drag-leave', hideOverlay).catch(() => {});
    listen('tauri://drag-drop', (event) => handleDrop(event?.payload?.paths)).catch(() => {});
    return;
  }

  document.addEventListener('dragenter', (event) => {
    if (!event.dataTransfer || internalDrag(event)) return;
    showOverlay();
  });
  document.addEventListener('dragover', (event) => {
    if (!event.dataTransfer || internalDrag(event)) return;
    event.preventDefault();
    showOverlay();
  });
  document.addEventListener('dragleave', (event) => {
    if (event.relatedTarget) return;
    hideOverlay();
  });
  document.addEventListener('drop', (event) => {
    if (internalDrag(event)) return;
    event.preventDefault();
    hideOverlay();
    toast('Ordner bitte über „+ Ordner hinzufügen“ wählen', 'info');
  });
}

function bindTauriEvents() {
  const listen = window.__TAURI__?.event?.listen;
  if (!listen) return;

  listen('library-changed', (event) => {
    applyState(event?.payload);
    renderAll();
  }).catch(() => {});

  listen('open-path', (event) => {
    const modelPath = event?.payload?.path;
    if (typeof modelPath === 'string' && modelPath) selectFromAnywhere(modelPath);
  }).catch(() => {});

  listen('add-folder', (event) => {
    const folderPath = event?.payload?.path;
    if (typeof folderPath === 'string' && folderPath) addFolderPath(folderPath);
  }).catch(() => {});

  listen('save-error', (event) => {
    const message = typeof event?.payload === 'string' ? event.payload : 'Unbekannter Fehler';
    toast(`Einstellungen nicht gespeichert: ${message}`, 'error');
  }).catch(() => {});
}

/* ---------------------------------------------------------------------- Start */

async function init() {
  initI18n();
  applyTheme(currentTheme(), false);
  applyFontSize(currentFontSize(), false);
  restorePanelWidths();
  bindWindowControls();
  bindEvents();
  bindResizers();
  bindContextMenu();
  bindDragDrop();
  bindTauriEvents();

  if (!invoke) {
    toast('Die Programm-Schnittstelle fehlt. Bitte die App über die EXE starten.', 'error');
    renderAll();
    return;
  }

  try {
    applyState(await call('get_state'));
  } catch (error) {
    toast(`Bibliothek konnte nicht geladen werden: ${error.message}`, 'error');
  }
  renderAll();
  applyTranslations();

  if (state.updateUrl) {
    call('check_update')
      .then(async (info) => {
        if (!info?.available) return;
        if (updateDot) {
          updateDot.hidden = false;
          updateDot.title = `Version ${info.version} verfügbar`;
        }
        // Für diese Version wurde schon „Später“ gewählt – nur der Punkt bleibt.
        if (info.version === state.skippedUpdate) return;

        const choice = await askUpdate(info);
        if (choice === 'install') {
          await startUpdate(info.url);
          return;
        }
        state.skippedUpdate = info.version;
        call('set_skipped_update', { version: info.version }).catch(() => {});
      })
      .catch(() => {});
  }
}

init();
