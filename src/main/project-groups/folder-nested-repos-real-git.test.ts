import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { collectSubmoduleRepos } from './folder-nested-repos'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })))
})

async function fakeCheckout(path: string): Promise<void> {
  await mkdir(join(path, '.git', 'objects'), { recursive: true })
  await mkdir(join(path, '.git', 'refs'), { recursive: true })
  await writeFile(join(path, '.git', 'HEAD'), 'ref: refs/heads/main\n')
}

/** A folder holding the `app` checkout, whose .gitmodules declares `libs/<name>` for each name. */
async function folderWithDeclarations(names: string[]): Promise<{ folder: string; app: string }> {
  const folder = await mkdtemp(join(tmpdir(), 'orca-folder-submodules-'))
  directories.push(folder)
  const app = join(folder, 'app')
  await fakeCheckout(app)
  await writeFile(
    join(app, '.gitmodules'),
    names
      .map(
        (name) =>
          `[submodule "${name}"]\n\tpath = libs/${name}\n\turl = https://example.test/${name}.git\n`
      )
      .join('')
  )
  return { folder, app }
}

/** Records `libs/<name>` as a gitlink in the parent's index, as `git submodule add` does. */
function addGitlinks(folder: string, app: string, names: string[]): void {
  for (const name of names) {
    execFileSync(
      'git',
      ['-C', app, 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},libs/${name}`],
      { stdio: 'ignore', env: { ...process.env, GIT_CEILING_DIRECTORIES: folder } }
    )
  }
}

function collect(folder: string, limit = 10) {
  return collectSubmoduleRepos({
    folderPath: folder,
    repos: [{ relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' }],
    limitFor: async () => limit,
    maxRepos: 10,
    includesRepo: async () => true
  })
}

const appRow = { relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' }
const readyRow = {
  relativePath: 'app/libs/ready',
  displayName: 'ready',
  depth: 2,
  branch: 'main',
  isSubmodule: true,
  parentRelativePath: 'app'
}

describe('collectSubmoduleRepos with real Git', () => {
  it('lists gitlinked submodules without a checkout on the parent row and skips stale entries', async () => {
    const { folder, app } = await folderWithDeclarations(['ready', 'empty', 'stale', 'absent'])
    await fakeCheckout(join(app, 'libs', 'ready'))
    await mkdir(join(app, 'libs', 'empty'), { recursive: true })
    addGitlinks(folder, app, ['ready', 'empty', 'absent'])

    expect((await collect(folder)).repos).toEqual([
      {
        ...appRow,
        hasSubmodules: true,
        uninitializedSubmodules: ['app/libs/empty', 'app/libs/absent']
      },
      readyRow
    ])
  })

  it('does not count a stale entry against the per-parent limit', async () => {
    const { folder, app } = await folderWithDeclarations(['stale', 'ready'])
    await fakeCheckout(join(app, 'libs', 'ready'))
    addGitlinks(folder, app, ['ready'])

    const result = await collect(folder, 1)
    expect(result.repos).toEqual([{ ...appRow, hasSubmodules: true }, readyRow])
    expect(result.truncated).toBe(false)
  })

  it('falls back to the declarations when the index is unreadable', async () => {
    const { folder, app } = await folderWithDeclarations(['ready', 'absent'])
    await fakeCheckout(join(app, 'libs', 'ready'))
    await writeFile(join(app, '.git', 'index'), 'not an index\n')

    expect((await collect(folder)).repos).toEqual([
      { ...appRow, hasSubmodules: true, uninitializedSubmodules: ['app/libs/absent'] },
      readyRow
    ])
  })
})
