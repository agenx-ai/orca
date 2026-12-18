import { mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { join } from 'node:path'
import { app, BrowserWindow, webContents } from 'electron'
import { writeElectronFixtureResult } from '../../electron-fixtures/electron-fixture-result'
import { BrowserCertificateTrustController } from '../browser-certificate-trust-controller'

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const debug: Record<string, unknown> = {}

async function waitFor<T>(
  label: string,
  check: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  timeoutMs = 15_000
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) {
      return value
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${label}`)
    }
    await wait(25)
  }
}

async function run(): Promise<void> {
  app.on('window-all-closed', () => {})
  const isolatedHome = process.env.HOME
  if (!isolatedHome) {
    throw new Error('Missing isolated home')
  }
  const certPath = process.env.ORCA_TEST_CERT_PATH
  const keyPath = process.env.ORCA_TEST_KEY_PATH
  if (!certPath || !keyPath) {
    throw new Error('Missing test certificate paths')
  }
  for (const name of ['home', 'appData', 'userData'] as const) {
    const path = name === 'home' ? isolatedHome : join(isolatedHome, name)
    mkdirSync(path, { recursive: true })
    app.setPath(name, path)
  }
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP internal.example.test 127.0.0.1')
  let serverRequests = 0
  const server = createServer(
    { cert: readFileSync(certPath), key: readFileSync(keyPath) },
    (_request, response) => {
      serverRequests += 1
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end(
        '<!doctype html><title>Controlled HTTPS</title><body>controlled-https-page</body>'
      )
    }
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('HTTPS server did not bind')
  }
  const targetUrl = `https://internal.example.test:${address.port}/secure`

  await app.whenReady()
  let guestId = 0
  const failures: unknown[] = []
  const controller = new BrowserCertificateTrustController({
    resolveManagedGuestContext: (webContentsId) =>
      webContentsId === guestId && guestId !== 0
        ? {
            browserPageId: 'page-1',
            worktreeId: 'wt-1',
            sessionProfileId: 'default',
            owner: 'desktop-webview'
          }
        : null,
    resolveWebContentsIdForPage: (pageId) =>
      pageId === 'page-1' && guestId !== 0 ? guestId : null,
    resolveWebContents: (id) => webContents.fromId(id) ?? null,
    onFailureChanged: (_id, failure) => {
      failures.push(failure)
    }
  })
  app.on('certificate-error', (event, contents, url, error, certificate, callback, isMainFrame) => {
    controller.handleCertificateError({
      event,
      webContents: contents,
      url,
      error,
      certificate,
      callback,
      isMainFrame
    })
  })

  const window = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    webPreferences: {
      sandbox: false,
      contextIsolation: false,
      nodeIntegration: true,
      webviewTag: true,
      backgroundThrottling: false
    }
  })
  const hostHtml = `<!doctype html><meta charset="utf-8"><title>Certificate error host</title>
<webview id="page" src="about:blank" style="width:760px;height:420px"></webview>`
  await window.loadURL(`data:text/html,${encodeURIComponent(hostHtml)}`)
  guestId = await waitFor(
    'webview guest',
    () =>
      window.webContents.executeJavaScript(
        `(() => { try { return document.getElementById('page').getWebContentsId() } catch { return 0 } })()`
      ),
    10_000
  )
  const guest = await waitFor(
    'guest webContents',
    () => webContents.fromId(Number(guestId)),
    10_000
  )

  controller.installSessionRequestGuard(guest.session)
  let failureEvent: unknown = null
  guest.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    failureEvent = { errorCode, errorDescription, validatedURL, isMainFrame }
  })
  const failLoad = new Promise<void>((resolve) => {
    guest.once('did-fail-load', () => resolve())
  })
  void guest.loadURL(targetUrl).catch(() => {})
  await Promise.race([
    failLoad,
    waitFor('did-fail-load', () => failureEvent, 15_000).then(() => {})
  ])
  const failure = await waitFor(
    'certificate failure',
    () => controller.getFailure('page-1'),
    10_000
  )
  let guestAfterFailure: Record<string, unknown>
  try {
    const state = await guest.executeJavaScript(
      `({ title: document.title, text: document.body ? document.body.innerText : '', url: location.href })`
    )
    guestAfterFailure = {
      url: guest.getURL(),
      title: state?.title ?? null,
      bodyText: state?.text ?? ''
    }
  } catch (error) {
    guestAfterFailure = {
      url: guest.getURL(),
      executionError: String(error instanceof Error ? error.message : error)
    }
  }
  const serverRequestsBeforeProceed = serverRequests
  const proceedResult = controller.proceed('page-1', failure.challengeId)

  const controlledBody = await waitFor(
    'controlled HTTPS page body',
    async () => {
      try {
        const body = await guest.executeJavaScript(`document.body ? document.body.textContent : ''`)
        return typeof body === 'string' && body.includes('controlled-https-page') ? body : null
      } catch {
        return null
      }
    },
    15_000
  )

  await writeElectronFixtureResult({
    failure,
    failureEvent,
    guestAfterFailure,
    serverRequestsBeforeProceed,
    proceedResult,
    afterProceedUrl: guest.getURL(),
    controlledBody,
    serverRequests,
    failures
  })
  window.destroy()
  app.exit(0)
}

run().catch(async (error: unknown) => {
  const message = String(error instanceof Error ? error.stack : error)
  process.stderr.write(`${message}\n`)
  await writeElectronFixtureResult({ debug, error: message }).catch(() => {})
  app.exit(1)
})
