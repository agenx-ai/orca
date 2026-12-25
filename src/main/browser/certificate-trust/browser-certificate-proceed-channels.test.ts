import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserCertificateProceedResult } from '../../../shared/browser/workspaces/browser-workspace-types'
import { BrowserCertificateTrustController } from './browser-certificate-trust-controller'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, args: unknown) => unknown>(),
  trusted: true,
  proceed: (_pageId: string, _challengeId: string): BrowserCertificateProceedResult => ({
    ok: false,
    reason: 'missing'
  })
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, args: unknown) => unknown) =>
      mocks.handlers.set(name, handler),
    removeHandler: (name: string) => mocks.handlers.delete(name)
  },
  webContents: { fromId: () => null }
}))
vi.mock('../../browser/guest-lifecycle/manager/browser-manager', () => ({
  browserCertificateTrustController: {
    proceed: (pageId: string, challengeId: string) => mocks.proceed(pageId, challengeId)
  },
  browserManager: {
    getGuestWebContentsId: () => null,
    registerGuest: () => false,
    unregisterGuest: () => {},
    attachGuestPolicies: () => {}
  }
}))
vi.mock('../../ipc/browser/browser-renderer-trust', () => ({
  isTrustedBrowserRenderer: () => mocks.trusted
}))
vi.mock('../../ipc/browser/browser-guest-discard-ipc', () => ({
  registerBrowserGuestDiscardHandlers: () => {}
}))
vi.mock('../../browser/guest-lifecycle/browser-memory-saver-settings-sync', () => ({
  syncBrowserMemorySaverPolicy: () => {}
}))

import { ipcMain } from 'electron'
import { registerBrowserHandlers } from '../../ipc/browser/browser'
import { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { RpcDispatcher } from '../../runtime/rpc/dispatcher'
import { BROWSER_CORE_METHODS } from '../../runtime/rpc/methods/browser/browser-core'
import { RuntimeBrowserCommands } from '../../runtime/browser/commands/browser-commands'
import { setRuntimeBrowserCommandsFactory } from '../../runtime/browser/installation/runtime-browser-commands-factory'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'

function fake<T>(shape: Record<string, unknown>): T {
  return Object.assign(Object.create(null), shape)
}

function fakeSession(): Electron.Session {
  return fake<Electron.Session>({ webRequest: { onBeforeRequest: () => {} } })
}

function fakeCertificate(seed: string): Electron.Certificate {
  const encoded = Buffer.from(seed).toString('base64')
  return fake<Electron.Certificate>({
    data: `-----BEGIN CERTIFICATE-----\n${encoded}\n-----END CERTIFICATE-----`
  })
}

function createGuest(id: number, session: Electron.Session) {
  const loadedUrls: string[] = []
  const contents = fake<Electron.WebContents>({
    id,
    session,
    isDestroyed: () => false,
    loadURL: async (url: string) => {
      loadedUrls.push(url)
    }
  })
  return { contents, loadedUrls }
}

describe('browser certificate proceed IPC and paired RPC', () => {
  let controller: BrowserCertificateTrustController
  let session: Electron.Session
  let guestOne: ReturnType<typeof createGuest>
  let guestTwo: ReturnType<typeof createGuest>

  beforeEach(() => {
    mocks.handlers.clear()
    mocks.trusted = true
    let nextChallenge = 1
    session = fakeSession()
    guestOne = createGuest(11, session)
    guestTwo = createGuest(12, session)
    controller = new BrowserCertificateTrustController({
      resolveManagedGuestContext: (webContentsId) => {
        if (webContentsId === 11) {
          return {
            browserPageId: 'page-1',
            worktreeId: 'wt-1',
            sessionProfileId: 'default',
            owner: 'desktop-webview'
          }
        }
        if (webContentsId === 12) {
          return {
            browserPageId: 'page-2',
            worktreeId: 'wt-1',
            sessionProfileId: 'default',
            owner: 'desktop-webview'
          }
        }
        return null
      },
      resolveWebContentsIdForPage: (page) =>
        page === 'page-1' ? 11 : page === 'page-2' ? 12 : null,
      resolveWebContents: (id) =>
        id === 11 ? guestOne.contents : id === 12 ? guestTwo.contents : null,
      onFailureChanged: () => {},
      createChallengeId: () => `challenge-${nextChallenge++}`
    })
    controller.installSessionRequestGuard(session)
    mocks.proceed = (pageId, challengeId) => controller.proceed(pageId, challengeId)
    registerBrowserHandlers({ getSettings: () => ({}) }, ipcMain)
  })

  afterEach(() => {
    controller.removeSessionRequestGuard(session)
    setRuntimeBrowserCommandsFactory(null)
  })

  function failCertificate(guest: Electron.WebContents, url: string): void {
    const trusted: boolean[] = []
    controller.handleCertificateError({
      event: { preventDefault: () => {} },
      webContents: guest,
      url,
      error: 'net::ERR_CERT_AUTHORITY_INVALID',
      certificate: fakeCertificate('leaf-a'),
      callback: (value) => trusted.push(value),
      isMainFrame: true
    })
    expect(trusted).toEqual([false])
  }

  function invokeLocalIpc(args: unknown, sender: Record<string, unknown> = { id: 5 }): unknown {
    return mocks.handlers.get('browser:proceedCertificate')?.({ sender }, args)
  }

  it('passes local IPC and paired RPC through the real controller without reusing a challenge on another page', async () => {
    failCertificate(guestOne.contents, 'https://internal.example.test:8443/one')
    failCertificate(guestTwo.contents, 'https://internal.example.test:8443/two')
    expect(controller.getFailure('page-1')?.challengeId).toBe('challenge-1')
    expect(controller.getFailure('page-2')?.challengeId).toBe('challenge-2')

    // Local IPC rejects untrusted senders, malformed args, and another page's challenge.
    mocks.trusted = false
    expect(
      invokeLocalIpc({ browserPageId: 'page-1', challengeId: 'challenge-1' }, { id: 9 })
    ).toEqual({ ok: false, reason: 'missing' })
    mocks.trusted = true
    expect(invokeLocalIpc({ browserPageId: 'page-1' })).toEqual({ ok: false, reason: 'missing' })
    expect(invokeLocalIpc({ browserPageId: 'page-2', challengeId: 'challenge-1' })).toEqual({
      ok: false,
      reason: 'changed'
    })
    expect(guestOne.loadedUrls).toEqual([])
    expect(guestTwo.loadedUrls).toEqual([])

    // A paired Electron caller reaches the same controller; a page cannot use the other page's challenge.
    setRuntimeBrowserCommandsFactory((host) => new RuntimeBrowserCommands(host))
    const runtime = new OrcaRuntimeService(null)
    const dispatcher = new RpcDispatcher({ runtime, methods: BROWSER_CORE_METHODS })
    const pairedDesktopCaller: RpcCallerIdentity = {
      kind: 'paired-device',
      deviceId: 'paired-desktop-1'
    }
    const dispatch = (id: string, params: Record<string, unknown>) =>
      dispatcher.dispatch(
        { id, authToken: 'paired-token', method: 'browser.certificate.proceed', params },
        {
          caller: pairedDesktopCaller,
          pairedDeviceId: pairedDesktopCaller.deviceId,
          clientKind: 'runtime'
        }
      )
    await expect(
      dispatch('cross-page', { page: 'page-1', challengeId: 'challenge-2' })
    ).resolves.toMatchObject({ ok: true, result: { ok: false, reason: 'changed' } })
    expect(guestOne.loadedUrls).toEqual([])

    await expect(
      dispatch('paired', { page: 'page-2', challengeId: 'challenge-2' })
    ).resolves.toMatchObject({ ok: true, result: { ok: true } })
    expect(guestTwo.loadedUrls).toEqual(['https://internal.example.test:8443/two'])
    expect(guestOne.loadedUrls).toEqual([])

    // The local IPC path then completes page 1 with its own challenge.
    expect(invokeLocalIpc({ browserPageId: 'page-1', challengeId: 'challenge-1' })).toEqual({
      ok: true
    })
    expect(guestOne.loadedUrls).toEqual(['https://internal.example.test:8443/one'])
  })
})
