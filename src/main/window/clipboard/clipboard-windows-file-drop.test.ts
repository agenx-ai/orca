import { describe, expect, it, vi } from 'vitest'
import type { ProcessResult, ProcessSpec } from '@orca/process-host/process-spec'
import type { ClipboardFormatReader } from './clipboard-formats'
import { writeFileToClipboard } from './clipboard-file-copy'
import {
  parseWindowsClipboardFileDropOutput,
  parseWindowsClipboardSequenceNumber,
  readWindowsFileExplorerClipboardSnapshot
} from './clipboard-windows-file-drop'

function makeProcessResult(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return {
    code: 0,
    signal: null,
    stdout: '',
    stderr: '',
    timedOut: false,
    ...overrides
  }
}

function makeFormatReader(overrides: Partial<ClipboardFormatReader> = {}): ClipboardFormatReader {
  return {
    availableFormats: async () => [],
    readBuffer: async () => Buffer.alloc(0),
    has: async () => false,
    readHtml: async () => '',
    ...overrides
  }
}

describe('clipboard-windows-file-drop', () => {
  it('parses Win32 clipboard sequence numbers and rejects zero or malformed stdout', () => {
    expect(parseWindowsClipboardSequenceNumber('42\r\n')).toBe(42)
    expect(parseWindowsClipboardSequenceNumber('4294967295')).toBe(4294967295)
    expect(parseWindowsClipboardSequenceNumber('0')).toBeNull()
    expect(parseWindowsClipboardSequenceNumber('-1')).toBeNull()
    expect(parseWindowsClipboardSequenceNumber('4294967296')).toBeNull()
    expect(parseWindowsClipboardSequenceNumber('not-a-number')).toBeNull()
  })

  it('parses single, multi-file, and Unicode FileDropList JSON while filtering unsafe paths', () => {
    const multi = parseWindowsClipboardFileDropOutput(
      JSON.stringify({
        seq: 108,
        files: [
          'C:\\Users\\Alice\\文档.txt',
          'c:\\users\\alice\\文档.txt',
          'D:\\Projects\\folder',
          '\\\\server\\share\\file.bin',
          '\\\\server\\pipe\\evil',
          'relative\\path.txt'
        ]
      })
    )
    expect(multi).toEqual({
      sequenceNumber: 108,
      filePaths: [
        'C:\\Users\\Alice\\文档.txt',
        'D:\\Projects\\folder',
        '\\\\server\\share\\file.bin'
      ]
    })

    expect(
      parseWindowsClipboardFileDropOutput(JSON.stringify({ seq: 109, files: 'C:\\solo.png' }))
    ).toEqual({
      sequenceNumber: 109,
      filePaths: ['C:\\solo.png']
    })

    expect(parseWindowsClipboardFileDropOutput('{bad json')).toEqual({
      sequenceNumber: null,
      filePaths: []
    })
  })

  it('returns empty snapshot on non-win32 without spawning PowerShell', async () => {
    const runProcess = vi.fn(async (_spec: ProcessSpec) => makeProcessResult())
    const snapshot = await readWindowsFileExplorerClipboardSnapshot(
      { includeFiles: true },
      {
        platform: 'darwin',
        runProcess,
        getFormatReader: () => makeFormatReader()
      }
    )
    expect(snapshot).toEqual({ sequenceNumber: null, filePaths: [], hasImage: false })
    expect(runProcess).not.toHaveBeenCalled()
  })

  it('reads sequence only when includeFiles is false', async () => {
    const runProcess = vi.fn(async (_spec: ProcessSpec) => makeProcessResult({ stdout: '77\r\n' }))
    const getFormatReader = vi.fn(() => makeFormatReader())
    const snapshot = await readWindowsFileExplorerClipboardSnapshot(
      { includeFiles: false },
      { platform: 'win32', runProcess, getFormatReader }
    )
    expect(snapshot).toEqual({ sequenceNumber: 77, filePaths: [], hasImage: false })
    expect(runProcess).toHaveBeenCalledTimes(1)
    expect(getFormatReader).not.toHaveBeenCalled()
  })

  it('prioritizes CF_HDROP files over image probe and detects native screenshots when empty', async () => {
    const fileDropRunner = vi.fn(async (_spec: ProcessSpec) =>
      makeProcessResult({
        stdout: JSON.stringify({ seq: 88, files: ['C:\\img.png', 'C:\\notes.txt'] })
      })
    )
    const availableFormats = vi.fn(async () => ['image/png'])
    const filesSnapshot = await readWindowsFileExplorerClipboardSnapshot(
      { includeFiles: true },
      {
        platform: 'win32',
        runProcess: fileDropRunner,
        getFormatReader: () => makeFormatReader({ availableFormats })
      }
    )
    expect(filesSnapshot).toEqual({
      sequenceNumber: 88,
      filePaths: ['C:\\img.png', 'C:\\notes.txt'],
      hasImage: false
    })
    expect(availableFormats).not.toHaveBeenCalled()

    const emptyDropRunner = vi.fn(async (_spec: ProcessSpec) =>
      makeProcessResult({ stdout: JSON.stringify({ seq: 89, files: [] }) })
    )
    const screenshotSnapshot = await readWindowsFileExplorerClipboardSnapshot(
      { includeFiles: true },
      {
        platform: 'win32',
        runProcess: emptyDropRunner,
        getFormatReader: () => makeFormatReader({ availableFormats: async () => ['image/png'] })
      }
    )
    expect(screenshotSnapshot).toEqual({ sequenceNumber: 89, filePaths: [], hasImage: true })

    const plainTextSnapshot = await readWindowsFileExplorerClipboardSnapshot(
      { includeFiles: true },
      {
        platform: 'win32',
        runProcess: emptyDropRunner,
        getFormatReader: () => makeFormatReader({ availableFormats: async () => ['text/plain'] })
      }
    )
    expect(plainTextSnapshot).toEqual({ sequenceNumber: 89, filePaths: [], hasImage: false })
  })

  it('returns Windows sequenceNumber from writeFileToClipboard after Set-Clipboard', async () => {
    const runProcess = vi.fn(async (_spec: ProcessSpec) => makeProcessResult({ stdout: '512\r\n' }))
    const result = await writeFileToClipboard('/repo/a.txt', {
      platform: 'win32',
      resolveFilePath: async () => ({ ok: true, path: 'C:\\repo\\a.txt' }),
      writeBuffer: vi.fn(),
      runProcess
    })
    expect(result).toEqual({ ok: true, sequenceNumber: 512 })
    expect(runProcess).toHaveBeenCalledWith(
      expect.objectContaining({
        stdio: ['ignore', 'pipe', 'ignore'],
        env: expect.objectContaining({ ORCA_CLIPBOARD_FILE: 'C:\\repo\\a.txt' })
      })
    )

    const noSeq = await writeFileToClipboard('/repo/a.txt', {
      platform: 'win32',
      resolveFilePath: async () => ({ ok: true, path: 'C:\\repo\\a.txt' }),
      writeBuffer: vi.fn(),
      runProcess: async () => makeProcessResult({ stdout: '' })
    })
    expect(noSeq).toEqual({ ok: true })

    const failed = await writeFileToClipboard('/repo/a.txt', {
      platform: 'win32',
      resolveFilePath: async () => ({ ok: true, path: 'C:\\repo\\a.txt' }),
      writeBuffer: vi.fn(),
      runProcess: async () => makeProcessResult({ code: 1 })
    })
    expect(failed).toEqual({ ok: false, reason: 'clipboard-command-failed' })
  })
})
