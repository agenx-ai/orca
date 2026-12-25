// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  BrowserCertificateFailure,
  BrowserCertificateProceedResult,
  BrowserLoadError
} from '../../../../../shared/browser/workspaces/browser-workspace-types'
import { BrowserLoadFailureOverlay } from './browser-load-failure-overlay'

const loadError: BrowserLoadError = {
  code: -202,
  description: 'ERR_CERT_AUTHORITY_INVALID',
  validatedUrl: 'https://internal.example.test:8443/app'
}

const certificateFailure: BrowserCertificateFailure = {
  challengeId: 'challenge-1',
  browserPageId: 'page-1',
  errorCode: -202,
  error: 'ERR_CERT_AUTHORITY_INVALID',
  origin: 'https://internal.example.test:8443',
  displayHost: 'internal.example.test:8443',
  canProceed: true,
  observedAt: 1_700_000_000_000
}

afterEach(() => {
  cleanup()
})

describe('BrowserLoadFailureOverlay certificate error', () => {
  it('shows the certificate error and submits the matching page challenge to Proceed', async () => {
    let resolveProceed: (value: BrowserCertificateProceedResult) => void = () => {}
    const onProceedCertificate = vi.fn(
      () =>
        new Promise<BrowserCertificateProceedResult>((resolve) => {
          resolveProceed = resolve
        })
    )
    render(
      <BrowserLoadFailureOverlay
        loadError={loadError}
        certificateFailure={certificateFailure}
        expectedBrowserPageId="page-1"
        onRetry={vi.fn()}
        onProceedCertificate={onProceedCertificate}
      />
    )

    expect(screen.getByText('Proceed Anyway (Unsafe)')).toBeTruthy()
    const proceedButton = screen.getByRole('button', { name: 'Proceed Anyway (Unsafe)' })
    fireEvent.click(proceedButton)
    expect(onProceedCertificate).toHaveBeenCalledWith('challenge-1')
    expect(proceedButton).toHaveProperty('disabled', true)

    await act(async () => {
      resolveProceed({ ok: false, reason: 'expired' })
    })
    expect((await screen.findByRole('alert')).textContent).toContain(
      'This certificate approval expired. Retry the page to request a new one.'
    )
    expect(proceedButton).toHaveProperty('disabled', false)
  })

  it('does not offer Proceed when the certificate challenge belongs to another page', () => {
    render(
      <BrowserLoadFailureOverlay
        loadError={loadError}
        certificateFailure={certificateFailure}
        expectedBrowserPageId="page-2"
        onRetry={vi.fn()}
        onProceedCertificate={vi.fn()}
      />
    )

    expect(screen.queryByRole('button', { name: 'Proceed Anyway (Unsafe)' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
  })
})
