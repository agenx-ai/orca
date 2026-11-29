import { join } from 'node:path'
import { BrowserWindow, ipcMain, protocol } from 'electron'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  CONNECTOR_AVATAR_SCHEME,
  GIT_AVATAR_NETWORK_UNAVAILABLE,
  connectorAvatarUrlOf,
  gitAuthorAvatarOf
} from '../../shared/connector-avatar-scheme'
import { fetchWithElectronManualRedirects } from '../host/electron-manual-redirect-fetch'
import { ConnectorAvatarCache } from './connector-avatar-cache'
import { GitAuthorAvatarCache } from './git-author-avatar-cache'

export const CONNECTOR_AVATAR_CUSTOM_SCHEME: Electron.CustomScheme = {
  scheme: CONNECTOR_AVATAR_SCHEME,
  privileges: { standard: true, secure: true }
}

const cache = new ConnectorAvatarCache({
  directory: () => join(getAppEnvironment().getPath('userData'), 'connector-avatars'),
  fetch: fetchWithElectronManualRedirects,
  now: Date.now
})

export async function handleConnectorAvatarRequest(
  request: Request,
  avatars: Pick<ConnectorAvatarCache, 'read'> = cache,
  authorAvatars?: Pick<GitAuthorAvatarCache, 'canRead' | 'read'>
): Promise<Response> {
  const url = connectorAvatarUrlOf(request.url)
  const author = gitAuthorAvatarOf(request.url)
  if (!url && !author) {
    return new Response(null, { status: 404 })
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405 })
  }
  if (author && !authorAvatars?.canRead) {
    return new Response(null, { status: 404 })
  }
  const image = await (
    author ? authorAvatars!.read(author.email, author.size) : avatars.read(url!)
  ).catch(() => null)
  if (!image) {
    return new Response(null, { status: 404 })
  }
  return new Response(request.method === 'HEAD' ? null : new Uint8Array(image.data), {
    headers: {
      'Content-Type': image.mimeType,
      'Content-Length': String(image.data.byteLength),
      'Cache-Control': author ? 'no-store' : 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff'
    }
  })
}

export function installConnectorAvatarProtocolHandler(isGitAvatarEnabled: () => boolean): void {
  const gitAuthors = new GitAuthorAvatarCache({
    directory: () => join(getAppEnvironment().getPath('userData'), 'git-author-avatars'),
    fetch: fetchWithElectronManualRedirects,
    now: Date.now,
    isEnabled: isGitAvatarEnabled,
    onUnavailable: () => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.webContents.isDestroyed()) {
          window.webContents.send(GIT_AVATAR_NETWORK_UNAVAILABLE)
        }
      }
    }
  })
  protocol.handle(CONNECTOR_AVATAR_SCHEME, (request) =>
    handleConnectorAvatarRequest(request, cache, gitAuthors)
  )
  ipcMain.handle(GIT_AVATAR_NETWORK_UNAVAILABLE, () => gitAuthors.unavailable)
  // A data URI for surfaces that load only data images, such as Monaco hovers.
  ipcMain.handle('git:authorAvatarDataUri', async (_event, email: unknown) => {
    const ident = typeof email === 'string' ? email.trim().toLowerCase() : ''
    const image = ident ? await gitAuthors.read(ident, 32).catch(() => null) : null
    return image ? `data:${image.mimeType};base64,${image.data.toString('base64')}` : null
  })
}
