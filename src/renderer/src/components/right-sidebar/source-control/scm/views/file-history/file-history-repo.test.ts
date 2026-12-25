import { describe, expect, it } from 'vitest'
import { findFileHistoryRepo } from './file-history-repo'

type Repo = { key: string; worktreePath: string; executionHostId: 'local' | `runtime:${string}` }

const local = (key: string, worktreePath: string): Repo => ({
  key,
  worktreePath,
  executionHostId: 'local'
})

const find = (
  repos: Repo[],
  filePath: string,
  executionHostId: string | null = 'local',
  repoPath?: string
) => {
  const match = findFileHistoryRepo(repos, { filePath, executionHostId, repoPath })
  return match && match !== 'ambiguous' ? [match.repo.key, match.relativePath] : match
}

describe('findFileHistoryRepo', () => {
  const posix = [local('inner', '/w/libs/inner'), local('outer', '/w')]

  it('picks the innermost POSIX repository', () => {
    expect(find(posix, '/w/libs/inner/src/a.ts')).toEqual(['inner', 'src/a.ts'])
    expect(find(posix, '/w/libs/other.ts')).toEqual(['outer', 'libs/other.ts'])
  })

  it('compares POSIX paths with case', () => {
    expect(find(posix, '/W/README.md')).toBeNull()
    expect(find(posix, '/w/libs/Inner/a.ts')).toEqual(['outer', 'libs/Inner/a.ts'])
  })

  it('ignores sibling prefixes and the repository root itself', () => {
    expect(find(posix, '/w2/a.ts')).toBeNull()
    expect(find(posix, '/w/libs/inner')).toEqual(['outer', 'libs/inner'])
    expect(find([local('outer', '/w')], '/w')).toBeNull()
  })

  it('compares Windows drive paths without case and returns / separators', () => {
    const repos = [local('outer', 'C:\\work\\proj'), local('sub', 'C:\\work\\proj\\sub')]
    expect(find(repos, 'c:\\WORK\\Proj\\Sub\\Src\\A.ts')).toEqual(['sub', 'Src/A.ts'])
    expect(find(repos, 'C:/work/proj/b.txt')).toEqual(['outer', 'b.txt'])
    expect(find(repos, 'D:\\work\\proj\\b.txt')).toBeNull()
  })

  it('keeps the WSL path tail case-sensitive', () => {
    const repos = [local('wsl', '\\\\wsl.localhost\\Ubuntu\\home\\u\\repo')]
    expect(find(repos, '\\\\wsl$\\ubuntu\\home\\u\\repo\\a.txt')).toEqual(['wsl', 'a.txt'])
    expect(find(repos, '\\\\wsl.localhost\\Ubuntu\\home\\u\\Repo\\a.txt')).toBeNull()
  })

  it('matches only repositories on the file host', () => {
    const repos: Repo[] = [
      local('here', '/srv/app'),
      { key: 'there', worktreePath: '/srv/app', executionHostId: 'runtime:pve' }
    ]
    expect(find(repos, '/srv/app/a.ts', 'runtime:pve')).toEqual(['there', 'a.ts'])
    expect(find(repos, '/srv/app/a.ts', 'runtime:other')).toBeNull()
  })

  it('matches nothing when the host is unknown and several hosts contain the file', () => {
    const repos: Repo[] = [
      local('here', '/srv/app'),
      { key: 'there', worktreePath: '/srv/app', executionHostId: 'runtime:pve' }
    ]
    expect(find(repos, '/srv/app/a.ts', null)).toBe('ambiguous')
    expect(find([repos[1]], '/srv/app/a.ts', null)).toEqual(['there', 'a.ts'])
  })

  it('keeps a pinned file in the repository it was pinned in', () => {
    expect(find(posix, '/w/libs/inner/a.ts', 'local', '/w')).toEqual(['outer', 'libs/inner/a.ts'])
    expect(find(posix, '/w/libs/inner/a.ts', 'local', '/gone')).toBeNull()
  })
})
