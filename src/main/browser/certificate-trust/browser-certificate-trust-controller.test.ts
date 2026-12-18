import type { Session } from 'electron'
import { afterEach, describe, expect, it } from 'vitest'
import {
  browserCertificatePresentationLoadError,
  matchBrowserCertificateFailure
} from '../../../shared/browser/certificate-trust/browser-certificate-failure-match'
import { CERTIFICATE_CHALLENGE_TTL_MS } from './browser-certificate-challenge'
import { BrowserCertificateTrustController } from './browser-certificate-trust-controller'

function createFakeSession(): Session {
  const fake = {
    webRequest: { onBeforeRequest: () => {} }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: controller and request gate only inspect session identity and webRequest.onBeforeRequest.
  return fake as unknown as Session
}

function createFakeCertificate(seed: string): Electron.Certificate {
  const encoded = Buffer.from(seed).toString('base64')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: getLeafCertificateSha256 reads certificate.data only.
  return {
    data: `-----BEGIN CERTIFICATE-----\n${encoded}\n-----END CERTIFICATE-----`
  } as Electron.Certificate
}

function createFakeGuest(
  id: number,
  session: Session
): {
  webContents: Electron.WebContents
  loadedUrls: string[]
} {
  const loadedUrls: string[] = []
  const fake = {
    id,
    session,
    isDestroyed: () => false,
    loadURL: async (url: string) => {
      loadedUrls.push(url)
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: controller only reads id, session, isDestroyed, and loadURL.
  return { webContents: fake as unknown as Electron.WebContents, loadedUrls }
}

describe('BrowserCertificateTrustController', () => {
  const cleanupSessions: { controller: BrowserCertificateTrustController; session: Session }[] = []

  afterEach(() => {
    for (const { controller, session } of cleanupSessions.splice(0)) {
      controller.removeSessionRequestGuard(session)
    }
  })

  function setup(initialNow = 1_000) {
    let now = initialNow
    let nextChallengeId = 1
    const session = createFakeSession()
    const guest = createFakeGuest(11, session)
    const controller = new BrowserCertificateTrustController({
      resolveManagedGuestContext: (webContentsId) =>
        webContentsId === guest.webContents.id
          ? {
              browserPageId: 'page-1',
              worktreeId: 'wt-1',
              sessionProfileId: 'default',
              owner: 'desktop-webview'
            }
          : null,
      resolveWebContentsIdForPage: (browserPageId) =>
        browserPageId === 'page-1' ? guest.webContents.id : null,
      resolveWebContents: (webContentsId) =>
        webContentsId === guest.webContents.id ? guest.webContents : null,
      onFailureChanged: () => {},
      now: () => now,
      createChallengeId: () => `challenge-${nextChallengeId++}`
    })
    controller.installSessionRequestGuard(session)
    cleanupSessions.push({ controller, session })

    const trigger = (args: {
      url?: string
      error: string
      certificate?: Electron.Certificate
      isMainFrame?: boolean
      webContents?: Electron.WebContents
    }): { prevented: boolean; trusted: boolean | undefined } => {
      let prevented = false
      let trusted: boolean | undefined
      controller.handleCertificateError({
        event: {
          preventDefault: () => {
            prevented = true
          }
        },
        webContents: args.webContents ?? guest.webContents,
        url: args.url ?? 'https://internal.example.test:8443/app',
        error: args.error,
        certificate: args.certificate ?? createFakeCertificate('leaf-a'),
        callback: (value) => {
          trusted = value
        },
        isMainFrame: args.isMainFrame ?? true
      })
      return { prevented, trusted }
    }

    return {
      controller,
      session,
      guest,
      trigger,
      advanceClock: (ms: number) => {
        now += ms
      }
    }
  }

  it.each([
    ['net::ERR_CERT_COMMON_NAME_INVALID', -200, 'ERR_CERT_COMMON_NAME_INVALID'],
    ['net::ERR_CERT_DATE_INVALID', -201, 'ERR_CERT_DATE_INVALID'],
    ['net::ERR_CERT_AUTHORITY_INVALID', -202, 'ERR_CERT_AUTHORITY_INVALID']
  ])(
    'denies by default, matches button and server, and reloads after explicit proceed for %s on non-loopback hosts',
    (rawError, expectedCode, expectedError) => {
      const { controller, guest, trigger } = setup()
      const url = 'https://internal.example.test:8443/dashboard'
      const cert = createFakeCertificate('leaf-a')

      const first = trigger({ url, error: rawError, certificate: cert })
      expect(first).toEqual({ prevented: false, trusted: false })

      const failure = controller.getFailure('page-1')
      expect(failure).toMatchObject({
        challengeId: 'challenge-1',
        browserPageId: 'page-1',
        errorCode: expectedCode,
        error: expectedError,
        origin: 'https://internal.example.test:8443',
        displayHost: 'internal.example.test:8443',
        canProceed: true
      })

      expect(
        matchBrowserCertificateFailure({
          loadError: { code: expectedCode, description: expectedError, validatedUrl: url },
          certificateFailure: failure,
          expectedBrowserPageId: 'page-1',
          canProceed: true
        })
      ).toEqual(failure)

      const fallbackLoadError = { code: -1, description: 'Failed', validatedUrl: url }
      const fallbackMatch = matchBrowserCertificateFailure({
        loadError: fallbackLoadError,
        certificateFailure: failure,
        expectedBrowserPageId: 'page-1',
        canProceed: true
      })
      expect(fallbackMatch).toEqual(failure)
      expect(browserCertificatePresentationLoadError(fallbackLoadError, fallbackMatch)).toEqual({
        code: expectedCode,
        description: expectedError,
        validatedUrl: url
      })

      expect(controller.proceed('page-1', 'challenge-1')).toEqual({ ok: true })
      expect(controller.getFailure('page-1')).toBeNull()
      expect(guest.loadedUrls).toEqual([url])

      const afterProceed = trigger({ url, error: rawError, certificate: cert })
      expect(afterProceed).toEqual({ prevented: true, trusted: true })
    }
  )

  it('scopes an approved exception to the exact session, endpoint, certificate, and error', () => {
    const { controller, session, trigger } = setup()
    const url = 'https://service.corp.internal:8443/'
    const certA = createFakeCertificate('leaf-a')
    const certB = createFakeCertificate('leaf-b')

    expect(
      trigger({ url, error: 'net::ERR_CERT_COMMON_NAME_INVALID', certificate: certA })
    ).toEqual({ prevented: false, trusted: false })
    expect(controller.proceed('page-1', 'challenge-1')).toEqual({ ok: true })

    // Same session, endpoint, certificate, and error is trusted.
    expect(
      trigger({ url, error: 'net::ERR_CERT_COMMON_NAME_INVALID', certificate: certA })
    ).toEqual({ prevented: true, trusted: true })
    // Different certificate error on the same endpoint is denied.
    expect(trigger({ url, error: 'net::ERR_CERT_DATE_INVALID', certificate: certA })).toEqual({
      prevented: false,
      trusted: false
    })
    // Different leaf certificate is denied.
    expect(
      trigger({ url, error: 'net::ERR_CERT_COMMON_NAME_INVALID', certificate: certB })
    ).toEqual({ prevented: false, trusted: false })
    // Different port or host is denied.
    expect(
      trigger({
        url: 'https://service.corp.internal:9443/',
        error: 'net::ERR_CERT_COMMON_NAME_INVALID',
        certificate: certA
      })
    ).toEqual({ prevented: false, trusted: false })
    expect(
      trigger({
        url: 'https://other.corp.internal:8443/',
        error: 'net::ERR_CERT_COMMON_NAME_INVALID',
        certificate: certA
      })
    ).toEqual({ prevented: false, trusted: false })

    // Different session is denied even for the same endpoint, certificate, and error.
    const otherSession = createFakeSession()
    controller.installSessionRequestGuard(otherSession)
    cleanupSessions.push({ controller, session: otherSession })
    const otherGuest = createFakeGuest(11, otherSession)
    expect(
      trigger({
        url,
        error: 'net::ERR_CERT_COMMON_NAME_INVALID',
        certificate: certA,
        webContents: otherGuest.webContents
      })
    ).toEqual({ prevented: false, trusted: false })

    // Removing the session guard forgets previously approved exceptions.
    controller.removeSessionRequestGuard(session)
    expect(
      trigger({ url, error: 'net::ERR_CERT_COMMON_NAME_INVALID', certificate: certA })
    ).toEqual({ prevented: false, trusted: false })
  })

  it('rejects ordinary network errors, unguarded sessions, subframes, and stale challenges', () => {
    const { controller, session, trigger, advanceClock } = setup()
    const url = 'https://internal.example.test/'

    // Ordinary network / TLS protocol errors are never treated as proceedable certificate failures.
    expect(trigger({ url, error: 'net::ERR_CONNECTION_REFUSED' })).toEqual({
      prevented: false,
      trusted: false
    })
    expect(trigger({ url, error: 'net::ERR_SSL_PROTOCOL_ERROR' })).toEqual({
      prevented: false,
      trusted: false
    })
    for (const error of ['ERR_CERT_CONTAINS_ERRORS', 'ERR_CERT_REVOKED', 'ERR_CERT_INVALID']) {
      expect(trigger({ url, error })).toEqual({ prevented: false, trusted: false })
    }
    expect(controller.getFailure('page-1')).toBeNull()

    expect(
      matchBrowserCertificateFailure({
        loadError: { code: -102, description: 'ERR_CONNECTION_REFUSED', validatedUrl: url },
        certificateFailure: {
          challengeId: 'forged',
          browserPageId: 'page-1',
          errorCode: -102,
          error: 'ERR_CONNECTION_REFUSED',
          origin: 'https://internal.example.test',
          displayHost: 'internal.example.test',
          canProceed: true,
          observedAt: 1_000
        },
        expectedBrowserPageId: 'page-1',
        canProceed: true
      })
    ).toBeNull()

    // Mismatched certificate error name and code is rejected by shared matching.
    expect(
      matchBrowserCertificateFailure({
        loadError: { code: -202, description: 'ERR_CERT_DATE_INVALID', validatedUrl: url },
        certificateFailure: {
          challengeId: 'mismatch',
          browserPageId: 'page-1',
          errorCode: -202,
          error: 'ERR_CERT_DATE_INVALID',
          origin: 'https://internal.example.test',
          displayHost: 'internal.example.test',
          canProceed: true,
          observedAt: 1_000
        },
        expectedBrowserPageId: 'page-1',
        canProceed: true
      })
    ).toBeNull()

    // Subframe certificate errors do not create a main-frame proceed challenge.
    expect(trigger({ url, error: 'net::ERR_CERT_DATE_INVALID', isMainFrame: false })).toEqual({
      prevented: false,
      trusted: false
    })
    expect(controller.getFailure('page-1')).toBeNull()

    // Challenge mismatch, navigation invalidation, and expiry are still enforced.
    trigger({ url, error: 'net::ERR_CERT_DATE_INVALID' })
    expect(controller.proceed('page-1', 'wrong-id')).toEqual({ ok: false, reason: 'changed' })
    advanceClock(CERTIFICATE_CHALLENGE_TTL_MS)
    expect(controller.proceed('page-1', 'challenge-1')).toEqual({ ok: false, reason: 'expired' })

    trigger({ url, error: 'net::ERR_CERT_DATE_INVALID' })
    controller.onMainFrameNavigationStarted(11)
    expect(controller.proceed('page-1', 'challenge-2')).toEqual({ ok: false, reason: 'missing' })

    // Unguarded sessions never offer a challenge.
    controller.removeSessionRequestGuard(session)
    expect(trigger({ url, error: 'net::ERR_CERT_DATE_INVALID' })).toEqual({
      prevented: false,
      trusted: false
    })
    expect(controller.getFailure('page-1')).toBeNull()
  })
})
