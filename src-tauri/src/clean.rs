//! 3MF bereinigen: Slicer-Metadaten entfernen, Original sichern, pruefen, ersetzen.
//!
//! Bewusst schmal gehalten: Es wird nur der Ordner `Metadata/` geleert
//! (Vorschaubilder bleiben) und optional `Auxiliaries/`. Farb- und
//! Erstellerangaben im Modell bleiben unangetastet.
//!
//! Reihenfolge bei jedem Lauf: Sicherung anlegen und vergleichen, neues Archiv
//! in eine Temp-Datei schreiben, komplett pruefen (Eintraege, CRC), erst dann
//! das Original ersetzen. Bei jedem Fehler bleibt das Original unveraendert.

use std::collections::HashSet;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use flate2::write::DeflateEncoder;
use flate2::Compression;

/// Groesste Datei, die im Speicher verarbeitet wird.
pub const MAX_BYTES: u64 = 768 * 1024 * 1024;

pub struct Options {
    pub backup_dir: PathBuf,
    pub remove_auxiliaries: bool,
}

#[derive(Default)]
pub struct Outcome {
    /// "cleaned", "skipped" oder "error"
    pub status: &'static str,
    /// Maschinenlesbarer Grund, z. B. "gcode", "clean", "zip64".
    pub code: String,
    /// Technischer Zusatz (Pfad, Systemmeldung).
    pub detail: String,
    pub size_before: u64,
    pub size_after: u64,
    pub backup: String,
}

#[derive(Debug)]
struct Failure {
    code: &'static str,
    detail: String,
}

impl Failure {
    fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Failure {
            code,
            detail: detail.into(),
        }
    }
}

fn io_failure(error: io::Error) -> Failure {
    Failure::new("io", error.to_string())
}

struct Entry {
    name: String,
    name_bytes: Vec<u8>,
    version_made: u16,
    version_needed: u16,
    flags: u16,
    method: u16,
    time: u16,
    date: u16,
    crc: u32,
    comp_size: u32,
    uncomp_size: u32,
    internal_attr: u16,
    external_attr: u32,
    local_offset: u32,
    extra: Vec<u8>,
    comment: Vec<u8>,
    local_name_len: u16,
    local_extra_len: u16,
}

/* ------------------------------------------------------------------ Einstieg */

pub fn clean_file(path: &Path, options: &Options) -> Outcome {
    let mut outcome = Outcome {
        size_before: fs::metadata(path).map(|meta| meta.len()).unwrap_or(0),
        ..Outcome::default()
    };

    match run(path, options, &mut outcome) {
        Ok(()) => outcome,
        Err(error) => {
            outcome.status = "error";
            outcome.code = error.code.to_string();
            outcome.detail = error.detail;
            outcome
        }
    }
}

fn run(path: &Path, options: &Options, outcome: &mut Outcome) -> Result<(), Failure> {
    if !path.is_file() {
        return Err(Failure::new("missing", ""));
    }

    let meta = fs::metadata(path).map_err(io_failure)?;
    if meta.len() > MAX_BYTES {
        return Err(Failure::new("too_big", ""));
    }

    let buf = fs::read(path).map_err(io_failure)?;
    let entries = read_entries(&buf)?;

    if entries.iter().any(|entry| entry.flags & 1 != 0) {
        return Err(Failure::new("encrypted", ""));
    }

    let keys: HashSet<String> = entries.iter().map(|entry| key(&entry.name)).collect();
    if !keys.contains("3d/3dmodel.model") {
        return Err(Failure::new("no_model", ""));
    }

    // Geslicte Dateien enthalten eine Druckdatei; die darf nicht zerlegt werden.
    if keys.iter().any(|name| name.ends_with(".gcode")) {
        outcome.status = "skipped";
        outcome.code = "gcode".to_string();
        return Ok(());
    }

    let removed: HashSet<String> = entries
        .iter()
        .filter(|entry| should_remove(&entry.name, options))
        .map(|entry| key(&entry.name))
        .collect();

    let kept: Vec<&Entry> = entries
        .iter()
        .filter(|entry| !removed.contains(&key(&entry.name)))
        .collect();

    // Fremde Angaben stecken auch im Modell selbst (Slicer, Profil, Designer).
    let models_dirty = kept
        .iter()
        .any(|entry| key(&entry.name).ends_with(".model") && needs_metadata_strip(&buf, entry));

    if removed.is_empty() && !models_dirty {
        outcome.status = "skipped";
        outcome.code = "clean".to_string();
        return Ok(());
    }
    let remaining: HashSet<String> = kept
        .iter()
        .filter(|entry| !entry.name.ends_with('/'))
        .map(|entry| key(&entry.name))
        .collect();

    // Verweise auf geloeschte Teile aus `_rels/.rels` nehmen.
    let mut rels_new: Option<Vec<u8>> = None;
    if let Some(entry) = kept.iter().find(|entry| key(&entry.name) == "_rels/.rels") {
        if let Ok(raw) = decode(&buf, entry) {
            let (rewritten, count) = clean_rels(&raw, &remaining);
            if count > 0 {
                rels_new = Some(rewritten);
            }
        }
    }

    fs::create_dir_all(&options.backup_dir).map_err(|_| Failure::new("backup_dir", ""))?;
    let backup = reserve_unique(&options.backup_dir, &file_name(path)?)?;
    fs::copy(path, &backup).map_err(|_| Failure::new("backup", ""))?;

    let result = (|| -> Result<(), Failure> {
        if !same_file(path, &backup)? {
            return Err(Failure::new("backup", ""));
        }

        let parent = path.parent().unwrap_or_else(|| Path::new("."));
        let temp = temp_path(parent);
        {
            let file = fs::File::create(&temp).map_err(io_failure)?;
            let mut writer = io::BufWriter::new(file);
            let count = build_archive(&buf, &kept, rels_new.as_deref(), &mut writer)?;
            writer.flush().map_err(io_failure)?;
            writer.get_ref().sync_all().map_err(io_failure)?;
            if count > u16::MAX as u32 {
                return Err(Failure::new("zip64", ""));
            }
            verify(&temp, &removed, count)?;
        }

        let now = fs::metadata(path).map_err(io_failure)?;
        if now.len() != meta.len() || now.modified().ok() != meta.modified().ok() {
            let _ = fs::remove_file(&temp);
            return Err(Failure::new("changed", ""));
        }

        if let Ok(modified) = meta.modified() {
            if let Ok(handle) = fs::OpenOptions::new().write(true).open(&temp) {
                let _ = handle.set_times(fs::FileTimes::new().set_modified(modified));
            }
        }
        let _ = fs::set_permissions(&temp, meta.permissions());

        if let Err(error) = fs::rename(&temp, path) {
            let _ = fs::remove_file(&temp);
            return Err(Failure::new("replace", error.to_string()));
        }
        Ok(())
    })();

    if result.is_err() {
        let _ = fs::remove_file(&backup);
        return result;
    }

    outcome.status = "cleaned";
    outcome.size_after = fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
    outcome.backup = backup.to_string_lossy().to_string();
    Ok(())
}

/* ------------------------------------------------------------------ Bestimmung */

fn key(name: &str) -> String {
    name.replace('\\', "/")
        .trim_start_matches('/')
        .to_lowercase()
}

fn should_remove(name: &str, options: &Options) -> bool {
    let name = key(name);
    let metadata = name.starts_with("metadata/");
    let preview = metadata && (name.ends_with(".png") || name.ends_with(".jpg") || name.ends_with(".jpeg"));
    let auxiliary = name.starts_with("auxiliaries/");

    (metadata && !preview) || (options.remove_auxiliaries && auxiliary)
}

/* ------------------------------------------------------------------ ZIP lesen */

fn u16_at(buf: &[u8], at: usize) -> Option<u16> {
    let bytes = buf.get(at..at.checked_add(2)?)?;
    Some(u16::from_le_bytes([bytes[0], bytes[1]]))
}

fn u32_at(buf: &[u8], at: usize) -> Option<u32> {
    let bytes = buf.get(at..at.checked_add(4)?)?;
    Some(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
}

fn find_eocd(buf: &[u8]) -> Option<usize> {
    if buf.len() < 22 {
        return None;
    }
    let start = buf.len().saturating_sub(22 + 65535);
    let mut index = buf.len() - 22;
    loop {
        if u32_at(buf, index) == Some(0x0605_4b50) {
            return Some(index);
        }
        if index == start {
            return None;
        }
        index -= 1;
    }
}

fn read_entries(buf: &[u8]) -> Result<Vec<Entry>, Failure> {
    let bad = || Failure::new("bad_zip", "");
    let eocd = find_eocd(buf).ok_or_else(bad)?;
    let total = u16_at(buf, eocd + 10).ok_or_else(bad)?;
    let cd_size = u32_at(buf, eocd + 12).ok_or_else(bad)?;
    let cd_offset = u32_at(buf, eocd + 16).ok_or_else(bad)?;

    if total == 0xFFFF || cd_size == 0xFFFF_FFFF || cd_offset == 0xFFFF_FFFF {
        return Err(Failure::new("zip64", ""));
    }

    let mut entries = Vec::with_capacity(total as usize);
    let mut pointer = cd_offset as usize;

    for _ in 0..total {
        if u32_at(buf, pointer) != Some(0x0201_4b50) {
            return Err(bad());
        }

        let version_made = u16_at(buf, pointer + 4).ok_or_else(bad)?;
        let version_needed = u16_at(buf, pointer + 6).ok_or_else(bad)?;
        let flags = u16_at(buf, pointer + 8).ok_or_else(bad)?;
        let method = u16_at(buf, pointer + 10).ok_or_else(bad)?;
        let time = u16_at(buf, pointer + 12).ok_or_else(bad)?;
        let date = u16_at(buf, pointer + 14).ok_or_else(bad)?;
        let crc = u32_at(buf, pointer + 16).ok_or_else(bad)?;
        let comp_size = u32_at(buf, pointer + 20).ok_or_else(bad)?;
        let uncomp_size = u32_at(buf, pointer + 24).ok_or_else(bad)?;
        let name_len = u16_at(buf, pointer + 28).ok_or_else(bad)? as usize;
        let extra_len = u16_at(buf, pointer + 30).ok_or_else(bad)? as usize;
        let comment_len = u16_at(buf, pointer + 32).ok_or_else(bad)? as usize;
        let internal_attr = u16_at(buf, pointer + 36).ok_or_else(bad)?;
        let external_attr = u32_at(buf, pointer + 38).ok_or_else(bad)?;
        let local_offset = u32_at(buf, pointer + 42).ok_or_else(bad)?;

        if comp_size == 0xFFFF_FFFF || uncomp_size == 0xFFFF_FFFF || local_offset == 0xFFFF_FFFF {
            return Err(Failure::new("zip64", ""));
        }

        let name_start = pointer + 46;
        let name_end = name_start.checked_add(name_len).ok_or_else(bad)?;
        let extra_end = name_end.checked_add(extra_len).ok_or_else(bad)?;
        let comment_end = extra_end.checked_add(comment_len).ok_or_else(bad)?;
        if comment_end > buf.len() {
            return Err(bad());
        }

        let name_bytes = buf[name_start..name_end].to_vec();
        let name = String::from_utf8_lossy(&name_bytes).to_string();
        let extra = buf[name_end..extra_end].to_vec();
        let comment = buf[extra_end..comment_end].to_vec();

        let local = local_offset as usize;
        if u32_at(buf, local) != Some(0x0403_4b50) {
            return Err(bad());
        }
        let local_name_len = u16_at(buf, local + 26).ok_or_else(bad)?;
        let local_extra_len = u16_at(buf, local + 28).ok_or_else(bad)?;

        entries.push(Entry {
            name,
            name_bytes,
            version_made,
            version_needed,
            flags,
            method,
            time,
            date,
            crc,
            comp_size,
            uncomp_size,
            internal_attr,
            external_attr,
            local_offset,
            extra,
            comment,
            local_name_len,
            local_extra_len,
        });

        pointer = comment_end;
    }

    Ok(entries)
}

fn raw_data<'a>(buf: &'a [u8], entry: &Entry) -> Result<&'a [u8], Failure> {
    let start = entry.local_offset as usize
        + 30
        + entry.local_name_len as usize
        + entry.local_extra_len as usize;
    let end = start
        .checked_add(entry.comp_size as usize)
        .ok_or_else(|| Failure::new("bad_zip", ""))?;
    buf.get(start..end)
        .ok_or_else(|| Failure::new("bad_zip", ""))
}

fn decode(buf: &[u8], entry: &Entry) -> Result<Vec<u8>, Failure> {
    let data = raw_data(buf, entry)?;
    let mut out = Vec::new();
    match entry.method {
        0 => out.extend_from_slice(data),
        8 => {
            flate2::read::DeflateDecoder::new(data)
                .read_to_end(&mut out)
                .map_err(io_failure)?;
        }
        _ => return Err(Failure::new("unsupported", "")),
    }
    Ok(out)
}

/* ------------------------------------------------------------------ ZIP schreiben */

fn put_u16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn put_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn deflate(data: &[u8]) -> Result<Vec<u8>, Failure> {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(data).map_err(io_failure)?;
    encoder.finish().map_err(io_failure)
}

fn build_archive<W: Write>(
    buf: &[u8],
    kept: &[&Entry],
    rels_new: Option<&[u8]>,
    writer: &mut W,
) -> Result<u32, Failure> {
    let mut central: Vec<u8> = Vec::new();
    let mut count: u32 = 0;
    let mut offset: u64 = 0;

    for entry in kept {
        let mut rebuilt: Vec<u8> = Vec::new();
        let mut owned = false;
        let mut method = entry.method;
        let mut crc = entry.crc;
        let mut comp_size = entry.comp_size;
        let mut uncomp_size = entry.uncomp_size;

        if rels_new.is_some() && key(&entry.name) == "_rels/.rels" {
            let raw = rels_new.unwrap_or(&[]);
            rebuilt = deflate(raw)?;
            owned = true;
            method = 8;
            crc = crc32(raw);
            comp_size = rebuilt.len() as u32;
            uncomp_size = raw.len() as u32;
        } else if key(&entry.name).ends_with(".model") {
            if let Some((data, data_crc, data_size)) = rewrite_model(buf, entry)? {
                rebuilt = data;
                owned = true;
                method = 8;
                crc = data_crc;
                comp_size = rebuilt.len() as u32;
                uncomp_size = data_size;
            }
        }

        let payload: &[u8] = if owned {
            &rebuilt
        } else {
            raw_data(buf, entry)?
        };

        if entry.name_bytes.len() > u16::MAX as usize {
            return Err(Failure::new("zip64", ""));
        }

        let name_len = entry.name_bytes.len() as u16;
        // Ein Daten-Deskriptor entfaellt: Groesse und CRC stehen jetzt im Kopf.
        let flags = entry.flags & !0x0008;
        let needed = entry.version_needed.max(20);

        let mut header: Vec<u8> = Vec::with_capacity(30);
        put_u32(&mut header, 0x0403_4b50);
        put_u16(&mut header, needed);
        put_u16(&mut header, flags);
        put_u16(&mut header, method);
        put_u16(&mut header, entry.time);
        put_u16(&mut header, entry.date);
        put_u32(&mut header, crc);
        put_u32(&mut header, comp_size);
        put_u32(&mut header, uncomp_size);
        put_u16(&mut header, name_len);
        put_u16(&mut header, 0);

        writer.write_all(&header).map_err(io_failure)?;
        writer.write_all(&entry.name_bytes).map_err(io_failure)?;
        writer.write_all(payload).map_err(io_failure)?;

        if offset > u32::MAX as u64 {
            return Err(Failure::new("zip64", ""));
        }
        let local_offset = offset as u32;
        offset += 30 + name_len as u64 + comp_size as u64;

        put_u32(&mut central, 0x0201_4b50);
        put_u16(&mut central, entry.version_made);
        put_u16(&mut central, needed);
        put_u16(&mut central, flags);
        put_u16(&mut central, method);
        put_u16(&mut central, entry.time);
        put_u16(&mut central, entry.date);
        put_u32(&mut central, crc);
        put_u32(&mut central, comp_size);
        put_u32(&mut central, uncomp_size);
        put_u16(&mut central, name_len);
        put_u16(&mut central, entry.extra.len() as u16);
        put_u16(&mut central, entry.comment.len() as u16);
        put_u16(&mut central, 0);
        put_u16(&mut central, entry.internal_attr);
        put_u32(&mut central, entry.external_attr);
        put_u32(&mut central, local_offset);
        central.extend_from_slice(&entry.name_bytes);
        central.extend_from_slice(&entry.extra);
        central.extend_from_slice(&entry.comment);

        count += 1;
    }

    if offset > u32::MAX as u64 || central.len() > u32::MAX as usize {
        return Err(Failure::new("zip64", ""));
    }

    let cd_offset = offset as u32;
    let cd_size = central.len() as u32;
    writer.write_all(&central).map_err(io_failure)?;

    let mut tail: Vec<u8> = Vec::with_capacity(22);
    put_u32(&mut tail, 0x0605_4b50);
    put_u16(&mut tail, 0);
    put_u16(&mut tail, 0);
    put_u16(&mut tail, count as u16);
    put_u16(&mut tail, count as u16);
    put_u32(&mut tail, cd_size);
    put_u32(&mut tail, cd_offset);
    put_u16(&mut tail, 0);
    writer.write_all(&tail).map_err(io_failure)?;

    Ok(count)
}

/* ------------------------------------------------------------------ Beziehungen */

fn clean_rels(data: &[u8], remaining: &HashSet<String>) -> (Vec<u8>, usize) {
    let needle = b"<Relationship";
    let mut out: Vec<u8> = Vec::with_capacity(data.len());
    let mut index = 0usize;
    let mut removed = 0usize;

    while index < data.len() {
        if data[index..].starts_with(needle) {
            let after = index + needle.len();
            let boundary = data
                .get(after)
                .map(|byte| byte.is_ascii_whitespace() || *byte == b'>' || *byte == b'/')
                .unwrap_or(false);
            if boundary {
                if let Some(end) = data[after..]
                    .iter()
                    .position(|byte| *byte == b'>')
                    .map(|position| after + position + 1)
                {
                    let tag = &data[index..end];
                    if keep_relationship(tag, remaining) {
                        out.extend_from_slice(tag);
                    } else {
                        removed += 1;
                    }
                    index = end;
                    continue;
                }
            }
        }
        out.push(data[index]);
        index += 1;
    }

    (out, removed)
}

fn keep_relationship(tag: &[u8], remaining: &HashSet<String>) -> bool {
    let text = String::from_utf8_lossy(tag).to_string();
    let lower = text.to_ascii_lowercase();
    if lower.contains("targetmode") && lower.contains("external") {
        return true;
    }

    let Some(equal) = lower.find("target=") else {
        return true;
    };
    let rest = &text[equal + 7..];
    let mut chars = rest.char_indices();
    let Some((_, quote)) = chars.next() else {
        return true;
    };
    if quote != '"' && quote != '\'' {
        return true;
    }
    let Some((end, _)) = rest[1..].char_indices().find(|(_, c)| *c == quote) else {
        return true;
    };
    let target = percent_decode(&rest[1..1 + end]);
    remaining.contains(&key(&target))
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut index = 0usize;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            let high = (bytes[index + 1] as char).to_digit(16);
            let low = (bytes[index + 2] as char).to_digit(16);
            if let (Some(high), Some(low)) = (high, low) {
                out.push((high * 16 + low) as u8);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/* ------------------------------------------------------- Angaben im Modell */

fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

// Slicer, Druckprofil, Designer und Konto-Kennungen. Titel, Beschreibung und
// Datum bleiben absichtlich stehen.
fn foreign_metadata(name: &str) -> bool {
    let name = name.trim().to_ascii_lowercase();
    matches!(
        name.as_str(),
        "application" | "copyright" | "license" | "licenseterms" | "origin" | "creator"
    ) || name.starts_with("design")
        || name.starts_with("profile")
}

fn metadata_name(tag: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(tag).to_string();
    let lower = text.to_ascii_lowercase();
    let at = lower.find("name=")?;
    let rest = &text[at + 5..];
    let quote = rest.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let end = rest[1..].find(quote)?;
    Some(rest[1..1 + end].to_string())
}

fn strip_metadata(head: &[u8]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::with_capacity(head.len());
    let mut index = 0usize;

    while index < head.len() {
        if head[index..].starts_with(b"<metadata") {
            let after = index + 9;
            let boundary = head
                .get(after)
                .map(|byte| byte.is_ascii_whitespace() || *byte == b'>' || *byte == b'/')
                .unwrap_or(false);

            if boundary {
                if let Some(offset) = head[after..].iter().position(|byte| *byte == b'>') {
                    let close = after + offset;
                    let self_closing = close > index && head[close - 1] == b'/';
                    let tag = &head[index..close];
                    let end = if self_closing {
                        close + 1
                    } else {
                        match find_bytes(&head[close + 1..], b"</metadata>") {
                            Some(inner) => close + 1 + inner + b"</metadata>".len(),
                            None => close + 1,
                        }
                    };

                    if metadata_name(tag)
                        .map(|name| foreign_metadata(&name))
                        .unwrap_or(false)
                    {
                        index = end;
                        while index < head.len() && head[index].is_ascii_whitespace() {
                            index += 1;
                        }
                        continue;
                    }
                }
            }
        }

        out.push(head[index]);
        index += 1;
    }

    out
}

/// Kopf eines Modells bis zum Beginn der Geometrie (`<resources`).
fn head_text(buf: &[u8], entry: &Entry) -> Result<Vec<u8>, Failure> {
    let raw = raw_data(buf, entry)?;
    let mut out: Vec<u8> = Vec::new();

    match entry.method {
        0 => {
            let end = raw.len().min(2 * 1024 * 1024);
            out.extend_from_slice(&raw[..end]);
        }
        8 => {
            let mut decoder = flate2::read::DeflateDecoder::new(raw);
            let mut chunk = vec![0u8; 16384];
            loop {
                let read = decoder.read(&mut chunk).map_err(io_failure)?;
                if read == 0 {
                    break;
                }
                out.extend_from_slice(&chunk[..read]);
                if find_bytes(&out, b"<resources").is_some() || out.len() >= 2 * 1024 * 1024 {
                    break;
                }
            }
        }
        _ => return Err(Failure::new("unsupported", "")),
    }

    if let Some(position) = find_bytes(&out, b"<resources") {
        out.truncate(position);
    }
    Ok(out)
}

fn needs_metadata_strip(buf: &[u8], entry: &Entry) -> bool {
    match head_text(buf, entry) {
        Ok(head) => strip_metadata(&head).len() != head.len(),
        Err(_) => false,
    }
}

/// Modell neu packen und dabei fremde Angaben entfernen. `None`, wenn nichts zu tun ist.
fn rewrite_model(buf: &[u8], entry: &Entry) -> Result<Option<(Vec<u8>, u32, u32)>, Failure> {
    let raw = raw_data(buf, entry)?;
    let mut decoder: Box<dyn Read + '_> = match entry.method {
        0 => Box::new(io::Cursor::new(raw)),
        8 => Box::new(flate2::read::DeflateDecoder::new(raw)),
        _ => return Err(Failure::new("unsupported", "")),
    };

    let mut pending: Vec<u8> = Vec::new();
    let mut chunk = vec![0u8; 65536];
    let mut cut: Option<usize> = None;

    loop {
        let read = decoder.read(&mut chunk).map_err(io_failure)?;
        if read == 0 {
            break;
        }
        pending.extend_from_slice(&chunk[..read]);
        if let Some(position) = find_bytes(&pending, b"<resources") {
            cut = Some(position);
            break;
        }
        if pending.len() > 8 * 1024 * 1024 {
            break;
        }
    }

    let Some(position) = cut else {
        return Ok(None);
    };
    let head = strip_metadata(&pending[..position]);
    if head.len() == position {
        return Ok(None);
    }

    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
    let mut crc = Crc32::new();
    let mut total: u64 = 0;

    encoder.write_all(&head).map_err(io_failure)?;
    crc.update(&head);
    total += head.len() as u64;

    let rest = &pending[position..];
    encoder.write_all(rest).map_err(io_failure)?;
    crc.update(rest);
    total += rest.len() as u64;

    loop {
        let read = decoder.read(&mut chunk).map_err(io_failure)?;
        if read == 0 {
            break;
        }
        encoder.write_all(&chunk[..read]).map_err(io_failure)?;
        crc.update(&chunk[..read]);
        total += read as u64;
    }

    let payload = encoder.finish().map_err(io_failure)?;
    Ok(Some((payload, crc.finish(), total as u32)))
}

/* ------------------------------------------------------------------ Pruefen */

fn verify(path: &Path, removed: &HashSet<String>, expected: u32) -> Result<(), Failure> {
    let buf = fs::read(path).map_err(io_failure)?;
    let entries = read_entries(&buf)?;

    if entries.len() as u32 != expected {
        return Err(Failure::new("verify", ""));
    }
    let keys: HashSet<String> = entries.iter().map(|entry| key(&entry.name)).collect();
    if !keys.contains("3d/3dmodel.model") {
        return Err(Failure::new("verify", ""));
    }
    if removed.iter().any(|name| keys.contains(name)) {
        return Err(Failure::new("verify", ""));
    }
    for entry in &entries {
        if key(&entry.name).ends_with(".model") && needs_metadata_strip(&buf, entry) {
            return Err(Failure::new("verify", entry.name.clone()));
        }
    }

    let mut chunk = vec![0u8; 65536];
    for entry in &entries {
        if entry.name.ends_with('/') {
            continue;
        }
        let data = raw_data(&buf, entry)?;
        let mut crc = Crc32::new();
        let mut total = 0u64;

        match entry.method {
            0 => {
                crc.update(data);
                total = data.len() as u64;
            }
            8 => {
                let mut decoder = flate2::read::DeflateDecoder::new(data);
                loop {
                    let read = decoder.read(&mut chunk).map_err(io_failure)?;
                    if read == 0 {
                        break;
                    }
                    crc.update(&chunk[..read]);
                    total += read as u64;
                }
            }
            _ => return Err(Failure::new("unsupported", "")),
        }

        if crc.finish() != entry.crc || total != entry.uncomp_size as u64 {
            return Err(Failure::new("verify", entry.name.clone()));
        }
    }

    Ok(())
}

struct Crc32 {
    value: u32,
}

impl Crc32 {
    fn new() -> Self {
        Crc32 { value: 0xFFFF_FFFF }
    }

    fn update(&mut self, data: &[u8]) {
        let table = crc_table();
        let mut value = self.value;
        for byte in data {
            value = table[((value ^ *byte as u32) & 0xFF) as usize] ^ (value >> 8);
        }
        self.value = value;
    }

    fn finish(self) -> u32 {
        self.value ^ 0xFFFF_FFFF
    }
}

fn crc_table() -> &'static [u32; 256] {
    static TABLE: OnceLock<[u32; 256]> = OnceLock::new();
    TABLE.get_or_init(|| {
        let mut table = [0u32; 256];
        for (index, slot) in table.iter_mut().enumerate() {
            let mut value = index as u32;
            for _ in 0..8 {
                value = if value & 1 != 0 {
                    0xEDB8_8320 ^ (value >> 1)
                } else {
                    value >> 1
                };
            }
            *slot = value;
        }
        table
    })
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc = Crc32::new();
    crc.update(data);
    crc.finish()
}

fn same_file(left: &Path, right: &Path) -> Result<bool, Failure> {
    let mut first = fs::File::open(left).map_err(io_failure)?;
    let mut second = fs::File::open(right).map_err(io_failure)?;
    if first.metadata().map_err(io_failure)?.len() != second.metadata().map_err(io_failure)?.len() {
        return Ok(false);
    }

    let mut a = [0u8; 65536];
    let mut b = [0u8; 65536];
    loop {
        let read_a = first.read(&mut a).map_err(io_failure)?;
        let read_b = second.read(&mut b).map_err(io_failure)?;
        if read_a != read_b || a[..read_a] != b[..read_b] {
            return Ok(false);
        }
        if read_a == 0 {
            return Ok(true);
        }
    }
}

/* ------------------------------------------------------------------ Dateien */

fn file_name(path: &Path) -> Result<String, Failure> {
    path.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .ok_or_else(|| Failure::new("bad_name", ""))
}

fn reserve_unique(dir: &Path, name: &str) -> Result<PathBuf, Failure> {
    let base = Path::new(name);
    let stem = base
        .file_stem()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| name.to_string());
    let extension = base.extension().map(|value| value.to_string_lossy().to_string());

    for number in 1..100_000u32 {
        let candidate = if number == 1 {
            dir.join(name)
        } else if let Some(extension) = &extension {
            dir.join(format!("{stem} ({number}).{extension}"))
        } else {
            dir.join(format!("{stem} ({number})"))
        };
        if !candidate.exists() {
            return Ok(candidate);
        }
    }

    Err(Failure::new("backup_name", ""))
}

fn temp_path(dir: &Path) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    dir.join(format!(".3mfclean-{}-{nanos}.tmp", std::process::id()))
}

