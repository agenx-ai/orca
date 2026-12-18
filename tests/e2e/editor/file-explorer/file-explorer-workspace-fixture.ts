import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Locator } from '@stablyai/playwright-test'
import { test as orcaTest } from '../../desktop/electron-fixtures/orca-app'

export const test = orcaTest.extend<{
  explorerWorkspace: {
    root: string
    shell: Locator
    row: (name: string) => Locator
    open: () => Promise<void>
  }
}>({
  seedTestRepo: false,
  explorerWorkspace: async ({ orcaPage, registerPostElectronShutdownCleanup }, provideFixture) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'orca-explorer-e2e-'))
    registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
    const shell = orcaPage.locator('[data-orca-explorer-shell]')
    await provideFixture({
      root,
      shell,
      row: (name) =>
        shell.locator('[data-file-explorer-row]').filter({
          has: orcaPage.getByText(name, { exact: true })
        }),
      open: async () => {
        await orcaPage.setViewportSize({ width: 1400, height: 900 })
        await orcaPage.evaluate(async (folderPath) => {
          const state = window.__store!.getState()
          const name = 'Explorer fixture'
          const group = await window.api.projectGroups.create({
            name,
            parentPath: folderPath,
            createdFrom: 'folder-scan'
          })
          await state.fetchProjectGroups({ runtimeEnvironmentId: null, throwOnError: true })
          const folder = await state.createFolderWorkspace(
            { projectGroupId: group.id, name, folderPath },
            { runtimeEnvironmentId: null }
          )
          if (!folder) {
            throw new Error('Explorer fixture workspace was not created')
          }
          state.setActiveWorktree(`folder:${folder.folderWorkspace.id}`)
          state.setRightSidebarTab('explorer')
          state.setRightSidebarOpen(true)
          state.setSidebarOpen(false)
        }, root)
        await expect(shell).toBeVisible()
      }
    })
  }
})
