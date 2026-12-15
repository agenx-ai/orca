import * as path from 'node:path'
import type { GitDiffResult } from '../../../../shared/git/diff/git-diff-compare-types'
import { gitDiffEncodingKey } from '../../../../shared/git/diff/git-diff-encoding'
import { joinWslUncGitPath } from '../../../../shared/file-access/wsl-paths'
import { resolveWorktreeHostPath } from '../../../../shared/git/metadata/git-metadata-path'
import { stableInFlightKey } from '../../../../shared/concurrency/in-flight-promise-dedupe'
import { gitReportedPath } from '../git-pathspec'
import { gitRuntimeOptionsKey } from '../git-runtime-options-cache-key'
import { gitDiffReadDedupe, settledDiffCache } from '../git-read-cache-invalidation'
import { addGitattributesStampPaths } from '../input-stamps/gitattributes-stamp-paths'
import { readStampedGitConfig } from '../input-stamps/stamped-git-config'
import {
  readHostFilesStamp,
  readWorktreePathsDiffStamp,
  type WorktreeDiffStamp
} from '../input-stamps/worktree-diff-stamp'
import { buildDiffResult, isImageOrPdfPreviewPath } from './diff-result'
import {
  blobConversion,
  type GitBlobReadResult,
  type GitDiffReadOptions,
  readGitBlobAtIndexPath,
  readGitBlobAtOidPath,
  readWorkingTreeFile
} from './git-blob-read'
import {
  findContainingSubmodule,
  listSubmodulePaths,
  resolveSubmoduleWorktreePath
} from '../submodules/submodule-paths'
import {
  readGitlinkOidFromIndex,
  readGitlinkOidFromTree,
  readWorkingSubmoduleHead
} from '../submodules/submodule-gitlink-oid'
import {
  buildSubmoduleInnerCommitRangeDiff,
  buildSubmodulePointerDiff
} from '../submodules/submodule-diff'

type FileDiffOptions = GitDiffReadOptions & { oldPath?: string }

export async function getDiff(
  worktreePath: string,
  filePath: string,
  staged: boolean,
  compareAgainstHead = false,
  options: FileDiffOptions = {}
): Promise<GitDiffResult> {
  const readKey = stableInFlightKey([
    'diff',
    worktreePath,
    filePath,
    staged,
    compareAgainstHead,
    staged ? (options.oldPath ?? null) : null,
    gitDiffEncodingKey(options),
    ...gitRuntimeOptionsKey(options)
  ])
  // Register before any await so concurrent reads also coalesce settled-cache lookup I/O.
  return gitDiffReadDedupe.run(readKey, () =>
    loadDiffThroughSettledCache(
      readKey,
      worktreePath,
      filePath,
      staged,
      compareAgainstHead,
      options
    )
  )
}

/** Reuse only proven inputs; stamp before reading so later state changes invalidate the cached result. */
async function loadDiffThroughSettledCache(
  readKey: string,
  worktreePath: string,
  filePath: string,
  staged: boolean,
  compareAgainstHead: boolean,
  options: FileDiffOptions
): Promise<GitDiffResult> {
  // Start the mutation fence before awaited stats so writes during stamp collection also invalidate the read.
  const readGeneration = settledDiffCache.beginRead()
  const hasCachedDiff = settledDiffCache.peek(readKey) !== undefined
  const stamp = await readFileDiffStamp(worktreePath, filePath, staged, options, hasCachedDiff)
  const cached = settledDiffCache.get(readKey, stamp)
  if (cached) {
    return cached
  }
  const loaded = await loadDiff(worktreePath, filePath, staged, compareAgainstHead, options)
  if (loaded.reusable) {
    settledDiffCache.set(readKey, stamp, loaded.result, readGeneration)
  }
  return loaded.result
}

/** Besides HEAD, index and file, a raw result depends on whether config and attributes give a side a textconv driver. */
async function readFileDiffStamp(
  worktreePath: string,
  filePath: string,
  staged: boolean,
  options: FileDiffOptions,
  revalidateAgedConfigByStat: boolean
): Promise<WorktreeDiffStamp | null> {
  const [baseStamp, textconvStamp] = await Promise.all([
    // A staged diff compares HEAD to the index, so the working tree is not one of its inputs.
    readWorktreePathsDiffStamp(worktreePath, staged ? [] : [filePath], options),
    readConversionInputsStamp(worktreePath, filePath, staged, options, revalidateAgedConfigByStat)
  ])
  if (!baseStamp || !textconvStamp) {
    return null
  }
  return {
    value: JSON.stringify([baseStamp.value, textconvStamp.value]),
    newestTimestampMs: Math.max(baseStamp.newestTimestampMs, textconvStamp.newestTimestampMs),
    capturedAtMs: Math.min(baseStamp.capturedAtMs, textconvStamp.capturedAtMs)
  }
}

/** Checkout filters can affect previewable files even without a textconv driver. */
async function readConversionInputsStamp(
  worktreePath: string,
  filePath: string,
  staged: boolean,
  options: FileDiffOptions,
  revalidateAgedConfigByStat: boolean
): Promise<WorktreeDiffStamp | null> {
  if (
    staged &&
    isImageOrPdfPreviewPath(filePath) &&
    (options.oldPath === undefined || isImageOrPdfPreviewPath(options.oldPath))
  ) {
    return { value: '[]', newestTimestampMs: Number.NEGATIVE_INFINITY, capturedAtMs: Date.now() }
  }
  // Revalidates the config files it was read from; null where the host cannot stamp them (WSL Git).
  const config = await readStampedGitConfig(worktreePath, options, {
    revalidateAgedByStat: revalidateAgedConfigByStat
  })
  if (staged && !config?.diffTextconvDrivers.size) {
    return { value: '[]', newestTimestampMs: Number.NEGATIVE_INFINITY, capturedAtMs: Date.now() }
  }
  if (!config) {
    return null
  }
  const hostWorktreePath = resolveWorktreeHostPath(worktreePath, options)
  if (!hostWorktreePath) {
    return null
  }
  const gitattributesPaths = new Set<string>()
  // Windows callers pass backslash-separated paths; the ancestor walk splits on '/'.
  addGitattributesStampPaths(gitattributesPaths, gitReportedPath(filePath, worktreePath, options))
  if (staged && options.oldPath !== undefined) {
    addGitattributesStampPaths(
      gitattributesPaths,
      gitReportedPath(options.oldPath, worktreePath, options)
    )
  }
  const attributesStamp = await readHostFilesStamp([
    ...[...gitattributesPaths].map((repoPath) => path.join(hostWorktreePath, repoPath)),
    ...config.attributeFiles
  ])
  return (
    attributesStamp && {
      ...attributesStamp,
      value: JSON.stringify([[...config.diffTextconvDrivers].sort(), attributesStamp.value])
    }
  )
}

/** Submodule routes and failed blob reads cannot prove this repo's stamped state reusable. */
type LoadedDiff = { result: GitDiffResult; reusable: boolean }

async function loadDiff(
  worktreePath: string,
  filePath: string,
  staged: boolean,
  compareAgainstHead: boolean,
  options: FileDiffOptions
): Promise<LoadedDiff> {
  // Gitlinks are not blobs: route root paths to pointer diffs and inner paths to submodule reads.
  const submodulePaths = await listSubmodulePaths(worktreePath, options)
  if (submodulePaths.length > 0) {
    const normalizedFilePath = gitReportedPath(filePath, worktreePath, options).replace(/\/+$/, '')
    const matchedSubmodule = findContainingSubmodule(submodulePaths, normalizedFilePath)
    if (matchedSubmodule) {
      // Validate .gitmodules paths so crafted entries cannot escape the worktree.
      const submoduleWorktreePath = resolveSubmoduleWorktreePath(worktreePath, matchedSubmodule)
      if (normalizedFilePath === matchedSubmodule) {
        return notReusable(
          await buildSubmodulePointerDiff(
            worktreePath,
            matchedSubmodule,
            staged,
            compareAgainstHead,
            options,
            submoduleWorktreePath
          )
        )
      }
      const innerPath = normalizedFilePath.slice(matchedSubmodule.length + 1)
      const fromOid = staged
        ? await readGitlinkOidFromTree(worktreePath, 'HEAD', matchedSubmodule, options)
        : (await readGitlinkOidFromIndex(worktreePath, matchedSubmodule, options)) ||
          (await readGitlinkOidFromTree(worktreePath, 'HEAD', matchedSubmodule, options))
      const toOid = staged
        ? await readGitlinkOidFromIndex(worktreePath, matchedSubmodule, options)
        : await readWorkingSubmoduleHead(submoduleWorktreePath, options)
      // A moved gitlink represents committed changes even when the submodule worktree is clean.
      if (fromOid && toOid && fromOid !== toOid) {
        return notReusable(
          await buildSubmoduleInnerCommitRangeDiff(
            submoduleWorktreePath,
            innerPath,
            fromOid,
            toOid,
            options,
            // The unstaged route is editable, so it shows checkout bytes.
            staged ? 'textconv' : 'checkout'
          )
        )
      }
      // The inner read stamps and caches against the submodule's own repo state.
      return notReusable(
        await getDiff(submoduleWorktreePath, innerPath, staged, compareAgainstHead, {
          ...options,
          oldPath: undefined
        })
      )
    }
  }

  const conversion = blobConversion(
    worktreePath,
    filePath,
    options,
    // The working-tree side is editable, so show the Git side as checkout would write it.
    staged ? 'textconv' : 'checkout'
  )
  const leftConversion =
    staged && options.oldPath !== undefined
      ? blobConversion(worktreePath, options.oldPath, options)
      : conversion

  let blobs: [GitBlobReadResult, GitBlobReadResult]
  try {
    if (staged) {
      blobs = await Promise.all([
        readGitBlobAtOidPath(
          worktreePath,
          'HEAD',
          options.oldPath ?? filePath,
          options,
          leftConversion
        ),
        readGitBlobAtIndexPath(worktreePath, filePath, options, conversion, true)
      ])
    } else {
      // A path missing from the index (untracked, even if HEAD has it) has an empty left side.
      // WSL Git can use a Linux cwd while Node needs its Win32 spelling.
      const hostWorktreePath = resolveWorktreeHostPath(worktreePath, options)
      blobs = await Promise.all([
        compareAgainstHead
          ? readGitBlobAtOidPath(worktreePath, 'HEAD', filePath, options, conversion)
          : readGitBlobAtIndexPath(worktreePath, filePath, options, conversion),
        hostWorktreePath
          ? readWorkingTreeFile(
              joinWslUncGitPath(
                hostWorktreePath,
                gitReportedPath(filePath, worktreePath, options)
              ) ?? path.join(hostWorktreePath, filePath),
              options
            )
          : Promise.resolve(UNSPELLABLE_WORKING_TREE_READ)
      ])
    }
  } catch {
    return notReusable(buildDiffResult('', '', false, false, filePath))
  }

  const [left, right] = blobs
  const result = buildDiffResult(
    left.content,
    right.content,
    left.isBinary,
    right.isBinary,
    filePath,
    left.tooLarge === true || right.tooLarge === true
  )
  // Converted output depends on config, keys and tools the stamp doesn't cover.
  const reusable =
    !left.failed &&
    !right.failed &&
    !(await conversion.hasDriver) &&
    !(await leftConversion.hasDriver)
  // Mark proven deletions so previewers can distinguish them from failed empty reads.
  if (result.kind === 'binary' && !right.exists && !right.failed) {
    return { result: { ...result, modifiedDeleted: true }, reusable }
  }
  if (result.kind === 'text') {
    if (!result.largeDiffRenderLimit && right.utf8DiskSignature) {
      result.modifiedUtf8DiskSignature = await right.utf8DiskSignature()
    }
    if (!left.exists && !left.failed) {
      result.originalMissing = true
    }
    if (left.conversionFailed) {
      result.originalConversionFailed = true
    }
  }
  return { result, reusable }
}

/** A worktree path with no host spelling is a read failure, never a proven deletion. */
const UNSPELLABLE_WORKING_TREE_READ: GitBlobReadResult = {
  content: '',
  isBinary: false,
  exists: true,
  failed: true
}

function notReusable(result: GitDiffResult): LoadedDiff {
  return { result, reusable: false }
}
