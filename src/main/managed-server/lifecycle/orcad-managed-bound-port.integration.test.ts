// Runs the port lookup's real shell commands against a temp home and a live stand-in slot process.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { removeTempDirs } from '../../../shared/testing/remove-temp-dirs.test-support'
import { createLocalOrcadHostTransport } from '../install/orcad-local-host-transport'
import {
  readManagedOrcadPublishedPort,
  resolveManagedOrcadTunnelPort
} from './orcad-managed-bound-port'

const VERSION = '1.4.321+abc123'
const PREFERRED = 6768
const environment: KnownRuntimeEnvironment = {
  id: 'env-1',
  name: 'build-box',
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: null,
  runtimeId: null,
  endpoints: [],
  preferredEndpointId: '',
  orcadDeployment: {
    sshTargetId: 'ssh-1',
    sshTargetGeneration: 1,
    localPort: 41_000,
    remotePort: PREFERRED
  }
}
const input = {
  environment,
  target: { id: 'ssh-1', label: 'build-box', host: 'build-box', port: 22, username: 'dev' },
  connection: createLocalOrcadHostTransport()
}

let home = ''
let slotDir = ''
const children: ChildProcess[] = []

function activate(version: string | null): void {
  writeFileSync(
    join(home, '.orca-remote', 'orcad-active.json'),
    JSON.stringify({
      schemaVersion: 1,
      active: version,
      previous: null,
      activatedAt: null,
      snapshot: null
    })
  )
}

function publishReadiness(port: number): void {
  writeFileSync(
    join(slotDir, '.orcad-readiness'),
    `starting up\n${JSON.stringify({
      type: 'orca_server_ready',
      runtimeId: 'rt-1',
      boundEndpoint: `ws://127.0.0.1:${port}`
    })}\n`
  )
}

function publishMetadata(pid: number | undefined, port: number): void {
  writeFileSync(
    join(home, '.orca', 'orca-runtime.json'),
    JSON.stringify({
      runtimeId: 'rt-1',
      pid,
      transports: [{ kind: 'websocket', endpoint: `ws://127.0.0.1:${port}` }]
    })
  )
}

async function run(args: string[]): Promise<number | undefined> {
  const child = spawn(process.execPath, args, { stdio: 'ignore', env: { PATH: process.env.PATH } })
  children.push(child)
  await new Promise((resolve) => child.once('spawn', resolve))
  return child.pid
}

const runSlot = () => run([join(slotDir, 'orcad.js'), '--port', '0'])

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'orcad-port-'))
  slotDir = join(home, '.orca-remote', `orcad-${VERSION}`)
  mkdirSync(slotDir, { recursive: true })
  mkdirSync(join(home, '.orca'))
  writeFileSync(join(slotDir, 'orcad.js'), 'setTimeout(() => {}, 60000)\n')
  vi.stubEnv('HOME', home)
  activate(VERSION)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  for (const child of children.splice(0)) {
    child.kill('SIGKILL')
  }
  await removeTempDirs([home])
})

describe.skipIf(process.platform === 'win32')('the port a managed server tunnel dials', () => {
  it('uses the live server’s port when it could not bind the preferred one', async () => {
    publishReadiness(7001)
    publishMetadata(await runSlot(), 7002)
    expect(await resolveManagedOrcadTunnelPort(input)).toBe(7002)
  })

  it('ignores metadata whose PID now belongs to another process', async () => {
    publishReadiness(7001)
    publishMetadata(await run(['-e', 'setTimeout(() => {}, 60000)']), 7002)
    expect(await resolveManagedOrcadTunnelPort(input)).toBe(7001)
  })

  it('ignores live metadata while another process holds the data root lock', async () => {
    publishReadiness(7001)
    publishMetadata(await runSlot(), 7002)
    writeFileSync(join(home, '.orca', 'orcad.lock'), JSON.stringify({ pid: process.pid }))
    expect(await resolveManagedOrcadTunnelPort(input)).toBe(7001)
  })

  it.each([
    ['no slot is active', () => activate(null)],
    ['the active slot published nothing', () => {}],
    [
      'the activation record is unreadable',
      () => writeFileSync(join(home, '.orca-remote', 'orcad-active.json'), '{')
    ]
  ])('falls back to the preferred port when %s', async (_label, arrange) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    arrange()
    expect(await resolveManagedOrcadTunnelPort(input)).toBe(PREFERRED)
    // An existing tunnel is never moved on a guess.
    expect(await readManagedOrcadPublishedPort(input)).toBeNull()
  })
})
