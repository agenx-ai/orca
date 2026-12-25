//! Orca's cross-platform agent hook executable.
//!
//! One small native binary replaces the per-agent shell/cmd hook scripts: it answers the
//! agent's reply, reads one hook payload, posts it to Orca's loopback listener and waits for
//! the answer so status events arrive in order. Failures never block the agent.

mod agent_process;
mod bounded_stdin;
mod endpoint;
mod http;
mod spool;
mod statusline;

use agent_process::AgentImages;
use bounded_stdin::{read_json_payload, Limits};
use endpoint::EndpointState;
use std::env;
use std::io::{self, Read, Write};
use std::time::Duration;

const CONNECT_TIMEOUT: Duration = Duration::from_millis(500);
const NORMAL_TIMEOUT: Duration = Duration::from_millis(1500);
const PRETOOL_TIMEOUT: Duration = Duration::from_millis(8000);
const PERMISSION_TIMEOUT: Duration = Duration::from_millis(126_000);

const CLAUDE_PRE_TOOL_USE_DECISION: &str = "claude-pre-tool-use-v1";
const CLAUDE_PERMISSION_REQUEST_DECISION: &str = "claude-permission-request-v1";

// agy writes its payload at spawn and kills the hook at 10 s, so stdin plus the post must
// stay far below that even when a loaded host delays this process (#41298).
const ANTIGRAVITY_STDIN_LIMITS: Limits = Limits {
    first_byte: Duration::from_millis(2000),
    idle: Duration::from_millis(1000),
    total: Duration::from_millis(3000),
    max_bytes: http::REQUEST_BYTE_LIMIT,
};

// Grok keeps stdin open; wait for its JSON value within its 10 s hook budget.
const GROK_STDIN_LIMITS: Limits = Limits {
    first_byte: Duration::from_millis(5000),
    idle: Duration::from_millis(1500),
    total: Duration::from_millis(6500),
    max_bytes: http::REQUEST_BYTE_LIMIT,
};

const TUI_STATE_STDIN_LIMITS: Limits = Limits {
    first_byte: Duration::from_millis(2000),
    idle: Duration::from_millis(1000),
    total: Duration::from_millis(3000),
    max_bytes: 65_536,
};

const ANTIGRAVITY_HANDLED_EXIT_CODE: i32 = 17;

#[derive(Default)]
struct Flags {
    async_flag: bool,
    spool_tool_events: bool,
    positional: Option<String>,
}

fn parse_flags(arguments: &[String]) -> Flags {
    let mut flags = Flags::default();
    for argument in arguments {
        if argument == "--async" {
            flags.async_flag = true;
        } else if argument == "--spool-tool-events" {
            flags.spool_tool_events = true;
        } else if argument.starts_with('-') {
            continue;
        } else if flags.positional.is_none() {
            flags.positional = Some(argument.clone());
        }
    }
    flags
}

#[cfg(windows)]
fn line_ending() -> &'static [u8] {
    b"\r\n"
}

#[cfg(not(windows))]
fn line_ending() -> &'static [u8] {
    b"\n"
}

fn write_output(bytes: &[u8]) {
    let mut stdout = io::stdout();
    let _ = stdout.write_all(bytes);
    let _ = stdout.flush();
}

fn print_line_bytes(bytes: &[u8]) {
    let mut out = Vec::with_capacity(bytes.len() + line_ending().len());
    out.extend_from_slice(bytes);
    out.extend_from_slice(line_ending());
    write_output(&out);
}

fn print_empty_object() {
    print_line_bytes(b"{}");
}

fn print_version() {
    let version = option_env!("ORCA_HOOK_BUILD_VERSION").unwrap_or(env!("CARGO_PKG_VERSION"));
    write_output(format!("orca-agent-hook {version}\n").as_bytes());
}

struct ReplyGuard {
    printed: bool,
}

impl ReplyGuard {
    fn new() -> Self {
        Self { printed: false }
    }

    fn print_empty(&mut self) {
        if !self.printed {
            print_empty_object();
            self.printed = true;
        }
    }

    fn print_bytes(&mut self, bytes: &[u8]) {
        if !self.printed {
            print_line_bytes(bytes);
            self.printed = true;
        }
    }
}

impl Drop for ReplyGuard {
    fn drop(&mut self) {
        if !self.printed {
            print_empty_object();
            self.printed = true;
        }
    }
}

fn read_stdin_full() -> Vec<u8> {
    let mut payload = Vec::new();
    let stdin = io::stdin();
    let _ = stdin.lock().read_to_end(&mut payload);
    payload
}

fn identity_value(canonical: &str, alias: &str, restores_scrubbed: bool) -> String {
    let value = endpoint::env_string(canonical);
    if value.is_empty() && restores_scrubbed {
        endpoint::env_string(alias)
    } else {
        value
    }
}

struct BaseContext {
    endpoint: EndpointState,
    port: String,
    token: String,
    env_name: String,
    version: String,
    transport: String,
    pane_key: String,
    tab_id: String,
    worktree_id: String,
    launch_token: String,
}

impl BaseContext {
    fn load(restores_scrubbed: bool) -> Self {
        let endpoint = EndpointState::load(endpoint::env_string(endpoint::ENDPOINT_VAR));
        let port = endpoint.coordinate("ORCA_AGENT_HOOK_PORT");
        let token = endpoint.coordinate("ORCA_AGENT_HOOK_TOKEN");
        let env_name = endpoint.coordinate("ORCA_AGENT_HOOK_ENV");
        let version = endpoint.coordinate("ORCA_AGENT_HOOK_VERSION");
        let transport = endpoint.transport();
        let pane_key = identity_value("ORCA_PANE_KEY", "ORCA_AGENT_PANE", restores_scrubbed);
        let tab_id = endpoint::env_string("ORCA_TAB_ID");
        let worktree_id = endpoint::env_string("ORCA_WORKTREE_ID");
        let launch_token = identity_value(
            "ORCA_AGENT_LAUNCH_TOKEN",
            "ORCA_AGENT_LAUNCH",
            restores_scrubbed,
        );
        Self {
            endpoint,
            port,
            token,
            env_name,
            version,
            transport,
            pane_key,
            tab_id,
            worktree_id,
            launch_token,
        }
    }
}

#[derive(Default)]
struct Captured {
    agent_process: Option<String>,
    tmux_pane: Option<String>,
}

#[derive(Clone, Copy)]
enum CaptureKind {
    None,
    ClaudeBoth,
    ClaudePosixBoth,
    TmuxOnly,
    AgyBoth,
}

fn capture_for(kind: CaptureKind, pane_key: &str) -> Captured {
    if pane_key.is_empty() {
        return Captured::default();
    }
    let capture = |images: &'static AgentImages| -> Option<String> {
        if cfg!(windows) || cfg!(unix) {
            agent_process::capture(images)
        } else {
            None
        }
    };
    match kind {
        CaptureKind::None => Captured::default(),
        CaptureKind::ClaudeBoth => {
            if cfg!(unix) {
                Captured {
                    agent_process: capture(&agent_process::CLAUDE_IMAGES),
                    tmux_pane: agent_process::tmux_pane(),
                }
            } else if cfg!(windows) {
                Captured {
                    agent_process: capture(&agent_process::CLAUDE_IMAGES),
                    tmux_pane: None,
                }
            } else {
                Captured::default()
            }
        }
        CaptureKind::ClaudePosixBoth => {
            if cfg!(unix) {
                Captured {
                    agent_process: capture(&agent_process::CLAUDE_IMAGES),
                    tmux_pane: agent_process::tmux_pane(),
                }
            } else {
                Captured::default()
            }
        }
        CaptureKind::TmuxOnly => {
            if cfg!(unix) {
                Captured {
                    agent_process: None,
                    tmux_pane: agent_process::tmux_pane(),
                }
            } else {
                Captured::default()
            }
        }
        CaptureKind::AgyBoth => {
            if cfg!(unix) {
                Captured {
                    agent_process: capture(&agent_process::ANTIGRAVITY_IMAGES),
                    tmux_pane: agent_process::tmux_pane(),
                }
            } else if cfg!(windows) {
                Captured {
                    agent_process: capture(&agent_process::ANTIGRAVITY_IMAGES),
                    tmux_pane: None,
                }
            } else {
                Captured::default()
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum GuardKind {
    None,
    Claude,
    Background,
    Cursor,
}

fn guard_triggered(kind: GuardKind) -> bool {
    guard_vetoes(kind, endpoint::env_string)
}

fn guard_vetoes(kind: GuardKind, lookup: impl Fn(&str) -> String) -> bool {
    let is_set = |name: &str| !lookup(name).is_empty();
    match kind {
        GuardKind::None => false,
        GuardKind::Claude => {
            is_set("CLAUDE_JOB_DIR")
                || is_set("GROK_HOOK_EVENT")
                || is_set("DEVIN_PROJECT_DIR")
                || (is_set("CURSOR_VERSION") && is_set("CURSOR_PROJECT_DIR"))
                // A VS Code extension session can inherit the launching Orca pane's hook credentials.
                || lookup("CLAUDE_CODE_ENTRYPOINT") == "claude-vscode"
        }
        GuardKind::Background => is_set("CLAUDE_JOB_DIR"),
        GuardKind::Cursor => is_set("GROK_HOOK_EVENT"),
    }
}

struct RequestSpec {
    source: &'static str,
    raw_capable: bool,
    timeout: Duration,
    extras: Vec<(String, String)>,
    include_launch_token: bool,
    include_agent_process: bool,
    include_tmux_pane: bool,
    include_windows_agent_process: bool,
}

fn push_form_field(body: &mut Vec<u8>, first: &mut bool, name: &str, value: &[u8]) {
    if !*first {
        body.push(b'&');
    }
    http::append_form_field(body, name, value);
    *first = false;
}

fn build_form_body(
    ctx: &BaseContext,
    captured: &Captured,
    spec: &RequestSpec,
    payload: &[u8],
) -> Option<Vec<u8>> {
    let mut body = Vec::with_capacity(payload.len() + 256);
    let mut first = true;
    push_form_field(&mut body, &mut first, "paneKey", ctx.pane_key.as_bytes());
    push_form_field(&mut body, &mut first, "tabId", ctx.tab_id.as_bytes());
    push_form_field(&mut body, &mut first, "worktreeId", ctx.worktree_id.as_bytes());
    push_form_field(&mut body, &mut first, "env", ctx.env_name.as_bytes());
    push_form_field(&mut body, &mut first, "version", ctx.version.as_bytes());
    if spec.include_launch_token {
        push_form_field(&mut body, &mut first, "launchToken", ctx.launch_token.as_bytes());
    }
    for (name, value) in &spec.extras {
        push_form_field(&mut body, &mut first, name, value.as_bytes());
    }
    if spec.include_agent_process {
        let value = captured.agent_process.as_deref().unwrap_or("");
        push_form_field(&mut body, &mut first, "agentProcess", value.as_bytes());
    }
    if spec.include_tmux_pane {
        let value = captured.tmux_pane.as_deref().unwrap_or("");
        push_form_field(&mut body, &mut first, "tmuxPane", value.as_bytes());
    }
    push_form_field(&mut body, &mut first, "payload", payload);
    if cfg!(windows) && spec.include_windows_agent_process {
        if let Some(identity) = captured.agent_process.as_deref() {
            let mut field = Vec::new();
            http::append_form_field(&mut field, "windowsAgentProcess", identity.as_bytes());
            if body.len() + 1 + field.len() <= http::REQUEST_BYTE_LIMIT {
                body.push(b'&');
                body.extend_from_slice(&field);
            }
        }
    }
    if body.len() > http::REQUEST_BYTE_LIMIT {
        return None;
    }
    Some(body)
}

fn send_request(
    ctx: &BaseContext,
    captured: &Captured,
    spec: &RequestSpec,
    decision: Option<&str>,
    payload: &[u8],
) -> Option<http::Response> {
    let use_raw = spec.raw_capable && ctx.transport == "raw-json-v1";
    if use_raw {
        if payload.len() > http::REQUEST_BYTE_LIMIT {
            return None;
        }
        let metadata = format!(
            "{}\x1f{}\x1f{}\x1f{}\x1f{}\x1f{}",
            ctx.pane_key,
            ctx.tab_id,
            ctx.launch_token,
            ctx.worktree_id,
            ctx.env_name,
            ctx.version
        );
        let mut headers: Vec<(String, String)> = vec![
            ("Content-Type".to_string(), "application/json".to_string()),
            (
                "X-Orca-Agent-Hook-Meta-Encoding".to_string(),
                "base64".to_string(),
            ),
            (
                "X-Orca-Agent-Hook-Meta".to_string(),
                http::base64_encode(metadata.as_bytes()),
            ),
            (
                "X-Orca-Agent-Process".to_string(),
                captured.agent_process.clone().unwrap_or_default(),
            ),
        ];
        if spec.source == "claude" || spec.source == "codex" {
            headers.push((
                "X-Orca-Tmux-Pane".to_string(),
                captured.tmux_pane.clone().unwrap_or_default(),
            ));
        }
        if let Some(decision) = decision {
            headers.push(("X-Orca-Hook-Decision".to_string(), decision.to_string()));
        }
        let path = format!("/hook/{}", spec.source);
        http::post(
            &ctx.port,
            &path,
            &ctx.token,
            &headers,
            payload,
            CONNECT_TIMEOUT,
            spec.timeout,
        )
    } else {
        let body = build_form_body(ctx, captured, spec, payload)?;
        let mut headers = vec![(
            "Content-Type".to_string(),
            "application/x-www-form-urlencoded".to_string(),
        )];
        if let Some(decision) = decision {
            headers.push(("X-Orca-Hook-Decision".to_string(), decision.to_string()));
        }
        let path = format!("/hook/{}", spec.source);
        http::post(
            &ctx.port,
            &path,
            &ctx.token,
            &headers,
            &body,
            CONNECT_TIMEOUT,
            spec.timeout,
        )
    }
}

fn send_form_path(
    port: &str,
    token: &str,
    path: &str,
    fields: &[(&str, &[u8])],
    payload: &[u8],
    timeout: Duration,
) -> Option<http::Response> {
    let mut body = Vec::with_capacity(payload.len() + 256);
    let mut first = true;
    for (name, value) in fields {
        push_form_field(&mut body, &mut first, name, value);
    }
    push_form_field(&mut body, &mut first, "payload", payload);
    if body.len() > http::REQUEST_BYTE_LIMIT {
        return None;
    }
    let headers = vec![(
        "Content-Type".to_string(),
        "application/x-www-form-urlencoded".to_string(),
    )];
    http::post(
        port,
        path,
        token,
        &headers,
        &body,
        CONNECT_TIMEOUT,
        timeout,
    )
}

fn payload_has_event(payload: &[u8], event: &str) -> bool {
    let compact = format!("\"hook_event_name\":\"{event}\"");
    let spaced = format!("\"hook_event_name\": \"{event}\"");
    spool::contains_bytes(payload, compact.as_bytes())
        || spool::contains_bytes(payload, spaced.as_bytes())
}

fn trim_trailing_newlines(mut bytes: &[u8]) -> &[u8] {
    while matches!(bytes.last(), Some(b'\n' | b'\r')) {
        bytes = &bytes[..bytes.len() - 1];
    }
    bytes
}

fn trim_trailing_ascii_whitespace(mut bytes: &[u8]) -> &[u8] {
    while matches!(bytes.last(), Some(byte) if byte.is_ascii_whitespace()) {
        bytes = &bytes[..bytes.len() - 1];
    }
    bytes
}

fn decision_reply(decision: &str, body: &[u8]) -> Option<Vec<u8>> {
    if decision == CLAUDE_PRE_TOOL_USE_DECISION {
        const PREFIX: &[u8] = b"{\"hookSpecificOutput\":{\"hookEventName\":\"PreToolUse\"";
        const SUFFIX: &[u8] = b"}}";
        let trimmed = trim_trailing_newlines(body);
        if trimmed.starts_with(PREFIX) && trimmed.ends_with(SUFFIX) {
            Some(trimmed.to_vec())
        } else {
            None
        }
    } else if decision == CLAUDE_PERMISSION_REQUEST_DECISION {
        const PREFIX: &[u8] =
            b"{\"hookSpecificOutput\":{\"hookEventName\":\"PermissionRequest\",\"decision\":{\"behavior\":\"";
        const SUFFIX: &[u8] = b"}}}";
        let trimmed = trim_trailing_ascii_whitespace(body);
        if trimmed.starts_with(PREFIX) && trimmed.ends_with(SUFFIX) {
            Some(trimmed.to_vec())
        } else {
            None
        }
    } else {
        None
    }
}

fn spool_tool_events_enabled(flags: &Flags) -> bool {
    flags.spool_tool_events || endpoint::env_string("ORCA_HOOK_SPOOL_TOOL_EVENTS") == "1"
}

fn spool_event(
    ctx: &BaseContext,
    source: &str,
    captured: &Captured,
    payload: &[u8],
    event_name: Option<&str>,
    event_name_var: bool,
    spool_tool_events: bool,
) {
    let event = spool::SpoolEvent {
        source,
        endpoint_path: &ctx.endpoint.path,
        pane_key: &ctx.pane_key,
        tab_id: &ctx.tab_id,
        worktree_id: &ctx.worktree_id,
        env_name: &ctx.env_name,
        version: &ctx.version,
        launch_token: &ctx.launch_token,
        agent_process: captured.agent_process.as_deref().unwrap_or(""),
        tmux_pane: captured.tmux_pane.as_deref().unwrap_or(""),
        payload,
        event_name,
        event_name_var,
        spool_tool_events,
    };
    spool::write_spool(&event);
}

fn run_claude(flags: &Flags) -> i32 {
    let mut guard = ReplyGuard::new();
    let ctx = BaseContext::load(true);

    if cfg!(windows)
        && (ctx.port.is_empty()
            || ctx.token.is_empty()
            || ctx.pane_key.is_empty()
            || guard_triggered(GuardKind::Claude))
    {
        return 0;
    }

    let payload = read_stdin_full();
    if payload.is_empty() {
        return 0;
    }

    if !cfg!(windows) && guard_triggered(GuardKind::Claude) {
        return 0;
    }

    let async_mode =
        cfg!(windows) || flags.async_flag || !endpoint::env_string("ORCA_HOOK_ASYNC").is_empty();
    let mut decision: Option<&'static str> = None;
    let mut timeout = NORMAL_TIMEOUT;
    if payload_has_event(&payload, "PreToolUse") {
        if async_mode {
            guard.print_empty();
        } else {
            decision = Some(CLAUDE_PRE_TOOL_USE_DECISION);
            timeout = PRETOOL_TIMEOUT;
        }
    } else if payload_has_event(&payload, "PermissionRequest") {
        if async_mode {
            guard.print_empty();
        } else {
            decision = Some(CLAUDE_PERMISSION_REQUEST_DECISION);
            timeout = PERMISSION_TIMEOUT;
        }
    } else {
        guard.print_empty();
    }

    let captured = capture_for(CaptureKind::ClaudeBoth, &ctx.pane_key);
    let spool_tools = spool_tool_events_enabled(flags);
    if ctx.port.is_empty() || ctx.token.is_empty() || ctx.pane_key.is_empty() {
        spool_event(
            &ctx,
            "claude",
            &captured,
            &payload,
            None,
            false,
            spool_tools,
        );
        return 0;
    }
    let spec = RequestSpec {
        source: "claude",
        raw_capable: true,
        timeout,
        extras: Vec::new(),
        include_launch_token: true,
        include_agent_process: cfg!(unix),
        include_tmux_pane: cfg!(unix),
        include_windows_agent_process: cfg!(windows),
    };
    match send_request(&ctx, &captured, &spec, decision, &payload) {
        Some(response) => {
            if let Some(code) = decision {
                if let Some(answer) = decision_reply(code, &response.body) {
                    guard.print_bytes(&answer);
                }
            }
        }
        None => spool_event(
            &ctx,
            "claude",
            &captured,
            &payload,
            None,
            false,
            spool_tools,
        ),
    }
    0
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum ReplyKind {
    Silent,
    EmptyFirst,
    Cursor,
    Antigravity,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum StdinKind {
    Full,
    BoundedGrok,
    BoundedAntigravity,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum EventKind {
    None,
    Antigravity,
    Copilot,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum ExtraKind {
    None,
    AntigravityEvent,
    CopilotEvent,
    GrokHome,
}

struct TargetSpec {
    name: &'static str,
    source: &'static str,
    reply: ReplyKind,
    guard: GuardKind,
    restore_scrubbed: bool,
    stdin: StdinKind,
    event: EventKind,
    capture: CaptureKind,
    raw_capable: bool,
    spool: bool,
    spool_event_var: bool,
    extras: ExtraKind,
}

fn target_spec(name: &str) -> Option<TargetSpec> {
    let silent = TargetSpec {
        name: "",
        source: "",
        reply: ReplyKind::Silent,
        guard: GuardKind::None,
        restore_scrubbed: false,
        stdin: StdinKind::Full,
        event: EventKind::None,
        capture: CaptureKind::None,
        raw_capable: false,
        spool: true,
        spool_event_var: false,
        extras: ExtraKind::None,
    };
    let spec = match name {
        "openclaude" => TargetSpec {
            name: "openclaude",
            source: "claude",
            reply: ReplyKind::EmptyFirst,
            guard: GuardKind::Background,
            restore_scrubbed: true,
            capture: CaptureKind::ClaudePosixBoth,
            raw_capable: true,
            ..silent
        },
        "qoder" => TargetSpec {
            name: "qoder",
            source: "qoder",
            reply: ReplyKind::EmptyFirst,
            guard: GuardKind::Background,
            restore_scrubbed: true,
            raw_capable: true,
            ..silent
        },
        "qoder-cn" => TargetSpec {
            name: "qoder-cn",
            source: "qoder-cn",
            reply: ReplyKind::EmptyFirst,
            guard: GuardKind::Background,
            restore_scrubbed: true,
            raw_capable: true,
            ..silent
        },
        "qwen-code" => TargetSpec {
            name: "qwen-code",
            source: "qwen-code",
            reply: ReplyKind::EmptyFirst,
            guard: GuardKind::Background,
            restore_scrubbed: true,
            raw_capable: true,
            ..silent
        },
        "codebuddy" => TargetSpec {
            name: "codebuddy",
            source: "codebuddy",
            reply: ReplyKind::EmptyFirst,
            guard: GuardKind::Background,
            restore_scrubbed: true,
            raw_capable: true,
            ..silent
        },
        "codex" => TargetSpec {
            name: "codex",
            source: "codex",
            guard: GuardKind::Background,
            capture: CaptureKind::TmuxOnly,
            raw_capable: true,
            ..silent
        },
        "antigravity" => TargetSpec {
            name: "antigravity",
            source: "antigravity",
            reply: ReplyKind::Antigravity,
            stdin: StdinKind::BoundedAntigravity,
            event: EventKind::Antigravity,
            capture: CaptureKind::AgyBoth,
            spool_event_var: true,
            extras: ExtraKind::AntigravityEvent,
            ..silent
        },
        "gemini" => TargetSpec {
            name: "gemini",
            source: "gemini",
            reply: ReplyKind::EmptyFirst,
            ..silent
        },
        "cursor" => TargetSpec {
            name: "cursor",
            source: "cursor",
            reply: ReplyKind::Cursor,
            guard: GuardKind::Cursor,
            ..silent
        },
        "droid" => TargetSpec {
            name: "droid",
            source: "droid",
            ..silent
        },
        "copilot" => TargetSpec {
            name: "copilot",
            source: "copilot",
            reply: ReplyKind::EmptyFirst,
            event: EventKind::Copilot,
            extras: ExtraKind::CopilotEvent,
            ..silent
        },
        "grok" => TargetSpec {
            name: "grok",
            source: "grok",
            stdin: StdinKind::BoundedGrok,
            extras: ExtraKind::GrokHome,
            ..silent
        },
        "devin" => TargetSpec {
            name: "devin",
            source: "devin",
            ..silent
        },
        "kimi" => TargetSpec {
            name: "kimi",
            source: "kimi",
            ..silent
        },
        "muse" => TargetSpec {
            name: "muse",
            source: "muse",
            raw_capable: true,
            ..silent
        },
        "zcode" => TargetSpec {
            name: "zcode",
            source: "zcode",
            raw_capable: true,
            ..silent
        },
        "kiro" => TargetSpec {
            name: "kiro",
            source: "kiro",
            raw_capable: true,
            ..silent
        },
        "dsh" => TargetSpec {
            name: "dsh",
            source: "dsh",
            restore_scrubbed: true,
            raw_capable: true,
            ..silent
        },
        _ => return None,
    };
    Some(spec)
}

fn grok_home_value() -> String {
    let raw = endpoint::env_string("GROK_HOME");
    if raw.is_empty() {
        return String::new();
    }
    if cfg!(windows) {
        if raw.chars().count() > 4096 {
            return String::new();
        }
        let stripped: String = raw.chars().filter(|character| *character != '"').collect();
        if stripped.is_empty() {
            return String::new();
        }
        let mut value = if stripped.ends_with('\\') {
            format!("{stripped}.")
        } else {
            stripped
        };
        if value.chars().count() > 4096 {
            value.clear();
        }
        value
    } else if raw.chars().count() <= 4096 {
        raw
    } else {
        String::new()
    }
}

fn build_extras(spec: &TargetSpec, event: &str) -> Vec<(String, String)> {
    match spec.extras {
        ExtraKind::None => Vec::new(),
        ExtraKind::AntigravityEvent => vec![("hook_event_name".to_string(), event.to_string())],
        ExtraKind::CopilotEvent => vec![("hookEventName".to_string(), event.to_string())],
        ExtraKind::GrokHome => vec![("grokHome".to_string(), grok_home_value())],
    }
}

fn capture_includes_agent_process(spec: &TargetSpec) -> bool {
    spec.name == "openclaude" || spec.name == "antigravity"
}

fn capture_includes_tmux(spec: &TargetSpec) -> bool {
    spec.name == "openclaude" || spec.name == "codex" || spec.name == "antigravity"
}

fn capture_includes_windows_identity(spec: &TargetSpec) -> bool {
    spec.name == "antigravity"
}

fn run_generic(spec: &TargetSpec, flags: &Flags) -> i32 {
    let exit_code = if spec.name == "antigravity" && flags.positional.is_none() {
        ANTIGRAVITY_HANDLED_EXIT_CODE
    } else {
        0
    };
    let event = match spec.event {
        EventKind::None => String::new(),
        EventKind::Antigravity => flags
            .positional
            .clone()
            .or_else(|| {
                let value = endpoint::env_string("ORCA_ANTIGRAVITY_EVENT");
                if value.is_empty() {
                    None
                } else {
                    Some(value)
                }
            })
            .unwrap_or_default(),
        EventKind::Copilot => flags
            .positional
            .clone()
            .unwrap_or_else(|| endpoint::env_string("ORCA_COPILOT_HOOK_EVENT")),
    };

    match spec.reply {
        ReplyKind::Silent => {}
        ReplyKind::EmptyFirst => print_empty_object(),
        ReplyKind::Cursor => {
            let response = if flags.positional.as_deref() == Some("beforeSubmitPrompt") {
                "{\"continue\":true}".to_string()
            } else {
                let response = endpoint::env_string("ORCA_CURSOR_HOOK_RESPONSE");
                if response.is_empty() {
                    "{}".to_string()
                } else {
                    response
                }
            };
            print_line_bytes(response.as_bytes());
        }
        ReplyKind::Antigravity => {
            if flags.positional.is_some() {
                match event.as_str() {
                    "Stop" => print_line_bytes(b"{\"decision\":\"\"}"),
                    "PreToolUse" => {}
                    _ => print_empty_object(),
                }
            }
        }
    }

    let ctx = BaseContext::load(spec.restore_scrubbed);
    if cfg!(windows)
        && (ctx.port.is_empty()
            || ctx.token.is_empty()
            || ctx.pane_key.is_empty()
            || guard_triggered(spec.guard))
    {
        return exit_code;
    }

    let payload: Vec<u8> = match spec.stdin {
        StdinKind::Full => {
            let payload = read_stdin_full();
            if payload.is_empty() {
                return exit_code;
            }
            payload
        }
        StdinKind::BoundedGrok => {
            let Some(payload) = read_json_payload(&GROK_STDIN_LIMITS) else {
                return exit_code;
            };
            if payload.is_empty() {
                return exit_code;
            }
            payload
        }
        StdinKind::BoundedAntigravity => {
            let Some(raw) = read_json_payload(&ANTIGRAVITY_STDIN_LIMITS) else {
                return exit_code;
            };
            if raw.iter().all(u8::is_ascii_whitespace) {
                b"{}".to_vec()
            } else {
                raw
            }
        }
    };

    if !cfg!(windows) && guard_triggered(spec.guard) {
        return exit_code;
    }

    let captured = capture_for(spec.capture, &ctx.pane_key);
    let spool_tool_events = flags.spool_tool_events && spec.name == "claude";
    if ctx.port.is_empty() || ctx.token.is_empty() || ctx.pane_key.is_empty() {
        if spec.spool {
            let event_name = spec.spool_event_var.then_some(event.as_str());
            spool_event(
                &ctx,
                spec.source,
                &captured,
                &payload,
                event_name,
                spec.spool_event_var,
                spool_tool_events,
            );
        }
        return exit_code;
    }

    let request = RequestSpec {
        source: spec.source,
        raw_capable: spec.raw_capable,
        timeout: NORMAL_TIMEOUT,
        extras: build_extras(spec, &event),
        include_launch_token: true,
        include_agent_process: cfg!(unix) && capture_includes_agent_process(spec),
        include_tmux_pane: cfg!(unix) && capture_includes_tmux(spec),
        include_windows_agent_process: cfg!(windows) && capture_includes_windows_identity(spec),
    };
    let result = send_request(&ctx, &captured, &request, None, &payload);
    if result.is_none() && spec.spool {
        let event_name = spec.spool_event_var.then_some(event.as_str());
        spool_event(
            &ctx,
            spec.source,
            &captured,
            &payload,
            event_name,
            spec.spool_event_var,
            spool_tool_events,
        );
    }
    exit_code
}

struct CommandCodeCoords {
    endpoint_path: String,
    port: String,
    token: String,
    env_name: String,
    version: String,
}

#[cfg(windows)]
fn command_code_apply_map(
    map: &std::collections::HashMap<String, String>,
    coords: &mut CommandCodeCoords,
) {
    if let Some(value) = map.get("ORCA_AGENT_HOOK_PORT") {
        coords.port = value.clone();
    }
    if let Some(value) = map.get("ORCA_AGENT_HOOK_TOKEN") {
        coords.token = value.clone();
    }
    if let Some(value) = map.get("ORCA_AGENT_HOOK_ENV") {
        coords.env_name = value.clone();
    }
    if let Some(value) = map.get("ORCA_AGENT_HOOK_VERSION") {
        coords.version = value.clone();
    }
}

fn command_code_context(
    pane_key: &str,
    launch_token: &str,
    coords: &CommandCodeCoords,
) -> BaseContext {
    BaseContext {
        endpoint: EndpointState {
            path: coords.endpoint_path.clone(),
            readable: false,
            values: Default::default(),
        },
        port: coords.port.clone(),
        token: coords.token.clone(),
        env_name: coords.env_name.clone(),
        version: coords.version.clone(),
        transport: String::new(),
        pane_key: pane_key.to_string(),
        tab_id: endpoint::env_string("ORCA_TAB_ID"),
        worktree_id: endpoint::env_string("ORCA_WORKTREE_ID"),
        launch_token: launch_token.to_string(),
    }
}

fn command_code_post(ctx: &BaseContext, payload: &[u8]) -> bool {
    let captured = Captured::default();
    let spec = RequestSpec {
        source: "command-code",
        raw_capable: false,
        timeout: NORMAL_TIMEOUT,
        extras: Vec::new(),
        include_launch_token: true,
        include_agent_process: false,
        include_tmux_pane: false,
        include_windows_agent_process: false,
    };
    send_request(ctx, &captured, &spec, None, payload).is_some()
}

#[cfg(unix)]
fn command_code_spool(ctx: &BaseContext, payload: &[u8]) {
    let captured = Captured::default();
    spool_event(
        ctx,
        "command-code",
        &captured,
        payload,
        None,
        false,
        false,
    );
}

#[cfg(unix)]
fn run_command_code_posix() -> i32 {
    let pane_key = identity_value("ORCA_PANE_KEY", "ORCA_AGENT_PANE", true);
    let launch_token = identity_value("ORCA_AGENT_LAUNCH_TOKEN", "ORCA_AGENT_LAUNCH", true);
    let payload = read_stdin_full();
    if payload.is_empty() {
        return 0;
    }
    if endpoint::env_string(endpoint::DISABLED_VAR) == "1" {
        return 0;
    }
    let mut coords = CommandCodeCoords {
        endpoint_path: endpoint::env_string(endpoint::ENDPOINT_VAR),
        port: endpoint::env_string("ORCA_AGENT_HOOK_PORT"),
        token: endpoint::env_string("ORCA_AGENT_HOOK_TOKEN"),
        env_name: endpoint::env_string("ORCA_AGENT_HOOK_ENV"),
        version: endpoint::env_string("ORCA_AGENT_HOOK_VERSION"),
    };
    let initial_path = coords.endpoint_path.clone();
    endpoint::fill_from_endpoint_file(
        &initial_path,
        &mut coords.endpoint_path,
        &mut coords.port,
        &mut coords.token,
        &mut coords.env_name,
        &mut coords.version,
    );
    if coords.token.is_empty() && !coords.port.is_empty() {
        for candidate in endpoint::command_code_posix_candidates() {
            let candidate = candidate.to_string_lossy().into_owned();
            let Some(map) = endpoint::read_endpoint_file(&candidate) else {
                continue;
            };
            let file_port = map
                .get("ORCA_AGENT_HOOK_PORT")
                .cloned()
                .unwrap_or_default();
            if file_port == coords.port {
                let path_for_fill = candidate.clone();
                endpoint::fill_from_endpoint_file(
                    &path_for_fill,
                    &mut coords.endpoint_path,
                    &mut coords.port,
                    &mut coords.token,
                    &mut coords.env_name,
                    &mut coords.version,
                );
                coords.endpoint_path = candidate;
                break;
            }
        }
    }
    if coords.token.is_empty() && !pane_key.is_empty() && !coords.port.is_empty() {
        coords.endpoint_path.clear();
        if let Some(recovered) = endpoint::ancestor_agent_hook_token() {
            coords.token = recovered;
        }
    }
    let ctx = command_code_context(&pane_key, &launch_token, &coords);
    if ctx.port.is_empty() || ctx.token.is_empty() || ctx.pane_key.is_empty() {
        command_code_spool(&ctx, &payload);
        return 0;
    }
    if !command_code_post(&ctx, &payload) {
        command_code_spool(&ctx, &payload);
    }
    0
}

#[cfg(not(unix))]
fn run_command_code_posix() -> i32 {
    0
}

#[cfg(windows)]
fn run_command_code_windows() -> i32 {
    if endpoint::env_string(endpoint::DISABLED_VAR) == "1" {
        return 0;
    }
    let pane_key = identity_value("ORCA_PANE_KEY", "ORCA_AGENT_PANE", true);
    let launch_token = identity_value("ORCA_AGENT_LAUNCH_TOKEN", "ORCA_AGENT_LAUNCH", true);
    let mut coords = CommandCodeCoords {
        endpoint_path: endpoint::env_string(endpoint::ENDPOINT_VAR),
        port: endpoint::env_string("ORCA_AGENT_HOOK_PORT"),
        token: endpoint::env_string("ORCA_AGENT_HOOK_TOKEN"),
        env_name: endpoint::env_string("ORCA_AGENT_HOOK_ENV"),
        version: endpoint::env_string("ORCA_AGENT_HOOK_VERSION"),
    };
    if !coords.endpoint_path.is_empty() {
        if let Some(map) = endpoint::read_endpoint_file(&coords.endpoint_path) {
            command_code_apply_map(&map, &mut coords);
        }
    }
    if coords.token.is_empty() && !coords.port.is_empty() {
        for candidate in endpoint::command_code_windows_candidates() {
            let candidate = candidate.to_string_lossy().into_owned();
            let Some(map) = endpoint::read_endpoint_file(&candidate) else {
                continue;
            };
            let file_port = map
                .get("ORCA_AGENT_HOOK_PORT")
                .cloned()
                .unwrap_or_default();
            if file_port == coords.port {
                command_code_apply_map(&map, &mut coords);
                if !coords.token.is_empty() {
                    break;
                }
            }
        }
    }
    if coords.port.is_empty() || coords.token.is_empty() || pane_key.is_empty() {
        return 0;
    }
    let payload = read_stdin_full();
    if payload.is_empty() {
        return 0;
    }
    let ctx = command_code_context(&pane_key, &launch_token, &coords);
    let _ = command_code_post(&ctx, &payload);
    0
}

#[cfg(not(windows))]
fn run_command_code_windows() -> i32 {
    0
}

fn run_command_code() -> i32 {
    if cfg!(unix) {
        run_command_code_posix()
    } else {
        run_command_code_windows()
    }
}

fn run_jcode() -> i32 {
    let ctx = BaseContext::load(false);
    let event = endpoint::env_string("JCODE_HOOK_EVENT");
    let pre_tool = event == "pre_tool";
    let detached = endpoint::env_string("ORCA_JCODE_BG_POST") == "1";
    if cfg!(unix) {
        if pre_tool && !detached {
            let _ = read_stdin_full();
        }
        if ctx.port.is_empty() || ctx.token.is_empty() || ctx.pane_key.is_empty() {
            return 0;
        }
    } else {
        if ctx.port.is_empty() || ctx.token.is_empty() || ctx.pane_key.is_empty() {
            return 0;
        }
        if pre_tool {
            let _ = read_stdin_full();
        }
    }
    let payload = endpoint::env_string("JCODE_HOOK_PAYLOAD").into_bytes();
    if payload.is_empty() {
        return 0;
    }
    #[cfg(unix)]
    if pre_tool && !detached {
        if let Ok(exe) = env::current_exe() {
            if std::process::Command::new(exe)
                .arg("jcode")
                .env("ORCA_JCODE_BG_POST", "1")
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .is_ok()
            {
                return 0;
            }
        }
    }
    let mut extras = Vec::new();
    for (field, env_name) in [
        ("hook_event_name", "JCODE_HOOK_EVENT"),
        ("session_id", "JCODE_HOOK_SESSION_ID"),
        ("cwd", "JCODE_HOOK_CWD"),
    ] {
        let value = endpoint::env_string(env_name);
        if !value.is_empty() {
            extras.push((field.to_string(), value));
        }
    }
    let captured = Captured::default();
    let spec = RequestSpec {
        source: "jcode",
        raw_capable: cfg!(unix),
        timeout: NORMAL_TIMEOUT,
        extras,
        include_launch_token: true,
        include_agent_process: false,
        include_tmux_pane: false,
        include_windows_agent_process: false,
    };
    let _ = send_request(&ctx, &captured, &spec, None, &payload);
    0
}

fn run_statusline() -> i32 {
    let ctx = BaseContext::load(false);
    if cfg!(windows) {
        if !endpoint::env_string("CLAUDE_JOB_DIR").is_empty() {
            return 0;
        }
        if endpoint::env_string("ORCA_PANE_KEY").is_empty() {
            return 0;
        }
    }
    let payload = read_stdin_full();
    if payload.is_empty() {
        return 0;
    }
    if !cfg!(windows) && !endpoint::env_string("CLAUDE_JOB_DIR").is_empty() {
        return 0;
    }
    if !statusline::contains_bytes(&payload, b"\"rate_limits\"") {
        return 0;
    }
    if ctx.port.is_empty() || ctx.token.is_empty() || ctx.pane_key.is_empty() {
        return 0;
    }
    let pane_id = statusline::derive_pane_id(&ctx.pane_key);
    let stamp_path =
        env::temp_dir().join(format!("orca-claude-statusline-last-{pane_id}"));
    let now = statusline::statusline_now(&payload);
    if let Some(now) = now {
        let last = statusline::read_statusline_stamp(&stamp_path);
        if statusline::should_skip_post(now, last) {
            return 0;
        }
        statusline::write_statusline_stamp(&stamp_path, now);
    }
    let config_dir = endpoint::env_string("CLAUDE_CONFIG_DIR");
    let fields: Vec<(&str, &[u8])> = vec![
        ("paneKey", ctx.pane_key.as_bytes()),
        ("configDir", config_dir.as_bytes()),
        ("env", ctx.env_name.as_bytes()),
        ("version", ctx.version.as_bytes()),
    ];
    let _ = send_form_path(
        &ctx.port,
        &ctx.token,
        "/statusline/claude",
        &fields,
        &payload,
        NORMAL_TIMEOUT,
    );
    0
}

fn run_tui_state() -> i32 {
    let raw_pane_key = endpoint::env_string("ORCA_PANE_KEY");
    if raw_pane_key.is_empty() {
        return 0;
    }
    let Some(payload) = read_json_payload(&TUI_STATE_STDIN_LIMITS) else {
        return 0;
    };
    if !statusline::is_tui_idle_payload(&payload) {
        return 0;
    }
    let Some(conversation_id) = statusline::tui_conversation_id(&payload) else {
        return 0;
    };
    let ctx = BaseContext::load(false);
    if ctx.port.is_empty() || ctx.token.is_empty() || ctx.pane_key.is_empty() {
        return 0;
    }
    let captured = capture_for(CaptureKind::AgyBoth, &ctx.pane_key);
    let mut agent_pid = endpoint::env_string("ORCA_HOOK_AGENT_PID");
    if agent_pid.is_empty() {
        if let Some(pid) = captured
            .agent_process
            .as_deref()
            .and_then(agent_process::identity_pid)
        {
            agent_pid = pid.to_string();
        }
    }
    let stamp_value = statusline::tui_stamp_value(&ctx.port, &agent_pid, &conversation_id);
    let mut stamp_file: Option<std::path::PathBuf> = None;
    if ctx.endpoint.readable && !ctx.endpoint.path.is_empty() {
        if let Some(stamp_id) = statusline::sanitize_stamp_id(&raw_pane_key) {
            let path = std::path::PathBuf::from(endpoint::endpoint_dir(&ctx.endpoint.path))
                .join("hook-metadata")
                .join(format!("agy-conv-{stamp_id}"));
            if statusline::tui_stamp_matches(&path, &stamp_value) {
                return 0;
            }
            stamp_file = Some(path);
        }
    }
    let normalized = format!(
        "{{\"conversation_id\":\"{conversation_id}\",\"agent_state\":\"idle\"}}"
    )
    .into_bytes();
    let spec = RequestSpec {
        source: "antigravity",
        raw_capable: false,
        timeout: NORMAL_TIMEOUT,
        extras: vec![(
            "hook_event_name".to_string(),
            statusline::TUI_CONVERSATION_EVENT.to_string(),
        )],
        include_launch_token: true,
        include_agent_process: cfg!(unix),
        include_tmux_pane: cfg!(unix),
        include_windows_agent_process: cfg!(windows),
    };
    let response = send_request(&ctx, &captured, &spec, None, &normalized);
    if let Some(response) = response {
        if http::is_success(&response) {
            if let Some(path) = stamp_file {
                statusline::write_tui_stamp(&path, &stamp_value);
            }
        }
    }
    0
}

fn main() {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let Some(target) = arguments.first() else {
        print_empty_object();
        std::process::exit(0);
    };
    if target == "--version" {
        print_version();
        std::process::exit(0);
    }
    let flags = parse_flags(&arguments[1..]);
    let exit_code = match target.as_str() {
        "claude" => run_claude(&flags),
        "command-code" => run_command_code(),
        "jcode" => run_jcode(),
        "claude-statusline" => run_statusline(),
        "antigravity-tui-state" => run_tui_state(),
        other => match target_spec(other) {
            Some(spec) => run_generic(&spec, &flags),
            None => {
                print_empty_object();
                0
            }
        },
    };
    std::process::exit(exit_code);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn form_encoding_matches_url_search_params() {
        let mut body = Vec::new();
        http::append_form_field(&mut body, "payload", b"{\"a\": \"hello world + *\"}");
        assert_eq!(
            String::from_utf8(body).unwrap(),
            "payload=%7B%22a%22%3A+%22hello+world+%2B+*%22%7D"
        );
    }

    #[test]
    fn claude_vscode_entrypoint_vetoes_only_claude_reporting() {
        let entrypoint = |value: &'static str| {
            move |name: &str| -> String {
                if name == "CLAUDE_CODE_ENTRYPOINT" {
                    value
                } else {
                    ""
                }
                .into()
            }
        };
        assert!(guard_vetoes(
            GuardKind::Claude,
            entrypoint("claude-vscode")
        ));
        assert!(!guard_vetoes(GuardKind::Claude, entrypoint("cli")));
        for kind in [GuardKind::None, GuardKind::Background, GuardKind::Cursor] {
            assert!(!guard_vetoes(kind, entrypoint("claude-vscode")));
        }
        let job = |name: &str| if name == "CLAUDE_JOB_DIR" { "job" } else { "" }.into();
        assert!(guard_vetoes(GuardKind::Claude, job));
    }

    #[test]
    fn decision_reply_requires_matching_event_shape() {
        assert_eq!(
            decision_reply(
                CLAUDE_PRE_TOOL_USE_DECISION,
                b"{\"hookSpecificOutput\":{\"hookEventName\":\"PreToolUse\",\"permissionDecision\":\"allow\"}}\n"
            )
            .as_deref(),
            Some(b"{\"hookSpecificOutput\":{\"hookEventName\":\"PreToolUse\",\"permissionDecision\":\"allow\"}}".as_slice())
        );
        assert!(decision_reply(
            CLAUDE_PRE_TOOL_USE_DECISION,
            b"{\"hookSpecificOutput\":{\"hookEventName\":\"PermissionRequest\"}}"
        )
        .is_none());
        assert!(decision_reply(CLAUDE_PRE_TOOL_USE_DECISION, b"{}").is_none());
        assert_eq!(
            decision_reply(
                CLAUDE_PERMISSION_REQUEST_DECISION,
                b"{\"hookSpecificOutput\":{\"hookEventName\":\"PermissionRequest\",\"decision\":{\"behavior\":\"allow\"}}}\r\n  "
            )
            .as_deref(),
            Some(b"{\"hookSpecificOutput\":{\"hookEventName\":\"PermissionRequest\",\"decision\":{\"behavior\":\"allow\"}}}".as_slice())
        );
        assert!(decision_reply(
            CLAUDE_PERMISSION_REQUEST_DECISION,
            b"{\"hookSpecificOutput\":{\"hookEventName\":\"PreToolUse\",\"decision\":{\"behavior\":\"allow\"}}}"
        )
        .is_none());
    }

    #[test]
    fn flags_ignore_extra_positionals_and_accept_any_order() {
        let flags = parse_flags(&[
            "Stop".into(),
            "--async".into(),
            "extra".into(),
            "--spool-tool-events".into(),
        ]);
        assert!(flags.async_flag);
        assert!(flags.spool_tool_events);
        assert_eq!(flags.positional.as_deref(), Some("Stop"));
        let missing = parse_flags(&["--async".into(), "beforeSubmitPrompt".into()]);
        assert_eq!(missing.positional.as_deref(), Some("beforeSubmitPrompt"));
    }

    #[test]
    fn all_twenty_three_targets_have_a_route_or_handler() {
        for name in [
            "claude",
            "openclaude",
            "qoder",
            "qoder-cn",
            "qwen-code",
            "codebuddy",
            "codex",
            "antigravity",
            "gemini",
            "cursor",
            "droid",
            "command-code",
            "copilot",
            "grok",
            "devin",
            "kimi",
            "muse",
            "zcode",
            "kiro",
            "dsh",
            "jcode",
            "claude-statusline",
            "antigravity-tui-state",
        ] {
            let known = matches!(
                name,
                "claude"
                    | "command-code"
                    | "jcode"
                    | "claude-statusline"
                    | "antigravity-tui-state"
            ) || target_spec(name).is_some();
            assert!(known, "missing target {name}");
        }
        assert!(target_spec("unknown").is_none());
        let agy = target_spec("antigravity").unwrap();
        assert_eq!(agy.source, "antigravity");
        assert_eq!(agy.reply, ReplyKind::Antigravity);
        assert_eq!(agy.stdin, StdinKind::BoundedAntigravity);
        let claude_compat = target_spec("qoder").unwrap();
        assert_eq!(claude_compat.source, "qoder");
        assert_eq!(claude_compat.reply, ReplyKind::EmptyFirst);
        assert_eq!(claude_compat.guard, GuardKind::Background);
        assert!(claude_compat.restore_scrubbed);
        assert!(claude_compat.raw_capable);
        let grok = target_spec("grok").unwrap();
        assert_eq!(grok.stdin, StdinKind::BoundedGrok);
        assert_eq!(grok.extras, ExtraKind::GrokHome);
    }

    #[test]
    fn grok_home_is_empty_without_the_environment_value() {
        assert_eq!(grok_home_value(), "");
    }
}
