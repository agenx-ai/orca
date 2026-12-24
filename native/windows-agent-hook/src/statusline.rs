//! Claude statusline throttle state and Antigravity TUI-state dedupe helpers.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const STATUSLINE_MIN_POST_INTERVAL_SECONDS: u64 = 15;
pub const TUI_CONVERSATION_EVENT: &str = "TuiConversationChanged";

pub fn contains_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    if needle.is_empty() {
        return true;
    }
    haystack
        .windows(needle.len())
        .any(|window| window == needle)
}

/// Canonical non-negative decimal of at most 15 digits (`0` or `[1-9][0-9]*`).
pub fn canonical_decimal(bytes: &[u8]) -> Option<u64> {
    if bytes.is_empty() || bytes.len() > 15 {
        return None;
    }
    if !bytes.iter().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    if bytes.len() > 1 && bytes[0] == b'0' {
        return None;
    }
    std::str::from_utf8(bytes).ok()?.parse::<u64>().ok()
}

/// The per-pane statusline stamp name: leaf UUIDs stay stable, legacy numeric leaves gain their
/// safe tab prefix so tab-local IDs cannot throttle each other.
pub fn derive_pane_id(pane_key: &str) -> String {
    let (prefix, leaf) = match pane_key.rsplit_once(':') {
        Some((prefix, leaf)) => (prefix, leaf),
        None => (pane_key, pane_key),
    };
    let leaf_is_numeric = !leaf.is_empty() && leaf.bytes().all(|byte| byte.is_ascii_digit());
    if leaf_is_numeric {
        let prefix_is_safe = !prefix.is_empty()
            && prefix
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'));
        if prefix_is_safe {
            return format!("{prefix}_{leaf}");
        }
    }
    leaf.to_string()
}

fn unix_now_seconds() -> Option<u64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|duration| duration.as_secs())
}

/// The payload's `total_duration_ms` clock avoids per-tick date spawns on POSIX.
pub fn duration_seconds(payload: &[u8]) -> Option<u64> {
    const KEY: &[u8] = b"\"total_duration_ms\"";
    let key_at = payload.windows(KEY.len()).position(|window| window == KEY)?;
    let after_key = &payload[key_at + KEY.len()..];
    let colon = after_key.iter().position(|&byte| byte == b':')?;
    let after_colon = &after_key[colon + 1..];
    let mut index = 0;
    while index < after_colon.len() && after_colon[index].is_ascii_whitespace() {
        index += 1;
    }
    let digits_start = index;
    while index < after_colon.len() && after_colon[index].is_ascii_digit() {
        index += 1;
    }
    let value = canonical_decimal(&after_colon[digits_start..index])?;
    Some(value / 1000)
}

pub fn statusline_now(payload: &[u8]) -> Option<u64> {
    duration_seconds(payload).or_else(unix_now_seconds)
}

pub fn read_first_line(path: &Path) -> Option<Vec<u8>> {
    let bytes = fs::read(path).ok()?;
    let end = bytes
        .iter()
        .position(|&byte| byte == b'\n')
        .unwrap_or(bytes.len());
    let line = bytes[..end].strip_suffix(b"\r").unwrap_or(&bytes[..end]);
    Some(line.to_vec())
}

pub fn read_statusline_stamp(path: &Path) -> Option<u64> {
    let line = read_first_line(path)?;
    canonical_decimal(&line)
}

/// Whether a prior stamp blocks this post: only a non-negative elapsed interval below 15 s does.
pub fn should_skip_post(now: u64, last: Option<u64>) -> bool {
    match last {
        Some(last) => now >= last && now - last < STATUSLINE_MIN_POST_INTERVAL_SECONDS,
        None => false,
    }
}

pub fn write_statusline_stamp(path: &Path, now: u64) {
    let _ = fs::write(path, now.to_string().as_bytes());
}

pub fn is_tui_idle_payload(payload: &[u8]) -> bool {
    contains_bytes(payload, b"\"agent_state\":\"idle\"")
        || contains_bytes(payload, b"\"agent_state\": \"idle\"")
}

fn is_uuid(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 36 {
        return false;
    }
    for (index, &byte) in bytes.iter().enumerate() {
        if matches!(index, 8 | 13 | 18 | 23) {
            if byte != b'-' {
                return false;
            }
        } else if !byte.is_ascii_hexdigit() {
            return false;
        }
    }
    true
}

/// Extract an exact UUID from the idle payload's `conversation_id` string.
pub fn tui_conversation_id(payload: &[u8]) -> Option<String> {
    const COMPACT: &[u8] = b"\"conversation_id\":\"";
    const SPACED: &[u8] = b"\"conversation_id\": \"";
    let (start, prefix_len) = if let Some(position) = payload
        .windows(COMPACT.len())
        .position(|window| window == COMPACT)
    {
        (position, COMPACT.len())
    } else if let Some(position) = payload
        .windows(SPACED.len())
        .position(|window| window == SPACED)
    {
        (position, SPACED.len())
    } else {
        return None;
    };
    let rest = &payload[start + prefix_len..];
    let end = rest.iter().position(|&byte| byte == b'"')?;
    let value = std::str::from_utf8(&rest[..end]).ok()?;
    is_uuid(value).then(|| value.to_string())
}

/// Replace `/` and `:` for a filename-safe pane identity; reject anything else unsafe.
pub fn sanitize_stamp_id(pane_key: &str) -> Option<String> {
    let replaced: String = pane_key
        .chars()
        .map(|character| match character {
            '/' | ':' => '_',
            other => other,
        })
        .collect();
    if !replaced.is_empty()
        && replaced
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    {
        Some(replaced)
    } else {
        None
    }
}

pub fn tui_stamp_value(port: &str, agent_pid: &str, conversation_id: &str) -> String {
    format!("{port}:{agent_pid}:{conversation_id}")
}

pub fn tui_stamp_matches(path: &Path, value: &str) -> bool {
    read_first_line(path)
        .map(|line| line == value.as_bytes())
        .unwrap_or(false)
}

/// Atomically replace the TUI dedupe stamp; success-only callers gate on a 2xx response.
pub fn write_tui_stamp(path: &Path, value: &str) {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            #[cfg(unix)]
            {
                use std::fs::DirBuilder;
                use std::os::unix::fs::DirBuilderExt;
                let mut builder = DirBuilder::new();
                builder.recursive(true).mode(0o700);
                let _ = builder.create(parent);
            }
            #[cfg(not(unix))]
            {
                let _ = fs::create_dir_all(parent);
            }
        }
    }
    let temp: PathBuf = PathBuf::from(format!("{}.{}", path.display(), std::process::id()));
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let Ok(mut file) = options.open(&temp) else {
        return;
    };
    let written = file.write_all(value.as_bytes()).is_ok() && file.write_all(b"\n").is_ok();
    drop(file);
    if !written {
        let _ = fs::remove_file(&temp);
        return;
    }
    if fs::rename(&temp, path).is_err() {
        let _ = fs::remove_file(&temp);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(name: &str) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "orca-statusline-{name}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("stamp");
        (dir, path)
    }

    #[test]
    fn derives_pane_id_for_uuid_numeric_and_unsafe_leaves() {
        assert_eq!(derive_pane_id("tab:abc-def"), "abc-def");
        assert_eq!(derive_pane_id("tab-1:12345"), "tab-1_12345");
        assert_eq!(derive_pane_id("12345"), "12345_12345");
        assert_eq!(derive_pane_id("tab/1:12345"), "12345");
        assert_eq!(derive_pane_id("a:b:123"), "123");
        assert_eq!(derive_pane_id("tab:"), "");
    }

    #[test]
    fn extracts_duration_clock_with_whitespace_and_falls_back_on_malformed() {
        assert_eq!(
            duration_seconds(br#"{"total_duration_ms": 1234567,"other":1}"#),
            Some(1234)
        );
        assert_eq!(duration_seconds(br#"{"total_duration_ms":"#), None);
        assert_eq!(duration_seconds(br#"{"total_duration_ms": 0123}"#), None);
        assert_eq!(
            duration_seconds(br#"{"total_duration_ms": 1234567890123456}"#),
            None
        );
        assert_eq!(duration_seconds(br#"{"other":1}"#), None);
    }

    #[test]
    fn throttle_reads_writes_and_skips_only_within_interval() {
        let (dir, path) = temp_path("throttle");
        assert_eq!(read_statusline_stamp(&path), None);
        write_statusline_stamp(&path, 1700000000);
        assert_eq!(fs::read_to_string(&path).unwrap(), "1700000000");
        assert_eq!(read_statusline_stamp(&path), Some(1700000000));
        assert!(should_skip_post(1700000014, Some(1700000000)));
        assert!(!should_skip_post(1700000015, Some(1700000000)));
        assert!(!should_skip_post(1699999999, Some(1700000000)));
        fs::write(&path, b"008").unwrap();
        assert_eq!(read_statusline_stamp(&path), None);
        fs::write(&path, b"1234567890123456\n").unwrap();
        assert_eq!(read_statusline_stamp(&path), None);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn tui_state_requires_idle_and_exact_uuid() {
        let payload = br#"{"conversation_id": "123E4567-E89B-12D3-A456-426614174000", "agent_state": "idle"}"#;
        assert!(is_tui_idle_payload(payload));
        assert_eq!(
            tui_conversation_id(payload).as_deref(),
            Some("123E4567-E89B-12D3-A456-426614174000")
        );
        assert_eq!(
            tui_conversation_id(br#"{"conversation_id":"123e4567-e89b-12d3-a456-426614174000"}"#)
                .as_deref(),
            Some("123e4567-e89b-12d3-a456-426614174000")
        );
        assert_eq!(
            tui_conversation_id(br#"{"conversation_id":"123e4567-e89b-12d3-a456-42661417400"}"#),
            None
        );
        assert_eq!(
            tui_conversation_id(br#"{"conversation_id":"123e4567-e89b-12d3-a456-42661417400g"}"#),
            None
        );
        assert!(!is_tui_idle_payload(br#"{"agent_state": "running"}"#));
    }

    #[test]
    fn sanitizes_stamp_ids_and_writes_atomically() {
        assert_eq!(
            sanitize_stamp_id("tab/1:pane 2").as_deref(),
            None
        );
        assert_eq!(
            sanitize_stamp_id("tab/1:pane-2").as_deref(),
            Some("tab_1_pane-2")
        );
        let (dir, _path) = temp_path("tui");
        let nested = dir.join("hook-metadata").join("agy-conv-tab_1");
        let value = tui_stamp_value("1234", "55", "abc");
        assert_eq!(value, "1234:55:abc");
        write_tui_stamp(&nested, &value);
        assert_eq!(fs::read_to_string(&nested).unwrap(), "1234:55:abc\n");
        assert!(tui_stamp_matches(&nested, &value));
        assert!(!tui_stamp_matches(&nested, "1234::abc"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&nested).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        // No leftover temp file after success.
        let leftovers: Vec<_> = fs::read_dir(nested.parent().unwrap())
            .unwrap()
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().contains(".tmp"))
            .collect();
        assert!(leftovers.is_empty());
        fs::remove_dir_all(dir).unwrap();
    }
}
