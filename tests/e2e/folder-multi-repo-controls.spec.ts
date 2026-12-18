import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { showRepositoriesPane, showScmView } from './source-control/scm-panes'
import { createFolderNestedGitSelector } from '../../src/shared/folder-workspaces/folder-nested-git'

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
  writeFileSync(path.join(repoPath, 'README.md'), `${relativePath}\n`)
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', 'initial')
  return repoPath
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

const repoRow = (orcaPage: Page, relativePath: string) =>
  orcaPage.locator(`[data-testid="folder-repo-row"][data-relative-path="${relativePath}"]`)

// Hidden e2e windows skip visibility-gated status polling; feed the observer the HEAD a poll would report.
async function reportObservedHead(orcaPage: Page, worktreeId: string, head: string): Promise<void> {
  await orcaPage.evaluate(
    ({ worktreeId: id, head: oid }) => {
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is not available')
      }
      const state = store.getState()
      store.setState({
        gitStatusHeadByWorktree: { ...state.gitStatusHeadByWorktree, [id]: oid }
      })
    },
    { worktreeId, head }
  )
}

test('folder scan shows repository progress and can be stopped', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: the scan must stay busy long enough for the progress poll and Stop click to win.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-scan-control-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  createRepo(root, 'repo-a')
  // Windows directory creation is slower, and its scans are slower per entry.
  const heavyDirs = process.platform === 'win32' ? 100 : 160
  for (let first = 0; first < heavyDirs; first++) {
    for (let second = 0; second < heavyDirs; second++) {
      mkdirSync(path.join(root, 'scan-heavy', `a${first}`, `b${second}`), { recursive: true })
    }
  }

  await waitForSessionReady(orcaPage)
  const folderKey = await openFolderWorkspace(orcaPage, root, 'Nested Git Scan Control')
  expect(folderKey).toBeTruthy()

  // Initial scan has no displayable repository list yet, so it keeps the notice row with Stop.
  const scanning = orcaPage.locator('[data-testid="folder-repos-scanning"]')
  await expect(scanning).toBeVisible({ timeout: 30_000 })
  // Why: actionability waits can outlast this scan; a DOM click still drives the real handler.
  await scanning.getByRole('button', { name: 'Stop' }).dispatchEvent('click')
  await expect(scanning).toHaveCount(0, { timeout: 30_000 })
  if ((await orcaPage.locator('[data-scm-pane-id="repositories"]').count()) === 0) {
    await showRepositoriesPane(orcaPage)
  }
  await expect(orcaPage.getByText('Scan was stopped.')).toBeVisible({ timeout: 30_000 })

  // Finish a full scan so the repository list is displayed.
  const rescan = orcaPage.getByTestId('scm-repos-rescan')
  await rescan.click()
  await expect(orcaPage.getByText('Scan was stopped.')).toHaveCount(0, { timeout: 60_000 })
  await showRepositoriesPane(orcaPage)
  const repoARow = repoRow(orcaPage, 'repo-a')
  await expect(repoARow).toBeVisible({ timeout: 60_000 })
  await expect(scanning).toHaveCount(0)
  await expect(rescan).not.toHaveAttribute('aria-busy', 'true', { timeout: 60_000 })

  // Background rescan with repositories already shown does not insert a notice row or change pane height.
  const pane = orcaPage.locator('[data-scm-pane-id="repositories"]')
  const heightBefore = (await pane.boundingBox())?.height
  expect(heightBefore).toBeGreaterThan(0)
  await rescan.click()
  await expect(rescan).toHaveAttribute('aria-busy', 'true', { timeout: 30_000 })
  await expect(rescan).toHaveAttribute('aria-label', /Scanning repositories… \d+/, {
    timeout: 30_000
  })
  await expect(scanning).toHaveCount(0)
  expect((await pane.boundingBox())?.height).toBe(heightBefore)
  await expect(rescan).not.toHaveAttribute('aria-busy', 'true', { timeout: 60_000 })
  await expect(repoARow).toBeVisible()
})

test('folder scan finds nested repos inside a parent work tree', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: the scan covers a generated repository tree before the UI finishes rendering rows.
  test.setTimeout(120_000)
  const outer = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-parent-worktree-'))
  registerPostElectronShutdownCleanup(async () => rmSync(outer, { recursive: true, force: true }))
  // The folder root is inside the parent's work tree, so Git reports it as a repository.
  const root = path.join(createRepo(outer, 'parent'), 'workspace')
  createRepo(root, 'api')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git In Parent Worktree')
  await showRepositoriesPane(orcaPage)

  await expect(repoRow(orcaPage, 'api')).toBeVisible({ timeout: 60_000 })
})

test('folder submodule menu initializes, updates, and syncs submodules', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git submodule init, update, and sync against a local remote need headroom on CI.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-submodule-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const sourceRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-submodule-src-'))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(sourceRoot, { recursive: true, force: true })
  )
  createRepo(root, 'plain-repo')
  const sourcePath = createRepo(sourceRoot, 'child-source')
  const firstCommit = git(sourcePath, 'rev-parse', 'HEAD')
  writeFileSync(path.join(sourcePath, 'second.txt'), 'second\n')
  git(sourcePath, 'add', '.')
  git(sourcePath, 'commit', '-m', 'second')
  const secondCommit = git(sourcePath, 'rev-parse', 'HEAD')

  const parentPath = createRepo(root, 'parent')
  execFileSync(
    'git',
    ['-c', 'protocol.file.allow=always', 'submodule', 'add', sourcePath, 'libs/child'],
    { cwd: parentPath, encoding: 'utf8' }
  )
  git(parentPath, 'commit', '-m', 'add submodule')
  git(parentPath, 'config', 'protocol.file.allow', 'always')
  git(parentPath, 'submodule', 'deinit', '-f', 'libs/child')
  const childPath = path.join(parentPath, 'libs', 'child')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Submodules')
  const parentRow = repoRow(orcaPage, 'parent')
  const plainRow = repoRow(orcaPage, 'plain-repo')
  const childRow = repoRow(orcaPage, 'parent/libs/child')
  await expect(parentRow).toBeVisible({ timeout: 60_000 })
  await expect(plainRow).toBeVisible()

  // Only repositories with a .gitmodules file expose submodule actions, in the row's "…" menu.
  const submodulesItem = orcaPage.getByRole('menuitem', { name: 'Submodules', exact: true })
  await plainRow.getByTestId('folder-repo-actions').click()
  await expect(orcaPage.getByRole('menuitem', { name: 'Copy Path', exact: true })).toBeVisible()
  await expect(submodulesItem).toHaveCount(0)
  await orcaPage.keyboard.press('Escape')

  const parentActions = parentRow.getByTestId('folder-repo-actions')
  const runSubmoduleAction = async (name: string): Promise<void> => {
    await expect(parentActions).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 })
    await parentActions.click()
    // Open the submenu from the keyboard: a pointer path to it can cross other rows and close it.
    await submodulesItem.hover()
    await submodulesItem.press('ArrowRight')
    await orcaPage
      .locator('[data-slot=dropdown-menu-sub-content]')
      .getByRole('menuitem', { name, exact: true })
      .press('Enter')
  }
  await runSubmoduleAction('Initialize submodules')
  await expect(childRow).toHaveAttribute('data-submodule', 'true', { timeout: 60_000 })
  expect(git(childPath, 'rev-parse', 'HEAD')).toBe(secondCommit)

  git(childPath, 'checkout', '-q', firstCommit)
  await runSubmoduleAction('Update submodules')
  await expect
    .poll(() => git(childPath, 'rev-parse', 'HEAD'), { timeout: 60_000 })
    .toBe(secondCommit)

  git(parentPath, 'config', 'submodule.libs/child.url', '/nonexistent/submodule')
  await runSubmoduleAction('Sync submodule URLs')
  await expect
    .poll(() => git(parentPath, 'config', 'submodule.libs/child.url'), { timeout: 60_000 })
    .toBe(sourcePath)
})

test('folder branches open commit diffs, page history, compare, and check out', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: covers commit history paging, compare, and checkout across two local repositories.
  test.setTimeout(300_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-branches-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-branches-remote-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(remoteRoot, { recursive: true, force: true })
  )
  const repoPath = createRepo(root, 'branch-repo')
  createRepo(root, 'branch-repo-two')
  const remotePath = path.join(remoteRoot, 'origin.git')
  const backupPath = path.join(remoteRoot, 'backup.git')
  execFileSync('git', ['init', '--bare', remotePath], { encoding: 'utf8' })
  execFileSync('git', ['init', '--bare', backupPath], { encoding: 'utf8' })
  git(repoPath, 'remote', 'add', 'origin', remotePath)
  git(repoPath, 'remote', 'add', 'backup', backupPath)
  git(repoPath, 'push', '-u', 'origin', 'main')
  git(repoPath, 'push', 'backup', 'main')
  git(repoPath, 'checkout', '-b', 'feature/one')
  writeFileSync(path.join(repoPath, 'feature.txt'), 'feature\n')
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', 'feature commit')
  git(repoPath, 'checkout', 'main')
  git(
    repoPath,
    'worktree',
    'add',
    '-b',
    'feature/occupied',
    path.join(remoteRoot, 'occupied-worktree')
  )
  for (let index = 0; index < 59; index++) {
    git(repoPath, 'commit', '--allow-empty', '-m', `history ${index}`)
  }
  writeFileSync(path.join(repoPath, 'tip.txt'), 'tip\n')
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', 'tip change')

  await waitForSessionReady(orcaPage)
  const folderKey = await openFolderWorkspace(orcaPage, root, 'Nested Git Branches')
  const repoRowSelect = repoRow(orcaPage, 'branch-repo')
  // Click the name: the row's branch button opens the branch picker instead.
  const selectRepo = (relativePath: string) =>
    repoRow(orcaPage, relativePath).getByText(relativePath, { exact: true }).click()
  await expect(repoRowSelect).toBeVisible({ timeout: 60_000 })
  await selectRepo('branch-repo')
  await showScmView(orcaPage, 'branches')

  const branchesView = orcaPage.locator(
    '[data-testid="scm-branches-view"][data-repo="branch-repo"]'
  )
  const branchRow = (name: string) =>
    branchesView.locator(`[data-testid="folder-branch-row"][data-branch="${name}"]`)
  // aria-expanded sits on the row's toggle button.
  const toggle = (name: string) => branchRow(name).locator(':scope > button')
  const mainRow = branchRow('main')
  await expect(mainRow).toHaveAttribute('aria-current', 'true', { timeout: 60_000 })
  await expect(mainRow).toContainText('⇄ origin/main')
  // The current branch starts expanded on first display; other branches stay folded.
  await expect(toggle('main')).toHaveAttribute('aria-expanded', 'true')
  await expect(branchesView.getByTestId('folder-branch-history')).toHaveCount(1)

  const commitRows = branchesView.locator(
    '[data-testid="folder-branch-history"][data-branch="main"] [data-testid="scm-commit-row"]'
  )
  const tipRow = commitRows.filter({ hasText: 'tip change' }).first()
  await expect(tipRow).toBeVisible({ timeout: 60_000 })
  await tipRow.locator(':scope > button').click()
  await tipRow.getByTestId('scm-commit-open-changes').click()
  await expect(orcaPage.getByRole('button', { name: /Commit .*tip change/ })).toBeVisible({
    timeout: 30_000
  })
  // The combined diff lists the commit's changed file, not just the tab title.
  await expect(
    orcaPage
      .locator('[data-combined-diff-section-header]')
      .filter({ hasText: 'tip.txt' })
      .filter({ visible: true })
      .first()
  ).toBeVisible({
    timeout: 30_000
  })
  await expect(orcaPage.getByText(/Error loading diff/)).toHaveCount(0)
  await tipRow.locator(':scope > button').click()

  // The first page holds 50 commits; loading the rest must reach the oldest and not duplicate rows.
  const loadMore = branchesView.locator('[data-testid="folder-branch-load-more"]')
  await expect(loadMore).toBeVisible({ timeout: 30_000 })
  await loadMore.locator(':scope > button').click()
  await expect.poll(() => commitRows.count(), { timeout: 30_000 }).toBeGreaterThan(50)
  await expect(loadMore).toHaveCount(0)
  await expect(commitRows.filter({ hasText: 'history 0' })).toHaveCount(1)
  await expect(commitRows.filter({ hasText: 'tip change' })).toHaveCount(1)

  // Leaving the repo keeps its expanded branches and loaded pages; returning must not start at 50.
  const nestedSelector = createFolderNestedGitSelector(folderKey, 'branch-repo')
  await selectRepo('branch-repo-two')
  await expect(
    orcaPage.locator(
      '[data-testid="scm-branches-view"][data-repo="branch-repo-two"] [data-testid="folder-branch-row"][data-branch="main"]'
    )
  ).toHaveAttribute('aria-current', 'true', { timeout: 60_000 })
  await expect(branchesView).toHaveCount(0)
  await selectRepo('branch-repo')
  await expect(toggle('main')).toHaveAttribute('aria-expanded', 'true', { timeout: 60_000 })
  await expect.poll(() => commitRows.count(), { timeout: 30_000 }).toBeGreaterThan(50)

  // A fold survives the round trip, and a HEAD that moved while away drops the stale pages.
  await toggle('main').click()
  await expect(toggle('main')).toHaveAttribute('aria-expanded', 'false')
  await selectRepo('branch-repo-two')
  await expect(branchesView).toHaveCount(0, { timeout: 30_000 })
  git(repoPath, 'commit', '--allow-empty', '-m', 'away change')
  await reportObservedHead(orcaPage, nestedSelector, git(repoPath, 'rev-parse', 'main'))
  await selectRepo('branch-repo')
  await expect(toggle('main')).toHaveAttribute('aria-expanded', 'false', { timeout: 60_000 })
  // So does a trip to another view: the current branch expands only on its first display.
  await showScmView(orcaPage, 'commits')
  await expect(branchesView).toHaveCount(0)
  await showScmView(orcaPage, 'branches')
  await expect(toggle('main')).toHaveAttribute('aria-expanded', 'false', { timeout: 60_000 })
  await toggle('main').click()
  await expect(commitRows.filter({ hasText: 'away change' }).first()).toBeVisible({
    timeout: 30_000
  })
  await expect.poll(() => commitRows.count(), { timeout: 30_000 }).toBe(50)

  await mainRow.click({ button: 'right' })
  await orcaPage
    .getByTestId('scm-branch-menu')
    .getByRole('menuitem', { name: 'Compare with Upstream' })
    .click()
  await expect(
    orcaPage.getByRole('button', { name: /Branch Changes \(origin\/main\)/ })
  ).toBeVisible({ timeout: 30_000 })
  await expect(
    orcaPage
      .locator('[data-combined-diff-section-header]')
      .filter({ hasText: 'tip.txt' })
      .filter({ visible: true })
      .first()
  ).toBeVisible({
    timeout: 30_000
  })
  await expect(orcaPage.getByText(/Error loading diff/)).toHaveCount(0)

  // Branches group under `/` folders; unfold the folder to reach feature/one.
  await branchesView.locator('[data-testid="scm-branch-folder"][data-folder="feature"]').click()
  await expect(branchRow('feature/one')).toBeVisible({ timeout: 30_000 })

  // Compare with HEAD compares another branch with the checked-out commit.
  await branchRow('feature/one').click({ button: 'right' })
  await orcaPage.getByTestId('scm-branch-menu').getByTestId('scm-branch-menu-compare-head').click()
  await expect(orcaPage.getByRole('button', { name: /Branch Changes \(HEAD\)/ })).toBeVisible({
    timeout: 30_000
  })
  await expect(
    orcaPage
      .locator('[data-combined-diff-section-header]')
      .filter({ hasText: 'feature.txt' })
      .filter({ visible: true })
      .first()
  ).toBeVisible({
    timeout: 30_000
  })
  await expect(orcaPage.getByText(/Error loading diff/)).toHaveCount(0)

  // Compare with… picks both refs in a dialog; it opens with the current branch as the base.
  await mainRow.click({ button: 'right' })
  await orcaPage
    .getByTestId('scm-branch-menu')
    .getByRole('menuitem', { name: 'Compare with…' })
    .click()
  const compareDialog = orcaPage.getByRole('dialog')
  await expect(compareDialog.getByTestId('folder-compare-base')).toContainText('main')
  await expect(compareDialog.getByTestId('folder-compare-submit')).toBeDisabled()
  await compareDialog.getByTestId('folder-compare-head').click()
  await orcaPage.getByRole('option', { name: 'feature/one', exact: true }).click()
  await compareDialog.getByTestId('folder-compare-submit').click()
  await expect(compareDialog).toHaveCount(0, { timeout: 30_000 })
  await expect(
    orcaPage
      .locator('[data-combined-diff-section-header]')
      .filter({ hasText: 'feature.txt' })
      .filter({ visible: true })
      .first()
  ).toBeVisible({
    timeout: 30_000
  })
  await expect(orcaPage.getByText(/Error loading diff/)).toHaveCount(0)

  // An expanded row switches from its right-click menu, and inline Checkout still switches too.
  await toggle('feature/one').click()
  await expect(toggle('feature/one')).toHaveAttribute('aria-expanded', 'true')
  await expect(
    branchesView.locator('[data-testid="folder-branch-history"][data-branch="feature/one"]')
  ).toBeVisible({ timeout: 30_000 })
  await branchRow('feature/one').click({ button: 'right' })
  await orcaPage.getByTestId('scm-branch-menu-switch').click()
  await expect
    .poll(() => git(repoPath, 'branch', '--show-current'), { timeout: 60_000 })
    .toBe('feature/one')
  await expect(branchRow('feature/one')).toHaveAttribute('aria-current', 'true', {
    timeout: 60_000
  })
  await expect(repoRowSelect).toContainText('feature/one', { timeout: 30_000 })

  const checkoutBranch = branchesView.locator(
    '[data-testid="folder-branch-checkout"][data-branch="main"]'
  )
  await mainRow.hover()
  await expect(checkoutBranch).toBeVisible({ timeout: 30_000 })
  await checkoutBranch.click()
  await expect
    .poll(() => git(repoPath, 'branch', '--show-current'), { timeout: 60_000 })
    .toBe('main')
  await expect(mainRow).toHaveAttribute('aria-current', 'true', { timeout: 60_000 })
  const checkoutFeature = branchesView.locator(
    '[data-testid="folder-branch-checkout"][data-branch="feature/one"]'
  )
  await branchRow('feature/one').hover()
  await expect(checkoutFeature).toBeVisible({ timeout: 30_000 })
  await checkoutFeature.click()
  await expect
    .poll(() => git(repoPath, 'branch', '--show-current'), { timeout: 60_000 })
    .toBe('feature/one')
  await expect(branchRow('feature/one')).toHaveAttribute('aria-current', 'true', {
    timeout: 60_000
  })
  // Repositories row follows the checkout without a folder rescan.
  await expect(repoRowSelect).toContainText('feature/one', { timeout: 30_000 })

  // A branch checked out in another worktree shows its badge and cannot be switched from the menu.
  const occupiedRow = branchRow('feature/occupied')
  await expect(occupiedRow).toContainText('worktree')
  await occupiedRow.click({ button: 'right' })
  const occupiedSwitch = orcaPage.getByTestId('scm-branch-menu-switch')
  await expect(occupiedSwitch).toHaveAttribute(
    'aria-label',
    'Switch to Branch. Checked out in another worktree'
  )
  await expect(occupiedSwitch).toBeDisabled()
  await orcaPage.keyboard.press('Escape')
  await expect
    .poll(() => git(repoPath, 'branch', '--show-current'), { timeout: 30_000 })
    .toBe('feature/one')

  // A checkout outside Orca reaches the branch list and repo row through status polling.
  await reportObservedHead(orcaPage, nestedSelector, git(repoPath, 'rev-parse', 'feature/one'))
  git(repoPath, 'checkout', '-q', 'main')
  await reportObservedHead(orcaPage, nestedSelector, git(repoPath, 'rev-parse', 'main'))
  await expect(mainRow).toHaveAttribute('aria-current', 'true', { timeout: 90_000 })
  await expect(repoRowSelect).toContainText('main', { timeout: 30_000 })

  // Detached HEAD has no current branch, so the repo row drops the stale label.
  git(repoPath, 'checkout', '-q', '--detach', 'main~1')
  await reportObservedHead(orcaPage, nestedSelector, git(repoPath, 'rev-parse', 'HEAD'))
  await expect(
    branchesView.locator('[data-testid="folder-branch-row"][aria-current="true"]')
  ).toHaveCount(0, { timeout: 90_000 })
  await expect(repoRowSelect).not.toContainText('main')

  // Remote branches from every remote, not only the upstream's origin, are in the Remotes view.
  await showScmView(orcaPage, 'remotes')
  const remotesView = orcaPage.getByTestId('scm-remotes-view')
  await expect(remotesView.locator('[data-testid="folder-remote-row"]')).toHaveCount(2, {
    timeout: 30_000
  })
  await expect(
    remotesView.locator('[data-testid="folder-remote-row"][data-remote="backup"]')
  ).toBeVisible()
  await expect(
    remotesView.locator('[data-testid="folder-remote-row"][data-remote="origin"]')
  ).toBeVisible()
  await remotesView.locator('[data-testid="folder-remote-row"][data-remote="backup"]').click()
  await expect(
    remotesView.locator('[data-testid="scm-remote-branch-row"][data-branch="backup/main"]')
  ).toBeVisible({ timeout: 30_000 })
})
