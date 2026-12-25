// Match exact Chromium certificate errors so unrelated failures cannot get certificate recovery advice or bypasses.
const CHROMIUM_CERTIFICATE_ERROR_CODE_BY_NAME = new Map<string, number>([
  ['ERR_CERT_COMMON_NAME_INVALID', -200],
  ['ERR_CERT_DATE_INVALID', -201],
  ['ERR_CERT_AUTHORITY_INVALID', -202],
  ['ERR_CERT_CONTAINS_ERRORS', -203],
  ['ERR_CERT_NO_REVOCATION_MECHANISM', -204],
  ['ERR_CERT_UNABLE_TO_CHECK_REVOCATION', -205],
  ['ERR_CERT_REVOKED', -206],
  ['ERR_CERT_INVALID', -207],
  ['ERR_CERT_WEAK_SIGNATURE_ALGORITHM', -208],
  ['ERR_CERT_NON_UNIQUE_NAME', -210],
  ['ERR_CERT_WEAK_KEY', -211],
  ['ERR_CERT_NAME_CONSTRAINT_VIOLATION', -212],
  ['ERR_CERT_VALIDITY_TOO_LONG', -213],
  ['ERR_CERTIFICATE_TRANSPARENCY_REQUIRED', -214],
  ['ERR_CERT_KNOWN_INTERCEPTION_BLOCKED', -217],
  ['ERR_CERT_SELF_SIGNED_LOCAL_NETWORK', -219]
])

const CHROMIUM_CERTIFICATE_ERROR_CODES = new Set(CHROMIUM_CERTIFICATE_ERROR_CODE_BY_NAME.values())

export function isChromiumCertificateErrorCode(code: number): boolean {
  return CHROMIUM_CERTIFICATE_ERROR_CODES.has(code)
}

export function getChromiumCertificateErrorCode(error: string): number | null {
  return CHROMIUM_CERTIFICATE_ERROR_CODE_BY_NAME.get(normalizeCertificateError(error)) ?? null
}

export function isProceedableCertificateError(error: string, errorCode: number | null): boolean {
  // Broken or explicitly revoked certificates aren't recoverable through manual trust.
  return (
    errorCode !== null &&
    errorCode !== -203 &&
    errorCode !== -206 &&
    errorCode !== -207 &&
    getChromiumCertificateErrorCode(error) === errorCode
  )
}

// Share normalization between main certificate handling and renderer overlays so challenge matching agrees.
export function normalizeCertificateError(error: string): string {
  return error
    .trim()
    .replace(/^net::/i, '')
    .toUpperCase()
}
