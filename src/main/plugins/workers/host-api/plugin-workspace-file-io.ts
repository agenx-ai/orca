import { z } from 'zod'
import {
  parseFileWriteResult,
  type FileWriteResult
} from '../../../../shared/file-write/file-write-disk-precondition'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import { STAGED_FILE_SAVE_CHUNK_BYTES } from '../../../../shared/file-write/staged-file-save'
import { REMOTE_RUNTIME_MAX_FILE_WRITE_CONTENT_BYTES } from '../../../../shared/remote-runtime/remote-runtime-memory-limits'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import {
  PLUGIN_WORKSPACE_DIR_ENTRY_LIMIT,
  PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES,
  PLUGIN_WORKSPACE_FILE_TEXT_CHUNK_BYTES,
  PLUGIN_WORKSPACE_FILE_TEXT_MAX_BYTES,
  PLUGIN_WORKSPACE_FILE_WRITE_BASE64_MAX_BYTES
} from '../../../../shared/plugins/workers/plugin-host-api-workspace-files'
import type { PluginHostMethodContext } from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'
import {
  TOO_LARGE_MESSAGE,
  callCleanup,
  callMutation,
  callRoute,
  type WorkspaceFileRoute
} from './plugin-workspace-file-route'

const NOT_UTF8_MESSAGE = 'the file is not valid UTF-8 text'

const fileStatAnswer = lazyZodSchema(() =>
  z.object({
    size: z.number().int().nonnegative(),
    isDirectory: z.boolean()
  })
)
const readChunkAnswer = lazyZodSchema(() =>
  z.object({
    contentBase64: z.string(),
    bytesRead: z.number().int().nonnegative(),
    eof: z.boolean()
  })
)
const dirEntryAnswer = lazyZodSchema(() =>
  z.object({
    name: z.string(),
    isDirectory: z.boolean(),
    isSymlink: z.boolean()
  })
)
const dirReadAnswer = lazyZodSchema(() =>
  z.union([
    z.array(dirEntryAnswer),
    z.object({
      entries: z.array(dirEntryAnswer),
      total: z.number().int().nonnegative().optional(),
      hasMore: z.boolean().optional()
    })
  ])
)
const markdownDocumentsAnswer = lazyZodSchema(() =>
  z.array(
    z.object({
      relativePath: z.string(),
      basename: z.string(),
      name: z.string()
    })
  )
)
const uploadBeginAnswer = lazyZodSchema(() => z.object({ saveId: z.string().min(1) }))
const saveBeginAnswer = lazyZodSchema(() => z.object({ saveId: z.string().min(1) }))

export type DirectoryListing = {
  entries: { name: string; isDirectory: boolean; isSymlink: boolean }[]
  truncated: boolean
}

export async function statPath(
  route: WorkspaceFileRoute,
  ctx: PluginHostMethodContext,
  relativePath: string
): Promise<{ size: number; isDirectory: boolean }> {
  return fileStatAnswer.parse(
    await callRoute(route, ctx, 'files.stat', {
      worktree: route.selector,
      relativePath
    })
  )
}

export async function readWholeTextFile(
  route: WorkspaceFileRoute,
  ctx: PluginHostMethodContext,
  relativePath: string
): Promise<{ content: string; signature: string }> {
  const address = { worktree: route.selector, relativePath }
  const stat = await statPath(route, ctx, relativePath)
  if (stat.isDirectory) {
    throw new PluginHostCallError('action_failed', 'the path is a folder, not a file')
  }
  if (stat.size > PLUGIN_WORKSPACE_FILE_TEXT_MAX_BYTES) {
    throw new PluginHostCallError('too_large', TOO_LARGE_MESSAGE)
  }
  const parts: Buffer[] = []
  let total = 0
  let offset = 0
  for (;;) {
    const chunk = readChunkAnswer.parse(
      await callRoute(route, ctx, 'files.readChunk', {
        ...address,
        offset,
        length: PLUGIN_WORKSPACE_FILE_TEXT_CHUNK_BYTES
      })
    )
    const bytes = Buffer.from(chunk.contentBase64, 'base64')
    total += bytes.length
    if (total > PLUGIN_WORKSPACE_FILE_TEXT_MAX_BYTES) {
      throw new PluginHostCallError('too_large', TOO_LARGE_MESSAGE)
    }
    parts.push(bytes)
    if (chunk.eof) {
      break
    }
    if (chunk.bytesRead === 0 || bytes.length === 0) {
      throw new PluginHostCallError('action_failed', 'the file read made no progress')
    }
    offset += chunk.bytesRead
  }
  const buffer = Buffer.concat(parts, total)
  const content = buffer.toString('utf8')
  // Why: a decode that dropped bytes must not become a save target with a bogus signature.
  if (!Buffer.from(content, 'utf8').equals(buffer)) {
    throw new PluginHostCallError('action_failed', NOT_UTF8_MESSAGE)
  }
  return { content, signature: getDiskBaselineSignature(content) }
}

export function mapWriteResult(
  result: FileWriteResult
): { ok: true; unchanged?: boolean } | { ok: false; conflict: 'changed' | 'missing' | 'not-utf8' } {
  return result.ok
    ? { ok: true, ...(result.unchanged === true ? { unchanged: true } : {}) }
    : { ok: false, conflict: result.diskConflict }
}

/** Whether one `files.writeIfUnchanged` request carries `content` inside the remote frame cap. */
export function contentFitsRemoteRequest(content: string): boolean {
  // Why: one UTF-16 unit escapes to at most 6 bytes, so most saves skip encoding.
  if (content.length * 6 + 2 <= REMOTE_RUNTIME_MAX_FILE_WRITE_CONTENT_BYTES) {
    return true
  }
  return (
    Buffer.byteLength(JSON.stringify(content), 'utf8') <=
    REMOTE_RUNTIME_MAX_FILE_WRITE_CONTENT_BYTES
  )
}

/** A large conditional text save: chunks reach a temp file, then one commit enforces the signature. */
export async function writeTextStaged(
  route: WorkspaceFileRoute,
  ctx: PluginHostMethodContext,
  relativePath: string,
  content: string,
  expectedSignature: string
): Promise<FileWriteResult> {
  const bytes = Buffer.from(content, 'utf8')
  const begin = saveBeginAnswer.parse(
    await callMutation(route, ctx, 'files.saveBegin', {
      worktree: route.selector,
      relativePath,
      totalBytes: bytes.length
    })
  )
  try {
    for (let offset = 0; offset < bytes.length; offset += STAGED_FILE_SAVE_CHUNK_BYTES) {
      ctx.scope.assertActive()
      await callRoute(route, ctx, 'files.saveChunk', {
        saveId: begin.saveId,
        offset,
        contentBase64: bytes
          .subarray(offset, offset + STAGED_FILE_SAVE_CHUNK_BYTES)
          .toString('base64')
      })
    }
    ctx.scope.assertActive()
    return parseFileWriteResult(
      await callRoute(route, ctx, 'files.saveCommit', {
        saveId: begin.saveId,
        diskPrecondition: { expectedSignature, requireLosslessUtf8: true }
      })
    )
  } catch (error) {
    await callCleanup(route, ctx, 'files.saveAbort', { saveId: begin.saveId })
    throw error
  }
}

function base64Chunks(contentBase64: string): { offset: number; contentBase64: string }[] {
  const bytes = Buffer.from(contentBase64, 'base64')
  if (bytes.length > PLUGIN_WORKSPACE_FILE_WRITE_BASE64_MAX_BYTES) {
    throw new PluginHostCallError('too_large', TOO_LARGE_MESSAGE)
  }
  const chunks: { offset: number; contentBase64: string }[] = []
  for (let offset = 0; offset < bytes.length; offset += STAGED_FILE_SAVE_CHUNK_BYTES) {
    chunks.push({
      offset,
      contentBase64: bytes
        .subarray(offset, offset + STAGED_FILE_SAVE_CHUNK_BYTES)
        .toString('base64')
    })
  }
  return chunks
}

export async function writeBase64Staged(
  route: WorkspaceFileRoute,
  ctx: PluginHostMethodContext,
  relativePath: string,
  contentBase64: string
): Promise<{ ok: true }> {
  const chunks = base64Chunks(contentBase64)
  const bytes = Buffer.from(contentBase64, 'base64')
  const begin = uploadBeginAnswer.parse(
    await callMutation(route, ctx, 'files.uploadBegin', {
      worktree: route.selector,
      relativePath,
      totalBytes: bytes.length
    })
  )
  try {
    for (const chunk of chunks) {
      ctx.scope.assertActive()
      await callRoute(route, ctx, 'files.saveChunk', {
        saveId: begin.saveId,
        offset: chunk.offset,
        contentBase64: chunk.contentBase64
      })
    }
    ctx.scope.assertActive()
    await callRoute(route, ctx, 'files.uploadCommit', { saveId: begin.saveId })
  } catch (error) {
    await callCleanup(route, ctx, 'files.saveAbort', { saveId: begin.saveId })
    throw error
  }
  return { ok: true as const }
}

export async function readBase64Chunk(
  route: WorkspaceFileRoute,
  ctx: PluginHostMethodContext,
  relativePath: string,
  offset: number,
  length: number | undefined
): Promise<{ contentBase64: string; bytesRead: number; eof: boolean }> {
  return readChunkAnswer.parse(
    await callRoute(route, ctx, 'files.readChunk', {
      worktree: route.selector,
      relativePath,
      offset,
      length: length ?? PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES
    })
  )
}

/**
 * One folder page. A host with the paged reply answers `{ entries, total, hasMore }`; an older
 * host drops `limit` and answers the bare array, which is cut here instead of failing the call.
 */
export async function readDirPage(
  route: WorkspaceFileRoute,
  ctx: PluginHostMethodContext,
  relativePath: string,
  limit = PLUGIN_WORKSPACE_DIR_ENTRY_LIMIT
): Promise<DirectoryListing> {
  const answer = dirReadAnswer.parse(
    await callRoute(route, ctx, 'files.readDir', {
      worktree: route.selector,
      relativePath,
      limit
    })
  )
  const entries = (Array.isArray(answer) ? answer : answer.entries).slice(0, limit)
  return {
    entries: entries.map(({ name, isDirectory, isSymlink }) => ({
      name,
      isDirectory,
      isSymlink
    })),
    truncated: Array.isArray(answer)
      ? answer.length > entries.length
      : answer.hasMore === true || (answer.total ?? 0) > entries.length
  }
}

export async function listMarkdownDocuments(
  route: WorkspaceFileRoute,
  ctx: PluginHostMethodContext
): Promise<{ relativePath: string; basename: string; name: string }[]> {
  const documents = markdownDocumentsAnswer.parse(
    await callRoute(route, ctx, 'files.listMarkdownDocuments', {
      worktree: route.selector
    })
  )
  // Only workspace-relative paths leave the host; `filePath` is dropped.
  return documents.map(({ relativePath, basename, name }) => ({ relativePath, basename, name }))
}
