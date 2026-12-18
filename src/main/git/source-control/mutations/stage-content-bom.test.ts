import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getDiff } from '../diffs/file-diff'
import { stageFileContent } from './stage-content'

const BOM = '\uFEFF'

function gitBytes(dir: string, args: string[]): Buffer {
  return execFileSync('git', args, { cwd: dir, stdio: 'pipe' })
}

function gitText(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, stdio: 'pipe', encoding: 'utf-8' })
}

describe('partial staging preserves UTF-8 BOM in the index and working file', () => {
  let repo: string

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'orca-stage-content-bom-'))
    gitText(repo, ['init', '-q'])
    gitText(repo, ['config', 'user.email', 'test@example.com'])
    gitText(repo, ['config', 'user.name', 'Test User'])
    gitText(repo, ['config', 'core.autocrlf', 'false'])
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
  })

  it('keeps the BOM in both diff sides, the staged index blob, and the unstaged working file', async () => {
    const initial = `${BOM}base\none\n`
    const stagedContent = `${BOM}base\nchanged\none\n`
    const workingContent = `${stagedContent}extra\n`

    writeFileSync(join(repo, 'bom.txt'), initial)
    gitText(repo, ['add', '--', 'bom.txt'])
    gitText(repo, ['commit', '-q', '-m', 'initial'])
    writeFileSync(join(repo, 'bom.txt'), workingContent)

    const unstagedBefore = await getDiff(repo, 'bom.txt', false)
    expect(unstagedBefore).toMatchObject({
      kind: 'text',
      originalContent: initial,
      modifiedContent: workingContent
    })

    await stageFileContent(repo, 'bom.txt', stagedContent)

    const stagedBytes = gitBytes(repo, ['cat-file', '-p', ':bom.txt'])
    const expectedStagedBytes = Buffer.from(stagedContent, 'utf-8')
    expect(stagedBytes).toHaveLength(expectedStagedBytes.length)
    expect(stagedBytes.equals(expectedStagedBytes)).toBe(true)
    const workingBytes = readFileSync(join(repo, 'bom.txt'))
    const expectedWorkingBytes = Buffer.from(workingContent, 'utf-8')
    expect(workingBytes).toHaveLength(expectedWorkingBytes.length)
    expect(workingBytes.equals(expectedWorkingBytes)).toBe(true)

    const staged = await getDiff(repo, 'bom.txt', true)
    expect(staged).toMatchObject({
      kind: 'text',
      originalContent: initial,
      modifiedContent: stagedContent
    })
    const unstaged = await getDiff(repo, 'bom.txt', false)
    expect(unstaged).toMatchObject({
      kind: 'text',
      originalContent: stagedContent,
      modifiedContent: workingContent
    })
  })
})
