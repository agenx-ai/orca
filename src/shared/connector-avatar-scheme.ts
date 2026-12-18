import { isConnectorAvatarUrl } from './connector-message-asker'

/** A connector asker's picture, fetched once by the desktop and served from its cache. */
export const CONNECTOR_AVATAR_SCHEME = 'orca-connector-avatar'
const PREFIX = `${CONNECTOR_AVATAR_SCHEME}://image/`
const GIT_PREFIX = `${CONNECTOR_AVATAR_SCHEME}://git-author/`
export const GIT_AVATAR_NETWORK_UNAVAILABLE = 'git:avatarNetworkUnavailable'

export type GitAvatarSize = 16 | 32

function base64Url(text: string): string {
  let binary = ''
  for (const byte of new TextEncoder().encode(text)) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(encoded: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return null
  }
  try {
    const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))
    return new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(binary, (char) => char.charCodeAt(0))
    )
  } catch {
    return null
  }
}

export function connectorAvatarSrc(avatarUrl: string): string {
  return `${PREFIX}${base64Url(avatarUrl)}`
}

/** The avatar URL a src names; null unless it is one a connector's avatar may come from. */
export function connectorAvatarUrlOf(src: string): string | null {
  if (!src.startsWith(PREFIX)) {
    return null
  }
  const url = fromBase64Url(src.slice(PREFIX.length))
  return url !== null && isConnectorAvatarUrl(url) ? url : null
}

export function gitAuthorAvatarSrc(email: string, size: GitAvatarSize): string {
  return `${GIT_PREFIX}${size}/${base64Url(email)}`
}

export function gitAuthorAvatarOf(src: string): { email: string; size: GitAvatarSize } | null {
  if (!src.startsWith(GIT_PREFIX)) {
    return null
  }
  const [size, encoded, ...rest] = src.slice(GIT_PREFIX.length).split('/')
  if ((size !== '16' && size !== '32') || !encoded || rest.length > 0) {
    return null
  }
  const email = fromBase64Url(encoded)?.trim().toLowerCase()
  return email ? { email, size: size === '16' ? 16 : 32 } : null
}
