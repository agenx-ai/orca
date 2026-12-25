import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { revealViewsHeader, showRepositoriesPane, showScmView } from './source-control/scm-panes'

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

test('folder contributors separate same-name authors by email and keep the scope after reload', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git history, view switching, scope persistence and a full renderer reload need headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-contributors-reload-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'contrib-reload-repo')
  commitAs(repoPath, 'Ada Same <ada.one@test.local>', 'one.txt', 'ada one')
  commitAs(repoPath, 'Ada Same <ada.two@test.local>', 'two.txt', 'ada two')
  git(repoPath, 'checkout', '-q', '-b', 'feature')
  commitAs(repoPath, 'Bo Branch <bo@test.local>', 'bo.txt', 'bo feature')
  git(repoPath, 'checkout', '-q', 'main')

  await waitForSessionReady(orcaPage)
  const folderKey = await openFolderWorkspace(orcaPage, root, 'Nested Git Contributors Reload')
  await showRepositoriesPane(orcaPage)
  await expect(
    orcaPage.locator('[data-testid="folder-repo-row"][data-relative-path="contrib-reload-repo"]')
  ).toBeVisible({ timeout: 60_000 })
  await showScmView(orcaPage, 'contributors')

  const view = orcaPage.getByTestId('scm-contributors-view')
  await expect(view).toHaveAttribute('data-scope', 'head')
  const one = view.locator(
    '[data-testid="scm-contributor-row"][data-contributor="ada.one@test.local"]'
  )
  const two = view.locator(
    '[data-testid="scm-contributor-row"][data-contributor="ada.two@test.local"]'
  )
  await expect(one).toContainText('1 commit', { timeout: 60_000 })
  await expect(one).toContainText('Ada Same')
  await expect(two).toContainText('1 commit')
  await expect(two).toContainText('Ada Same')

  // Each same-name email expands to only its own commit.
  await one.locator(':scope > button').click()
  const commits = view.getByTestId('scm-commit-row')
  await expect(commits).toHaveCount(1, { timeout: 30_000 })
  await expect(commits.first()).toContainText('ada one')
  await expect(commits.filter({ hasText: 'ada two' })).toHaveCount(0)
  await one.locator(':scope > button').click()
  await expect(commits).toHaveCount(0)
  await two.locator(':scope > button').click()
  await expect(commits).toHaveCount(1, { timeout: 30_000 })
  await expect(commits.first()).toContainText('ada two')
  await expect(commits.filter({ hasText: 'ada one' })).toHaveCount(0)
  await two.locator(':scope > button').click()

  // All Branches is persisted in the workspace layout, then restored after a reload.
  await revealViewsHeader(orcaPage)
  await orcaPage.getByTestId('scm-contributors-scope').click()
  await orcaPage.getByRole('menuitemradio', { name: 'All Branches' }).click()
  await expect(view).toHaveAttribute('data-scope', 'all')
  const storedScope = await orcaPage.evaluate(() => {
    const raw = window.localStorage.getItem('orca.scm.layout.v1')
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (parsed === null || typeof parsed !== 'object') {
      return null
    }
    const layouts = Object.values(parsed)
    for (const layout of layouts) {
      if (layout !== null && typeof layout === 'object') {
        const scope = Reflect.get(layout, 'contributorsScope')
        if (scope === 'all') {
          return scope
        }
      }
    }
    return null
  })
  expect(storedScope).toBe('all')

  await orcaPage.reload({ waitUntil: 'load' })
  await waitForSessionReady(orcaPage)
  await expect
    .poll(
      () =>
        orcaPage.evaluate(
          (key) =>
            window.__store
              ?.getState()
              .folderWorkspaces.some((folder) => `folder:${folder.id}` === key) ?? false,
          folderKey
        ),
      { timeout: 60_000 }
    )
    .toBe(true)
  await orcaPage.evaluate((key) => {
    const store = window.__store
    if (!store) {
      throw new Error('window.__store is not available')
    }
    const state = store.getState()
    state.setActiveWorktree(key)
    state.setRightSidebarTab('source-control')
    state.setRightSidebarOpen(true)
  }, folderKey)
  await showRepositoriesPane(orcaPage)
  await showScmView(orcaPage, 'contributors')
  const reloaded = orcaPage.getByTestId('scm-contributors-view')
  await expect(reloaded).toHaveAttribute('data-scope', 'all', { timeout: 60_000 })
  await expect(
    reloaded.locator('[data-testid="scm-contributor-row"][data-contributor="bo@test.local"]')
  ).toContainText('1 commit', { timeout: 30_000 })
})
