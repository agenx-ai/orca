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

function commitAs(repoPath: string, author: string, file: string, message: string): void {
  writeFileSync(path.join(repoPath, file), `${message}\n`)
  git(repoPath, 'add', file)
  git(repoPath, 'commit', '-m', message, '--author', author)
}

async function openFolderWorkspace(
  orcaPage: Page,
  parentPath: string,
  name: string
): Promise<string> {
  return orcaPage.evaluate(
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
      const key = `folder:${folder.folderWorkspace.id}`
      const state = store.getState()
      state.setActiveWorktree(key)
      state.setRightSidebarTab('source-control')
      state.setRightSidebarOpen(true)
      return key
    },
    { parentPath, name }
  )
}

test('folder contributors view lists authors, their commits, and switches scope', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-contributors-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'contrib-repo')
  commitAs(repoPath, 'Ada Second <ada@test.local>', 'ada.txt', 'ada one')
  commitAs(repoPath, 'Ada Second <ada@test.local>', 'ada.txt', 'ada two')
  git(repoPath, 'checkout', '-q', '-b', 'feature')
  commitAs(repoPath, 'Bo Branch <bo@test.local>', 'bo.txt', 'bo feature')
  git(repoPath, 'checkout', '-q', 'main')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Contributors')
  await showRepositoriesPane(orcaPage)
  await expect(
    orcaPage.locator('[data-testid="folder-repo-row"][data-relative-path="contrib-repo"]')
  ).toBeVisible({ timeout: 60_000 })

  const icon = orcaPage.locator('[data-scm-view-icon="contributors"]')
  await expect(icon).toBeVisible({ timeout: 60_000 })
  await icon.click()
  await expect(icon).toHaveAttribute('aria-pressed', 'true')
  await expect(orcaPage.locator('[data-scm-pane-id="views"] [data-scm-pane-header]')).toContainText(
    'Contributors'
  )

  // Current Branch: HEAD's authors, most commits first; the feature branch's author is not counted.
  const view = orcaPage.getByTestId('scm-contributors-view')
  await expect(view).toHaveAttribute('data-scope', 'head')
  const rows = view.getByTestId('scm-contributor-row')
  await expect(rows).toHaveCount(2, { timeout: 60_000 })
  await expect(rows.nth(0)).toContainText('Ada Second')
  await expect(rows.nth(0)).toContainText('2 commits')
  await expect(rows.nth(0).locator(':scope > button')).toHaveAttribute('title', 'ada@test.local')
  await expect(rows.nth(1)).toContainText('Orca Test')
  await expect(rows.nth(1)).toContainText('1 commit')
  // The repository's configured user is marked, as GitLens does.
  await expect(rows.nth(1)).toHaveAttribute('data-current', 'true')
  await expect(rows.nth(1)).toContainText('Orca Test (you)')
  await expect(rows.nth(0)).not.toHaveAttribute('data-current', 'true')

  // A contributor expands to only their commits, and a commit to its files.
  const ada = view.locator('[data-testid="scm-contributor-row"][data-contributor="ada@test.local"]')
  await ada.locator(':scope > button').click()
  const commits = view.getByTestId('scm-commit-row')
  await expect(commits).toHaveCount(2, { timeout: 30_000 })
  await expect(commits.filter({ hasText: 'ada two' })).toHaveCount(1)
  await expect(commits.filter({ hasText: 'initial' })).toHaveCount(0)
  await commits.filter({ hasText: 'ada one' }).locator(':scope > button').click()
  await expect(
    view.getByTestId('git-history-commit-file').filter({ hasText: 'ada.txt' })
  ).toBeVisible({ timeout: 30_000 })
  await ada.locator(':scope > button').click()
  await expect(commits).toHaveCount(0)

  // All Branches also counts the feature branch; its author lists the branch's commit.
  const scopeButton = orcaPage.getByTestId('scm-contributors-scope')
  await scopeButton.click()
  await orcaPage.getByRole('menuitemradio', { name: 'All Branches' }).click()
  await expect(view).toHaveAttribute('data-scope', 'all')
  await expect(scopeButton).toHaveAttribute('data-scope', 'all')
  await expect(rows).toHaveCount(3, { timeout: 30_000 })
  const bo = view.locator('[data-testid="scm-contributor-row"][data-contributor="bo@test.local"]')
  await expect(bo).toContainText('1 commit')
  await bo.locator(':scope > button').click()
  await expect(commits.filter({ hasText: 'bo feature' })).toHaveCount(1, { timeout: 30_000 })
  await expect(commits).toHaveCount(1)

  // The scope is the workspace's choice: it survives switching views.
  await orcaPage.locator('[data-scm-view-icon="commits"]').click()
  await icon.click()
  await expect(view).toHaveAttribute('data-scope', 'all')
  await expect(rows).toHaveCount(3, { timeout: 30_000 })
})
