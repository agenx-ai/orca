import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isValidRuntimeFileBase64 } from '../../rpc-contract/filesystem/files-mutation-params'
import { pluginWorkspaceIdSchema } from './plugin-host-api-workspace-methods'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** A workspace file path: `/`-separated, relative, with no empty, `.` or `..` segment. */
export const PLUGIN_WORKSPACE_FILE_PATH_MAX = 4096
/** A complete text read or write must stay inside this many UTF-8 bytes. */
export const PLUGIN_WORKSPACE_FILE_TEXT_MAX_BYTES = 1024 * 1024
/** Raw bytes per full-read `files.readChunk` call. */
export const PLUGIN_WORKSPACE_FILE_TEXT_CHUNK_BYTES = 512 * 1024
/** Raw bytes per `workspaceFiles.readBase64` reply; base64 stays inside the worker post budget. */
export const PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES = 128 * 1024
/** The largest file `workspaceFiles.writeBase64` accepts. */
export const PLUGIN_WORKSPACE_FILE_WRITE_BASE64_MAX_BYTES = 5 * 1024 * 1024
/** One `workspaceFiles.readDir` page; the runtime's own directory page limit. */
export const PLUGIN_WORKSPACE_DIR_ENTRY_LIMIT = 5_000

const workspaceId = pluginWorkspaceIdSchema

/** Whether `path` names a file or folder inside the workspace, never the root or an escape. */
export function isPluginWorkspaceFilePath(path: string): boolean {
  if (path.length === 0 || path.length > PLUGIN_WORKSPACE_FILE_PATH_MAX || path.includes('\0')) {
    return false
  }
  // `/`-separated only: a backslash stays a literal name on POSIX and a separator on Windows.
  if (path.includes('\\') || path.startsWith('/') || /^[a-zA-Z]:/.test(path)) {
    return false
  }
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

const relativePath = lazyZodSchema(() =>
  z
    .string()
    .min(1)
    .max(PLUGIN_WORKSPACE_FILE_PATH_MAX)
    .refine(isPluginWorkspaceFilePath, 'path must be relative and inside the workspace')
)

const readParams = lazyZodSchema(() => z.strictObject({ workspaceId, relativePath }))
const readResult = lazyZodSchema(() =>
  z.object({
    content: z.string(),
    /** What `writeIfUnchanged` takes; the same FNV signature the runtime compares on disk. */
    signature: z.string().min(1).max(64)
  })
)

const writeIfUnchangedParams = lazyZodSchema(() =>
  z.strictObject({
    workspaceId,
    relativePath,
    content: z.string().max(PLUGIN_WORKSPACE_FILE_TEXT_MAX_BYTES),
    /** A complete signature from `workspaceFiles.read`; never an empty or partial one. */
    expectedSignature: z.string().min(1).max(64)
  })
)
const writeIfUnchangedResult = lazyZodSchema(() =>
  z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), unchanged: z.boolean().optional() }),
    z.object({ ok: z.literal(false), conflict: z.enum(['changed', 'missing', 'not-utf8']) })
  ])
)

const readBase64Params = lazyZodSchema(() =>
  z.strictObject({
    workspaceId,
    relativePath,
    offset: z.number().int().nonnegative(),
    /** Raw bytes; absent reads one maximum chunk. */
    length: z
      .number()
      .int()
      .positive()
      .max(PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES)
      .optional()
  })
)
const readBase64Result = lazyZodSchema(() =>
  z.object({
    contentBase64: z.string(),
    bytesRead: z.number().int().nonnegative(),
    eof: z.boolean()
  })
)

const writeBase64Params = lazyZodSchema(() =>
  z.strictObject({
    workspaceId,
    relativePath,
    // Why +2: the bound still admits a file two bytes over the limit so the handler answers `too_large`;
    // a far larger payload is not a file this API takes and fails params before buffering it.
    contentBase64: z
      .string()
      .max(Math.ceil((PLUGIN_WORKSPACE_FILE_WRITE_BASE64_MAX_BYTES + 2) / 3) * 4)
      .refine(isValidRuntimeFileBase64, 'File content must be base64')
  })
)
export const DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX = '.orca-board'

const watchStartParams = lazyZodSchema(() =>
  z.strictObject({ workspaceId, watchPrefix: relativePath.optional() })
)
const watchId = lazyZodSchema(() => z.uuid())
const watchStartResult = lazyZodSchema(() => z.object({ watchId }))
const watchStopParams = lazyZodSchema(() => z.strictObject({ watchId }))

const writeOkResult = lazyZodSchema(() => z.object({ ok: z.literal(true) }))

const readDirParams = lazyZodSchema(() =>
  z.strictObject({
    workspaceId,
    /** Absent or empty lists the workspace root. */
    relativePath: z
      .string()
      .max(PLUGIN_WORKSPACE_FILE_PATH_MAX)
      .refine((path) => path === '' || isPluginWorkspaceFilePath(path), 'invalid directory path')
      .optional()
  })
)
const readDirResult = lazyZodSchema(() =>
  z.object({
    entries: z
      .array(
        z.object({
          name: z.string().min(1).max(PLUGIN_WORKSPACE_FILE_PATH_MAX),
          isDirectory: z.boolean(),
          isSymlink: z.boolean()
        })
      )
      .max(PLUGIN_WORKSPACE_DIR_ENTRY_LIMIT),
    /** More entries exist than this reply holds. */
    truncated: z.boolean()
  })
)

const listMarkdownDocumentsParams = lazyZodSchema(() => z.strictObject({ workspaceId }))
const listMarkdownDocumentsResult = lazyZodSchema(() =>
  z.object({
    documents: z.array(
      z.object({
        relativePath,
        basename: z.string().min(1).max(PLUGIN_WORKSPACE_FILE_PATH_MAX),
        name: z.string().max(PLUGIN_WORKSPACE_FILE_PATH_MAX)
      })
    )
  })
)

const createDirParams = lazyZodSchema(() => z.strictObject({ workspaceId, relativePath }))

const renameParams = lazyZodSchema(() =>
  z.strictObject({
    workspaceId,
    oldRelativePath: relativePath,
    newRelativePath: relativePath
  })
)

const deleteParams = lazyZodSchema(() =>
  z.strictObject({
    workspaceId,
    relativePath,
    /** A non-empty folder needs this; the host refuses a recursive delete otherwise. */
    recursive: z.boolean().optional()
  })
)

/**
 * Host API 1.11: read and write workspace files through the host that owns each workspace.
 * Paths are always workspace-relative; absolute host paths never cross this surface.
 */
export const PLUGIN_WORKSPACE_FILES_API = {
  'workspaceFiles.watchStart': spec({
    summary:
      'Starts watching a workspace directory (default `.orca-board`) and returns a watch id once ready. Replaces this worker’s previous watch for the same workspace id. Requires a `workspace.files.changed` manifest subscription.',
    since: 12,
    scope: 'any-workspace',
    capability: 'files:read',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: watchStartParams,
    result: watchStartResult
  }),
  'workspaceFiles.watchStop': spec({
    summary: 'Stops this worker’s watch by id. An already stopped or replaced watch is a no-op.',
    since: 12,
    scope: 'plugin-private',
    capability: 'files:read',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: watchStopParams,
    result: writeOkResult
  }),
  'workspaceFiles.read': spec({
    summary:
      'Reads one text file of a workspace, local or paired server, and returns its full content and a signature for `workspaceFiles.writeIfUnchanged`; files above 1 MiB are refused.',
    since: 11,
    scope: 'any-workspace',
    capability: 'files:read',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: readParams,
    result: readResult
  }),
  'workspaceFiles.writeIfUnchanged': spec({
    summary:
      'Writes a text file only while it still matches the signature `workspaceFiles.read` returned; a changed, missing or non-UTF-8 file is reported as a conflict and never overwritten.',
    since: 11,
    scope: 'any-workspace',
    capability: 'files:write',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: writeIfUnchangedParams,
    result: writeIfUnchangedResult
  }),
  'workspaceFiles.readBase64': spec({
    summary:
      'Reads one chunk of a workspace file as base64 (at most 128 KiB of raw bytes); `eof` says when the caller has the whole file.',
    since: 11,
    scope: 'any-workspace',
    capability: 'files:read',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: readBase64Params,
    result: readBase64Result
  }),
  'workspaceFiles.writeBase64': spec({
    summary:
      'Writes a workspace file from base64 content (at most 5 MiB), uploaded in chunks and committed once; an existing file is never replaced.',
    since: 11,
    scope: 'any-workspace',
    capability: 'files:write',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: writeBase64Params,
    result: writeOkResult
  }),
  'workspaceFiles.readDir': spec({
    summary: 'Lists one folder of a workspace by entry name, never by a host path.',
    since: 11,
    scope: 'any-workspace',
    capability: 'files:read',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: readDirParams,
    result: readDirResult
  }),
  'workspaceFiles.listMarkdownDocuments': spec({
    summary: 'Lists the Markdown documents of a workspace as workspace-relative paths.',
    since: 11,
    scope: 'any-workspace',
    capability: 'files:read',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: listMarkdownDocumentsParams,
    result: listMarkdownDocumentsResult
  }),
  'workspaceFiles.createDir': spec({
    summary:
      'Creates one folder of a workspace; its parent must already exist and be inside the same workspace.',
    since: 11,
    scope: 'any-workspace',
    capability: 'files:write',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: createDirParams,
    result: writeOkResult
  }),
  'workspaceFiles.rename': spec({
    summary:
      'Renames one file or folder of a workspace; both paths must stay inside the same workspace and the destination must not exist.',
    since: 11,
    scope: 'any-workspace',
    capability: 'files:write',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: renameParams,
    result: writeOkResult
  }),
  'workspaceFiles.delete': spec({
    summary:
      'Deletes one file or folder of a workspace, permanently; a non-empty folder needs `recursive`.',
    since: 11,
    scope: 'any-workspace',
    capability: 'files:write',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: deleteParams,
    result: writeOkResult
  })
}
