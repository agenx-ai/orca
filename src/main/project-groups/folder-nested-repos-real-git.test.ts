import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FOLDER_GIT_SETTINGS_FILE } from './folder-git-settings'
import { FolderGitSettingsScopes } from './folder-git-settings-scopes'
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

async function writeDeclarations(app: string, names: string[]): Promise<void> {
  await writeFile(
    join(app, '.gitmodules'),
    names
      .map(
        (name) =>
          `[submodule "${name}"]\n\tpath = libs/${name}\n\turl = https://example.test/${name}.git\n`
      )
      .join('')
  )
}

/** A folder holding the `app` checkout, whose .gitmodules declares `libs/<name>` for each name. */
async function folderWithDeclarations(names: string[]): Promise<{ folder: string; app: string }> {
  const folder = await mkdtemp(join(tmpdir(), 'orca-folder-submodules-'))
  directories.push(folder)
  const app = join(folder, 'app')
  await fakeCheckout(app)
  await writeDeclarations(app, names)
  return { folder, app }
}

/** Records `libs/<name>` as a gitlink in the parent's index, as `git submodule add` does. */
function addGitlinks(folder: string, app: string, names: string[]): void {
  execFileSync('git', ['-C', app, 'update-index', '--index-info'], {
    input: names.map((name) => `160000 ${'1'.repeat(40)}\tlibs/${name}\n`).join(''),
    env: { ...process.env, GIT_CEILING_DIRECTORIES: folder }
  })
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

  it('caps each parent at 20 gitlinks by default and honors explicit limits', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'orca-folder-submodules-'))
    directories.push(folder)
    const parents = [appRow, { ...appRow, relativePath: 'tools', displayName: 'tools' }]
    const modules = Array.from({ length: 21 }, (_, index) => `module-${index + 1}`)
    for (const { relativePath } of parents) {
      const parent = join(folder, relativePath)
      execFileSync('git', ['-C', folder, 'init', '--quiet', relativePath], {
        env: { ...process.env, GIT_CEILING_DIRECTORIES: folder }
      })
      await writeDeclarations(parent, modules)
      addGitlinks(folder, parent, modules)
    }

    const collectWithSettings = () => {
      const scopes = new FolderGitSettingsScopes(folder)
      return collectSubmoduleRepos({
        folderPath: folder,
        repos: parents,
        limitFor: async (path) =>
          (await scopes.get(path.split('/'))).settings.detectSubmodulesLimit,
        maxRepos: 50,
        includesRepo: async () => true
      })
    }
    expect(await collectWithSettings()).toEqual({
      repos: parents.map((parent) => ({
        ...parent,
        hasSubmodules: true,
        uninitializedSubmodules: modules
          .slice(0, 20)
          .map((name) => `${parent.relativePath}/libs/${name}`)
      })),
      truncated: true
    })

    for (const [path, limit] of [
      ['app', 21],
      ['tools', 0]
    ] as const) {
      const settingsPath = join(folder, path, FOLDER_GIT_SETTINGS_FILE)
      await mkdir(dirname(settingsPath), { recursive: true })
      await writeFile(settingsPath, JSON.stringify({ 'git.detectSubmodulesLimit': limit }))
    }
    expect(await collectWithSettings()).toEqual({
      repos: [
        {
          ...appRow,
          hasSubmodules: true,
          uninitializedSubmodules: modules.map((name) => `app/libs/${name}`)
        },
        { ...parents[1], hasSubmodules: true }
      ],
      truncated: false
    })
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
