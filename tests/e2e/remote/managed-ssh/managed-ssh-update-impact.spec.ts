import { expect, type ElectronApplication, type Page } from '@stablyai/playwright-test'
import type { PublicKnownRuntimeEnvironment } from '../../../../src/shared/remote-runtime/host-catalog/runtime-environments'
import type {
  OrcadManagedDeferral,
  OrcadManagedEndTerminalsAndUpdateResult,
  OrcadManagedRuntimeStatus
} from '../../../../src/shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import type { OrcadUpdateBlockingTerminals } from '../../../../src/shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import { RUNTIME_PROTOCOL_VERSION } from '../../../../src/shared/remote-runtime/protocol/protocol-version'
import type { RuntimeRpcResponse } from '../../../../src/shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { RuntimeStatus } from '../../../../src/shared/remote-runtime/session-graph/runtime-session-contracts'
import type {
  SshConnectionState,
  SshManagedServerUpdateNote,
  SshTarget
} from '../../../../src/shared/remote-runtime/ssh/ssh-types'
import { test } from '../../desktop/electron-fixtures/orca-app'

test.use({
  seedTestRepo: false,
  orcaAppExtraEnv: { ORCA_TELEMETRY_DISABLED: '1' },
  orcaAppExtraArgs: ['--disable-background-networking']
})

const host = {
  id: 'managed-update-host',
  name: 'Managed update fixture',
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: null,
  runtimeId: 'managed-update-runtime',
  endpoints: [
    { id: 'host-ws', kind: 'websocket', label: 'WebSocket', endpoint: 'ws://127.0.0.1:1' }
  ],
  preferredEndpointId: 'host-ws',
  connectionDependency: 'ssh-tunnel',
  orcadDeployment: {
    sshTargetId: 'fixture-ssh',
    sshTargetGeneration: 1,
    localPort: 1,
    remotePort: 6768
  }
} satisfies PublicKnownRuntimeEnvironment
const selector = { selector: host.id }
const incumbentVersion = '1.4.309'
const candidateVersion = '1.4.310'
const keptTerminal = {
  handle: 'kept-shell',
  ptyId: 'daemon-shell',
  cwd: '/project',
  foregroundProcess: 'bash',
  fate: 'kept',
  runsIn: 'daemon',
  daemonProtocol: 1
} as const
const endingTerminal = {
  handle: 'ending-shell',
  ptyId: 'server-shell',
  cwd: '/project',
  foregroundProcess: 'python',
  fate: 'ends',
  runsIn: 'in-process',
  daemonProtocol: null
} as const

const unknownTerminal = {
  handle: 'unknown-shell',
  ptyId: 'unknown-pty',
  cwd: '/project/tools',
  foregroundProcess: 'node',
  fate: 'unknown',
  runsIn: null,
  daemonProtocol: null
} as const

async function installHostBoundary(
  electronApp: ElectronApplication,
  code: string,
  chatSessions: number | null,
  terminals: OrcadUpdateBlockingTerminals['terminals'],
  { unlisted = 0, listError = '', holdConfirmation = false } = {}
) {
  const deferral: OrcadManagedDeferral = {
    outcome: 'deferred',
    code,
    reason: 'Host work blocks the update',
    incumbentVersion,
    candidateVersion
  }
  const uncounted = code === 'orcad_update_terminal_census_unavailable'
  const liveSessions = uncounted ? null : terminals.length + unlisted
  const status: OrcadManagedRuntimeStatus = {
    environmentId: host.id,
    sshTargetId: host.orcadDeployment.sshTargetId,
    activeVersion: incumbentVersion,
    previousVersion: null,
    activatedAt: null,
    rollbackAvailable: false,
    recovery: null,
    migration: null,
    availableUpdate: candidateVersion,
    deferredUpdate: null,
    terminals: {
      chatSessions,
      liveSessions,
      inProcessSessions: uncounted
        ? null
        : terminals.filter((terminal) => terminal.runsIn === 'in-process').length,
      startedSinceActivation: liveSessions,
      daemonProtocolVersion: terminals.some((terminal) => terminal.fate === 'kept') ? 1 : null
    }
  }
  const blocking: OrcadUpdateBlockingTerminals = {
    terminals,
    chatSessions,
    unlisted,
    idleProvable: !uncounted,
    uncounted
  }
  const probe: RuntimeRpcResponse<RuntimeStatus> = {
    id: 'fixture-status',
    _meta: { runtimeId: host.runtimeId },
    ok: true,
    result: {
      runtimeId: host.runtimeId,
      rendererGraphEpoch: 1,
      graphStatus: 'ready',
      authoritativeWindowId: null,
      liveTabCount: 0,
      liveLeafCount: 0,
      appVersion: incumbentVersion,
      runtimeProtocolVersion: RUNTIME_PROTOCOL_VERSION,
      minCompatibleRuntimeClientVersion: RUNTIME_PROTOCOL_VERSION
    }
  }
  // The synthetic host exists only in these IPC replies, never in the SSH or runtime registry.
  return electronApp.evaluateHandle(
    (
      { ipcMain, BrowserWindow },
      { host, status, probe, blocking, deferral, listError, holdConfirmation }
    ) => {
      const actions: { action: string; args: unknown }[] = []
      const defer = () => {
        status.deferredUpdate = { ...deferral, deferredAt: '2026-01-01T00:00:00Z' }
        return deferral
      }
      let releaseConfirmation = () => {}
      const confirmationGate = new Promise<void>((resolve) => {
        releaseConfirmation = resolve
      })
      const handle = (channel: string, reply: (args: unknown) => unknown): void => {
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, (_event, args: unknown) => reply(args))
      }
      handle('runtimeEnvironments:list', () => [host])
      handle('runtimeEnvironments:getStatus', () => probe)
      handle('runtimeEnvironments:getStatusSnapshots', () => [])
      const targetId = host.orcadDeployment.sshTargetId
      const target: SshTarget = {
        id: targetId,
        generation: host.orcadDeployment.sshTargetGeneration,
        label: host.name,
        host: '127.0.0.1',
        port: 1,
        username: 'fixture',
        reconnectOnLaunch: false
      }
      handle('ssh:listTargets', () => [target])
      handle('runtimeEnvironments:listPendingOrcadMigrations', () => [])
      handle('runtimeEnvironments:getOrcadStatus', () => status)
      handle('runtimeEnvironments:listOrcadUpdateBlockingTerminals', () => {
        if (listError) {
          throw new Error(listError)
        }
        return blocking
      })
      handle('runtimeEnvironments:updateOrcad', (args) => {
        actions.push({ action: 'update', args })
        return defer()
      })
      handle('runtimeEnvironments:setOrcadUpdateWhenIdle', (args) => {
        actions.push({ action: 'wait', args })
        if (typeof args === 'object' && args !== null && 'armed' in args && args.armed === true) {
          status.updateWhenIdle = true
          delete status.updateWhenIdleFailure
        } else {
          delete status.updateWhenIdle
        }
      })
      handle('runtimeEnvironments:endTerminalsAndUpdateOrcad', async (args) => {
        actions.push({ action: 'confirm', args })
        if (holdConfirmation) {
          await confirmationGate
        }
        status.activeVersion = deferral.candidateVersion
        status.availableUpdate = null
        status.deferredUpdate = null
        delete status.updateWhenIdle
        return {
          outcome: 'attempted',
          update: { outcome: 'updated', environment: host, activeVersion: status.activeVersion },
          closed: blocking.terminals.filter((terminal) => terminal.fate === 'ends').length,
          stillRunning: 0,
          unconfirmed: 0,
          notClosed: 0
        } satisfies OrcadManagedEndTerminalsAndUpdateResult
      })
      return {
        actions,
        releaseConfirmation,
        publishStatus({
          patch,
          update
        }: {
          patch?: Partial<OrcadManagedRuntimeStatus>
          update?: SshManagedServerUpdateNote
        }) {
          if (update?.state === 'deferred') {
            defer()
          }
          Object.assign(status, patch)
          const state: SshConnectionState = {
            targetId,
            status: 'connected',
            error: null,
            reconnectAttempt: 0,
            managedServer: { kind: 'managed', environmentId: host.id, update }
          }
          for (const window of BrowserWindow.getAllWindows()) {
            window.webContents.send('ssh:state-changed', { targetId, state })
          }
        }
      }
    },
    { host, status, probe, blocking, deferral, listError, holdConfirmation }
  )
}

async function openManagedServerSettings(page: Page) {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.evaluate(async () => {
    await window
      .__store!.getState()
      .updateSettings({ experimentalAppRail: false, uiLanguage: 'en' })
  })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Remote Orca Servers', exact: true }).click()
  const row = page.locator(`[data-settings-section="${host.id}"]`)
  await expect(row.getByText(host.name, { exact: true })).toBeVisible()
  const menu = row.getByRole('button', { name: `More actions for ${host.name}`, exact: true })
  const choose = async (name: string) => {
    await menu.click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  return { row, review: page.getByRole('dialog', { name: 'Review update impact' }), choose }
}

const update = { action: 'update', args: selector }
const wait = { action: 'wait', args: { ...selector, armed: true } }

test('reviews running chats and terminal impact before granting interruption', async ({
  electronApp,
  orcaPage
}) => {
  const boundary = await installHostBoundary(
    electronApp,
    'orcad_update_ends_in_process_terminals',
    2,
    [keptTerminal, endingTerminal, unknownTerminal],
    { unlisted: 1, holdConfirmation: true }
  )
  const actions = await boundary.getProperty('actions')
  const { row, review, choose } = await openManagedServerSettings(orcaPage)
  const updateNow = row.getByRole('button', { name: 'Update now', exact: true })
  await expect(updateNow).toBeHidden()
  await choose('Update Orca on this host')
  await expect(review).toHaveAccessibleDescription(
    /(?:chats?\b.*\b2\b|\b2\b.*\bchats?).*interrupt/i
  )
  await expect(review.getByRole('listitem').filter({ hasText: 'bash' })).toContainText(
    'Kept through the update'
  )
  await expect(
    review.getByRole('listitem').filter({ hasText: 'python' }).getByText('Ends', { exact: true })
  ).toBeVisible()
  const unknown = review.getByRole('listitem').filter({ hasText: 'node' })
  await expect(unknown.getByText('/project/tools', { exact: true })).toBeVisible()
  await expect(unknown.getByText('May end', { exact: true })).toBeVisible()
  await expect(review.getByText(/can[’']t list 1 more running terminals/)).toBeVisible()
  await review.getByRole('button', { name: 'Not now', exact: true }).click()
  await expect(review).toBeHidden()
  expect(await actions.jsonValue()).toEqual([update])

  await updateNow.click()
  await review.getByRole('button', { name: 'Update when idle', exact: true }).click()
  await expect(review).toBeHidden()
  await expect(
    row.getByText(/waiting for the host to become idle|updates once the host is idle/i)
  ).toBeVisible()
  expect(await actions.jsonValue()).toEqual([update, update, wait])

  await updateNow.click()
  const confirm = review.getByRole('button', { name: 'End these terminals and update now' })
  await confirm.dblclick()
  await expect(confirm).toBeDisabled()
  await boundary.evaluate((fixture) => fixture.releaseConfirmation())
  await expect(review).toBeHidden()
  expect(await actions.jsonValue()).toEqual([
    update,
    update,
    wait,
    update,
    {
      action: 'confirm',
      args: {
        ...selector,
        handles: ['ending-shell'],
        pastLiveTerminals: { incumbentVersion, interruptChats: true }
      }
    }
  ])
})

test('warns about uncounted chats even when there are no terminals', async ({
  electronApp,
  orcaPage
}) => {
  const boundary = await installHostBoundary(electronApp, 'orcad_update_chats_uncounted', null, [])
  const actions = await boundary.getProperty('actions')
  const { row, review, choose } = await openManagedServerSettings(orcaPage)
  const waiting = row.getByText(/waiting:.*can[’']t confirm whether chats are running/i)
  await choose('Update Orca on this host')
  await expect(review).toHaveAccessibleDescription(
    /can[’']t tell whether chats are running.*may interrupt/i
  )
  await expect(review.getByRole('button', { name: /end .*terminals/i })).toBeHidden()
  await review.getByRole('button', { name: 'Update when idle' }).click()
  await expect(review).toBeHidden()
  await expect(waiting).toBeVisible()
  await choose('Cancel automatic update')
  await expect(waiting).toBeHidden()
  expect(await actions.jsonValue()).toEqual([
    update,
    wait,
    { action: 'wait', args: { ...selector, armed: false } }
  ])

  const updateNow = row.getByRole('button', { name: 'Update now', exact: true })
  await choose('Details')
  await updateNow.click()
  await review.getByRole('button', { name: 'Update when idle' }).click()
  await expect(waiting).toBeVisible()
  const failure = 'Candidate preflight was refused'
  await boundary.evaluate(
    (fixture, failure) =>
      fixture.publishStatus({
        patch: { updateWhenIdle: undefined, updateWhenIdleFailure: failure },
        update: { state: 'failed', detail: failure }
      }),
    failure
  )
  await expect(
    row.getByText(`The automatic update failed: ${failure}`, { exact: true })
  ).toBeVisible()
  await expect(waiting).toBeHidden()

  await updateNow.click()
  await review.getByRole('button', { name: 'Update now', exact: true }).click()
  await expect(review).toBeHidden()
  expect(await actions.jsonValue()).toEqual([
    update,
    wait,
    { action: 'wait', args: { ...selector, armed: false } },
    update,
    wait,
    update,
    {
      action: 'confirm',
      args: {
        ...selector,
        handles: [],
        pastLiveTerminals: { incumbentVersion, interruptChats: true }
      }
    }
  ])
})

test('does not authorize chat interruption when the review has no chat warning', async ({
  electronApp,
  orcaPage
}) => {
  const boundary = await installHostBoundary(electronApp, 'orcad_update_terminals_running', 0, [
    keptTerminal
  ])
  const actions = await boundary.getProperty('actions')
  const { review, choose } = await openManagedServerSettings(orcaPage)
  await choose('Update Orca on this host')
  await expect(review.getByRole('listitem').filter({ hasText: 'bash' })).toContainText(
    'Kept through the update'
  )
  await expect(review).not.toHaveAccessibleDescription(/chat|interrupt/i)
  await review.getByRole('button', { name: 'Update now', exact: true }).click()
  await expect(review).toBeHidden()
  expect(await actions.jsonValue()).toEqual([
    update,
    {
      action: 'confirm',
      args: { ...selector, handles: [], pastLiveTerminals: { incumbentVersion } }
    }
  ])
})

const listError = 'Terminal inventory did not answer'

test('warns about known running chats when listing fails and confirms without closing terminals', async ({
  electronApp,
  orcaPage
}) => {
  const boundary = await installHostBoundary(
    electronApp,
    'orcad_update_chats_running',
    2,
    [keptTerminal],
    { listError }
  )
  const actions = await boundary.getProperty('actions')
  const { review, choose } = await openManagedServerSettings(orcaPage)
  await choose('Update Orca on this host')
  await expect(
    review.getByText(/couldn[’']t list.*Terminal inventory did not answer/i)
  ).toBeVisible()
  await expect(review).toHaveAccessibleDescription(/chats are running.*will interrupt/i)
  await expect(review.getByRole('listitem')).toHaveCount(0)
  await review.getByRole('button', { name: 'Update now', exact: true }).click()
  await expect(review).toBeHidden()
  expect(await actions.jsonValue()).toEqual([
    update,
    {
      action: 'confirm',
      args: {
        ...selector,
        handles: [],
        pastLiveTerminals: { incumbentVersion, interruptChats: true }
      }
    }
  ])
})

test('offers no confirmation when the uncounted terminal inventory also fails', async ({
  electronApp,
  orcaPage
}) => {
  const boundary = await installHostBoundary(
    electronApp,
    'orcad_update_terminal_census_unavailable',
    2,
    [],
    { listError }
  )
  const actions = await boundary.getProperty('actions')
  const { review, choose } = await openManagedServerSettings(orcaPage)
  await choose('Update Orca on this host')
  await expect(
    review.getByText(/couldn[’']t list.*Terminal inventory did not answer/i)
  ).toBeVisible()
  await expect(review).toHaveAccessibleDescription(
    /couldn[’']t count the terminals.*can[’']t promise/i
  )
  await expect(review.getByRole('button', { name: /update now/i })).toBeHidden()
  await expect(review.getByRole('button', { name: 'Update when idle' })).toBeDisabled()
  await review.getByRole('button', { name: 'Not now', exact: true }).click()
  await expect(review).toBeHidden()
  expect(await actions.jsonValue()).toEqual([update])
})

test('offers review after a connect deferral broadcast and dismisses it when the host version changes', async ({
  electronApp,
  orcaPage
}) => {
  const code = 'orcad_update_chats_running'
  const boundary = await installHostBoundary(electronApp, code, 2, [keptTerminal])
  const actions = await boundary.getProperty('actions')
  const { row, review, choose } = await openManagedServerSettings(orcaPage)
  await choose('Details')
  const updateNow = row.getByRole('button', { name: 'Update now', exact: true })
  await expect(
    row.getByText(`Orca on this host: ${incumbentVersion}`, { exact: true })
  ).toBeVisible()
  await expect(updateNow).toBeHidden()
  await boundary.evaluate(
    (fixture, code) => fixture.publishStatus({ update: { state: 'deferred', code } }),
    code
  )
  await expect(row.getByText('Update ready to install', { exact: true })).toBeVisible()
  await expect(
    row.getByText(`Orca on this host: ${incumbentVersion}`, { exact: true })
  ).toBeVisible()
  expect(await actions.jsonValue()).toEqual([])
  await updateNow.click()
  await expect(review.getByRole('button', { name: 'Update now', exact: true })).toBeEnabled()

  await boundary.evaluate(
    (fixture, activeVersion) =>
      fixture.publishStatus({
        patch: { activeVersion, availableUpdate: null, deferredUpdate: null }
      }),
    candidateVersion
  )
  await expect(review).toBeHidden()
  await expect(
    row.getByText(`Orca on this host: ${candidateVersion}`, { exact: true })
  ).toBeVisible()
  await expect(updateNow).toBeHidden()
  expect(await actions.jsonValue()).toEqual([update])
})
