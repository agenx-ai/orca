import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RuntimeGitCommandHost, RuntimeGitTarget } from './runtime-git-command-target'
import { RuntimeGitRefWorkingTreeCommands } from './runtime-git-ref-working-tree-commands'

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() }
  }).trim()
}

function targetFor(path: string): RuntimeGitTarget {
  const gitInfo = {
    path,
    head: 'HEAD',
    branch: 'refs/heads/main',
    isBare: false,
    isMainWorktree: true
  }
  return {
    worktree: {
      ...gitInfo,
      git: gitInfo,
      id: `repo-1::${path}`,
      repoId: 'repo-1',
      displayName: 'project',
      comment: '',
      linkedIssue: null,
      linkedPR: null,
      linkedLinearIssue: null,
      isArchived: false,
      isUnread: false,
      isPinned: false,
      sortOrder: 0,
      lastActivityAt: 0
    },
    executionHostId: 'local'
  }
}

function commandsFor(target: RuntimeGitTarget): RuntimeGitRefWorkingTreeCommands {
  const host: RuntimeGitCommandHost = {
    resolveRuntimeGitTarget: async () => target,
    getRuntimeSettings: () => ({})
  }
  return new RuntimeGitRefWorkingTreeCommands(host)
}

describe('RuntimeGitRefWorkingTreeCommands budget', () => {
  const directories: string[] = []
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('returns the real entry count and withholds the list when the host file list exceeds the transport budget', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'runtime-git-ref-budget-'))
    directories.push(directory)
    git(directory, 'init', '-q')
    git(directory, 'config', 'user.name', 'Audit')
    git(directory, 'config', 'user.email', 'audit@example.test')
    writeFileSync(join(directory, 'keep.txt'), 'base\n')
    git(directory, 'add', 'keep.txt')
    git(directory, 'commit', '-qm', 'base')
    const expectedPaths: string[] = []
    for (let index = 0; index < 6; index += 1) {
      const path = `changed-${index}.txt`
      expectedPaths.push(path)
      writeFileSync(join(directory, path), `changed ${index}\n`)
    }
    expectedPaths.push('keep.txt')
    writeFileSync(join(directory, 'keep.txt'), 'modified\n')
    expectedPaths.sort()

    const commands = commandsFor(targetFor(directory))
    const selector = 'id:repo-1'
    const full = await commands.getRuntimeGitRefWorkingTreeChanges(selector, 'HEAD')
    expect(full.entries.map((entry) => entry.path).sort()).toEqual(expectedPaths)

    const budgeted = await commands.getRuntimeGitRefWorkingTreeChanges(selector, 'HEAD', 200)

    expect(budgeted).toEqual({
      commitOid: full.commitOid,
      entries: [],
      tooLarge: { entryCount: expectedPaths.length }
    })
    expect(budgeted.entries).toEqual([])
    expect(budgeted.tooLarge?.entryCount).toBe(full.entries.length)
  })
})
