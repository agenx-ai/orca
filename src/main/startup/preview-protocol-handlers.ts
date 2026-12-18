import { ipcMain, protocol } from 'electron'
import {
  CONNECTOR_AVATAR_SCHEME,
  GIT_AVATAR_NETWORK_UNAVAILABLE
} from '../../shared/connector-avatar-scheme'
import { MEDIA_PREVIEW_SCHEME } from '../../shared/file-preview/media-preview-scheme'
import { JIRA_IMAGE_SCHEME } from '../../shared/jira/jira-attachment-image'
import { installDocPreviewProtocolHandler } from '../browser/document-preview/doc-preview-protocol'
import type { JiraAttachmentImageReader } from '../jira/attachments/image-protocol'
import type * as ConnectorAvatarProtocol from '../connector-avatars/connector-avatar-protocol'

let connectorAvatars: typeof ConnectorAvatarProtocol | undefined

/** The protocol-scoped preview handlers, which must exist before any webview attaches. */
export function installPreviewProtocolHandlers(
  readJiraImage?: JiraAttachmentImageReader,
  isGitAvatarEnabled = () => false
): void {
  protocol.handle(MEDIA_PREVIEW_SCHEME, async (request) => {
    const { handleMediaPreviewRequest } = await import('../media/media-preview-protocol')
    return handleMediaPreviewRequest(request)
  })
  protocol.handle(JIRA_IMAGE_SCHEME, async (request) => {
    const { handleJiraImageRequest } = await import('../jira/attachments/image-protocol')
    return handleJiraImageRequest(request, readJiraImage)
  })
  protocol.handle(CONNECTOR_AVATAR_SCHEME, async (request) => {
    connectorAvatars ??= await import('../connector-avatars/connector-avatar-protocol')
    return connectorAvatars.handleConnectorOrGitAuthorAvatarRequest(request, isGitAvatarEnabled)
  })
  // Before any avatar request the module is not loaded, so no Git author fetch has failed.
  ipcMain.handle(
    GIT_AVATAR_NETWORK_UNAVAILABLE,
    () => connectorAvatars?.isGitAuthorAvatarNetworkUnavailable() ?? false
  )
  // A data URI for surfaces that load only data images, such as Monaco hovers.
  ipcMain.handle('git:authorAvatarDataUri', async (_event, email: unknown) => {
    connectorAvatars ??= await import('../connector-avatars/connector-avatar-protocol')
    return connectorAvatars.readGitAuthorAvatarDataUri(email, isGitAvatarEnabled)
  })
  installDocPreviewProtocolHandler()
}
