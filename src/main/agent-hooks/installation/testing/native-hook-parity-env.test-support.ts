import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { IncomingHttpHeaders } from 'node:http'
import { join, resolve } from 'node:path'
import { spawnProcess } from '@orca/process-host'
import { describe } from 'vitest'

import { writeEndpointFile } from '../../../../shared/agent-hook-listener/transport/endpoint-publication'

export const SECRET_TOKEN = 'hook-parity-token-7f3a91'
export const SECRET_LAUNCH = 'launch-parity-token-4c2d88'
export const PANE_KEY = 'tab-1:11111111-2222-3333-4444-555555555555'
export const WORKTREE_ID = 'wt-parity-1'
export const PROTOCOL_VERSION = '1'
export const MAIN_AGENT_PID = String(process.pid)
export const TMUX_PANE = '%3'
export const TMUX = '/tmp/tmux-0/default,123,0'
export const EXPECTED_TMUX_PANE = '%3 /tmp/tmux-0/default'
export const TUI_CONVERSATION_ID = '123E4567-E89B-12D3-A456-426614174000'

const repoRoot = resolve(import.meta.dirname, '../../../../..')
const binaryName = process.platform === 'win32' ? 'orca-agent-hook.exe' : 'orca-agent-hook'

const binaryCandidates = [
  process.env.ORCA_AGENT_HOOK_BIN?.trim(),
  join(
    repoRoot,
    'native/windows-agent-hook/.build',
    `${process.platform}-${process.arch}`,
    binaryName
  ),
  join(repoRoot, 'native/windows-agent-hook/.build', binaryName),
  join(repoRoot, 'native/windows-agent-hook/target/release', binaryName)
].filter((candidate): candidate is string => Boolean(candidate))

export const parityBinaryPath = binaryCandidates.find((candidate) => existsSync(candidate))

const skipReason =
  process.platform === 'win32'
    ? 'POSIX only'
    : parityBinaryPath === undefined
      ? 'orca-agent-hook is not built; build native/windows-agent-hook or set ORCA_AGENT_HOOK_BIN'
      : null

export function describePosix(name: string, run: () => void): void {
  describe.skipIf(skipReason !== null)(skipReason ? `${name} (skipped: ${skipReason})` : name, run)
}

export type EnvMap = Record<string, string | undefined>
export type ResponderInput = { status: number; body?: string | Buffer; contentType?: string }
export type Responder = (request: RecordedRequest) => ResponderInput

export type RecordedRequest = {
  method: string
  url: string
  headers: IncomingHttpHeaders
  rawBody: string
  parsedBody: unknown
}

export type RunResult = {
  code: number
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  timedOut: boolean
  elapsedMs: number
}

export type EndpointOptions = {
  port?: number
  token?: string
  envName?: string
  version?: string
  transport?: string
}

export type SpawnRunOptions = {
  stdin?: string | Buffer
  keepStdinOpen?: boolean
  timeoutMs?: number
}

export function cleanEnv(values: EnvMap): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      env[key] = value
    }
  }
  return env
}

export function minimalEnv(workDir: string, overrides: EnvMap = {}): Record<string, string> {
  return cleanEnv({
    PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: workDir,
    TMPDIR: workDir,
    LANG: 'C.UTF-8',
    ...overrides
  })
}

export function standardEnv(workDir: string, overrides: EnvMap = {}): Record<string, string> {
  return minimalEnv(workDir, {
    ORCA_PANE_KEY: PANE_KEY,
    ORCA_TAB_ID: 'tab-1',
    ORCA_AGENT_LAUNCH_TOKEN: SECRET_LAUNCH,
    ORCA_WORKTREE_ID: WORKTREE_ID,
    ORCA_AGENT_HOOK_ENV: 'production',
    ORCA_AGENT_HOOK_VERSION: PROTOCOL_VERSION,
    ORCA_HOOK_AGENT_PID: MAIN_AGENT_PID,
    TMUX_PANE,
    TMUX,
    ...overrides
  })
}

export function endpointFilePath(workDir: string): string {
  return join(workDir, 'endpoint', 'endpoint.env')
}

export function writeEndpoint(
  workDir: string,
  defaultPort: number,
  options: EndpointOptions = {}
): string {
  const dir = join(workDir, 'endpoint')
  const file = endpointFilePath(workDir)
  const ok = writeEndpointFile(dir, file, {
    port: options.port ?? defaultPort,
    token: options.token ?? SECRET_TOKEN,
    env: options.envName ?? 'production',
    version: options.version ?? PROTOCOL_VERSION,
    ...(options.transport ? { transport: options.transport } : {})
  })
  if (!ok) {
    throw new Error(`writeEndpointFile failed for ${file}`)
  }
  return file
}

export function buildServerEnv(
  workDir: string,
  defaultPort: number,
  transport?: string,
  overrides: EnvMap = {},
  endpoint: Omit<EndpointOptions, 'transport'> = {}
): Record<string, string> {
  const port = endpoint.port ?? defaultPort
  const token = endpoint.token ?? SECRET_TOKEN
  const envName = endpoint.envName ?? 'production'
  const version = endpoint.version ?? PROTOCOL_VERSION
  const file = writeEndpoint(workDir, defaultPort, { port, token, envName, version, transport })
  return standardEnv(workDir, {
    ORCA_AGENT_HOOK_ENDPOINT: file,
    ORCA_AGENT_HOOK_PORT: String(port),
    ORCA_AGENT_HOOK_TOKEN: token,
    ORCA_AGENT_HOOK_ENV: envName,
    ORCA_AGENT_HOOK_VERSION: version,
    ...(transport ? { ORCA_AGENT_HOOK_TRANSPORT: transport } : {}),
    ...overrides
  })
}

export function spawnAndCollect(
  program: string,
  args: readonly string[],
  options: SpawnRunOptions & {
    env: Record<string, string>
    cwd?: string
  }
): Promise<RunResult> {
  return new Promise((resolveResult) => {
    const started = Date.now()
    const child = spawnProcess({
      program,
      args,
      env: options.env,
      cwd: options.cwd,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false
    const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      child.stdin.destroy()
      resolveResult({
        code: code ?? -1,
        signal,
        stdout,
        stderr,
        timedOut,
        elapsedMs: Date.now() - started
      })
    }
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, options.timeoutMs ?? 12_000)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      stderr += error.message
      finish(-1, null)
    })
    child.on('close', (code, signal) => finish(code, signal))
    child.stdin.on('error', () => undefined)
    if (options.stdin !== undefined) {
      child.stdin.write(options.stdin)
    }
    if (!options.keepStdinOpen) {
      child.stdin.end()
    }
  })
}

export async function runLegacyScript(
  script: string,
  workDir: string,
  env: Record<string, string>,
  options: SpawnRunOptions = {}
): Promise<RunResult> {
  const scriptPath = join(workDir, 'legacy-hook.sh')
  writeFileSync(scriptPath, script, { mode: 0o755 })
  chmodSync(scriptPath, 0o755)
  return spawnAndCollect('/bin/sh', [scriptPath], { env, ...options })
}

export function spoolFilePath(workDir: string, paneKey = PANE_KEY): string {
  const id = paneKey.slice(-36).replace(/[/:]/g, '_')
  return join(workDir, 'endpoint', 'spool', `pane-${id}.jsonl`)
}

export function readSpool(workDir: string, paneKey = PANE_KEY): string | null {
  const path = spoolFilePath(workDir, paneKey)
  return existsSync(path) ? readFileSync(path, 'utf8') : null
}

export function normalizeSpool(text: string | null): string | null {
  return text === null ? null : text.replaceAll(/"receivedAt":\d+/g, '"receivedAt":<TS>')
}
