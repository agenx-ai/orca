import { describe, expect, it } from 'vitest'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { Store } from '../../../persistence/loading-store/store'
import {
  resolveLocalFileRequestPath,
  resolveLocalListRequestPath
} from './local-file-access-resolution'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: authorization reads only these Store members.
const store = {
  getRepos: () => [],
  getProjects: () => [],
  getProjectGroups: () => [],
  getFolderWorkspaces: () => [],
  getSettings: () => ({ nestWorkspaces: false, workspaceDir: '' })
} as unknown as Store

describe('user-directory listing access', () => {
  it('lists an absolute folder the user named', async () => {
    await expect(
      resolveLocalListRequestPath('/outside-breadcrumb/notes', { kind: 'user-directory' }, store)
    ).resolves.toBe(resolve('/outside-breadcrumb/notes'))
  })

  it('expands a home-relative folder', async () => {
    await expect(
      resolveLocalListRequestPath('~/outside-breadcrumb', { kind: 'user-directory' }, store)
    ).resolves.toBe(resolve(homedir(), 'outside-breadcrumb'))
  })

  it('rejects relative folders', async () => {
    await expect(
      resolveLocalListRequestPath('relative/folder', { kind: 'user-directory' }, store)
    ).rejects.toThrow('absolute path')
  })

  it('does not widen listing for user-file or reading for user-directory', async () => {
    await expect(
      resolveLocalListRequestPath('/outside-breadcrumb', { kind: 'user-file' }, store)
    ).rejects.toThrow('outside allowed directories')
    await expect(
      resolveLocalFileRequestPath('/outside-breadcrumb', { kind: 'user-directory' }, store)
    ).rejects.toThrow('outside allowed directories')
  })
})
