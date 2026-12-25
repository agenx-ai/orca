//! POSIX offline spool: one JSONL record per event, appended when the listener is unreachable.
//!
//! Mirrors `buildPosixHookSpoolLines` in
//! src/main/agent-hooks/installation/scripts/hook-stdin-contract.ts.

#![cfg_attr(not(unix), allow(dead_code))]

#[cfg(unix)]
use std::time::Duration;
use std::time::{SystemTime, UNIX_EPOCH};

pub const SPOOL_MAX_BYTES: u64 = 5_242_880;
pub const CLAUDE_TOOL_SPOOL_MAX_BYTES: usize = 4_194_304;
pub const SPOOL_MAX_AGE_SECONDS: u64 = 7 * 24 * 60 * 60;

pub struct SpoolEvent<'a> {
    pub source: &'a str,
    pub endpoint_path: &'a str,
    pub pane_key: &'a str,
    pub tab_id: &'a str,
    pub worktree_id: &'a str,
    pub env_name: &'a str,
    pub version: &'a str,
    pub launch_token: &'a str,
    pub agent_process: &'a str,
    pub tmux_pane: &'a str,
    pub payload: &'a [u8],
    /// Present for providers whose event name travels out of band (antigravity).
    pub event_name: Option<&'a str>,
    pub event_name_var: bool,
    pub spool_tool_events: bool,
}

pub fn contains_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    if needle.is_empty() {
        return true;
    }
    haystack
        .windows(needle.len())
        .any(|window| window == needle)
}

fn is_antigravity_tool_event(name: &str) -> bool {
    matches!(
        name,
        "PreToolUse" | "PostToolUse" | "PostToolUseFailure" | "PostToolBatch"
    )
}

fn is_generic_tool_payload(payload: &[u8]) -> bool {
    const PATTERNS: [&[u8]; 7] = [
        b"\"PreToolUse\"",
        b"\"PostToolUse\"",
        b"\"PostToolUseFailure\"",
        b"\"hook_event_name\":\"PostToolBatch\"",
        b"\"hook_event_name\": \"PostToolBatch\"",
        b"\"hook_event_name\":\"BeforeTool\"",
        b"\"hook_event_name\":\"AfterTool\"",
    ];
    PATTERNS
        .iter()
        .any(|pattern| contains_bytes(payload, pattern))
}

fn is_claude_tool_cap_payload(payload: &[u8]) -> bool {
    const PATTERNS: [&[u8]; 5] = [
        b"\"PreToolUse\"",
        b"\"PostToolUse\"",
        b"\"PostToolUseFailure\"",
        b"\"hook_event_name\":\"PostToolBatch\"",
        b"\"hook_event_name\": \"PostToolBatch\"",
    ];
    PATTERNS
        .iter()
        .any(|pattern| contains_bytes(payload, pattern))
}

/// Escape a spool string field like `spool_json_escape`; safe IDs stay unchanged.
pub fn spool_json_escape(value: &str) -> Vec<u8> {
    let bytes = value.as_bytes();
    if bytes
        .iter()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b':' | b'/' | b'-'))
    {
        return bytes.to_vec();
    }
    let mut out = Vec::with_capacity(bytes.len() + 8);
    for &byte in bytes {
        match byte {
            b'\\' => out.extend_from_slice(b"\\\\"),
            b'"' => out.extend_from_slice(b"\\\""),
            0..=0x1f | 0x7f => out.push(b' '),
            _ => out.push(byte),
        }
    }
    out
}

/// File stem suffix: the last 36 bytes of the pane key with path and colon delimiters folded.
pub fn spool_id(pane_key: &str) -> String {
    let bytes = pane_key.as_bytes();
    let start = bytes.len().saturating_sub(36);
    let mut folded: Vec<u8> = bytes[start..]
        .iter()
        .map(|&byte| if byte == b'/' || byte == b':' { b'_' } else { byte })
        .collect();
    if folded.is_empty() {
        folded.extend_from_slice(b"unknown");
    }
    String::from_utf8_lossy(&folded).into_owned()
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

/// The full JSONL bytes written for one record, excluding the trailing newline only never:
/// leading newline, object, trailing newline, matching the shell `printf` format.
pub fn format_spool_record(event: &SpoolEvent<'_>, received_at: u64) -> Vec<u8> {
    let mut record = Vec::with_capacity(event.payload.len() + 512);
    record.push(b'\n');
    record.push(b'{');
    if event.event_name_var {
        record.extend_from_slice(b"\"hookEventName\":\"");
        record.extend_from_slice(&spool_json_escape(event.event_name.unwrap_or("")));
        record.extend_from_slice(b"\",");
    }
    let fields = [
        ("paneKey", event.pane_key),
        ("tabId", event.tab_id),
        ("worktreeId", event.worktree_id),
        ("env", event.env_name),
        ("version", event.version),
        ("launchToken", event.launch_token),
        ("source", event.source),
    ];
    for (name, value) in fields {
        record.push(b'"');
        record.extend_from_slice(name.as_bytes());
        record.extend_from_slice(b"\":\"");
        record.extend_from_slice(&spool_json_escape(value));
        record.extend_from_slice(b"\",");
    }
    record.extend_from_slice(b"\"receivedAt\":");
    record.extend_from_slice(received_at.to_string().as_bytes());
    record.extend_from_slice(b",\"agentProcess\":\"");
    record.extend_from_slice(&spool_json_escape(event.agent_process));
    record.extend_from_slice(b"\",\"tmuxPane\":\"");
    record.extend_from_slice(&spool_json_escape(event.tmux_pane));
    record.extend_from_slice(b"\",\"payload\":");
    for &byte in event.payload {
        record.push(if byte == b'\n' { b' ' } else { byte });
    }
    record.push(b'}');
    record.push(b'\n');
    record
}

#[cfg(unix)]
pub fn write_spool(event: &SpoolEvent<'_>) {
    use std::fs::{self, OpenOptions};
    use std::io::Write;
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
    use std::path::Path;

    // Tool events are skipped before every filesystem check unless Claude's opt-in is on.
    if event.event_name_var {
        if is_antigravity_tool_event(event.event_name.unwrap_or("")) {
            return;
        }
    } else if !(event.source == "claude" && event.spool_tool_events)
        && is_generic_tool_payload(event.payload)
    {
        return;
    }
    if event.endpoint_path.is_empty() || event.pane_key.is_empty() {
        return;
    }
    if fs::File::open(event.endpoint_path).is_err() {
        return;
    }
    let spool_dir = format!("{}/spool", crate::endpoint::endpoint_dir(event.endpoint_path));
    if fs::create_dir_all(&spool_dir).is_err() {
        return;
    }
    let _ = fs::set_permissions(&spool_dir, fs::Permissions::from_mode(0o700));
    let spool_file = Path::new(&spool_dir).join(format!("pane-{}.jsonl", spool_id(event.pane_key)));

    if let Ok(metadata) = fs::metadata(&spool_file) {
        if let Ok(modified) = metadata.modified() {
            if SystemTime::now()
                .duration_since(modified)
                .is_ok_and(|age| age > Duration::from_secs(SPOOL_MAX_AGE_SECONDS))
            {
                let _ = OpenOptions::new()
                    .write(true)
                    .truncate(true)
                    .open(&spool_file);
            }
        }
    }
    let existing_size = fs::metadata(&spool_file).map(|meta| meta.len()).unwrap_or(0);
    if existing_size >= SPOOL_MAX_BYTES {
        return;
    }
    let claude_tool_opt_in = event.source == "claude" && event.spool_tool_events;
    if claude_tool_opt_in
        && is_claude_tool_cap_payload(event.payload)
        && existing_size.saturating_add(event.payload.len() as u64)
            >= CLAUDE_TOOL_SPOOL_MAX_BYTES as u64
    {
        return;
    }
    let record = format_spool_record(event, now_millis());
    let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .mode(0o600)
        .open(&spool_file)
    else {
        return;
    };
    if file.write_all(&record).is_err() {
        return;
    }
    let _ = fs::set_permissions(&spool_file, fs::Permissions::from_mode(0o600));
}

#[cfg(not(unix))]
pub fn write_spool(_event: &SpoolEvent<'_>) {}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn temp_dir(prefix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "orca-spool-{prefix}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn event<'a>(endpoint: &'a str, payload: &'a [u8]) -> SpoolEvent<'a> {
        SpoolEvent {
            source: "claude",
            endpoint_path: endpoint,
            pane_key: "tab-1:pane-key-0123456789abcdef0123456789",
            tab_id: "tab-1",
            worktree_id: "wt\"1",
            env_name: "prod\nenv",
            version: "1",
            launch_token: "launch/tok",
            agent_process: "{\"pid\":1}",
            tmux_pane: "%1 /tmp/sock",
            payload,
            event_name: None,
            event_name_var: false,
            spool_tool_events: false,
        }
    }

    #[test]
    fn escapes_values_and_formats_record_fields() {
        let dir = temp_dir("format");
        let endpoint = dir.join("endpoint.env");
        fs::write(&endpoint, "ORCA_AGENT_HOOK_PORT=1\n").unwrap();
        let endpoint = endpoint.to_string_lossy().into_owned();
        let payload = b"{\"hook_event_name\":\"Stop\"}\nline2";
        let ev = event(&endpoint, payload);
        let record = format_spool_record(&ev, 1234);
        let text = String::from_utf8_lossy(&record);
        assert!(text.starts_with("\n{\"paneKey\":\"tab-1:pane-key-0123456789abcdef0123456789\","));
        assert!(text.contains("\"worktreeId\":\"wt\\\"1\""));
        assert!(text.contains("\"env\":\"prod env\""));
        assert!(text.contains("\"launchToken\":\"launch/tok\""));
        assert!(text.contains("\"tmuxPane\":\"%1 /tmp/sock\""));
        assert!(text.contains("\"receivedAt\":1234"));
        assert!(text.ends_with("\"payload\":{\"hook_event_name\":\"Stop\"} line2}\n"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn safe_and_unsafe_escape_cases() {
        assert_eq!(spool_json_escape("abc-._:/9"), b"abc-._:/9");
        assert_eq!(spool_json_escape("a\\b\"c\td\r\n"), b"a\\\\b\\\"c d  ");
    }

    #[cfg(unix)]
    #[test]
    fn writes_normal_event_skips_tool_and_caps_claude_tool_spool() {
        let dir = temp_dir("write");
        let endpoint = dir.join("endpoint.env");
        fs::write(&endpoint, "port=1\n").unwrap();
        let endpoint = endpoint.to_string_lossy().into_owned();
        let stop = b"{\"hook_event_name\":\"Stop\"}";
        let ev = event(&endpoint, stop);
        write_spool(&ev);
        let spool_file = dir.join("spool").join("pane-key-0123456789abcdef0123456789.jsonl");
        // Last 36 bytes of tab-1:pane-key-0123456789abcdef0123456789
        let expected_names: Vec<String> = fs::read_dir(dir.join("spool"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(expected_names.len(), 1);
        let actual_file = dir.join("spool").join(&expected_names[0]);
        assert!(actual_file.exists());
        let before = fs::read_to_string(&actual_file).unwrap();
        assert_eq!(before.matches('\n').count(), 2);

        // Generic tool event is skipped before the off switch; opt-in spools below cap.
        let pre = b"{\"hook_event_name\":\"PreToolUse\",\"tool_name\":\"Bash\"}";
        let mut skipped = event(&endpoint, pre);
        write_spool(&skipped);
        assert_eq!(fs::read_to_string(&actual_file).unwrap(), before);
        skipped.spool_tool_events = true;
        write_spool(&skipped);
        assert!(fs::read_to_string(&actual_file).unwrap().len() > before.len());

        // Above the 4 MiB tool cap the opt-in skips, while non-tool events still spool.
        fs::write(&actual_file, vec![b'x'; CLAUDE_TOOL_SPOOL_MAX_BYTES]).unwrap();
        let len_before = fs::metadata(&actual_file).unwrap().len();
        let mut tool_over = event(&endpoint, pre);
        tool_over.spool_tool_events = true;
        write_spool(&tool_over);
        assert_eq!(fs::metadata(&actual_file).unwrap().len(), len_before);
        let mut stop_over = event(&endpoint, stop);
        stop_over.spool_tool_events = true;
        write_spool(&stop_over);
        assert!(fs::metadata(&actual_file).unwrap().len() > len_before);

        // At the 5 MiB file cap every event is skipped.
        fs::write(&actual_file, vec![b'x'; SPOOL_MAX_BYTES as usize]).unwrap();
        write_spool(&ev);
        assert_eq!(fs::metadata(&actual_file).unwrap().len(), SPOOL_MAX_BYTES);
        let _ = spool_file;
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn antigravity_event_name_filters_and_serializes() {
        let dir = temp_dir("agy");
        let endpoint = dir.join("endpoint.env");
        fs::write(&endpoint, "port=1\n").unwrap();
        let endpoint = endpoint.to_string_lossy().into_owned();
        let payload = b"{}";
        let mut ev = event(&endpoint, payload);
        ev.source = "antigravity";
        ev.event_name_var = true;
        ev.event_name = Some("PreToolUse");
        write_spool(&ev);
        assert!(!dir.join("spool").exists() || fs::read_dir(dir.join("spool")).unwrap().next().is_none());
        ev.event_name = Some("Stop");
        write_spool(&ev);
        let spool_dir = dir.join("spool");
        let file = fs::read_dir(&spool_dir)
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let text = fs::read_to_string(file).unwrap();
        assert!(text.starts_with("\n{\"hookEventName\":\"Stop\",\"paneKey\":"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn skips_when_endpoint_unreadable_or_pane_key_or_endpoint_missing() {
        let dir = temp_dir("missing");
        let endpoint = dir.join("endpoint.env");
        fs::write(&endpoint, "port=1\n").unwrap();
        let endpoint = endpoint.to_string_lossy().into_owned();
        let payload = b"{}";
        let mut ev = event(&endpoint, payload);
        ev.pane_key = "";
        write_spool(&ev);
        assert!(!dir.join("spool").exists());
        let ev = event("", payload);
        write_spool(&ev);
        let missing = dir.join("absent.env");
        let missing = missing.to_string_lossy().into_owned();
        let ev = event(&missing, payload);
        write_spool(&ev);
        assert!(!dir.join("spool").exists());
        fs::remove_dir_all(&dir).unwrap();
    }
}
