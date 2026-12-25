import { createHash } from 'node:crypto'

export function getLeafCertificateSha256(certificate: Electron.Certificate): string | null {
  const match = certificate.data.match(
    /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/
  )
  if (!match) {
    return null
  }
  try {
    const der = Buffer.from(match[1].replace(/\s+/g, ''), 'base64')
    return der.length > 0 ? createHash('sha256').update(der).digest('hex') : null
  } catch {
    return null
  }
}
