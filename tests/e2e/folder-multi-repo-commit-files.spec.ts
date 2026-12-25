import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Locator, type Page } from '@stablyai/playwright-test'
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

function commitFile(repoPath: string, file: string, content: string, message: string): string {
  mkdirSync(path.dirname(path.join(repoPath, file)), { recursive: true })
  writeFileSync(path.join(repoPath, file), content)
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', message)
  return git(repoPath, 'rev-parse', 'HEAD')
}

function createRepo(root: string, relativePath: string): string {
  const repoPath = path.join(root, relativePath)
  mkdirSync(repoPath, { recursive: true })
  git(repoPath, 'init', '-b', 'main')
  git(repoPath, 'config', 'user.name', 'Orca Test')
  git(repoPath, 'config', 'user.email', 'orca@test.local')
  git(repoPath, 'config', 'core.autocrlf', 'false')
  commitFile(repoPath, 'README.md', `${relativePath}\n`, 'initial')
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

async function openRepo(orcaPage: Page, root: string, name: string, repo: string): Promise<void> {
  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, name)
  await showRepositoriesPane(orcaPage)
  await expect(
    orcaPage.locator(`[data-testid="folder-repo-row"][data-relative-path="${repo}"]`)
  ).toBeVisible({ timeout: 60_000 })
}

async function menuAction(orcaPage: Page, row: Locator, testId: string): Promise<void> {
  await expect(row).toBeVisible({ timeout: 30_000 })
  await row.click({ button: 'right' })
  const item = orcaPage.getByTestId(testId)
  await expect(item).toBeVisible({ timeout: 30_000 })
  await item.click()
  await expect(item).toHaveCount(0, { timeout: 30_000 })
}

async function confirmRestore(orcaPage: Page): Promise<void> {
  const dialog = orcaPage.getByRole('dialog').filter({ hasText: 'Restore this version?' })
  await expect(dialog).toBeVisible({ timeout: 30_000 })
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog).toHaveCount(0, { timeout: 30_000 })
}

function activeEditorFile(orcaPage: Page) {
  return orcaPage.evaluate(() => {
    const state = window.__store!.getState()
    const file = state.openFiles.find((entry) => entry.id === state.activeFileId)
    return file
      ? {
          mode: file.mode,
          readOnly: file.readOnly ?? false,
          diffSource: file.diffSource,
          revision: file.gitRevision?.oid,
          revisionPath: file.gitRevision?.path,
          compareRef: file.refWorktreeCompare?.ref,
          compareOid: file.refWorktreeCompare?.commitOid,
          compareLabel: file.refWorktreeCompare?.label
        }
      : null
  })
}

test('folder commit and stash file menus open revisions, compare working changes and restore files to disk', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git revisions, a stash and editor round-trips need several Electron passes.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-commit-files-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'file-menu-repo')
  const first = commitFile(repoPath, 'docs/note.txt', 'v1\n', 'first note')
  commitFile(repoPath, 'docs/note.txt', 'v2\n', 'second note')
  writeFileSync(path.join(repoPath, 'docs/note.txt'), 'working\n')

  await openRepo(orcaPage, root, 'Nested Git Commit Files', 'file-menu-repo')
  await showScmView(orcaPage, 'commits')
  const commitsView = orcaPage.getByTestId('scm-commits-view')
  const firstRow = commitsView.locator(`[data-testid="scm-commit-row"][data-commit="${first}"]`)
  await expect(firstRow).toBeVisible({ timeout: 60_000 })
  await firstRow.getByRole('button', { name: /first note/ }).click()
  const commitFileRow = commitsView
    .getByTestId('git-history-commit-file')
    .filter({ hasText: 'note.txt' })
  await expect(commitFileRow).toBeVisible({ timeout: 30_000 })

  await menuAction(orcaPage, commitFileRow, 'scm-commit-file-menu-open-revision')
  await expect
    .poll(() => activeEditorFile(orcaPage), { timeout: 30_000 })
    .toMatchObject({
      mode: 'edit',
      readOnly: true,
      revision: first,
      revisionPath: 'docs/note.txt'
    })
  await expect(
    orcaPage.locator('[data-tab-id]').filter({ hasText: `note.txt (${first.slice(0, 7)})` })
  ).toBeVisible({ timeout: 30_000 })
  await expect(
    orcaPage.locator('.monaco-editor .view-line').filter({ hasText: 'v1' }).first()
  ).toBeVisible({ timeout: 30_000 })

  await menuAction(orcaPage, commitFileRow, 'scm-commit-file-menu-compare-working')
  await expect
    .poll(() => activeEditorFile(orcaPage), { timeout: 30_000 })
    .toMatchObject({
      mode: 'diff',
      diffSource: 'ref-worktree',
      compareRef: first,
      compareOid: first,
      compareLabel: first.slice(0, 7)
    })
  await expect(
    orcaPage.locator('.modified-in-monaco-diff-editor .view-line').filter({ hasText: 'working' })
  ).toBeVisible({ timeout: 30_000 })
  await expect(orcaPage.getByText(/Error loading diff/)).toHaveCount(0)

  // Restore writes the old commit's exact text into the working tree, not the index.
  await menuAction(orcaPage, commitFileRow, 'scm-commit-file-restore')
  await confirmRestore(orcaPage)
  await expect
    .poll(() => readFileSync(path.join(repoPath, 'docs/note.txt'), 'utf8'), { timeout: 30_000 })
    .toBe('v1\n')
  expect(git(repoPath, 'diff', '--cached', '--name-only')).toBe('')

  // A stash row's files use the stash commit as their revision and restore to disk too.
  writeFileSync(path.join(repoPath, 'docs/note.txt'), 'stashed\n')
  git(repoPath, 'stash', 'push', '-m', 'file menu stash')
  const stashOid = git(repoPath, 'rev-parse', 'stash@{0}')
  writeFileSync(path.join(repoPath, 'docs/note.txt'), 'working again\n')
  await showScmView(orcaPage, 'stashes')
  const stashesView = orcaPage.getByTestId('scm-stashes-view')
  const stashRow = stashesView.getByTestId('scm-stash-row')
  await expect(stashRow).toContainText('file menu stash', { timeout: 30_000 })
  await stashRow.locator(':scope > button').click()
  const stashFileRow = stashesView
    .getByTestId('git-history-commit-file')
    .filter({ hasText: 'note.txt' })
  await expect(stashFileRow).toBeVisible({ timeout: 30_000 })

  await menuAction(orcaPage, stashFileRow, 'scm-commit-file-menu-open-revision')
  await expect
    .poll(() => activeEditorFile(orcaPage), { timeout: 30_000 })
    .toMatchObject({
      mode: 'edit',
      readOnly: true,
      revision: stashOid,
      revisionPath: 'docs/note.txt'
    })
  await expect(
    orcaPage.locator('[data-tab-id]').filter({ hasText: `note.txt (${stashOid.slice(0, 7)})` })
  ).toBeVisible({ timeout: 30_000 })
  await expect(
    orcaPage.locator('.monaco-editor .view-line').filter({ hasText: 'stashed' }).first()
  ).toBeVisible({ timeout: 30_000 })

  await menuAction(orcaPage, stashFileRow, 'scm-commit-file-menu-compare-working')
  await expect
    .poll(() => activeEditorFile(orcaPage), { timeout: 30_000 })
    .toMatchObject({
      mode: 'diff',
      diffSource: 'ref-worktree',
      compareRef: stashOid,
      compareOid: stashOid,
      compareLabel: 'stash@{0}'
    })
  await expect(
    orcaPage
      .locator('.modified-in-monaco-diff-editor .view-line')
      .filter({ hasText: 'working again' })
  ).toBeVisible({ timeout: 30_000 })
  await expect(orcaPage.getByText(/Error loading diff/)).toHaveCount(0)

  await menuAction(orcaPage, stashFileRow, 'scm-commit-file-restore')
  await confirmRestore(orcaPage)
  await expect
    .poll(() => readFileSync(path.join(repoPath, 'docs/note.txt'), 'utf8'), { timeout: 30_000 })
    .toBe('stashed\n')
})

test('folder commit file restore reports menu errors and leaves the working bytes unchanged', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real binary and LFS-pointer files plus menu and toast round-trips need Electron headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-restore-refuse-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'restore-refuse-repo')
  const lfsContent = 'version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 4\n'
  const binaryContent = Buffer.from([0xff, 0xfe, 0x80, 0x81])
  writeFileSync(path.join(repoPath, 'lfs.bin'), lfsContent)
  writeFileSync(path.join(repoPath, 'binary.bin'), binaryContent)
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', 'lfs pointer and binary')
  const refusedCommit = git(repoPath, 'rev-parse', 'HEAD')
  const workingLfs = Buffer.from([0x00, 0x01, 0x02, 0xff])
  const workingBinary = Buffer.from([0x10, 0x20, 0x30, 0x40])
  writeFileSync(path.join(repoPath, 'lfs.bin'), workingLfs)
  writeFileSync(path.join(repoPath, 'binary.bin'), workingBinary)

  await openRepo(orcaPage, root, 'Nested Git Restore Refuse', 'restore-refuse-repo')
  await showScmView(orcaPage, 'commits')
  const commitsView = orcaPage.getByTestId('scm-commits-view')
  const row = commitsView.locator(`[data-testid="scm-commit-row"][data-commit="${refusedCommit}"]`)
  await expect(row).toBeVisible({ timeout: 60_000 })
  await row.getByRole('button', { name: /lfs pointer and binary/ }).click()

  const lfsRow = commitsView.getByTestId('git-history-commit-file').filter({ hasText: 'lfs.bin' })
  await expect(lfsRow).toBeVisible({ timeout: 30_000 })
  await menuAction(orcaPage, lfsRow, 'scm-commit-file-restore')
  const lfsDialog = orcaPage.getByRole('dialog').filter({ hasText: 'Restore this version?' })
  await expect(lfsDialog).toBeVisible({ timeout: 30_000 })
  await lfsDialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(
    orcaPage.getByText('This version is stored in Git LFS, so Orca cannot restore it.')
  ).toBeVisible({ timeout: 30_000 })
  await expect(lfsDialog).toHaveCount(0, { timeout: 30_000 })
  expect(readFileSync(path.join(repoPath, 'lfs.bin')).equals(workingLfs)).toBe(true)

  const binaryRow = commitsView
    .getByTestId('git-history-commit-file')
    .filter({ hasText: 'binary.bin' })
  await expect(binaryRow).toBeVisible({ timeout: 30_000 })
  await menuAction(orcaPage, binaryRow, 'scm-commit-file-restore')
  const binaryDialog = orcaPage.getByRole('dialog').filter({ hasText: 'Restore this version?' })
  await expect(binaryDialog).toBeVisible({ timeout: 30_000 })
  await binaryDialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(
    orcaPage.getByText('This version is not UTF-8 text, so Orca cannot restore it.')
  ).toBeVisible({ timeout: 30_000 })
  await expect(binaryDialog).toHaveCount(0, { timeout: 30_000 })
  expect(readFileSync(path.join(repoPath, 'binary.bin')).equals(workingBinary)).toBe(true)
  expect(readFileSync(path.join(repoPath, 'lfs.bin')).equals(workingLfs)).toBe(true)
})
