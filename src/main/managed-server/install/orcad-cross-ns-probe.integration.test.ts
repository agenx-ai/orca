// Runs the data-root probe in /bin/sh against real sockets: only a dead server may be replaced.
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocketServer } from 'ws'
import { removeTempDirs } from '../../../shared/testing/remove-temp-dirs.test-support'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { posixCrossNamespaceDeadProbeCommand } from './orcad-cross-ns-probe'

const host = getRemoteHostPlatform(process.platform === 'darwin' ? 'darwin-arm64' : 'linux-x64')
const runFile = promisify(execFile)
const cleanups: (() => Promise<unknown>)[] = []
let root = ''

async function probe(): Promise<string> {
  const command = posixCrossNamespaceDeadProbeCommand(host, root, join(root, 'slot'))
  const { stdout } = await runFile('/bin/sh', ['-c', command], {
    env: { PATH: process.env.PATH, HOME: root }
  })
  return stdout.trim()
}

const socketPath = () => join(root, 'rt.sock')
const hold = () => writeFileSync(join(root, 'orcad.lock'), '{}')

function publish(...endpoints: { kind: 'unix' | 'websocket'; endpoint: string }[]): void {
  writeFileSync(
    join(root, 'orca-runtime.json'),
    JSON.stringify({ runtimeId: 'rt-1', pid: 1, transports: endpoints })
  )
}

async function listen(server: Server, on: string | number): Promise<void> {
  await new Promise<void>((resolve) => server.listen(on, () => resolve()))
  const sockets = new Set<Socket>()
  server.on('connection', (socket) => sockets.add(socket.on('error', () => {})))
  cleanups.push(() => {
    sockets.forEach((socket) => socket.destroy())
    return new Promise((resolve) => server.close(resolve))
  })
}

/** An Orca server's WebSocket that answers the pairing hello with its own key. */
async function orcaWebSocket(publicKey: string): Promise<string> {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise((resolve) => server.once('listening', resolve))
  cleanups.push(() => {
    server.clients.forEach((client) => client.terminate())
    return new Promise((resolve) => server.close(resolve))
  })
  server.on('connection', (socket) =>
    socket.once('message', () =>
      socket.send(JSON.stringify({ type: 'e2ee_ready', desktopPublicKeyB64: publicKey }))
    )
  )
  const address = server.address()
  if (typeof address !== 'object' || address === null) {
    throw new Error('no port')
  }
  return `ws://127.0.0.1:${address.port}`
}

async function closedPort(): Promise<string> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  await new Promise((resolve) => server.close(resolve))
  return `ws://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orcad-ns-'))
  mkdirSync(join(root, 'slot'))
  writeFileSync(
    join(root, 'orca-e2ee-keypair.json'),
    JSON.stringify({ publicKeyB64: 'own-key', secretKeyB64: 'secret' })
  )
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup()
  }
  await removeTempDirs([root])
})

describe.skipIf(process.platform === 'win32')('whether a server still uses a data root', () => {
  it('is clean when nothing was ever started there', async () => {
    expect(await probe()).toBe('CLEAN')
  })

  it('is busy while the server answers on its socket', async () => {
    hold()
    await listen(createServer(), socketPath())
    publish({ kind: 'unix', endpoint: socketPath() })
    expect(await probe()).toBe('BUSY')
  })

  it('tells a held root with a vanished socket from one nobody holds', async () => {
    publish({ kind: 'unix', endpoint: socketPath() })
    expect(await probe()).toBe('CLEAN')
    hold()
    expect(await probe()).toBe('MISSING_SOCK')
  })

  it('reports a held root whose metadata names no server', async () => {
    hold()
    writeFileSync(join(root, 'orca-runtime.json'), '{')
    expect(await probe()).toBe('BAD_META')
  })

  it('stays busy when only the port still answers with this root’s key', async () => {
    hold()
    publish(
      { kind: 'unix', endpoint: socketPath() },
      { kind: 'websocket', endpoint: await orcaWebSocket('own-key') }
    )
    expect(await probe()).toBe('BUSY')
  })

  it('does not take another Orca server on the old port for this one', async () => {
    hold()
    publish(
      { kind: 'unix', endpoint: socketPath() },
      { kind: 'websocket', endpoint: await orcaWebSocket('other-key') }
    )
    expect(await probe()).toBe('MISSING_SOCK')
  })

  it('treats a closed port as gone', async () => {
    hold()
    publish(
      { kind: 'unix', endpoint: socketPath() },
      { kind: 'websocket', endpoint: await closedPort() }
    )
    expect(await probe()).toBe('MISSING_SOCK')
  })

  it('does not guess when the port accepts but never answers', async () => {
    hold()
    const silent = createServer()
    await listen(silent, 0)
    const address = silent.address()
    publish(
      { kind: 'unix', endpoint: socketPath() },
      {
        kind: 'websocket',
        endpoint: `ws://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
      }
    )
    expect(await probe()).toBe('UNKNOWN')
  })
})
