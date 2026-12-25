import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnProcess } from '@orca/process-host'

import {
  IS_WIN,
  PANE_KEY,
  parseRequestBody,
  PROTOCOL_VERSION,
  SECRET_LAUNCH,
  SECRET_TOKEN,
  TMUX,
  TMUX_PANE,
  WORKTREE_ID
} from './windows-native-hook-parity-assertions.mjs'

const DROPPED_ENV_KEYS = new Set(
  [
    'ORCA_PANE_KEY',
    'ORCA_TAB_ID',
    'ORCA_AGENT_LAUNCH_TOKEN',
    'ORCA_AGENT_LAUNCH',
    'ORCA_AGENT_PANE',
    'ORCA_WORKTREE_ID',
    'ORCA_AGENT_HOOK_ENV',
    'ORCA_AGENT_HOOK_VERSION',
    'ORCA_AGENT_HOOK_PORT',
    'ORCA_AGENT_HOOK_TOKEN',
    'ORCA_AGENT_HOOK_ENDPOINT',
    'ORCA_AGENT_HOOK_TRANSPORT',
    'ORCA_AGENT_HOOKS_DISABLED',
    'ORCA_HOOK_AGENT_PID',
    'ORCA_HOOK_ASYNC',
    'TMUX_PANE',
    'TMUX',
    'CLAUDE_JOB_DIR',
    'CLAUDE_CONFIG_DIR',
    'GROK_HOOK_EVENT',
    'GROK_HOME',
    'DEVIN_PROJECT_DIR',
    'CURSOR_VERSION',
    'CURSOR_PROJECT_DIR',
    'JCODE_HOOK_EVENT',
    'JCODE_HOOK_PAYLOAD',
    'JCODE_HOOK_SESSION_ID',
    'JCODE_HOOK_CWD',
    'APPDATA',
    'LOCALAPPDATA',
    'XDG_CONFIG_HOME',
    'HOME',
    'USERPROFILE',
    'TMPDIR',
    'TMP',
    'TEMP'
  ].map((key) => key.toLowerCase())
)

function dropEnvironmentKey(key) {
  const lower = key.toLowerCase()
  return lower.startsWith('orca_') || DROPPED_ENV_KEYS.has(lower)
}

function setEnv(env, key, value) {
  const lower = key.toLowerCase()
  for (const existing of Object.keys(env)) {
    if (existing.toLowerCase() === lower) {
      delete env[existing]
    }
  }
  if (value !== undefined) {
    env[key] = value
  }
}

export function buildEnv(workDir, overrides = {}) {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !dropEnvironmentKey(key)) {
      env[key] = value
    }
  }
  setEnv(env, 'HOME', workDir)
  setEnv(env, 'USERPROFILE', workDir)
  setEnv(env, 'TMPDIR', workDir)
  setEnv(env, 'TMP', workDir)
  setEnv(env, 'TEMP', workDir)
  setEnv(env, 'APPDATA', join(workDir, 'appdata', 'Roaming'))
  setEnv(env, 'LOCALAPPDATA', join(workDir, 'appdata', 'Local'))
  setEnv(env, 'XDG_CONFIG_HOME', join(workDir, 'xdg-config'))
  for (const [key, value] of Object.entries(overrides)) {
    setEnv(env, key, value)
  }
  return env
}

function endpointFileName() {
  return IS_WIN ? 'endpoint.cmd' : 'endpoint.env'
}

export function writeEndpointFile(dir, fields) {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, endpointFileName())
  const lines = IS_WIN
    ? [
        `set "ORCA_AGENT_HOOK_PORT=${fields.port}"`,
        `set "ORCA_AGENT_HOOK_TOKEN=${fields.token}"`,
        `set "ORCA_AGENT_HOOK_ENV=${fields.envName}"`,
        `set "ORCA_AGENT_HOOK_VERSION=${fields.version}"`,
        ...(fields.transport ? [`set "ORCA_AGENT_HOOK_TRANSPORT=${fields.transport}"`] : []),
        ''
      ]
    : [
        `ORCA_AGENT_HOOK_PORT=${fields.port}`,
        `ORCA_AGENT_HOOK_TOKEN=${fields.token}`,
        `ORCA_AGENT_HOOK_ENV=${fields.envName}`,
        `ORCA_AGENT_HOOK_VERSION=${fields.version}`,
        ...(fields.transport ? [`ORCA_AGENT_HOOK_TRANSPORT=${fields.transport}`] : []),
        ''
      ]
  writeFileSync(file, lines.join(IS_WIN ? '\r\n' : '\n'), { mode: 0o600 })
  return file
}

function obtainClosedPort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer()
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = address && typeof address === 'object' ? address.port : 0
      probe.close(() => resolvePort(port))
    })
    probe.on('error', reject)
  })
}

export function createParityHarness(binaryPath) {
  const tempRoot = mkdtempSync(join(tmpdir(), 'orca-hook-runner-'))
  let requestLog = []
  let responder = () => ({ status: 204 })
  let serverPort = 0
  let closedPort = 0
  let server

  const makeWorkDir = (label) =>
    mkdtempSync(join(tempRoot, `${label.replace(/[^A-Za-z0-9_-]/g, '-')}-`))

  const makeServerEnv = (workDir, options = {}) => {
    const endpoint = {
      port: options.port ?? serverPort,
      token: options.token ?? SECRET_TOKEN,
      envName: options.envName ?? 'production',
      version: options.version ?? PROTOCOL_VERSION
    }
    const file = writeEndpointFile(join(workDir, 'endpoint'), {
      ...endpoint,
      transport: options.transport
    })
    const env = buildEnv(workDir, {
      ORCA_PANE_KEY: PANE_KEY,
      ORCA_TAB_ID: 'tab-1',
      ORCA_AGENT_LAUNCH_TOKEN: SECRET_LAUNCH,
      ORCA_WORKTREE_ID: WORKTREE_ID,
      ORCA_AGENT_HOOK_ENV: endpoint.envName,
      ORCA_AGENT_HOOK_VERSION: endpoint.version,
      ORCA_AGENT_HOOK_ENDPOINT: file,
      ORCA_AGENT_HOOK_PORT: String(endpoint.port),
      ORCA_AGENT_HOOK_TOKEN: endpoint.token,
      ORCA_HOOK_AGENT_PID: String(process.pid),
      ...(options.transport ? { ORCA_AGENT_HOOK_TRANSPORT: options.transport } : {}),
      ...(IS_WIN ? {} : { TMUX_PANE, TMUX }),
      ...options.overrides
    })
    return { env, file, endpoint }
  }

  const runBinary = (args, env, options = {}) =>
    new Promise((resolveResult) => {
      const started = Date.now()
      const child = spawnProcess({
        program: binaryPath,
        args,
        env,
        stdio: ['pipe', 'pipe', 'pipe']
      })
      let stdout = ''
      let stderr = ''
      let timedOut = false
      let settled = false
      const finish = (code, signal) => {
        if (settled) {
          return
        }
        settled = true
        clearTimeout(timer)
        try {
          child.stdin.destroy()
        } catch {
          // Best-effort cleanup of an abandoned pipe.
        }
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
        try {
          child.kill('SIGKILL')
        } catch {
          // The close handler still settles the result.
        }
      }, options.timeoutMs ?? 10_000)
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        stdout += chunk
      })
      child.stderr.on('data', (chunk) => {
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

  const startServer = async () => {
    server = createServer((req, res) => {
      const chunks = []
      req.on('data', (chunk) => chunks.push(chunk))
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks)
        const parsedBody = parseRequestBody(req.headers, rawBody)
        const record = {
          method: req.method ?? '',
          url: req.url ?? '',
          headers: req.headers,
          rawBody: rawBody.toString('utf8'),
          parsedBody
        }
        requestLog.push(record)
        let response
        try {
          response = responder(record)
        } catch {
          response = { status: 500 }
        }
        const headers = {}
        if (response.contentType) {
          headers['content-type'] = response.contentType
        }
        res.writeHead(response.status, headers)
        res.end(response.body ?? '')
      })
    })
    await new Promise((resolveListen, reject) => {
      server.listen(0, '127.0.0.1', resolveListen)
      server.on('error', reject)
    })
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Could not bind loopback parity server')
    }
    serverPort = address.port
    closedPort = await obtainClosedPort()
  }

  const close = async () => {
    if (server) {
      await new Promise((done) => server.close(() => done()))
    }
    rmSync(tempRoot, { recursive: true, force: true })
  }

  return {
    startServer,
    close,
    resetCase: () => {
      requestLog = []
      responder = () => ({ status: 204 })
    },
    clearRequests: () => {
      requestLog = []
    },
    getRequests: () => requestLog,
    setResponder: (next) => {
      responder = next
    },
    getServerPort: () => serverPort,
    getClosedPort: () => closedPort,
    makeWorkDir,
    makeServerEnv,
    runBinary
  }
}
