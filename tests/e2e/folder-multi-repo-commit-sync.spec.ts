import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

function commitFile(repoPath: string, file: string, content: string, message: string): string {
  const filePath = path.join(repoPath, file)
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, content)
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
  // Git for Windows defaults core.autocrlf=true, which would change the LF content asserted below.
  git(repoPath, 'config', 'core.autocrlf', 'false')
  commitFile(repoPath, 'README.md', `${relativePath}\n`, 'initial')
  return repoPath
}

function createBare(root: string, name: string): string {
  const barePath = path.join(root, `${name}.git`)
  execFileSync('git', ['init', '--bare', '-b', 'main', barePath], { encoding: 'utf8' })
  return barePath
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

/** Clicks the Changes pane's own Refresh so external Git edits reach the panel. */
async function refreshChangesStatus(orcaPage: Page): Promise<void> {
  const header = orcaPage.locator('[data-scm-pane-id="changes"] [data-scm-pane-header]')
  await header.hover()
  await header.getByRole('button', { name: 'Refresh', exact: true }).click()
}

test('folder Changes confirms staging everything, commits the latest draft and pushes with Commit & Sync', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git commits and a compound push to a local bare remote plus confirmation round-trips need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-smart-commit-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-smart-commit-remote-'))
  registerPostElectronShutdownCleanup(async () => {
    rmSync(root, { recursive: true, force: true })
    rmSync(remoteRoot, { recursive: true, force: true })
  })
  const repoPath = createRepo(root, 'smart-commit-repo')
  const origin = createBare(remoteRoot, 'origin')
  git(repoPath, 'remote', 'add', 'origin', origin)
  git(repoPath, 'push', '-u', 'origin', 'main')
  const initial = git(repoPath, 'rev-parse', 'HEAD')
  const readmePath = path.join(repoPath, 'README.md')
  writeFileSync(readmePath, 'smart commit content\n')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Smart Commit')
  const changes = orcaPage.locator('[data-scm-pane-id="changes"]')
  const composer = changes.getByRole('textbox', { name: 'Commit message' })
  await expect(composer).toBeVisible({ timeout: 60_000 })
  await refreshChangesStatus(orcaPage)
  const unstagedReadme = changes
    .locator('[data-testid="source-control-entry"][data-source-control-area="unstaged"]')
    .filter({ hasText: 'README.md' })
  await expect(unstagedReadme).toBeVisible({ timeout: 30_000 })

  // Cancel keeps the repository, disk bytes and draft untouched.
  await composer.fill('first draft')
  await changes.getByRole('button', { name: 'Commit', exact: true }).click()
  const cancelDialog = orcaPage
    .getByRole('dialog')
    .filter({ hasText: 'There are no staged changes to commit.' })
  await expect(cancelDialog).toBeVisible({ timeout: 30_000 })
  await expect(cancelDialog).toContainText(
    'Would you like to stage all your changes and commit them directly?'
  )
  await expect(
    cancelDialog.getByRole('button', { name: 'Stage All and Commit', exact: true })
  ).toBeVisible()
  await cancelDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(cancelDialog).toHaveCount(0)
  await expect(composer).toHaveValue('first draft')
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(initial)
  expect(git(repoPath, 'rev-list', '--count', 'HEAD')).toBe('1')
  expect(git(repoPath, 'status', '--porcelain')).toBe('M README.md')
  expect(git(repoPath, 'diff', '--cached', '--name-only')).toBe('')
  expect(git(repoPath, 'diff', '--name-only')).toBe('README.md')
  expect(readFileSync(readmePath, 'utf8')).toBe('smart commit content\n')

  // Confirming stages every change and commits the latest draft typed when Commit was clicked.
  await composer.fill('latest smart commit message')
  await expect(composer).toHaveValue('latest smart commit message')
  await changes.getByRole('button', { name: 'Commit', exact: true }).click()
  const confirmDialog = orcaPage
    .getByRole('dialog')
    .filter({ hasText: 'There are no staged changes to commit.' })
  await expect(confirmDialog).toBeVisible({ timeout: 30_000 })
  await confirmDialog.getByRole('button', { name: 'Stage All and Commit', exact: true }).click()
  await expect
    .poll(() => git(repoPath, 'log', '-1', '--pretty=%s'), { timeout: 30_000 })
    .toBe('latest smart commit message')
  await expect(confirmDialog).toHaveCount(0, { timeout: 30_000 })
  const smartCommit = git(repoPath, 'rev-parse', 'HEAD')
  expect(smartCommit).not.toBe(initial)
  expect(git(repoPath, 'rev-parse', 'HEAD^')).toBe(initial)
  expect(git(repoPath, 'rev-list', '--count', 'HEAD')).toBe('2')
  expect(git(repoPath, 'status', '--porcelain')).toBe('')
  expect(git(repoPath, 'diff', '--cached', '--name-only')).toBe('')
  expect(git(repoPath, 'show', 'HEAD:README.md')).toBe('smart commit content')
  expect(readFileSync(readmePath, 'utf8')).toBe('smart commit content\n')
  await expect(composer).toHaveValue('', { timeout: 30_000 })

  // Commit & Sync commits the staged change and pushes the branch to the local bare remote.
  writeFileSync(readmePath, 'sync commit content\n')
  await refreshChangesStatus(orcaPage)
  await expect(unstagedReadme).toBeVisible({ timeout: 30_000 })
  const stageButton = unstagedReadme.getByRole('button', { name: 'Stage' })
  await stageButton.focus()
  await stageButton.press('Enter')
  const stagedReadme = changes
    .locator('[data-testid="source-control-entry"][data-source-control-area="staged"]')
    .filter({ hasText: 'README.md' })
  await expect(stagedReadme).toBeVisible({ timeout: 30_000 })
  await composer.fill('sync commit message')
  await changes.getByRole('button', { name: 'More commit and remote actions', exact: true }).click()
  const syncItem = orcaPage.getByRole('menuitem', { name: 'Commit & Sync', exact: true })
  await expect(syncItem).toBeVisible({ timeout: 30_000 })
  await syncItem.click()
  await expect
    .poll(() => git(repoPath, 'log', '-1', '--pretty=%s'), { timeout: 30_000 })
    .toBe('sync commit message')
  const syncedHead = git(repoPath, 'rev-parse', 'HEAD')
  await expect
    .poll(() => git(origin, 'rev-parse', 'refs/heads/main'), { timeout: 60_000 })
    .toBe(syncedHead)
  await expect
    .poll(() => git(repoPath, 'rev-parse', 'origin/main'), { timeout: 60_000 })
    .toBe(syncedHead)
  expect(git(origin, 'log', '-2', '--pretty=%s', 'refs/heads/main').split('\n')).toEqual([
    'sync commit message',
    'latest smart commit message'
  ])
  expect(git(origin, 'rev-list', '--count', 'refs/heads/main')).toBe('3')
  expect(git(repoPath, 'rev-list', '--count', 'HEAD')).toBe('3')
  expect(git(repoPath, 'status', '--porcelain')).toBe('')
  expect(git(repoPath, 'diff', '--cached', '--name-only')).toBe('')
  expect(git(repoPath, 'show', 'HEAD:README.md')).toBe('sync commit content')
  expect(readFileSync(readmePath, 'utf8')).toBe('sync commit content\n')
  await expect(composer).toHaveValue('', { timeout: 30_000 })
})

test('folder commit menus enter amend with an async last-message prefill, replace the last commit and cancel when HEAD moves', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real commit rewrites, row and commit dropdowns and a HEAD race with warning toast need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-commit-amend-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-commit-amend-remote-'))
  registerPostElectronShutdownCleanup(async () => {
    rmSync(root, { recursive: true, force: true })
    rmSync(remoteRoot, { recursive: true, force: true })
  })
  const repoPath = createRepo(root, 'amend-repo')
  const initial = git(repoPath, 'rev-parse', 'HEAD')
  const origin = createBare(remoteRoot, 'origin')
  git(repoPath, 'remote', 'add', 'origin', origin)
  git(repoPath, 'push', '-u', 'origin', 'main')
  const second = commitFile(repoPath, 'second.txt', 'second content\n', 'second commit subject')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Commit Amend')
  await showRepositoriesPane(orcaPage)
  const changes = orcaPage.locator('[data-scm-pane-id="changes"]')
  const composer = changes.getByRole('textbox', { name: 'Commit message' })
  await expect(composer).toBeVisible({ timeout: 60_000 })
  await expect(composer).toHaveValue('')

  // Stage a tracked change: the empty draft stays empty before Amend reads the last message.
  writeFileSync(path.join(repoPath, 'second.txt'), 'amended second content\n')
  await refreshChangesStatus(orcaPage)
  const unstagedAmend = changes
    .locator('[data-testid="source-control-entry"][data-source-control-area="unstaged"]')
    .filter({ hasText: 'second.txt' })
  await expect(unstagedAmend).toBeVisible({ timeout: 30_000 })
  await unstagedAmend.getByRole('button', { name: 'Stage' }).focus()
  await unstagedAmend.getByRole('button', { name: 'Stage' }).press('Enter')
  await expect(
    changes
      .locator('[data-testid="source-control-entry"][data-source-control-area="staged"]')
      .filter({ hasText: 'second.txt' })
  ).toBeVisible({ timeout: 30_000 })
  await expect(composer).toHaveValue('')

  // The repository Commit dropdown's Amend fills the empty draft from the last commit.
  const rowActions = orcaPage.locator('[data-testid="folder-repo-actions"][data-repo="amend-repo"]')
  await expect(rowActions).toBeVisible({ timeout: 30_000 })
  await rowActions.click()
  // Why: hovering can already open the submenu, whose first item is also named "Commit".
  const commitSubmenuTrigger = orcaPage
    .locator('[role="menuitem"][aria-haspopup="menu"]')
    .filter({ hasText: /^Commit$/ })
  await commitSubmenuTrigger.hover()
  await commitSubmenuTrigger.press('ArrowRight')
  const submenu = orcaPage.locator('[data-slot=dropdown-menu-sub-content]')
  await expect(submenu).toBeVisible({ timeout: 30_000 })
  const amendMenuItem = submenu.getByRole('menuitem', { name: 'Commit (Amend)', exact: true })
  await expect(amendMenuItem).toBeEnabled()
  await amendMenuItem.press('Enter')
  await expect(composer).toHaveValue('second commit subject', { timeout: 30_000 })
  const amendPrimary = changes.getByRole('button', { name: 'Commit (Amend)', exact: true })
  await expect(amendPrimary).toBeVisible({ timeout: 30_000 })
  await composer.fill('amended second commit subject')
  await amendPrimary.click()
  await expect
    .poll(() => git(repoPath, 'log', '-1', '--pretty=%s'), { timeout: 30_000 })
    .toBe('amended second commit subject')
  const amended = git(repoPath, 'rev-parse', 'HEAD')
  expect(amended).not.toBe(second)
  expect(git(repoPath, 'rev-list', '--count', 'HEAD')).toBe('2')
  expect(git(repoPath, 'rev-parse', 'HEAD^')).toBe(initial)
  expect(git(repoPath, 'show', 'HEAD:second.txt')).toBe('amended second content')
  expect(git(repoPath, 'show', 'HEAD:README.md')).toBe('amend-repo')
  expect(git(repoPath, 'status', '--porcelain')).toBe('')
  expect(git(repoPath, 'diff', '--cached', '--name-only')).toBe('')
  await expect(composer).toHaveValue('', { timeout: 30_000 })
  await expect(amendPrimary).toHaveCount(0, { timeout: 30_000 })

  // The commit area dropdown enters Amend with a draft, then a moved HEAD cancels and keeps it.
  writeFileSync(path.join(repoPath, 'README.md'), 'later staged content\n')
  await refreshChangesStatus(orcaPage)
  const unstagedLater = changes
    .locator('[data-testid="source-control-entry"][data-source-control-area="unstaged"]')
    .filter({ hasText: 'README.md' })
  await expect(unstagedLater).toBeVisible({ timeout: 30_000 })
  const laterStage = unstagedLater.getByRole('button', { name: 'Stage' })
  await laterStage.focus()
  await laterStage.press('Enter')
  await expect(
    changes
      .locator('[data-testid="source-control-entry"][data-source-control-area="staged"]')
      .filter({ hasText: 'README.md' })
  ).toBeVisible({ timeout: 30_000 })
  await composer.fill('draft kept while head moves')
  await changes.getByRole('button', { name: 'More commit and remote actions', exact: true }).click()
  const amendDropdownItem = orcaPage.getByRole('menuitem', { name: 'Amend', exact: true })
  await expect(amendDropdownItem).toBeVisible({ timeout: 30_000 })
  await amendDropdownItem.click()
  await expect(amendPrimary).toBeVisible({ timeout: 30_000 })
  await expect(composer).toHaveValue('draft kept while head moves')

  git(repoPath, 'commit', '-m', 'external head move')
  const external = git(repoPath, 'rev-parse', 'HEAD')
  expect(external).not.toBe(amended)
  await refreshChangesStatus(orcaPage)
  await expect(
    orcaPage.getByText('The last commit changed, so Amend was cancelled. Your message is kept.')
  ).toBeVisible({ timeout: 30_000 })
  await expect(amendPrimary).toHaveCount(0, { timeout: 30_000 })
  await expect(composer).toHaveValue('draft kept while head moves')
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(external)
  expect(git(repoPath, 'log', '-1', '--pretty=%s')).toBe('external head move')
  expect(git(repoPath, 'status', '--porcelain')).toBe('')
  expect(git(repoPath, 'show', 'HEAD:README.md')).toBe('later staged content')
})

test('folder Commits shows an updated Incoming count after a remote push and lists the actual incoming range', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real remote advancement, UI fetch and expanded incoming range reads need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-incoming-commits-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-incoming-commits-remote-'))
  const peerRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-incoming-commits-peer-'))
  registerPostElectronShutdownCleanup(async () => {
    rmSync(root, { recursive: true, force: true })
    rmSync(remoteRoot, { recursive: true, force: true })
    rmSync(peerRoot, { recursive: true, force: true })
  })
  const origin = createBare(remoteRoot, 'origin')
  const seedPath = path.join(peerRoot, 'seed')
  mkdirSync(seedPath, { recursive: true })
  git(seedPath, 'init', '-b', 'main')
  git(seedPath, 'config', 'user.name', 'Orca Test')
  git(seedPath, 'config', 'user.email', 'orca@test.local')
  git(seedPath, 'config', 'core.autocrlf', 'false')
  writeFileSync(path.join(seedPath, 'README.md'), 'seed\n')
  git(seedPath, 'add', '.')
  git(seedPath, 'commit', '-m', 'initial commit')
  git(seedPath, 'remote', 'add', 'origin', origin)
  git(seedPath, 'push', '-u', 'origin', 'main')
  const clonePath = path.join(root, 'clone-repo')
  git(peerRoot, 'clone', origin, clonePath)
  git(clonePath, 'config', 'user.name', 'Orca Test')
  git(clonePath, 'config', 'user.email', 'orca@test.local')
  git(clonePath, 'config', 'core.autocrlf', 'false')
  const peerPath = path.join(peerRoot, 'peer')
  git(peerRoot, 'clone', origin, peerPath)
  git(peerPath, 'config', 'user.name', 'Orca Test')
  git(peerPath, 'config', 'user.email', 'orca@test.local')
  git(peerPath, 'config', 'core.autocrlf', 'false')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Incoming Commits')
  await showRepositoriesPane(orcaPage)
  await showScmView(orcaPage, 'commits')
  const view = orcaPage.getByTestId('scm-commits-view')
  await expect(
    view.getByTestId('scm-commit-row').filter({ hasText: 'initial commit' })
  ).toBeVisible({ timeout: 60_000 })
  const incoming = view.getByTestId('scm-commits-incoming')
  await expect(incoming).toHaveCount(0)

  const firstIncoming = commitFile(peerPath, 'alpha.txt', 'alpha\n', 'incoming alpha commit')
  const secondIncoming = commitFile(peerPath, 'beta.txt', 'beta\n', 'incoming beta commit')
  git(peerPath, 'push', 'origin', 'main')
  const remoteTip = git(peerPath, 'rev-parse', 'HEAD')
  expect(secondIncoming).toBe(remoteTip)
  expect(firstIncoming).not.toBe(secondIncoming)

  // Fetch through the repository row menu, then refresh the views pane.
  const rowActions = orcaPage.locator('[data-testid="folder-repo-actions"][data-repo="clone-repo"]')
  await expect(rowActions).toBeVisible({ timeout: 30_000 })
  await rowActions.click()
  const fetchItem = orcaPage.getByRole('menuitem', { name: 'Fetch', exact: true })
  await expect(fetchItem).toBeVisible({ timeout: 30_000 })
  await fetchItem.click()
  await expect
    .poll(() => git(clonePath, 'rev-parse', 'refs/remotes/origin/main'), { timeout: 60_000 })
    .toBe(remoteTip)
  await revealViewsHeader(orcaPage)
  await orcaPage.getByTestId('scm-views-refresh').click()

  await expect(incoming).toContainText('2 commits to pull from origin', { timeout: 60_000 })
  const incomingButton = incoming.getByRole('button', { name: /Incoming/ })
  await expect(incomingButton).toHaveAttribute('aria-expanded', 'false')
  await incomingButton.click()
  await expect(incomingButton).toHaveAttribute('aria-expanded', 'true', { timeout: 30_000 })
  const incomingList = view.getByTestId('folder-branch-commits')
  await expect(incomingList).toBeVisible({ timeout: 30_000 })
  const incomingRows = incomingList.getByTestId('scm-commit-row')
  await expect(incomingRows).toHaveCount(2, { timeout: 30_000 })
  await expect
    .poll(
      async () =>
        (
          await incomingRows.evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute('data-commit') ?? '')
          )
        ).sort(),
      { timeout: 30_000 }
    )
    .toEqual([firstIncoming, secondIncoming].sort())
  await expect(incomingRows.filter({ hasText: 'incoming alpha commit' })).toBeVisible()
  await expect(incomingRows.filter({ hasText: 'incoming beta commit' })).toBeVisible()
  await expect(incomingList).not.toContainText('initial commit')
})
