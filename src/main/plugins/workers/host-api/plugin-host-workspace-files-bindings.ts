import { PLUGIN_HOST_API } from '../../../../shared/plugins/workers/plugin-host-api'
import { PLUGIN_WORKSPACE_FILE_TEXT_MAX_BYTES } from '../../../../shared/plugins/workers/plugin-host-api-workspace-files'
import {
  FILE_WRITE_DISK_PRECONDITION_RUNTIME_CAPABILITY,
  FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY,
  parseFileWriteResult
} from '../../../../shared/file-write/file-write-disk-precondition'
import { FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY } from '../../../../shared/file-access/files-runtime-capabilities'
import {
  STAGED_FILE_SAVE_RUNTIME_CAPABILITY,
  STAGED_FILE_UPLOAD_RUNTIME_CAPABILITY
} from '../../../../shared/file-write/staged-file-save'
import { REMOTE_RUNTIME_SHARED_CONTROL_CAPABILITY } from '../../../../shared/remote-runtime/protocol/host-runtime-capabilities'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'
import {
  TOO_LARGE_MESSAGE,
  assertLocalPaths,
  assertRemoteCapabilities,
  callMutation,
  resolveWorkspaceRoute
} from './plugin-workspace-file-route'
import {
  contentFitsRemoteRequest,
  listMarkdownDocuments,
  mapWriteResult,
  readBase64Chunk,
  readDirPage,
  readWholeTextFile,
  statPath,
  writeBase64Staged,
  writeTextStaged
} from './plugin-workspace-file-io'

const api = PLUGIN_HOST_API

export const PLUGIN_WORKSPACE_FILES_HANDLERS = {
  'workspaceFiles.read': bind(
    api['workspaceFiles.read'],
    async ({ workspaceId, relativePath }, ctx) => {
      const route = await resolveWorkspaceRoute(ctx, workspaceId)
      await assertLocalPaths(route, [relativePath])
      return readWholeTextFile(route, ctx, relativePath)
    }
  ),
  'workspaceFiles.writeIfUnchanged': bind(
    api['workspaceFiles.writeIfUnchanged'],
    async ({ workspaceId, relativePath, content, expectedSignature }, ctx) => {
      if (Buffer.byteLength(content, 'utf8') > PLUGIN_WORKSPACE_FILE_TEXT_MAX_BYTES) {
        throw new PluginHostCallError('too_large', TOO_LARGE_MESSAGE)
      }
      const route = await resolveWorkspaceRoute(ctx, workspaceId)
      await assertLocalPaths(route, [relativePath])
      const staged = route.kind === 'runtime' && !contentFitsRemoteRequest(content)
      if (route.kind === 'runtime') {
        await assertRemoteCapabilities(route, ctx, [
          FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY,
          FILE_WRITE_DISK_PRECONDITION_RUNTIME_CAPABILITY,
          // Why: lossless saves need the host that can refuse a non-UTF-8 file, not just a signature.
          FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY,
          ...(staged
            ? [STAGED_FILE_SAVE_RUNTIME_CAPABILITY, REMOTE_RUNTIME_SHARED_CONTROL_CAPABILITY]
            : [])
        ])
        if (staged) {
          return mapWriteResult(
            await writeTextStaged(route, ctx, relativePath, content, expectedSignature)
          )
        }
      }
      const result = await callMutation(route, ctx, 'files.writeIfUnchanged', {
        worktree: route.selector,
        relativePath,
        content,
        diskPrecondition: {
          expectedSignature,
          // The host refuses bytes it cannot round-trip rather than converting them unasked.
          requireLosslessUtf8: true
        }
      })
      return mapWriteResult(parseFileWriteResult(result))
    }
  ),
  'workspaceFiles.readBase64': bind(
    api['workspaceFiles.readBase64'],
    async ({ workspaceId, relativePath, offset, length }, ctx) => {
      const route = await resolveWorkspaceRoute(ctx, workspaceId)
      await assertLocalPaths(route, [relativePath])
      return readBase64Chunk(route, ctx, relativePath, offset, length)
    }
  ),
  'workspaceFiles.writeBase64': bind(
    api['workspaceFiles.writeBase64'],
    async ({ workspaceId, relativePath, contentBase64 }, ctx) => {
      const route = await resolveWorkspaceRoute(ctx, workspaceId)
      await assertLocalPaths(route, [relativePath])
      if (route.kind === 'runtime') {
        await assertRemoteCapabilities(route, ctx, [
          FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY,
          STAGED_FILE_UPLOAD_RUNTIME_CAPABILITY,
          REMOTE_RUNTIME_SHARED_CONTROL_CAPABILITY
        ])
      }
      return writeBase64Staged(route, ctx, relativePath, contentBase64)
    }
  ),
  'workspaceFiles.readDir': bind(
    api['workspaceFiles.readDir'],
    async ({ workspaceId, relativePath }, ctx) => {
      const route = await resolveWorkspaceRoute(ctx, workspaceId)
      const directory = relativePath ?? ''
      await assertLocalPaths(route, [directory])
      return readDirPage(route, ctx, directory)
    }
  ),
  'workspaceFiles.listMarkdownDocuments': bind(
    api['workspaceFiles.listMarkdownDocuments'],
    async ({ workspaceId }, ctx) => {
      const route = await resolveWorkspaceRoute(ctx, workspaceId)
      return { documents: await listMarkdownDocuments(route, ctx) }
    }
  ),
  'workspaceFiles.createDir': bind(
    api['workspaceFiles.createDir'],
    async ({ workspaceId, relativePath }, ctx) => {
      const route = await resolveWorkspaceRoute(ctx, workspaceId)
      await assertLocalPaths(route, [relativePath])
      if (route.kind === 'runtime') {
        await assertRemoteCapabilities(route, ctx, [FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY])
      }
      await callMutation(route, ctx, 'files.createDirNoClobber', {
        worktree: route.selector,
        relativePath
      })
      return { ok: true as const }
    }
  ),
  'workspaceFiles.rename': bind(
    api['workspaceFiles.rename'],
    async ({ workspaceId, oldRelativePath, newRelativePath }, ctx) => {
      const route = await resolveWorkspaceRoute(ctx, workspaceId)
      await assertLocalPaths(route, [oldRelativePath, newRelativePath])
      if (route.kind === 'runtime') {
        await assertRemoteCapabilities(route, ctx, [FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY])
      }
      await callMutation(route, ctx, 'files.rename', {
        worktree: route.selector,
        oldRelativePath,
        newRelativePath
      })
      return { ok: true as const }
    }
  ),
  'workspaceFiles.delete': bind(
    api['workspaceFiles.delete'],
    async ({ workspaceId, relativePath, recursive }, ctx) => {
      const route = await resolveWorkspaceRoute(ctx, workspaceId)
      await assertLocalPaths(route, [relativePath])
      if (route.kind === 'runtime') {
        await assertRemoteCapabilities(route, ctx, [FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY])
      }
      let recursiveDelete = recursive === true
      if (!recursiveDelete) {
        const stat = await statPath(route, ctx, relativePath)
        if (stat.isDirectory) {
          const page = await readDirPage(route, ctx, relativePath, 1)
          if (page.entries.length > 0) {
            throw new PluginHostCallError('conflict', 'the folder is not empty')
          }
          // Why recursive: removing an empty folder without it reports EISDIR.
          recursiveDelete = true
        }
      }
      await callMutation(route, ctx, 'files.delete', {
        worktree: route.selector,
        relativePath,
        recursive: recursiveDelete
      })
      return { ok: true as const }
    }
  )
} satisfies Record<string, BoundPluginHostMethod>
