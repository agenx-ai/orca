import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import {
  cleanupGoldenWorktree,
  createGoldenWorktree,
  GOLDEN_ADDED_LINE,
  GOLDEN_CHANGED_PATH,
  GOLDEN_REMOVED_LINE,
  openGoldenSourceControl,
  seedGoldenSourceEdit
} from './golden-journeys/golden-source-control'
import { showRepositoriesPane, showScmView } from './source-control/scm-panes'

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
  const linkedPath = path.join(root, 'wt-linked')
  git(mainPath, 'worktree', 'add', '-b', 'feature/wt', linkedPath)
  writeFileSync(path.join(linkedPath, 'feature.txt'), 'feature\n')
  git(linkedPath, 'add', 'feature.txt')
  git(linkedPath, 'commit', '-m', 'feature wt commit')
  // Outside the folder: Git lists it, and Orca reads its uncommitted changes via the parent repo.
  const detachedPath = path.join(outside, 'wt-detached')
  git(mainPath, 'worktree', 'add', '--detach', detachedPath)
  const shortHead = git(mainPath, 'rev-parse', '--short=7', 'HEAD')
  writeFileSync(path.join(mainPath, 'README.md'), 'changed\n')
  writeFileSync(path.join(linkedPath, 'linked.txt'), 'linked\n')
  writeFileSync(path.join(detachedPath, 'outside.txt'), 'outside\n')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Worktrees')
  await showRepositoriesPane(orcaPage)
  await expect(repoRow(orcaPage, 'wt-main')).toBeVisible({ timeout: 60_000 })
  await expect(repoRow(orcaPage, 'wt-linked')).toBeVisible({ timeout: 60_000 })
  await repoRow(orcaPage, 'wt-main').click()
  await expect(repoRow(orcaPage, 'wt-main')).toHaveAttribute('data-current', 'true')

  await showScmView(orcaPage, 'worktrees')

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

  // Worktree → uncommitted changes, comparison of its branch, then its commits; no branch level.
  await current.locator(':scope > button').click()
  await expect(view.getByTestId('folder-branch-commits')).toContainText('initial', {
    timeout: 30_000
  })
  const children = view.locator(
    '[data-testid="scm-worktree-changes"], [data-testid="scm-commits-compare"], [data-testid="folder-branch-commits"]'
  )
  await expect
    .poll(() => children.evaluateAll((nodes) => nodes.map((node) => node.dataset.testid)), {
      timeout: 30_000
    })
    .toEqual(['scm-worktree-changes', 'scm-commits-compare', 'folder-branch-commits'])
  await expect(view.getByTestId('scm-commits-compare')).toContainText('Compare main with')
  const changes = view.getByTestId('scm-worktree-changes')
  await changes.locator(':scope > button').click()
  const changedFile = view.getByTestId('git-history-commit-file').filter({ hasText: 'README.md' })
  await expect(changedFile).toBeVisible()
  await changedFile.click()
  await expect(orcaPage.locator('.monaco-diff-editor')).toBeVisible({ timeout: 30_000 })
  await expect(
    orcaPage.locator('.modified-in-monaco-diff-editor .view-line').filter({ hasText: 'changed' })
  ).toBeVisible({ timeout: 30_000 })
  await current.locator(':scope > button').click()
  await expect(view.getByTestId('folder-branch-commits')).toHaveCount(0)
  await expect(view.getByTestId('scm-worktree-changes')).toHaveCount(0)

  // A linked worktree listed in this workspace shows its own changes from the status store; its
  // untracked file opens as a diff against HEAD.
  await linked.locator(':scope > button').click()
  const linkedChanges = view.getByTestId('scm-worktree-changes')
  await expect(linkedChanges).toHaveText(/^Uncommitted changes\s*1$/, { timeout: 60_000 })
  await linkedChanges.locator(':scope > button').click()
  await view.getByTestId('git-history-commit-file').filter({ hasText: 'linked.txt' }).click()
  await expect(
    orcaPage.locator('.modified-in-monaco-diff-editor .view-line').filter({ hasText: 'linked' })
  ).toBeVisible({ timeout: 30_000 })
  await expect(view.getByTestId('folder-branch-commits')).toContainText('feature wt commit', {
    timeout: 30_000
  })
  // Its comparison compares its own branch, not the view's HEAD.
  const linkedCompare = view.getByTestId('scm-commits-compare')
  await expect(linkedCompare).toContainText('Compare feature/wt with')
  await linkedCompare.click()
  await orcaPage
    .getByTestId('scm-commits-compare-picker')
    .getByRole('option', { name: 'main', exact: true })
    .click()
  await expect(linkedCompare).toContainText('Compare feature/wt with main', { timeout: 30_000 })
  await expect(linkedCompare).toContainText('0↓ 1↑', { timeout: 30_000 })
  const compareFiles = view.getByTestId('scm-commits-compare-files')
  await expect(
    compareFiles.getByTestId('git-history-commit-file').filter({ hasText: 'feature.txt' })
  ).toBeVisible({ timeout: 30_000 })
  // GitLens' `working` comparison: the untracked file exists only in its working tree.
  const workingOnly = compareFiles
    .getByTestId('git-history-commit-file')
    .filter({ hasText: 'linked.txt' })
  await expect(workingOnly).toBeVisible({ timeout: 30_000 })
  await expect(linkedCompare).toContainText('2 files', { timeout: 30_000 })
  await workingOnly.click()
  await expect(
    orcaPage.locator('.modified-in-monaco-diff-editor .view-line').filter({ hasText: 'linked' })
  ).toBeVisible({ timeout: 30_000 })
  await linked.locator(':scope > button').click()

  // A detached worktree outside the folder still reads its uncommitted changes and opens read-only diffs.
  await expect(detached).toHaveAttribute('data-dirty', 'true', { timeout: 60_000 })
  await expect(detached).toContainText(`${shortHead}*`)
  await detached.locator(':scope > button').click()
  await expect(detached.locator(':scope > button')).toHaveAttribute('aria-expanded', 'true')
  await expect(view.getByTestId('folder-branch-commits')).toContainText('initial', {
    timeout: 30_000
  })
  await expect(view.getByTestId('scm-commits-compare')).toHaveCount(0)
  const detachedChanges = view.getByTestId('scm-worktree-changes')
  await expect(detachedChanges).toHaveText(/^Uncommitted changes\s*1$/, { timeout: 60_000 })
  await detachedChanges.locator(':scope > button').click()
  await view.getByTestId('git-history-commit-file').filter({ hasText: 'outside.txt' }).click()
  await expect(
    orcaPage.locator('.modified-in-monaco-diff-editor .view-line').filter({ hasText: 'outside' })
  ).toBeVisible({ timeout: 30_000 })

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

test('an Orca project reads another catalog worktree on its own and compares its branch', async ({
  orcaPage,
  testRepoPath,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const current = createGoldenWorktree(testRepoPath, 'wt-current')
  registerPostElectronShutdownCleanup(async () => cleanupGoldenWorktree(testRepoPath, current))
  const other = createGoldenWorktree(testRepoPath, 'wt-other')
  registerPostElectronShutdownCleanup(async () => cleanupGoldenWorktree(testRepoPath, other))
  writeFileSync(path.join(other.worktreePath, 'other.txt'), 'other\n')
  git(other.worktreePath, 'add', 'other.txt')
  git(other.worktreePath, 'commit', '-m', 'other worktree commit')
  seedGoldenSourceEdit(other.worktreePath)

  await waitForSessionReady(orcaPage)
  await openGoldenSourceControl(orcaPage, testRepoPath, current)
  await showScmView(orcaPage, 'worktrees')

  // The other worktree is no repository of this workspace: expanding it reads its status by id.
  const view = orcaPage.getByTestId('scm-worktrees-view')
  const row = view.locator(
    `[data-testid="scm-worktree-row"][data-worktree-path$="${other.branchName}"]`
  )
  await expect(row).toContainText(other.branchName, { timeout: 60_000 })
  await row.locator(':scope > button').click()
  const changes = view.getByTestId('scm-worktree-changes')
  await expect(changes).toHaveText(/^Uncommitted changes\s*1$/, { timeout: 60_000 })
  await expect(row).toHaveAttribute('data-dirty', 'true')
  await changes.locator(':scope > button').click()
  await view
    .getByTestId('git-history-commit-file')
    .filter({ hasText: path.basename(GOLDEN_CHANGED_PATH) })
    .click()
  await expect(
    orcaPage
      .locator('.original-in-monaco-diff-editor .view-line')
      .filter({ hasText: GOLDEN_REMOVED_LINE })
  ).toBeVisible({ timeout: 30_000 })
  await expect(
    orcaPage
      .locator('.modified-in-monaco-diff-editor .view-line')
      .filter({ hasText: GOLDEN_ADDED_LINE })
  ).toBeVisible()
  await expect(view.getByTestId('folder-branch-commits')).toContainText('other worktree commit', {
    timeout: 30_000
  })

  // Its comparison compares its branch with the picked one and lists the file it committed.
  const compare = view.getByTestId('scm-commits-compare')
  await expect(compare).toContainText(`Compare ${other.branchName} with`)
  await compare.click()
  await orcaPage
    .getByTestId('scm-commits-compare-picker')
    .getByRole('option', { name: current.branchName, exact: true })
    .click()
  await expect(compare).toContainText('0↓ 1↑', { timeout: 30_000 })
  await expect(
    view.getByTestId('git-history-commit-file').filter({ hasText: 'other.txt' })
  ).toBeVisible({ timeout: 30_000 })
})
