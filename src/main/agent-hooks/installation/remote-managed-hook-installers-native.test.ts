import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SFTPWrapper } from 'ssh2'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  installRemoteManagedAgentHooks,
  REMOTE_MANAGED_HOOK_INSTALLER_AGENTS
} from './remote-managed-hook-installers'
import { localDiskSftp } from './remote/local-disk-sftp.test-fixture'

// These two load Orca as a plugin of the agent instead of running a hook command.
const PLUGIN_AGENTS = ['amp', 'hermes']
const COMMAND_AGENTS = REMOTE_MANAGED_HOOK_INSTALLER_AGENTS.filter(
  (agent) => !PLUGIN_AGENTS.includes(agent)
)

/** ssh2 lists entries as `{ filename }`; the disk fixture forwards plain names. */
function remoteDisk(): SFTPWrapper {
  const sftp = localDiskSftp()
  const listNames = sftp.readdir.bind(sftp)
  return Object.assign(sftp, {
    readdir: (path: string, callback: (error: unknown, entries?: unknown[]) => void) =>
      listNames(path, (error, names) =>
        callback(
          error,
          names?.map((filename) => ({ filename }))
        )
      )
  })
}

describe.skipIf(process.platform === 'win32')('remote hooks with a bundled native binary', () => {
  let remoteHome: string

  beforeEach(() => {
    remoteHome = mkdtempSync(join(tmpdir(), 'orca-remote-hooks-'))
    const binary = join(remoteHome, 'bundled-hook')
    writeFileSync(binary, 'native-hook-binary')
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', binary)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(remoteHome, { recursive: true, force: true })
  })

  it.each(COMMAND_AGENTS)('%s keeps its shell script and script command', async (agent) => {
    // Kiro takes hooks per agent definition, so it needs one of the user's.
    mkdirSync(join(remoteHome, '.kiro', 'agents'), { recursive: true })
    writeFileSync(join(remoteHome, '.kiro', 'agents', 'mine.json'), '{"name":"mine"}')

    const [status] = await installRemoteManagedAgentHooks(remoteDisk(), remoteHome, {
      agents: [agent]
    })

    expect(status).toMatchObject({ agent, state: 'installed' })
    const script = join(remoteHome, '.orca', 'agent-hooks', `${agent}-hook.sh`)
    expect(statSync(script).mode & 0o777).toBe(0o755)
    const texts = readdirSync(remoteHome, { recursive: true, encoding: 'utf8' })
      .map((file) => join(remoteHome, file))
      .filter((file) => statSync(file).isFile())
      .map((file) => readFileSync(file, 'utf8'))
    expect(texts.some((text) => text.includes(`agent-hooks/${agent}-hook.sh`))).toBe(true)
    expect(texts.join('\n')).not.toMatch(/agent-hooks\/orca-agent-hook/)
    expect(existsSync(join(remoteHome, '.orca', 'agent-hooks', 'orca-agent-hook'))).toBe(false)
  })
})
