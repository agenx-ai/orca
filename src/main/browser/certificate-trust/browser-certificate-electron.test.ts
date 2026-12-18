import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runElectronFixture } from '../electron-fixtures/electron-fixture-run'

const opensslAvailable = spawnSync('openssl', ['version'], { stdio: 'ignore' }).status === 0

describe.skipIf(!opensslAvailable)('Electron certificate trust error page', () => {
  let root = ''
  let certPath = ''
  let keyPath = ''
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'orca-cert-electron-'))
    certPath = join(root, 'cert.pem')
    keyPath = join(root, 'key.pem')
    mkdirSync(join(root, 'home'), { recursive: true })
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '1',
        '-subj',
        '/CN=internal.example.test',
        '-addext',
        'subjectAltName=DNS:internal.example.test'
      ],
      { stdio: 'pipe' }
    )
  })
  afterAll(() => {
    if (root) {
      rmSync(root, { recursive: true, force: true })
    }
  })
  // Why: launches a full Electron fixture and completes an HTTPS certificate flow.
  it('denies a certificate error by default and loads the HTTPS page after explicit proceed', async () => {
    const result = await runElectronFixture(
      join(import.meta.dirname, 'testing/certificate-error-electron-fixture.ts'),
      {
        ORCA_TEST_CERT_PATH: certPath,
        ORCA_TEST_KEY_PATH: keyPath,
        HOME: join(root, 'home'),
        XDG_CONFIG_HOME: join(root, 'home', 'config')
      },
      { isolatedEnvironment: true }
    )
    expect(result.timedOut).toBe(false)
    // xvfb-run fails to kill a dying Xvfb on some hosts; only that cleanup error is exempt.
    const xvfbCleanupOnly =
      result.code === 1 && /xvfb-run: line \d+: kill: \(\d+\) - No such process/.test(result.stderr)
    expect(
      result.code === 0 || xvfbCleanupOnly,
      `${result.signal}\n${result.stdout}\n${result.stderr}`
    ).toBe(true)
    expect(result.output).toMatchObject({
      failure: {
        browserPageId: 'page-1',
        error: 'ERR_CERT_AUTHORITY_INVALID',
        displayHost: expect.stringContaining('internal.example.test')
      },
      failureEvent: {
        errorCode: -202,
        errorDescription: 'ERR_CERT_AUTHORITY_INVALID',
        isMainFrame: true
      },
      guestAfterFailure: {
        url: expect.stringContaining('https://internal.example.test:'),
        bodyText: expect.not.stringContaining('controlled-https-page')
      },
      serverRequestsBeforeProceed: 0,
      proceedResult: { ok: true },
      controlledBody: 'controlled-https-page',
      afterProceedUrl: expect.stringContaining('https://internal.example.test:'),
      serverRequests: 1
    })
  }, 60_000)
})
