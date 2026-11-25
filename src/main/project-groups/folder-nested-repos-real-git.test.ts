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

describe('collectSubmoduleRepos with real Git', () => {
  it('lists declared submodules without a checkout on the parent row', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'orca-folder-submodules-'))
    directories.push(folder)
    const parent = join(folder, 'app')
    await fakeCheckout(parent)
    await fakeCheckout(join(parent, 'libs', 'ready'))
    await mkdir(join(parent, 'libs', 'empty'), { recursive: true })
    await writeFile(
      join(parent, '.gitmodules'),
      [
        '[submodule "ready"]',
        '\tpath = libs/ready',
        '\turl = https://example.test/ready.git',
        '[submodule "empty"]',
        '\tpath = libs/empty',
        '\turl = https://example.test/empty.git',
        '[submodule "absent"]',
        '\tpath = libs/absent',
        '\turl = https://example.test/absent.git',
        ''
      ].join('\n')
    )

    const result = await collectSubmoduleRepos({
      folderPath: folder,
      repos: [{ relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' }],
      limit: 10,
      maxRepos: 10,
      ignored: new Set(),
      ignoredAbsolute: new Set()
    })

    expect(result.repos).toEqual([
      {
        relativePath: 'app',
        displayName: 'app',
        depth: 1,
        branch: 'main',
        hasSubmodules: true,
        uninitializedSubmodules: ['app/libs/empty', 'app/libs/absent']
      },
      {
        relativePath: 'app/libs/ready',
        displayName: 'ready',
        depth: 2,
        branch: 'main',
        isSubmodule: true,
        parentRelativePath: 'app'
      }
    ])
  })
})
