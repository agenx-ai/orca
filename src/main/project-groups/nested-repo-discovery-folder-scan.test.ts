import { describe, expect, it } from 'vitest'
import { scanNestedRepos } from './nested-repo-discovery'

function posixTestFilesystem(args: {
  directories: Map<string, string[]>
  gitRepos: Set<string>
  files?: Map<string, string>
}) {
  return {
    // Repositories list their `.git` folder, as a real listing would.
    readDirectory: async (dirPath: string) =>
      [
        ...(args.directories.get(dirPath) ?? []),
        ...(args.gitRepos.has(dirPath) ? ['.git'] : [])
      ].map((name) => ({
        name,
        isDirectory: !args.files?.has(`${dirPath}/${name}`)
      })),
    readTextFile: async (path: string) => {
      const content = args.files?.get(path)
      if (content === undefined) {
        throw new Error('not found')
      }
      return content
    },
    joinPath: (parentPath: string, childName: string) => `${parentPath}/${childName}`,
    basename: (path: string) => path.split('/').at(-1) ?? path,
    hasGitMarker: (path: string) => args.gitRepos.has(path),
    isSelectedPathGitRepo: (path: string) => args.gitRepos.has(path)
  }
}

describe('scanNestedRepos folder scans', () => {
  it('finds repositories inside a repository only for VS Code folder scans', async () => {
    const directories = new Map([
      ['/workspace', ['app']],
      ['/workspace/app', ['inner', 'sub']]
    ])
    // `sub` stands for a submodule or linked worktree; the folder scan attaches it to `app` later.
    const gitRepos = new Set(['/workspace/app', '/workspace/app/inner', '/workspace/app/sub'])
    const filesystem = posixTestFilesystem({ directories, gitRepos })

    const scanned = await scanNestedRepos({
      path: '/workspace',
      options: { maxDepth: 3 },
      vsCodeDepth: true,
      filesystem
    })
    expect(scanned.repos.map((repo) => repo.path)).toEqual([
      '/workspace/app',
      '/workspace/app/inner',
      '/workspace/app/sub'
    ])

    const imported = await scanNestedRepos({
      path: '/workspace',
      options: { maxDepth: 3 },
      filesystem
    })
    expect(imported.repos.map((repo) => repo.path)).toEqual(['/workspace/app'])
  })

  it('checks gitignored folders for a repository only in VS Code folder scans', async () => {
    const directories = new Map([
      ['/workspace', ['app']],
      ['/workspace/app', ['.gitignore', 'generated', 'tools']],
      ['/workspace/app/generated', ['deeper']],
      ['/workspace/app/tools', ['deeper']]
    ])
    const gitRepos = new Set([
      '/workspace/app',
      '/workspace/app/generated',
      '/workspace/app/generated/deeper',
      '/workspace/app/tools/deeper'
    ])
    const files = new Map([['/workspace/app/.gitignore', 'generated/\ntools/\n']])
    const filesystem = posixTestFilesystem({ directories, gitRepos, files })

    const scanned = await scanNestedRepos({
      path: '/workspace',
      options: { maxDepth: 3 },
      vsCodeDepth: true,
      filesystem
    })
    expect(scanned.repos.map((repo) => repo.path)).toEqual([
      '/workspace/app',
      '/workspace/app/generated'
    ])
  })

  it('does not look inside bare repositories', async () => {
    const directories = new Map([
      ['/workspace', ['mirror.git', 'plain']],
      ['/workspace/mirror.git', ['HEAD', 'objects', 'refs', 'hooks']],
      ['/workspace/plain', ['nested']]
    ])
    const gitRepos = new Set(['/workspace/mirror.git', '/workspace/plain/nested'])
    const files = new Map([['/workspace/mirror.git/HEAD', 'ref: refs/heads/main\n']])
    const visits: string[] = []
    const base = posixTestFilesystem({ directories, gitRepos, files })
    const filesystem = {
      ...base,
      readDirectory: async (path: string) => {
        visits.push(path)
        // A bare repository has no `.git` entry, only its own metadata.
        return (await base.readDirectory(path)).filter(
          (entry) => path !== '/workspace/mirror.git' || entry.name !== '.git'
        )
      }
    }

    const scanned = await scanNestedRepos({
      path: '/workspace',
      options: { maxDepth: 3 },
      vsCodeDepth: true,
      filesystem
    })
    expect(scanned.repos.map((repo) => repo.path)).toEqual([
      '/workspace/mirror.git',
      '/workspace/plain/nested'
    ])
    expect(visits).not.toContain('/workspace/mirror.git/objects')
    expect(visits).not.toContain('/workspace/mirror.git/hooks')
  })
})
