import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { prepareOsFileDropPaths } from '@/lib/files/drop/os-file-drop-preparation'
import type { OsFileDropSequence } from '@/lib/files/drop/use-os-file-drop-owner'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import type {
  ReadWindowsFileExplorerClipboardOptions,
  WindowsFileExplorerClipboardSnapshot
} from '../../../../../../shared/clipboard/windows-file-explorer-clipboard'
import {
  importPreparedFileExplorerPaths,
  reportFileExplorerImportError,
  type FileExplorerImportDestination
} from './useFileExplorerImport'

const EMPTY_SNAPSHOT: WindowsFileExplorerClipboardSnapshot = {
  sequenceNumber: null,
  filePaths: [],
  hasImage: false
}

type WindowsOsClipboardReader = (
  options?: ReadWindowsFileExplorerClipboardOptions
) => Promise<WindowsFileExplorerClipboardSnapshot>

export function isWindowsDesktopFileExplorerPasteEnabled(): boolean {
  return getShortcutPlatform() === 'win32' && !isWebClientLocation()
}

export async function readWindowsClipboardSequenceNumber(
  readClipboard: WindowsOsClipboardReader | undefined = window.api?.ui
    ?.readWindowsFileExplorerClipboard
): Promise<number | null> {
  if (!readClipboard) {
    return null
  }
  try {
    const snapshot = await readClipboard({ includeFiles: false })
    return snapshot.sequenceNumber
  } catch {
    return null
  }
}

export async function readWindowsExplorerOsClipboard(
  readClipboard: WindowsOsClipboardReader | undefined = window.api?.ui
    ?.readWindowsFileExplorerClipboard
): Promise<WindowsFileExplorerClipboardSnapshot> {
  if (!readClipboard) {
    return EMPTY_SNAPSHOT
  }
  try {
    return await readClipboard({ includeFiles: true })
  } catch {
    return EMPTY_SNAPSHOT
  }
}

export function hasWindowsOsClipboardImportableContent(
  snapshot: WindowsFileExplorerClipboardSnapshot
): boolean {
  return snapshot.filePaths.length > 0 || snapshot.hasImage
}

/**
 * True only when the Win32 clipboard sequence number advanced since Orca recorded its internal
 * Cut/Copy mark, which catches any newer Windows Copy (including re-copying the same file).
 */
export function hasNewerWindowsOsClipboardSinceMark(
  currentSequenceNumber: number | null,
  baselineSequenceNumber: number | null | undefined
): boolean {
  return (
    currentSequenceNumber !== null &&
    baselineSequenceNumber !== null &&
    baselineSequenceNumber !== undefined &&
    currentSequenceNumber !== baselineSequenceNumber
  )
}

/** Import Windows OS clipboard files or a freshly staged PNG screenshot via the shared import route. */
export async function importWindowsOsClipboardSnapshot({
  snapshot,
  destination,
  sequence,
  importDeps,
  saveClipboardImageAsTempFile = () => window.api.ui.saveClipboardImageAsTempFile()
}: {
  snapshot: WindowsFileExplorerClipboardSnapshot
  destination: FileExplorerImportDestination
  sequence: OsFileDropSequence
  importDeps: Parameters<typeof importPreparedFileExplorerPaths>[2]
  saveClipboardImageAsTempFile?: () => Promise<string | null>
}): Promise<void> {
  const queueImport = (task: () => Promise<void>): void => {
    sequence.deliveryTail = sequence.deliveryTail.then(task, task).catch(() => {})
  }
  if (snapshot.filePaths.length > 0) {
    const prepared = await prepareOsFileDropPaths(snapshot.filePaths, 'main-reader')
    queueImport(() => importPreparedFileExplorerPaths(prepared, destination, importDeps))
    return
  }
  if (!snapshot.hasImage) {
    return
  }
  if ('error' in destination) {
    reportFileExplorerImportError(destination.error)
    return
  }
  // Stage the clipboard PNG immediately at paste time so later copies do not race the upload queue.
  let tempPath: string | null
  try {
    destination.guard.assertCurrent()
    tempPath = await saveClipboardImageAsTempFile()
  } catch (err) {
    reportFileExplorerImportError(err)
    return
  }
  if (!tempPath) {
    return
  }
  const stagedPath = tempPath
  queueImport(() =>
    importPreparedFileExplorerPaths({ paths: [stagedPath], failures: [] }, destination, importDeps)
  )
}
