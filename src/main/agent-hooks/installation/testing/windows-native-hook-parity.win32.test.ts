import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { describe, expect, it } from 'vitest'
import { parityBinaryPath } from './native-hook-parity-env.test-support'

const canRun = process.platform === 'win32' && parityBinaryPath !== undefined

describe.runIf(canRun)('native hook binary on Windows', () => {
  // One run covers every parity case, several of which wait out real stdin deadlines.
  it('passes every case of the standalone parity runner', async () => {
    const result = await runProcess({
      program: process.execPath,
      args: [
        join(import.meta.dirname, 'run-windows-native-hook-parity.mjs'),
        '--bin',
        parityBinaryPath!
      ],
      timeoutMs: 280_000
    })
    expect(result.stdout.split(/\r?\n/).filter((line) => line.startsWith('FAIL '))).toEqual([])
    expect(result).toMatchObject({ code: 0, timedOut: false })
    expect(result.stdout).toMatch(/\d+\/\d+ checks passed .*; 0 failed\./)
  }, 300_000)
})
