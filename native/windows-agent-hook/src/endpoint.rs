//! Endpoint file parsing and the Command Code discovery fallbacks.
//!
//! Windows publishes `set "KEY=VALUE"` lines and POSIX `.env` publications use shell
//! assignments; hooks source the file so the last matching assignment wins.

#![cfg_attr(not(unix), allow(dead_code))]

use std::collections::HashMap;
use std::env;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

pub const ENDPOINT_FILE_BYTE_LIMIT: u64 = 64 * 1024;
pub const ENDPOINT_VAR: &str = "ORCA_AGENT_HOOK_ENDPOINT";
pub const DISABLED_VAR: &str = "ORCA_AGENT_HOOKS_DISABLED";

#[derive(Clone, Debug)]
pub struct EndpointState {
    pub path: String,
    pub readable: bool,
    pub values: HashMap<String, String>,
}

impl EndpointState {
    pub fn load(path: String) -> Self {
        let values = if path.is_empty() {
            None
        } else {
            read_endpoint_file(&path)
        };
        Self {
            path,
            readable: values.is_some(),
            values: values.unwrap_or_default(),
        }
    }

    /// An endpoint value present in a readable file replaces the inherited variable, like
    /// sourcing the file in a shell; absent keys keep the inherited value.
    pub fn coordinate(&self, key: &str) -> String {
        match self.values.get(key) {
            Some(value) => value.clone(),
            None => env_string(key),
        }
    }

    /// A readable endpoint file owns the transport choice (an absent key means unset);
    /// without one, the inherited variable remains authoritative.
    pub fn transport(&self) -> String {
        if self.readable {
            self.values
                .get("ORCA_AGENT_HOOK_TRANSPORT")
                .cloned()
                .unwrap_or_default()
        } else {
            env_string("ORCA_AGENT_HOOK_TRANSPORT")
        }
    }
}

pub fn env_string(key: &str) -> String {
    env::var_os(key)
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_default()
}

pub fn read_endpoint_file(path: &str) -> Option<HashMap<String, String>> {
    let file = File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.take(ENDPOINT_FILE_BYTE_LIMIT).read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    Some(parse_endpoint(&text))
}

/// Parse both published formats; later assignments override earlier ones like shell sourcing.
pub fn parse_endpoint(text: &str) -> HashMap<String, String> {
    let mut values = HashMap::new();
    for raw_line in text.lines() {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        if let Some((key, value)) = parse_windows_set_line(line) {
            if !key.is_empty() && is_identifier(key) {
                values.insert(key.to_string(), value);
            }
            continue;
        }
        let line = line.trim_start();
        let assignment = line.strip_prefix("export ").unwrap_or(line);
        let Some((key, raw_value)) = assignment.split_once('=') else {
            continue;
        };
        if key.is_empty() || !is_identifier(key) {
            continue;
        }
        values.insert(key.to_string(), parse_posix_value(raw_value));
    }
    values
}

fn parse_windows_set_line(line: &str) -> Option<(&str, String)> {
    let trimmed = line.trim_start();
    if !trimmed
        .as_bytes()
        .get(..4)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case(b"set "))
    {
        return None;
    }
    let rest = trimmed[4..].trim();
    let assignment = if rest.starts_with('"') && rest.ends_with('"') && rest.len() >= 2 {
        &rest[1..rest.len() - 1]
    } else {
        rest
    };
    let (key, value) = assignment.split_once('=')?;
    Some((key.trim(), value.to_string()))
}

/// Shell parameter names only: cmd `set` lines for other things must not shadow coordinates.
fn is_identifier(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(first) if first == '_' || first.is_ascii_alphabetic() => {}
        _ => return false,
    }
    chars.all(|c| c == '_' || c.is_ascii_alphanumeric())
}

/// Shell value expansion for the quoting styles an endpoint file can carry.
pub fn parse_posix_value(raw: &str) -> String {
    if raw.len() >= 2 && raw.starts_with('\'') && raw.ends_with('\'') {
        let inner = &raw[1..raw.len() - 1];
        let mut out = String::with_capacity(inner.len());
        let mut chars = inner.chars().peekable();
        while let Some(character) = chars.next() {
            if character == '\'' {
                let mut probe = chars.clone();
                if probe.next() == Some('\\')
                    && probe.next() == Some('\'')
                    && probe.next() == Some('\'')
                {
                    out.push('\'');
                    chars = probe;
                    continue;
                }
            }
            out.push(character);
        }
        return out;
    }
    if raw.len() >= 2 && raw.starts_with('"') && raw.ends_with('"') {
        let inner = &raw[1..raw.len() - 1];
        let mut out = String::with_capacity(inner.len());
        let mut chars = inner.chars().peekable();
        while let Some(character) = chars.next() {
            if character == '\\' {
                match chars.peek().copied() {
                    Some(next @ ('$' | '`' | '"' | '\\')) => {
                        chars.next();
                        out.push(next);
                    }
                    Some('\n') => {
                        chars.next();
                    }
                    _ => out.push('\\'),
                }
            } else {
                out.push(character);
            }
        }
        return out;
    }
    raw.to_string()
}

/// Parent directory of an endpoint file; keeps POSIX `${ORCA_AGENT_HOOK_ENDPOINT%/*}` semantics
/// and handles Windows `\` separators and drive roots.
pub fn endpoint_dir_for_platform(endpoint_path: &str, windows: bool) -> &str {
    let sep = if windows {
        endpoint_path.rfind(['/', '\\'])
    } else {
        endpoint_path.rfind('/')
    };
    match sep {
        Some(index) => {
            let prefix = &endpoint_path[..index];
            if windows && prefix.len() == 2 && prefix.as_bytes()[1] == b':' {
                &endpoint_path[..=index]
            } else {
                prefix
            }
        }
        None => endpoint_path,
    }
}

pub fn endpoint_dir(endpoint_path: &str) -> &str {
    endpoint_dir_for_platform(endpoint_path, cfg!(windows))
}

/// POSIX parent process id (used by Command Code's ancestor token recovery).
#[cfg(unix)]
pub fn parent_process_id(pid: u32) -> Option<u32> {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).ok();
    if let Some(stat) = stat {
        return linux_stat_ppid(&stat);
    }
    let output = std::process::Command::new("/bin/ps")
        .args(["-p", &pid.to_string(), "-o", "ppid="])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse::<u32>()
        .ok()
}

#[cfg(not(unix))]
pub fn parent_process_id(_pid: u32) -> Option<u32> {
    None
}

#[cfg(unix)]
fn linux_stat_ppid(stat: &str) -> Option<u32> {
    let close = stat.rfind(')')?;
    let fields: Vec<&str> = stat[close + 1..].split_whitespace().collect();
    fields.get(1)?.parse().ok()
}

#[cfg(unix)]
fn read_process_environ(pid: u32) -> Option<Vec<String>> {
    if let Ok(bytes) = fs::read(format!("/proc/{pid}/environ")) {
        if !bytes.is_empty() {
            return Some(
                bytes
                    .split(|byte| *byte == 0)
                    .map(|entry| String::from_utf8_lossy(entry).into_owned())
                    .filter(|entry| !entry.is_empty())
                    .collect(),
            );
        }
    }
    let output = std::process::Command::new("ps")
        .args(["eww", "-p", &pid.to_string(), "-o", "command="])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let entries: Vec<String> = text
        .split_ascii_whitespace()
        .map(ToString::to_string)
        .collect();
    if entries.is_empty() {
        None
    } else {
        Some(entries)
    }
}

/// Command Code strips TOKEN-named variables; recover the token from the nearest ancestor,
/// aborting at any ancestor that belongs to a background launch.
#[cfg(unix)]
#[cfg_attr(not(test), allow(dead_code))]
pub fn ancestor_agent_hook_token() -> Option<String> {
    let mut pid = parent_process_id(std::process::id())?;
    while pid > 1 {
        if let Some(entries) = read_process_environ(pid) {
            let disabled = format!("{DISABLED_VAR}=1");
            if entries.iter().any(|entry| entry == &disabled) {
                return None;
            }
            let prefix = "ORCA_AGENT_HOOK_TOKEN=";
            if let Some(value) = entries
                .iter()
                .find_map(|entry| entry.strip_prefix(prefix))
                .filter(|value| !value.is_empty())
            {
                return Some(value.to_string());
            }
        }
        let parent = parent_process_id(pid)?;
        if parent == 0 || parent == pid {
            break;
        }
        pid = parent;
    }
    None
}

#[cfg(not(unix))]
pub fn ancestor_agent_hook_token() -> Option<String> {
    None
}

/// Fill empty endpoint coordinates from `path` unless its port disagrees with a live port.
/// Mirrors `__orca_fill_from_endpoint_file`, including clearing a stale endpoint path.
#[cfg_attr(not(any(unix, test)), allow(dead_code))]
pub fn fill_from_endpoint_file(
    path: &str,
    endpoint_path: &mut String,
    port: &mut String,
    token: &mut String,
    env_name: &mut String,
    version: &mut String,
) {
    if path.is_empty() {
        return;
    }
    let Some(values) = read_endpoint_file(path) else {
        return;
    };
    let file_port = values
        .get("ORCA_AGENT_HOOK_PORT")
        .cloned()
        .unwrap_or_default();
    if !port.is_empty() && !file_port.is_empty() && file_port != *port {
        if endpoint_path == path {
            endpoint_path.clear();
        }
        return;
    }
    for (key, current) in [
        ("ORCA_AGENT_HOOK_PORT", &mut *port),
        ("ORCA_AGENT_HOOK_TOKEN", &mut *token),
        ("ORCA_AGENT_HOOK_ENV", &mut *env_name),
        ("ORCA_AGENT_HOOK_VERSION", &mut *version),
    ] {
        if current.is_empty() {
            if let Some(value) = values.get(key) {
                if !value.is_empty() {
                    *current = value.clone();
                }
            }
        }
    }
}

/// Sorted directory entries for shell-like wildcard expansion.
#[cfg_attr(not(any(unix, test)), allow(dead_code))]
fn sorted_entries(dir: &Path) -> Vec<PathBuf> {
    let mut entries: Vec<PathBuf> = fs::read_dir(dir)
        .map(|iter| iter.filter_map(|entry| entry.ok().map(|e| e.path())).collect())
        .unwrap_or_default();
    entries.sort();
    entries
}

#[cfg_attr(not(any(unix, test)), allow(dead_code))]
fn wildcard_matches(name: &str, pattern: &str) -> bool {
    if pattern == "*" {
        // Shell globs skip dotfiles for a leading wildcard.
        return !name.starts_with('.');
    }
    if let Some((prefix, suffix)) = pattern.split_once('*') {
        return name.len() >= prefix.len() + suffix.len()
            && name.starts_with(prefix)
            && name.ends_with(suffix);
    }
    name == pattern
}

/// Expand a POSIX absolute path pattern containing `*` components, sorted like shell globbing.
#[cfg_attr(not(any(unix, test)), allow(dead_code))]
pub fn expand_posix_glob(pattern: &str) -> Vec<PathBuf> {
    let absolute = pattern.starts_with('/');
    let components: Vec<&str> = pattern.split('/').filter(|part| !part.is_empty()).collect();
    let mut current = vec![PathBuf::from(if absolute { "/" } else { "" })];
    for component in components {
        let mut next = Vec::new();
        if component.contains('*') {
            for base in &current {
                for entry in sorted_entries(base) {
                    let Some(name) = entry.file_name().and_then(|n| n.to_str()) else {
                        continue;
                    };
                    if wildcard_matches(name, component) {
                        next.push(entry);
                    }
                }
            }
        } else {
            for base in &current {
                next.push(base.join(component));
            }
        }
        current = next;
    }
    current.into_iter().filter(|path| path.exists()).collect()
}

/// POSIX endpoint candidates recovering a token by matching the preserved loopback port.
#[cfg_attr(not(any(unix, test)), allow(dead_code))]
pub fn command_code_posix_candidates() -> Vec<PathBuf> {
    let home = env_string("HOME");
    if home.is_empty() {
        return Vec::new();
    }
    let xdg = {
        let configured = env_string("XDG_CONFIG_HOME");
        if configured.is_empty() {
            format!("{home}/.config")
        } else {
            configured
        }
    };
    let patterns = [
        format!("{home}/Library/Application Support/orca-dev/agent-hooks/*/endpoint.env"),
        format!("{home}/Library/Application Support/orca-dev/agent-hooks/endpoint.env"),
        format!("{xdg}/orca-dev/agent-hooks/*/endpoint.env"),
        format!("{xdg}/orca-dev/agent-hooks/endpoint.env"),
        format!("{home}/Library/Application Support/orca-dev-wt/*/agent-hooks/*/endpoint.env"),
        format!("{xdg}/orca-dev-wt/*/agent-hooks/*/endpoint.env"),
        format!("{home}/Library/Application Support/orca/agent-hooks/endpoint.env"),
        format!("{xdg}/orca/agent-hooks/endpoint.env"),
    ];
    let mut candidates = Vec::new();
    for pattern in patterns {
        candidates.extend(expand_posix_glob(&pattern));
    }
    candidates
}

/// Recursively collect `endpoint.cmd` files below `root` in deterministic order.
#[cfg(windows)]
pub fn collect_endpoint_cmd_recursive(root: &Path, out: &mut Vec<PathBuf>) {
    for entry in sorted_entries(root) {
        if entry.is_dir() {
            collect_endpoint_cmd_recursive(&entry, out);
        } else if entry
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case("endpoint.cmd"))
        {
            out.push(entry);
        }
    }
}

/// Windows Command Code candidates: instance dev endpoints, per-worktree profiles, then packaged.
#[cfg(windows)]
pub fn command_code_windows_candidates() -> Vec<PathBuf> {
    let appdata = env_string("APPDATA");
    if appdata.is_empty() {
        return Vec::new();
    }
    let base = Path::new(&appdata);
    let mut candidates = Vec::new();
    collect_endpoint_cmd_recursive(&base.join("orca-dev").join("agent-hooks"), &mut candidates);
    let wt = base.join("orca-dev-wt");
    for entry in sorted_entries(&wt) {
        if entry.is_dir() {
            collect_endpoint_cmd_recursive(&entry.join("agent-hooks"), &mut candidates);
        }
    }
    collect_endpoint_cmd_recursive(&base.join("orca").join("agent-hooks"), &mut candidates);
    candidates
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_windows_set_lines_and_strips_quotes() {
        let values = parse_endpoint(
            "set \"ORCA_AGENT_HOOK_PORT=5555\"\r\n\
             set ORCA_AGENT_HOOK_TOKEN=abc\r\n\
             SET ORCA_AGENT_HOOK_ENV=prod\r\n\
             set ORCA_AGENT_HOOK_TOKEN=def\r\n",
        );
        assert_eq!(values.get("ORCA_AGENT_HOOK_PORT").unwrap(), "5555");
        assert_eq!(values.get("ORCA_AGENT_HOOK_TOKEN").unwrap(), "def");
        assert_eq!(values.get("ORCA_AGENT_HOOK_ENV").unwrap(), "prod");
        // Multi-byte UTF-8 before byte 4 must not panic on prefix slicing.
        let multibyte = parse_endpoint("a😀=1\r\nset ORCA_AGENT_HOOK_PORT=9999\r\n");
        assert_eq!(multibyte.get("ORCA_AGENT_HOOK_PORT").unwrap(), "9999");
    }

    #[test]
    fn parses_posix_assignments_quotes_and_last_wins() {
        let values = parse_endpoint(
            "# comment\n\
             ORCA_AGENT_HOOK_PORT=1234\n\
             export ORCA_AGENT_HOOK_TOKEN='a b'\n\
             ORCA_AGENT_HOOK_ENV=\"x \\\"y\\\"\"\n\
             ORCA_PANE_KEY='foo'\\''bar'\n\
             ORCA_AGENT_HOOK_PORT=4321\n",
        );
        assert_eq!(values.get("ORCA_AGENT_HOOK_PORT").unwrap(), "4321");
        assert_eq!(values.get("ORCA_AGENT_HOOK_TOKEN").unwrap(), "a b");
        assert_eq!(values.get("ORCA_AGENT_HOOK_ENV").unwrap(), "x \"y\"");
        assert_eq!(values.get("ORCA_PANE_KEY").unwrap(), "foo'bar");
    }

    #[test]
    fn endpoint_dir_follows_shell_percent_star() {
        assert_eq!(endpoint_dir_for_platform("/tmp/a/endpoint.env", false), "/tmp/a");
        assert_eq!(endpoint_dir_for_platform("endpoint.env", false), "endpoint.env");
        assert_eq!(
            endpoint_dir_for_platform(r"C:\Users\u\AppData\Roaming\orca\agent-hooks\endpoint.cmd", true),
            r"C:\Users\u\AppData\Roaming\orca\agent-hooks"
        );
        assert_eq!(endpoint_dir_for_platform(r"C:\endpoint.cmd", true), r"C:\");
        assert_eq!(endpoint_dir_for_platform("C:/Users/u/endpoint.cmd", true), "C:/Users/u");
    }

    #[test]
    fn wildcard_glob_expands_sorted_directories() {
        let base = std::env::temp_dir().join(format!(
            "orca-endpoint-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let hooks = base.join("agent-hooks");
        for dir in ["b", "a"] {
            let target = hooks.join(dir).join("endpoint.env");
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(&target, "ORCA_AGENT_HOOK_PORT=1\n").unwrap();
        }
        let pattern = format!("{}/*/endpoint.env", hooks.display());
        let paths = expand_posix_glob(&pattern);
        assert_eq!(paths.len(), 2);
        assert!(paths[0].ends_with("a/endpoint.env"));
        assert!(paths[1].ends_with("b/endpoint.env"));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn fill_only_empty_fields_and_clears_mismatched_endpoint() {
        let base = std::env::temp_dir().join(format!(
            "orca-endpoint-fill-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&base).unwrap();
        let file = base.join("endpoint.env");
        fs::write(
            &file,
            "ORCA_AGENT_HOOK_PORT=1000\nORCA_AGENT_HOOK_TOKEN=tok\nORCA_AGENT_HOOK_ENV=e\nORCA_AGENT_HOOK_VERSION=v\n",
        )
        .unwrap();
        let path = file.to_string_lossy().into_owned();
        let mut active = path.clone();
        let mut port = String::new();
        let mut token = "existing".into();
        let mut env_name = String::new();
        let mut version = String::new();
        fill_from_endpoint_file(
            &path,
            &mut active,
            &mut port,
            &mut token,
            &mut env_name,
            &mut version,
        );
        assert_eq!(active, path);
        assert_eq!(port, "1000");
        assert_eq!(token, "existing");
        assert_eq!(env_name, "e");
        assert_eq!(version, "v");

        // A live port disagreeing with the endpoint file clears the active path.
        let mut active2 = path.clone();
        let mut port2 = "2000".into();
        let mut token2 = String::new();
        let mut env2 = String::new();
        let mut version2 = String::new();
        fill_from_endpoint_file(
            &path,
            &mut active2,
            &mut port2,
            &mut token2,
            &mut env2,
            &mut version2,
        );
        assert!(active2.is_empty());
        assert!(token2.is_empty());
        fs::remove_dir_all(base).unwrap();
    }
}
