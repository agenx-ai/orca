import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { showRepositoriesPane, showScmView } from './source-control/scm-panes'
import { normalizeRuntimePathForLocalPlatform } from '../../src/shared/file-access/cross-platform-path'

/** Git reports worktree paths with forward slashes even where native paths use backslashes. */
function hostPathKey(value: string): string {
  return normalizeRuntimePathForLocalPlatform(value, process.platform)
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-c', 'user.name=Orca Test', '-c', 'user.email=orca@test.local', ...args],
    { cwd, encoding: 'utf8' }
  ).trim()
}

function createRepo(root: string, relativePath: string): string {
  const repoPath = path.join(root, relativePath)
  mkdirSync(repoPath, { recursive: true })
  git(repoPath, 'init', '-b', 'main')
  git(repoPath, 'config', 'user.name', 'Orca Test')
  git(repoPath, 'config', 'user.email', 'orca@test.local')
  writeFileSync(path.join(repoPath, 'README.md'), `${relativePath}\n`)
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', 'initial')
  return repoPath
}

async function openFolderWorkspace(
  orcaPage: Page,
  parentPath: string,
  name: string
): Promise<void> {
  await orcaPage.evaluate(
    async ({ parentPath: folderPath, name: folderName }) => {
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is not available')
      }
      await store.getState().updateSettings({ floatingTerminalEnabled: false })
      const group = await window.api.projectGroups.create({
        name: folderName,
        parentPath: folderPath,
        createdFrom: 'folder-scan'
      })
      await store.getState().fetchProjectGroups({ runtimeEnvironmentId: null, throwOnError: true })
      const folder = await store
        .getState()
        .createFolderWorkspace(
          { projectGroupId: group.id, name: folderName, folderPath },
          { runtimeEnvironmentId: null }
        )
      if (!folder) {
        throw new Error('folder workspace creation returned nothing')
      }
      const state = store.getState()
      state.setActiveWorktree(`folder:${folder.folderWorkspace.id}`)
      state.setRightSidebarTab('source-control')
      state.setRightSidebarOpen(true)
    },
    { parentPath, name }
  )
}

const repoRow = (orcaPage: Page, relativePath: string) =>
  orcaPage.locator(`[data-testid="folder-repo-row"][data-relative-path="${relativePath}"]`)

test('folder worktree menu opens, copies the path, reveals the target directory and disables unopenable rows', async ({
  orcaPage,
  electronApp,
  registerPostElectronShutdownCleanup
}) => {
  // Why: worktree listing, clipboard, main-process reveal and menu round-trips need Electron headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-worktree-menu-'))
  const outside = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-worktree-outside-'))
  registerPostElectronShutdownCleanup(async () => {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  })
  const mainPath = createRepo(root, 'wt-menu-main')
  const linkedPath = path.join(root, 'wt-menu-linked')
  git(mainPath, 'worktree', 'add', '-b', 'feature/menu', linkedPath)
  const detachedPath = path.join(outside, 'wt-menu-detached')
  git(mainPath, 'worktree', 'add', '--detach', detachedPath)

  await electronApp.evaluate(({ shell }) => {
    const targets: string[] = []
    Reflect.set(globalThis, '__orcaRevealTargets', targets)
    shell.showItemInFolder = (targetPath: string) => {
      const list = Reflect.get(globalThis, '__orcaRevealTargets')
      if (Array.isArray(list)) {
        list.push(targetPath)
      }
    }
  })
  const revealed = () =>
    electronApp.evaluate(() => {
      const value = Reflect.get(globalThis, '__orcaRevealTargets')
      return Array.isArray(value) ? value : []
    })

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Worktree Menu')
  await showRepositoriesPane(orcaPage)
  await expect(repoRow(orcaPage, 'wt-menu-main')).toBeVisible({ timeout: 60_000 })
  await repoRow(orcaPage, 'wt-menu-main').getByText('wt-menu-main', { exact: true }).click()
  await showScmView(orcaPage, 'worktrees')

  const view = orcaPage.locator('[data-testid="scm-worktrees-view"][data-repo="wt-menu-main"]')
  const rows = view.getByTestId('scm-worktree-row')
  await expect(rows).toHaveCount(3, { timeout: 60_000 })
  const current = view.locator('[data-testid="scm-worktree-row"][aria-current="true"]')
  const linked = view.locator(
    '[data-testid="scm-worktree-row"][data-worktree-path$="wt-menu-linked"]'
  )
  const detached = view.locator(
    '[data-testid="scm-worktree-row"][data-worktree-path$="wt-menu-detached"]'
  )
  await expect(current).toHaveAttribute('data-worktree-path', /wt-menu-main$/)
  const linkedTarget = (await linked.getAttribute('data-worktree-path')) ?? ''
  expect(hostPathKey(linkedTarget)).toBe(hostPathKey(linkedPath))
  const detachedTarget = (await detached.getAttribute('data-worktree-path')) ?? ''
  expect(hostPathKey(detachedTarget)).toBe(hostPathKey(detachedPath))

  // Copy Path writes the row's path to the clipboard and confirms it.
  await orcaPage.evaluate(() => window.api.ui.writeClipboardText(''))
  await linked.click({ button: 'right' })
  await orcaPage.getByTestId('scm-worktree-menu-copy-path').click()
  await expect(orcaPage.getByText('Worktree path copied.')).toBeVisible({ timeout: 30_000 })
  await expect
    .poll(
      async () => hostPathKey(await orcaPage.evaluate(() => window.api.ui.readClipboardText())),
      { timeout: 30_000 }
    )
    .toBe(hostPathKey(linkedTarget))

  // Reveal sends the worktree directory to the local OS file manager on this host.
  await current.click({ button: 'right' })
  const menu = orcaPage.getByTestId('scm-worktree-menu')
  await menu
    .getByRole('menuitem', {
      name: /Open Containing Folder|Reveal in Finder|Reveal in File Explorer/
    })
    .click()
  await expect
    .poll(async () => (await revealed()).map(hostPathKey), { timeout: 30_000 })
    .toEqual([hostPathKey(mainPath)])

  // A detached worktree outside this workspace keeps Copy Path but Open is disabled with its reason.
  await detached.click({ button: 'right' })
  const disabledOpen = orcaPage.getByTestId('scm-worktree-menu-open')
  await expect(disabledOpen).toHaveAttribute(
    'aria-label',
    'Open Worktree. Not a repository of this workspace or an Orca workspace'
  )
  await expect(disabledOpen).toBeDisabled()
  await orcaPage.getByTestId('scm-worktree-menu-copy-path').click()
  await expect
    .poll(
      async () => hostPathKey(await orcaPage.evaluate(() => window.api.ui.readClipboardText())),
      { timeout: 30_000 }
    )
    .toBe(hostPathKey(detachedTarget))

  // Right-click Open focuses a worktree this workspace lists.
  await linked.click({ button: 'right' })
  await orcaPage.getByTestId('scm-worktree-menu-open').click()
  await expect(repoRow(orcaPage, 'wt-menu-linked')).toHaveAttribute('data-current', 'true', {
    timeout: 30_000
  })
})
