import type { ProcessResult, ProcessSpec } from '@orca/process-host/process-spec'
import { windowsPowerShellPath } from '@orca/process-host/windows-system-binary'
import { runProcess } from '@orca/process-host'
import type { IpcHandleRegistrar } from '../../ipc/lazy-ipc-handle-group'
import type {
  ReadWindowsFileExplorerClipboardOptions,
  WindowsFileExplorerClipboardSnapshot
} from '../../../shared/clipboard/windows-file-explorer-clipboard'
import { readClipboardCopiedFilePaths } from './clipboard-copied-file-paths'
import { clipboardFormatSnapshot, type ClipboardFormatReader } from './clipboard-formats'
import { readClipboardImageSource } from './clipboard-image-source'
import { assertTrustedClipboardSender } from './clipboard-ipc-sender-trust'
import { ClipboardPublisherBusyError, publishClipboardOperation } from './clipboard-text-publisher'
import { isFullyQualifiedWindowsPath } from './clipboard-windows-image-file'

export const WINDOWS_CLIPBOARD_HELPER_TIMEOUT_MS = 5_000
const WINDOWS_CLIPBOARD_MAX_OUTPUT_BYTES = 4 * 1024 * 1024

export const WINDOWS_CLIPBOARD_SEQUENCE_ADD_TYPE_PS =
  'Add-Type -Namespace OrcaClip -Name Native -MemberDefinition \'[DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();\''

const WINDOWS_CLIPBOARD_SEQUENCE_COMMAND = `${WINDOWS_CLIPBOARD_SEQUENCE_ADD_TYPE_PS}; [OrcaClip.Native]::GetClipboardSequenceNumber()`

const WINDOWS_CLIPBOARD_FILE_DROP_COMMAND =
  `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${WINDOWS_CLIPBOARD_SEQUENCE_ADD_TYPE_PS}; ` +
  '$seq = [OrcaClip.Native]::GetClipboardSequenceNumber(); ' +
  '$files = @(Get-Clipboard -Format FileDropList -ErrorAction Stop | ForEach-Object { ' +
  'if ($_ -is [string]) { $_ } elseif ($null -ne $_ -and $_.FullName) { $_.FullName } }); ' +
  '@{ seq = $seq; files = $files } | ConvertTo-Json -Compress -Depth 2'

export type WindowsClipboardProcessRunner = (spec: ProcessSpec) => Promise<ProcessResult>

export type WindowsClipboardFileDropResult = {
  sequenceNumber: number | null
  filePaths: string[]
}

function isValidClipboardSequenceNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 0xffff_ffff
}

export function parseWindowsClipboardSequenceNumber(stdout: string): number | null {
  const trimmed = stdout.trim()
  if (!/^\d+$/.test(trimmed)) {
    return null
  }
  const parsed = Number(trimmed)
  return isValidClipboardSequenceNumber(parsed) ? parsed : null
}

export function parseWindowsClipboardFileDropOutput(
  stdout: string
): WindowsClipboardFileDropResult {
  const trimmed = stdout.trim()
  if (!trimmed) {
    return { sequenceNumber: null, filePaths: [] }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { sequenceNumber: null, filePaths: [] }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { sequenceNumber: null, filePaths: [] }
  }
  const record: Record<string, unknown> = { ...parsed }
  const sequenceNumber = isValidClipboardSequenceNumber(record.seq) ? record.seq : null
  const rawFiles =
    typeof record.files === 'string'
      ? [record.files]
      : Array.isArray(record.files)
        ? record.files
        : []
  const seen = new Set<string>()
  const filePaths: string[] = []
  for (const entry of rawFiles) {
    if (typeof entry !== 'string') {
      continue
    }
    const trimmedPath = entry.trim()
    if (!trimmedPath || !isFullyQualifiedWindowsPath(trimmedPath)) {
      continue
    }
    const key = trimmedPath.toLowerCase()
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    filePaths.push(trimmedPath)
  }
  return { sequenceNumber, filePaths }
}

async function runWindowsPowerShellRead(
  runProcess: WindowsClipboardProcessRunner,
  command: string
): Promise<string | null> {
  try {
    const result = await runProcess({
      program: windowsPowerShellPath(),
      args: ['-NoProfile', '-NonInteractive', '-Command', command],
      timeoutMs: WINDOWS_CLIPBOARD_HELPER_TIMEOUT_MS,
      maxOutputBytes: WINDOWS_CLIPBOARD_MAX_OUTPUT_BYTES,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    return result.code === 0 && !result.timedOut ? result.stdout : null
  } catch {
    return null
  }
}

export async function readWindowsClipboardSequence(
  runProcess: WindowsClipboardProcessRunner
): Promise<number | null> {
  const stdout = await runWindowsPowerShellRead(runProcess, WINDOWS_CLIPBOARD_SEQUENCE_COMMAND)
  return stdout === null ? null : parseWindowsClipboardSequenceNumber(stdout)
}

export async function readWindowsClipboardFileDrop(
  runProcess: WindowsClipboardProcessRunner
): Promise<WindowsClipboardFileDropResult> {
  const stdout = await runWindowsPowerShellRead(runProcess, WINDOWS_CLIPBOARD_FILE_DROP_COMMAND)
  return stdout === null
    ? { sequenceNumber: null, filePaths: [] }
    : parseWindowsClipboardFileDropOutput(stdout)
}

export async function readWindowsFileExplorerClipboardSnapshot(
  options: ReadWindowsFileExplorerClipboardOptions | undefined,
  deps: {
    platform: NodeJS.Platform
    runProcess: WindowsClipboardProcessRunner
    getFormatReader: () => ClipboardFormatReader
  }
): Promise<WindowsFileExplorerClipboardSnapshot> {
  if (deps.platform !== 'win32') {
    return { sequenceNumber: null, filePaths: [], hasImage: false }
  }
  if (options?.includeFiles === false) {
    const sequenceNumber = await readWindowsClipboardSequence(deps.runProcess)
    return { sequenceNumber, filePaths: [], hasImage: false }
  }
  const fileDrop = await readWindowsClipboardFileDrop(deps.runProcess)
  const reader = deps.getFormatReader()
  const filePaths =
    fileDrop.filePaths.length > 0
      ? fileDrop.filePaths
      : fileDrop.sequenceNumber === null
        ? await readClipboardCopiedFilePaths(reader, deps.platform)
        : []
  let hasImage = false
  if (filePaths.length === 0) {
    try {
      const imageSource = await readClipboardImageSource(reader, deps.platform)
      hasImage = imageSource?.kind === 'native'
    } catch {
      hasImage = false
    }
  }
  return {
    sequenceNumber: fileDrop.sequenceNumber,
    filePaths,
    hasImage
  }
}

export function registerWindowsFileExplorerClipboardHandler(ipc: IpcHandleRegistrar): void {
  ipc.handle(
    'clipboard:readWindowsFileExplorerClipboard',
    (
      event,
      options?: ReadWindowsFileExplorerClipboardOptions
    ): Promise<WindowsFileExplorerClipboardSnapshot> => {
      assertTrustedClipboardSender(event)
      return publishClipboardOperation(0, () =>
        readWindowsFileExplorerClipboardSnapshot(options, {
          platform: process.platform,
          runProcess,
          getFormatReader: clipboardFormatSnapshot
        })
      ).catch((error: unknown) => {
        if (error instanceof ClipboardPublisherBusyError) {
          return { sequenceNumber: null, filePaths: [], hasImage: false }
        }
        throw error
      })
    }
  )
}
