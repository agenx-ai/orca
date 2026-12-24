//! The agent process this hook runs for, posted as `windowsAgentProcess` in the shape POSIX hooks send as `agentProcess`:
//! `{"pid":N,"platform":"win32","startTime":"<creation time, Unix ms>"}`. The host compares
//! startTime with the creation time it reads for the same PID, so a reused PID never passes.

/// Shells an agent may run its hook command through; the agent is the first other ancestor.
#[cfg(any(windows, test))]
const WRAPPERS: &[&str] = &[
    "cmd.exe",
    "bash.exe",
    "sh.exe",
    "dash.exe",
    "zsh.exe",
    "pwsh.exe",
    "powershell.exe",
];
// Git Bash adds a launcher and a forked bash above `bash -c`; a deeper chain is not a hook call.
#[cfg(any(windows, test))]
const MAX_WRAPPERS: usize = 4;

#[cfg(any(windows, test))]
pub struct ProcessInfo {
    pub ppid: u32,
    /// Image file name, e.g. `claude.exe`.
    pub name: String,
    /// Creation time in FILETIME ticks.
    pub created: u64,
    /// Read through the same handle as `created`, so both describe one process; only for runtimes.
    pub command_line: Option<String>,
}

/// What an agent's own process looks like.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub struct AgentImages {
    /// Images only the agent runs as.
    pub native: &'static [&'static str],
    /// Generic runtimes (node, bun) that count only when their command line names an entrypoint:
    /// a short-lived shim on the same runtime would exit with the hook and read as the agent's exit.
    pub runtimes: &'static [&'static str],
    /// Lowercase, backslash-separated package directories whose `cli.js` the runtime must execute.
    pub entrypoints: &'static [&'static str],
}

pub const CLAUDE_IMAGES: AgentImages = AgentImages {
    native: &["claude.exe"],
    runtimes: &["node.exe", "bun.exe"],
    entrypoints: &["\\@anthropic-ai\\claude-code"],
};

pub const ANTIGRAVITY_IMAGES: AgentImages = AgentImages {
    native: &["agy.exe"],
    runtimes: &[],
    entrypoints: &[],
};

/// Walks up from `pid` past wrapper shells to the agent's process, with its creation time. None
/// when an ancestor is gone, was created after its child (a reused PID), or isn't provably the
/// agent: an unknown process would exit on its own and read as the agent's exit, so no identity
/// is safer than a wrong one.
#[cfg(any(windows, test))]
pub fn find_agent(
    pid: u32,
    agent: &AgentImages,
    inspect: impl Fn(u32) -> Option<ProcessInfo>,
) -> Option<(u32, u64)> {
    let mut child = inspect(pid)?;
    for _ in 0..=MAX_WRAPPERS {
        let parent_pid = child.ppid;
        // 0 is the idle process and 4 the System process; neither runs agents.
        if parent_pid <= 4 {
            return None;
        }
        let parent = inspect(parent_pid)?;
        if parent.created > child.created {
            return None;
        }
        let is = |names: &[&str]| names.iter().any(|name| parent.name.eq_ignore_ascii_case(name));
        if is(WRAPPERS) {
            child = parent;
            continue;
        }
        let proven = is(agent.native)
            || (is(agent.runtimes)
                && parent
                    .command_line
                    .as_deref()
                    .and_then(executed_script)
                    .is_some_and(|script| runs_entrypoint(&script, agent.entrypoints)));
        return proven.then_some((parent_pid, parent.created));
    }
    None
}

/// The script a runtime executes: its first argument after the program, or after bun's leading
/// `run`. None when an option comes first, since `--eval`, `--print` or `-r` may run other code.
#[cfg(any(windows, test))]
pub fn executed_script(line: &str) -> Option<String> {
    let mut arguments = split_command_line(line).into_iter().skip(1).peekable();
    arguments.next_if(|argument| argument == "run");
    arguments.next().filter(|argument| !argument.starts_with('-'))
}

/// Whether `script` is `<package>\cli.js` for one of `packages`, or bun's `<package>@<version>\cli.js`.
#[cfg(any(windows, test))]
fn runs_entrypoint(script: &str, packages: &[&str]) -> bool {
    let script = script.to_ascii_lowercase().replace('/', "\\");
    let Some(directory) = script.strip_suffix("\\cli.js") else {
        return false;
    };
    packages.iter().any(|package| {
        directory.ends_with(package)
            || directory.rfind(package).is_some_and(|at| {
                let version = &directory[at + package.len()..];
                version.starts_with('@') && !version.contains('\\')
            })
    })
}

/// Windows command-line splitting for the cases a runtime's own line uses: whitespace outside
/// double quotes separates arguments and quotes are dropped.
#[cfg(any(windows, test))]
fn split_command_line(line: &str) -> Vec<String> {
    let mut arguments = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    let mut started = false;
    for character in line.chars() {
        match character {
            '"' => {
                quoted = !quoted;
                started = true;
            }
            ' ' | '\t' if !quoted => {
                if started {
                    arguments.push(std::mem::take(&mut current));
                    started = false;
                }
            }
            _ => {
                current.push(character);
                started = true;
            }
        }
    }
    if started {
        arguments.push(current);
    }
    arguments
}

/// FILETIME ticks (100 ns since 1601) as whole Unix milliseconds, the host reader's unit.
#[cfg(any(windows, test))]
pub fn unix_millis(filetime: u64) -> Option<u64> {
    const UNIX_EPOCH_TICKS: u64 = 116_444_736_000_000_000;
    filetime
        .checked_sub(UNIX_EPOCH_TICKS)
        .map(|ticks| ticks / 10_000)
}

#[cfg(any(windows, test))]
pub fn identity_json(pid: u32, filetime: u64) -> Option<String> {
    let start = unix_millis(filetime)?;
    Some(format!(
        "{{\"pid\":{pid},\"platform\":\"win32\",\"startTime\":\"{start}\"}}"
    ))
}

/// The PID inside an identity `capture` returned.
pub fn identity_pid(identity: &str) -> Option<&str> {
    let (pid, _) = identity.strip_prefix("{\"pid\":")?.split_once(',')?;
    (!pid.is_empty() && pid.bytes().all(|byte| byte.is_ascii_digit())).then_some(pid)
}

#[cfg(windows)]
pub fn capture(agent: &AgentImages) -> Option<String> {
    let query = ffi::Query::resolve()?;
    let (pid, created) = find_agent(std::process::id(), agent, |pid| {
        query.inspect(pid, agent.runtimes)
    })?;
    identity_json(pid, created)
}

#[cfg(unix)]
pub fn capture(agent: &AgentImages) -> Option<String> {
    let _ = agent;
    capture_posix()
}

#[cfg(not(any(unix, windows)))]
pub fn capture(_agent: &AgentImages) -> Option<String> {
    None
}

/// POSIX captures the hook's caller: ORCA_HOOK_AGENT_PID names the agent (or its wrapper) when
/// the caller recorded one, otherwise the hook's own parent is the starting point.
#[cfg(unix)]
fn initial_agent_pid() -> Option<u32> {
    if let Ok(pid) = crate::endpoint::env_string("ORCA_HOOK_AGENT_PID").parse::<u32>() {
        if pid > 1 {
            return Some(pid);
        }
    }
    let parent = current_ppid()?;
    (parent > 1).then_some(parent)
}

#[cfg(target_os = "linux")]
fn current_ppid() -> Option<u32> {
    linux_stat(std::process::id()).map(|stat| stat.ppid)
}

#[cfg(target_os = "macos")]
fn current_ppid() -> Option<u32> {
    let own_pid = std::process::id().to_string();
    let output = std::process::Command::new("/bin/ps")
        .args(["-p", &own_pid, "-o", "ppid="])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout).trim().parse().ok()
}

#[cfg(all(unix, not(any(target_os = "linux", target_os = "macos"))))]
fn current_ppid() -> Option<u32> {
    None
}

#[cfg(target_os = "linux")]
#[derive(Debug)]
struct LinuxStat {
    comm: String,
    ppid: u32,
    start_time: String,
}

/// `/proc/<pid>/stat`: comm sits between the first `(` and last `)` (it may hold spaces or
/// parentheses); after it field 2 is ppid and field 20 is starttime in clock ticks.
#[cfg(target_os = "linux")]
fn parse_linux_stat(stat: &str) -> Option<LinuxStat> {
    let open = stat.find('(')?;
    let close = stat.rfind(')')?;
    if close <= open {
        return None;
    }
    let comm = stat[open + 1..close].to_string();
    let rest = stat.get(close + 1..)?.trim_start();
    let fields: Vec<&str> = rest.split_whitespace().collect();
    let ppid = fields.get(1)?.parse::<u32>().ok()?;
    let start_time = fields.get(19)?.to_string();
    if start_time.is_empty() || !start_time.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    Some(LinuxStat {
        comm,
        ppid,
        start_time,
    })
}

#[cfg(target_os = "linux")]
fn linux_stat(pid: u32) -> Option<LinuxStat> {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    parse_linux_stat(&stat)
}

#[cfg(target_os = "linux")]
fn cmdline_has_hook_marker(pid: u32) -> bool {
    let Ok(bytes) = std::fs::read(format!("/proc/{pid}/cmdline")) else {
        return false;
    };
    let has = |needle: &[u8]| {
        !needle.is_empty() && bytes.windows(needle.len()).any(|window| window == needle)
    };
    has(b"ORCA_HOOK_AGENT_PID=") || has(b"orca-agent-hook")
}

#[cfg(target_os = "linux")]
fn is_wrapper_shell(comm: &str) -> bool {
    matches!(comm, "sh" | "dash" | "bash" | "zsh")
}

#[cfg(target_os = "linux")]
fn capture_posix() -> Option<String> {
    const MAX_WRAPPER_HOPS: usize = 4;
    let mut pid = initial_agent_pid()?;
    let mut stat = linux_stat(pid)?;
    for _ in 0..MAX_WRAPPER_HOPS {
        if !is_wrapper_shell(&stat.comm) || !cmdline_has_hook_marker(pid) {
            break;
        }
        let parent = stat.ppid;
        if parent <= 1 || parent == pid {
            break;
        }
        let Some(parent_stat) = linux_stat(parent) else {
            break;
        };
        pid = parent;
        stat = parent_stat;
    }
    let boot = std::fs::read_to_string("/proc/sys/kernel/random/boot_id").ok()?;
    let boot = boot.lines().next().unwrap_or("").trim();
    if boot.is_empty() {
        return None;
    }
    Some(format!(
        "{{\"pid\":{pid},\"platform\":\"linux\",\"startTime\":\"{boot}:{}\"}}",
        stat.start_time
    ))
}

#[cfg(target_os = "macos")]
fn mac_json_escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' | '\r' | '\t' => out.push(' '),
            other if other < ' ' => out.push(' '),
            other => out.push(other),
        }
    }
    out
}

#[cfg(target_os = "macos")]
fn mac_ps(args: &[&str], utc: bool) -> Option<String> {
    let mut command = std::process::Command::new("/bin/ps");
    command.args(args);
    if utc {
        command.env("TZ", "UTC0").env("LC_ALL", "C");
    }
    let output = command.output().ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

#[cfg(target_os = "macos")]
fn parse_mac_ppid_args(line: &str) -> Option<(u32, String)> {
    let trimmed = line.trim_start_matches(' ');
    let split_at = trimmed.find(|character: char| character.is_ascii_whitespace())?;
    let ppid = trimmed[..split_at].parse::<u32>().ok()?;
    let cmdline = trimmed[split_at..].trim_start().to_string();
    Some((ppid, cmdline))
}

#[cfg(target_os = "macos")]
fn capture_posix() -> Option<String> {
    const MAX_WRAPPER_HOPS: usize = 4;
    let mut pid = initial_agent_pid()?;
    for _ in 0..MAX_WRAPPER_HOPS {
        let pid_text = pid.to_string();
        let Some(text) = mac_ps(&["-p", &pid_text, "-o", "ppid=,args="], false) else {
            break;
        };
        let Some((ppid, cmdline)) = parse_mac_ppid_args(&text) else {
            break;
        };
        let argv0 = cmdline.split_ascii_whitespace().next().unwrap_or("");
        let basename = argv0.rsplit('/').next().unwrap_or("");
        let is_wrapper = matches!(basename, "sh" | "dash" | "bash" | "zsh");
        let carries_marker =
            cmdline.contains("ORCA_HOOK_AGENT_PID=") || cmdline.contains("orca-agent-hook");
        if !(is_wrapper && carries_marker && ppid > 1 && ppid != pid) {
            break;
        }
        pid = ppid;
    }
    let pid_text = pid.to_string();
    let start = mac_ps(&["-p", &pid_text, "-o", "lstart="], true)?;
    let start = start.trim();
    if start.is_empty() {
        return None;
    }
    Some(format!(
        "{{\"pid\":{pid},\"platform\":\"darwin\",\"startTime\":\"{}\"}}",
        mac_json_escape(start)
    ))
}

#[cfg(all(unix, not(any(target_os = "linux", target_os = "macos"))))]
fn capture_posix() -> Option<String> {
    None
}

/// A tmux pane's own server, socket and pane id; hooks from inside tmux name a conversation
/// its server keeps alive rather than the Orca pane. Matches `${TMUX%,*,*}` (two comma fields).
#[cfg(unix)]
pub fn parse_tmux_pane(tmux_pane: &str, tmux: &str, inherited: &str) -> Option<String> {
    let bytes = tmux_pane.as_bytes();
    if bytes.len() < 2
        || bytes[0] != b'%'
        || !bytes[1..].iter().all(|byte| byte.is_ascii_digit())
        || tmux.is_empty()
    {
        return None;
    }
    let socket = match (tmux.rfind(','), tmux.rfind(',').and_then(|last| tmux[..last].rfind(','))) {
        (Some(last), Some(previous)) if last > 0 => &tmux[..previous],
        _ => tmux,
    };
    let value = format!("{tmux_pane} {socket}");
    if value == inherited {
        None
    } else {
        Some(value)
    }
}

#[cfg(unix)]
pub fn tmux_pane() -> Option<String> {
    parse_tmux_pane(
        &crate::endpoint::env_string("TMUX_PANE"),
        &crate::endpoint::env_string("TMUX"),
        &crate::endpoint::env_string("ORCA_INHERITED_TMUX"),
    )
}

#[cfg(not(unix))]
pub fn tmux_pane() -> Option<String> {
    None
}

/// Reads only this hook's ancestors, one query-only handle each, never a whole-host process list
/// or another process's memory.
#[cfg(windows)]
mod ffi {
    use super::ProcessInfo;
    use std::ffi::c_void;

    type Handle = *mut c_void;
    type NtQueryInformationProcess = unsafe extern "system" fn(
        process: Handle,
        class: u32,
        information: *mut c_void,
        length: u32,
        returned: *mut u32,
    ) -> i32;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const PROCESS_BASIC_INFORMATION_CLASS: u32 = 0;
    // Windows 8.1+: the kernel copies the command line out; no read of the target's memory.
    const PROCESS_COMMAND_LINE_INFORMATION_CLASS: u32 = 60;
    const NAME_CAPACITY: usize = 1024;
    // A command line is at most 32767 UTF-16 units, after a 16-byte UNICODE_STRING header.
    const COMMAND_LINE_CAPACITY: usize = 32_768 * 2 + 16;

    #[repr(C)]
    struct ProcessBasicInformation {
        exit_status: i32,
        peb_base_address: *mut c_void,
        affinity_mask: usize,
        base_priority: i32,
        unique_process_id: usize,
        inherited_from_unique_process_id: usize,
    }

    #[repr(C)]
    struct UnicodeString {
        length: u16,
        maximum_length: u16,
        buffer: *const u16,
    }

    #[repr(C)]
    #[derive(Default)]
    struct FileTime {
        low: u32,
        high: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, process_id: u32) -> Handle;
        fn GetProcessTimes(
            process: Handle,
            creation: *mut FileTime,
            exit: *mut FileTime,
            kernel: *mut FileTime,
            user: *mut FileTime,
        ) -> i32;
        fn QueryFullProcessImageNameW(
            process: Handle,
            flags: u32,
            name: *mut u16,
            size: *mut u32,
        ) -> i32;
        fn CloseHandle(handle: Handle) -> i32;
        fn GetModuleHandleW(name: *const u16) -> Handle;
        fn GetProcAddress(module: Handle, name: *const u8) -> *mut c_void;
    }

    /// Process queries through ntdll's NtQueryInformationProcess, resolved at run time as its
    /// documentation advises: a static import that failed to bind would stop the loader before
    /// the hook could answer its agent, even outside Orca.
    pub struct Query(NtQueryInformationProcess);

    impl Query {
        pub fn resolve() -> Option<Self> {
            let ntdll: Vec<u16> = "ntdll.dll\0".encode_utf16().collect();
            // SAFETY: both arguments are NUL-terminated; ntdll stays loaded for the process's life.
            unsafe {
                let module = GetModuleHandleW(ntdll.as_ptr());
                if module.is_null() {
                    return None;
                }
                let address = GetProcAddress(module, c"NtQueryInformationProcess".as_ptr().cast());
                (!address.is_null()).then(|| {
                    Query(std::mem::transmute::<*mut c_void, NtQueryInformationProcess>(address))
                })
            }
        }

        /// One handle for everything read about `pid`: it pins the process object, so the PID
        /// can't pass to another process between the reads.
        pub fn inspect(&self, pid: u32, runtimes: &[&str]) -> Option<ProcessInfo> {
            self.with_process(pid, |process| unsafe {
                let mut info = self.read(process)?;
                if runtimes.iter().any(|name| info.name.eq_ignore_ascii_case(name)) {
                    info.command_line = self.read_command_line(process);
                }
                Some(info)
            })
        }

        fn with_process<T>(&self, pid: u32, read: impl FnOnce(Handle) -> Option<T>) -> Option<T> {
            // SAFETY: the handle is checked, used only inside `read`, and closed exactly once.
            unsafe {
                let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                if process.is_null() {
                    return None;
                }
                let value = read(process);
                CloseHandle(process);
                value
            }
        }

        unsafe fn read(&self, process: Handle) -> Option<ProcessInfo> {
            let mut basic: ProcessBasicInformation = std::mem::zeroed();
            let status = (self.0)(
                process,
                PROCESS_BASIC_INFORMATION_CLASS,
                (&mut basic as *mut ProcessBasicInformation).cast(),
                std::mem::size_of::<ProcessBasicInformation>() as u32,
                std::ptr::null_mut(),
            );
            if status < 0 {
                return None;
            }
            let (mut creation, mut exit, mut kernel, mut user) = (
                FileTime::default(),
                FileTime::default(),
                FileTime::default(),
                FileTime::default(),
            );
            if GetProcessTimes(process, &mut creation, &mut exit, &mut kernel, &mut user) == 0 {
                return None;
            }
            let mut name = [0u16; NAME_CAPACITY];
            let mut length = NAME_CAPACITY as u32;
            if QueryFullProcessImageNameW(process, 0, name.as_mut_ptr(), &mut length) == 0 {
                return None;
            }
            let path = String::from_utf16_lossy(&name[..length as usize]);
            Some(ProcessInfo {
                ppid: u32::try_from(basic.inherited_from_unique_process_id).ok()?,
                name: path.rsplit(['\\', '/']).next().unwrap_or_default().to_string(),
                created: (u64::from(creation.high) << 32) | u64::from(creation.low),
                command_line: None,
            })
        }

        unsafe fn read_command_line(&self, process: Handle) -> Option<String> {
            // u64 storage keeps the UNICODE_STRING header aligned.
            let mut buffer = vec![0u64; COMMAND_LINE_CAPACITY / 8];
            let status = (self.0)(
                process,
                PROCESS_COMMAND_LINE_INFORMATION_CLASS,
                buffer.as_mut_ptr().cast(),
                (buffer.len() * 8) as u32,
                std::ptr::null_mut(),
            );
            if status < 0 {
                return None;
            }
            let header = &*(buffer.as_ptr() as *const UnicodeString);
            let start = buffer.as_ptr() as usize;
            let text = header.buffer as usize;
            let units = usize::from(header.length) / 2;
            // The kernel points the text into this buffer; refuse anything else.
            if header.buffer.is_null()
                || text < start + std::mem::size_of::<UnicodeString>()
                || text + units * 2 > start + buffer.len() * 8
            {
                return None;
            }
            Some(String::from_utf16_lossy(std::slice::from_raw_parts(
                header.buffer,
                units,
            )))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{find_agent, identity_json, identity_pid, AgentImages, ProcessInfo};
    #[cfg(target_os = "linux")]
    use super::parse_linux_stat;
    #[cfg(unix)]
    use super::parse_tmux_pane;
    use std::collections::HashMap;

    const CLAUDE: AgentImages = AgentImages {
        native: &["claude.exe"],
        runtimes: &["node.exe"],
        entrypoints: &["\\@anthropic-ai\\claude-code"],
    };

    type Table = HashMap<u32, (u32, String, u64, String)>;

    fn table(rows: &[(u32, u32, &str, u64, &str)]) -> Table {
        rows.iter()
            .map(|&(pid, ppid, name, created, line)| {
                (pid, (ppid, name.to_string(), created, line.to_string()))
            })
            .collect()
    }

    fn walk(rows: &Table) -> Option<(u32, u64)> {
        find_agent(600, &CLAUDE, |pid| {
            rows.get(&pid).map(|(ppid, name, created, line)| ProcessInfo {
                ppid: *ppid,
                name: name.clone(),
                created: *created,
                command_line: Some(line.clone()),
            })
        })
    }

    #[test]
    fn skips_wrapper_shells_to_the_agent_and_refuses_anything_unproven() {
        // claude.exe -> bash.exe (Git Bash launcher) -> bash.exe (fork) -> CMD.EXE -> hook
        let mut rows = table(&[
            (100, 50, "explorer.exe", 1000, ""),
            (200, 100, "claude.exe", 2000, ""),
            (300, 200, "bash.exe", 3000, ""),
            (400, 300, "bash.exe", 4000, ""),
            (500, 400, "CMD.EXE", 5000, ""),
            (600, 500, "orca-agent-hook.exe", 6000, ""),
        ]);
        assert_eq!(walk(&rows), Some((200, 2000)));
        // A shell this hook doesn't know would exit with it and read as the agent's exit.
        rows.insert(500, (400, "nu.exe".into(), 5000, String::new()));
        assert_eq!(walk(&rows), None);
        rows.insert(500, (400, "cmd.exe".into(), 5000, String::new()));
        // Node counts only while it executes Claude's own cli.js, not a shim that merely names it.
        let npm = r#""C:\Program Files\nodejs\node.exe" C:/Users/u/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/cli.js --resume"#;
        rows.insert(400, (300, "node.exe".into(), 4000, npm.into()));
        assert_eq!(walk(&rows), Some((400, 4000)));
        let shim = r#"node.exe C:\tools\hook-shim.js "C:\npm\node_modules\@anthropic-ai\claude-code\cli.js""#;
        rows.insert(400, (300, "node.exe".into(), 4000, shim.into()));
        assert_eq!(walk(&rows), None);
        let preloaded = r#"node.exe -r C:\npm\node_modules\@anthropic-ai\claude-code\cli.js C:\tools\shim.js"#;
        rows.insert(400, (300, "node.exe".into(), 4000, preloaded.into()));
        assert_eq!(walk(&rows), None);
        let evaluated = r#"node.exe "--eval=require('C:/tools/shim.js')" C:\npm\node_modules\@anthropic-ai\claude-code\cli.js"#;
        rows.insert(400, (300, "node.exe".into(), 4000, evaluated.into()));
        assert_eq!(walk(&rows), None);
        rows.insert(400, (300, "bash.exe".into(), 4000, String::new()));
        // A parent created after its child holds a PID its real parent left behind.
        rows.insert(200, (100, "claude.exe".into(), 99_999, String::new()));
        assert_eq!(walk(&rows), None);
    }

    #[test]
    fn encodes_the_identity_as_unix_milliseconds() {
        // 2024-01-01T00:00:00.123Z plus 4567 sub-millisecond ticks.
        let filetime = 116_444_736_000_000_000 + 1_704_067_200_123 * 10_000 + 4_567;
        assert_eq!(
            identity_json(4242, filetime).as_deref(),
            Some("{\"pid\":4242,\"platform\":\"win32\",\"startTime\":\"1704067200123\"}")
        );
    }

    #[test]
    fn reads_the_pid_back_from_an_identity() {
        let windows = identity_json(4242, 116_444_736_000_000_000).unwrap();
        assert_eq!(identity_pid(&windows), Some("4242"));
        assert_eq!(
            identity_pid("{\"pid\":77,\"platform\":\"linux\",\"startTime\":\"0a1b-2c:987\"}"),
            Some("77")
        );
        assert_eq!(identity_pid("{\"pid\":,\"platform\":\"linux\"}"), None);
        assert_eq!(identity_pid("4242:987"), None);
        assert_eq!(identity_pid(""), None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn parses_linux_proc_stat_with_parentheses_and_spaces_in_comm() {
        // Fields after comm: state(0), ppid(1), ... starttime(19).
        let mut fields = vec!["S", "4242"];
        fields.extend(vec!["0"; 17]);
        fields.push("987654321");
        fields.push("extra");
        let stat = format!("1234 (my (odd) comm) {}", fields.join(" "));
        let parsed = parse_linux_stat(&stat).unwrap();
        assert_eq!(parsed.comm, "my (odd) comm");
        assert_eq!(parsed.ppid, 4242);
        assert_eq!(parsed.start_time, "987654321");
        assert!(parse_linux_stat("1234 (sh) S notanumber 0").is_none());
        assert!(parse_linux_stat("broken").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn parses_tmux_pane_strips_two_fields_and_honors_inherited_value() {
        assert_eq!(
            parse_tmux_pane("%12", "/tmp/tmux-1000/default,123,0", "").as_deref(),
            Some("%12 /tmp/tmux-1000/default")
        );
        assert_eq!(
            parse_tmux_pane("%7", "a,b,c,d", "").as_deref(),
            Some("%7 a,b")
        );
        assert_eq!(parse_tmux_pane("%7", "only,one", "").as_deref(), Some("%7 only,one"));
        assert_eq!(parse_tmux_pane("%7", "a,b,c", "%7 a"), None);
        assert_eq!(parse_tmux_pane("%7", "", ""), None);
        assert_eq!(parse_tmux_pane("%", "a,b,c", ""), None);
        assert_eq!(parse_tmux_pane("%x12", "a,b,c", ""), None);
        assert_eq!(parse_tmux_pane("12", "a,b,c", ""), None);
    }
}
