import { createHash } from 'node:crypto'
import type { GitAvatarSize } from '../../shared/connector-avatar-scheme'
import type { RepoIconFetch } from '../runtime/sidebar-inputs/repo-icons/repo-icon-remote-fetch'
import { ConnectorAvatarCache, type ConnectorAvatarImage } from './connector-avatar-cache'

function gitAuthorAvatarUrl(email: string, hash: string, size: GitAvatarSize): string {
  const pixels = size * 2
  const noreply = /^(?:(\d+)\+)?([a-z\d-]{1,39})@users\.noreply\.github\.com$/.exec(email)
  if (noreply) {
    const [, id, login] = noreply
    return `https://avatars.githubusercontent.com/${id ? `u/${id}` : encodeURIComponent(login)}?size=${pixels}`
  }
  return `https://www.gravatar.com/avatar/${hash}?s=${pixels}&d=robohash`
}

function isAvatarNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  return (
    error.name === 'TimeoutError' ||
    /\b(?:ERR_(?:ADDRESS_|CONNECTION_|DNS_|NAME_|NETWORK_|CERT_|SSL_|SOCKS_|PROXY_|TUNNEL_CONNECTION_)\w+|ERR_INTERNET_DISCONNECTED|ERR_TIMED_OUT|ENOTFOUND|EAI_AGAIN|ECONN\w+|ETIMEDOUT)\b/.test(
      error.message
    )
  )
}

function allowsGitAuthorAvatarUrl(url: URL): boolean {
  if (url.port) {
    return false
  }
  if (url.hostname === 'avatars.githubusercontent.com') {
    return true
  }
  return (
    (url.hostname === 'www.gravatar.com' ||
      url.hostname === 'secure.gravatar.com' ||
      url.hostname === 'gravatar.com') &&
    /^\/avatar\/[a-f0-9]{32}\/?$/.test(url.pathname)
  )
}

export class GitAuthorAvatarCache {
  private consecutiveNetworkErrors = 0
  private readonly cache: ConnectorAvatarCache

  constructor(
    private readonly deps: {
      directory: () => string
      fetch: RepoIconFetch
      now: () => number
      isEnabled: () => boolean
      onUnavailable: () => void
    }
  ) {
    this.cache = new ConnectorAvatarCache({
      directory: deps.directory,
      now: deps.now,
      keepInMemory: true,
      diskEntryLimit: 512,
      allowsUrl: allowsGitAuthorAvatarUrl,
      canFetch: () => this.canRead,
      fetch: async (url, init) => {
        if (!this.canRead) {
          return Response.error()
        }
        const response = await deps.fetch(url, init)
        if (response.status === 407) {
          await response.body?.cancel().catch(() => {})
          throw new Error('net::ERR_PROXY_AUTH_REQUESTED')
        }
        return response
      },
      onFetchSettled: (error) => {
        if (!this.canRead) {
          return
        }
        this.consecutiveNetworkErrors = isAvatarNetworkError(error)
          ? this.consecutiveNetworkErrors + 1
          : 0
        if (this.unavailable) {
          deps.onUnavailable()
        }
      }
    })
  }

  get unavailable(): boolean {
    return this.consecutiveNetworkErrors >= 5
  }

  get canRead(): boolean {
    return !this.unavailable && this.deps.isEnabled()
  }

  async read(email: string, size: GitAvatarSize): Promise<ConnectorAvatarImage | null> {
    if (!this.canRead) {
      return null
    }
    const hash = createHash('md5').update(email).digest('hex')
    const image = await this.cache.read(gitAuthorAvatarUrl(email, hash, size), `${hash}:${size}`)
    return this.canRead ? image : null
  }
}
