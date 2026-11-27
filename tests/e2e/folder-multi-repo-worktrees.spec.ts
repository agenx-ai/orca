import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { showRepositoriesPane } from './source-control/scm-panes'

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
      // The floating launcher is position-fixed and can cover sidebar row actions in small windows.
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

test('folder nested repo lists its worktrees and opens a listed one', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-worktrees-'))
  const outside = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-worktrees-outside-'))
  registerPostElectronShutdownCleanup(async () => {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  })
  const mainPath = createRepo(root, 'wt-main')
  git(mainPath, 'worktree', 'add', '-b', 'feature/wt', path.join(root, 'wt-linked'))
  // Outside the folder: Git lists it, but it is no repository of this workspace.
  git(mainPath, 'worktree', 'add', '--detach', path.join(outside, 'wt-detached'))
  const shortHead = git(mainPath, 'rev-parse', '--short=7', 'HEAD')
  writeFileSync(path.join(mainPath, 'README.md'), 'changed\n')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Worktrees')
  await showRepositoriesPane(orcaPage)
  await expect(repoRow(orcaPage, 'wt-main')).toBeVisible({ timeout: 60_000 })
  await expect(repoRow(orcaPage, 'wt-linked')).toBeVisible({ timeout: 60_000 })
  await repoRow(orcaPage, 'wt-main').click()
  await expect(repoRow(orcaPage, 'wt-main')).toHaveAttribute('data-current', 'true')

  const icon = orcaPage.locator('[data-scm-view-icon="worktrees"]')
  await expect(icon).toBeVisible({ timeout: 60_000 })
  if ((await icon.getAttribute('aria-pressed')) !== 'true') {
    await icon.click()
  }
  await expect(icon).toHaveAttribute('aria-pressed', 'true')

  const view = orcaPage.locator('[data-testid="scm-worktrees-view"][data-repo="wt-main"]')
  const rows = view.getByTestId('scm-worktree-row')
  await expect(rows).toHaveCount(3, { timeout: 60_000 })
  const current = view.locator('[data-testid="scm-worktree-row"][aria-current="true"]')
  await expect(current).toHaveAttribute('data-worktree-path', /wt-main$/)
  // The current worktree has an uncommitted README change.
  await expect(current).toContainText('main*', { timeout: 60_000 })
  const linked = view.locator('[data-testid="scm-worktree-row"][data-worktree-path$="wt-linked"]')
  await expect(linked).toContainText('feature/wt')
  const detached = view.locator(
    '[data-testid="scm-worktree-row"][data-worktree-path$="wt-detached"]'
  )
  await expect(detached).toContainText(shortHead)

  // Worktree → branch → commits.
  await current.locator(':scope > button').click()
  const branch = view.locator('[data-testid="scm-worktree-branch"][data-branch="main"]')
  await branch.locator(':scope > button').click()
  await expect(view.getByTestId('folder-branch-commits')).toContainText('initial', {
    timeout: 30_000
  })
  await current.locator(':scope > button').click()
  await expect(view.getByTestId('folder-branch-commits')).toHaveCount(0)

  // A detached worktree expands straight to the commits of its HEAD.
  await detached.locator(':scope > button').click()
  await expect(detached.locator(':scope > button')).toHaveAttribute('aria-expanded', 'true')
  await expect(view.getByTestId('folder-branch-commits')).toContainText('initial', {
    timeout: 30_000
  })

  // A worktree outside this workspace is only listed.
  await detached.hover()
  await expect(detached.getByTestId('scm-worktree-open')).toBeDisabled()

  // Opening a worktree this workspace lists focuses its repository.
  await linked.click({ button: 'right' })
  await orcaPage.getByTestId('scm-worktree-menu-open').click()
  await expect(repoRow(orcaPage, 'wt-linked')).toHaveAttribute('data-current', 'true', {
    timeout: 30_000
  })
})
