import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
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
  git(repoPath, 'config', 'core.autocrlf', 'false')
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

test('folder stash row menus apply, pop and drop only the selected entry', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: three stashes and multiple stash operations plus UI confirmations need headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-stash-menu-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'stash-menu-repo')
  const stash = (letter: string): string => {
    writeFileSync(path.join(repoPath, 'README.md'), `${letter}\n`)
    git(repoPath, 'stash', 'push', '-m', `stash ${letter}`)
    return git(repoPath, 'rev-parse', 'stash@{0}')
  }
  const aOid = stash('A')
  const bOid = stash('B')
  const cOid = stash('C')
  expect(git(repoPath, 'stash', 'list', '--format=%gs').split('\n')).toEqual([
    'On main: stash C',
    'On main: stash B',
    'On main: stash A'
  ])

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Stash Menu')
  await showRepositoriesPane(orcaPage)
  await expect(
    orcaPage.locator('[data-testid="folder-repo-row"][data-relative-path="stash-menu-repo"]')
  ).toBeVisible({ timeout: 60_000 })
  await showScmView(orcaPage, 'stashes')
  const view = orcaPage.getByTestId('scm-stashes-view')
  const rows = view.getByTestId('scm-stash-row')
  await expect(rows).toHaveCount(3, { timeout: 60_000 })
  const row = (oid: string) => view.locator(`[data-testid="scm-stash-row"][data-stash="${oid}"]`)
  const menuAction = async (oid: string, item: string): Promise<void> => {
    await row(oid).click({ button: 'right' })
    await orcaPage.getByRole('menuitem', { name: item, exact: true }).click()
  }

  // Row menu Apply keeps every entry, including the picked one.
  await menuAction(bOid, 'Apply Stash')
  await expect(orcaPage.getByText('Stash applied.')).toBeVisible({ timeout: 30_000 })
  expect(readFileSync(path.join(repoPath, 'README.md'), 'utf8')).toBe('B\n')
  expect(git(repoPath, 'stash', 'list', '--format=%H').split('\n')).toEqual([cOid, bOid, aOid])
  await expect(rows).toHaveCount(3)

  // Row menu Pop removes only the picked entry and leaves the others listed.
  git(repoPath, 'checkout', '--', 'README.md')
  await menuAction(bOid, 'Pop Stash')
  await expect(orcaPage.getByText('Stash popped.')).toBeVisible({ timeout: 30_000 })
  expect(readFileSync(path.join(repoPath, 'README.md'), 'utf8')).toBe('B\n')
  expect(git(repoPath, 'stash', 'list', '--format=%H').split('\n')).toEqual([cOid, aOid])
  await expect(rows).toHaveCount(2, { timeout: 30_000 })
  await expect(row(bOid)).toHaveCount(0)

  // Row menu Drop asks first, then drops only the picked entry.
  git(repoPath, 'checkout', '--', 'README.md')
  await menuAction(aOid, 'Drop Stash...')
  const dialog = orcaPage.getByRole('dialog')
  await expect(dialog).toBeVisible({ timeout: 30_000 })
  await dialog.getByRole('button', { name: 'Drop stash' }).click()
  await expect(orcaPage.getByText('Stash dropped.')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'stash', 'list', '--format=%H')).toBe(cOid)
  await expect(rows).toHaveCount(1, { timeout: 30_000 })
  await expect(row(aOid)).toHaveCount(0)
})

test('folder stash Open Changes menu opens both tracked and untracked diffs', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real stash commits plus editor diff creation need Electron headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-stash-open-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'stash-open-repo')
  writeFileSync(path.join(repoPath, 'README.md'), 'tracked change\n')
  writeFileSync(path.join(repoPath, 'untracked.txt'), 'untracked change\n')
  git(repoPath, 'stash', 'push', '-u', '-m', 'stash with untracked')
  const stashOid = git(repoPath, 'rev-parse', 'stash@{0}')
  const untrackedOid = git(repoPath, 'rev-parse', 'stash@{0}^3')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Stash Open')
  await showRepositoriesPane(orcaPage)
  await expect(
    orcaPage.locator('[data-testid="folder-repo-row"][data-relative-path="stash-open-repo"]')
  ).toBeVisible({ timeout: 60_000 })
  await showScmView(orcaPage, 'stashes')
  const view = orcaPage.getByTestId('scm-stashes-view')
  const stashRow = view.locator(`[data-testid="scm-stash-row"][data-stash="${stashOid}"]`)
  await expect(stashRow).toContainText('stash with untracked', { timeout: 60_000 })

  await stashRow.click({ button: 'right' })
  await orcaPage.getByRole('menuitem', { name: 'Open Changes', exact: true }).click()
  await expect
    .poll(
      () =>
        orcaPage.evaluate(() => {
          const state = window.__store!.getState()
          return state.openFiles
            .filter((file) => file.diffSource === 'combined-commit')
            .map((file) => file.commitCompare?.commitOid ?? '')
            .sort()
        }),
      { timeout: 30_000 }
    )
    .toEqual([stashOid, untrackedOid].sort())
})
