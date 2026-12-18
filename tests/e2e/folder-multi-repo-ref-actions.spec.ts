import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Locator, type Page } from '@stablyai/playwright-test'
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
  // Git for Windows defaults core.autocrlf=true, which would check out the LF content asserted below as CRLF.
  git(repoPath, 'config', 'core.autocrlf', 'false')
  commitFile(repoPath, 'README.md', `${relativePath}\n`, 'initial')
  return repoPath
}

function createBare(root: string, name: string): string {
  const barePath = path.join(root, `${name}.git`)
  execFileSync('git', ['init', '--bare', '-b', 'main', barePath], { encoding: 'utf8' })
  return barePath
}

function isAncestor(repoPath: string, ancestor: string, descendant: string): boolean {
  try {
    git(repoPath, 'merge-base', '--is-ancestor', ancestor, descendant)
    return true
  } catch {
    return false
  }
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

async function openRepo(orcaPage: Page, root: string, name: string, repo: string): Promise<void> {
  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, name)
  await showRepositoriesPane(orcaPage)
  await expect(
    orcaPage.locator(`[data-testid="folder-repo-row"][data-relative-path="${repo}"]`)
  ).toBeVisible({ timeout: 60_000 })
}

const showView = showScmView

/** Right-clicks `row` and picks the context-menu item `testId`. */
async function menuAction(orcaPage: Page, row: Locator, testId: string): Promise<void> {
  await expect(row).toBeVisible({ timeout: 30_000 })
  await row.click({ button: 'right' })
  await orcaPage.getByTestId(testId).click()
}

/** Opens the Reset submenu from the keyboard (a pointer path can close it) and picks `mode`. */
async function resetTo(
  orcaPage: Page,
  row: Locator,
  mode: 'soft' | 'mixed' | 'hard'
): Promise<void> {
  await expect(row).toBeVisible({ timeout: 30_000 })
  await row.click({ button: 'right' })
  const trigger = orcaPage.getByTestId('scm-commit-menu-reset')
  await trigger.hover()
  await trigger.press('ArrowRight')
  await orcaPage.getByTestId(`scm-commit-menu-reset-${mode}`).press('Enter')
}

/** Confirms the views-pane dialog; `closes: false` when a follow-up dialog replaces it. */
async function confirmViewDialog(orcaPage: Page, button: string, closes = true): Promise<void> {
  const dialog = orcaPage.getByTestId('scm-view-confirm')
  await expect(dialog).toBeVisible({ timeout: 30_000 })
  await dialog.getByRole('button', { name: button, exact: true }).click()
  if (closes) {
    await expect(dialog).toHaveCount(0)
  }
}

/** Clicks the Changes pane's own Refresh so external Git edits reach the panel. */
async function refreshChangesStatus(orcaPage: Page): Promise<void> {
  const header = orcaPage.locator('[data-scm-pane-id="changes"] [data-scm-pane-header]')
  await header.hover()
  await header.getByRole('button', { name: 'Refresh', exact: true }).click()
}

test('folder commits view undoes, resets, reverts, cherry-picks and creates refs at commits', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-commit-actions-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'commit-repo')
  git(repoPath, 'checkout', '-q', '-b', 'feature')
  const featureCommit = commitFile(repoPath, 'feature.txt', 'feature\n', 'feature change')
  git(repoPath, 'checkout', '-q', 'main')
  const second = commitFile(repoPath, 'two.txt', 'two\n', 'second')
  let third = commitFile(repoPath, 'three.txt', 'three\n', 'third')

  await openRepo(orcaPage, root, 'Nested Git Commit Actions', 'commit-repo')
  const commitsView = orcaPage.getByTestId('scm-commits-view')
  const commitRow = (sha: string) =>
    commitsView.locator(`[data-testid="scm-commit-row"][data-commit="${sha}"]`)
  const prompt = orcaPage.getByRole('dialog')

  // Undo is offered only on HEAD; HEAD's own history is never offered for cherry-picking.
  await commitRow(second).click({ button: 'right' })
  await expect(orcaPage.getByTestId('scm-commit-menu-revert')).toBeVisible()
  await expect(orcaPage.getByTestId('scm-commit-menu-undo')).toHaveCount(0)
  await expect(orcaPage.getByTestId('scm-commit-menu-cherry-pick')).toHaveCount(0)
  await orcaPage.keyboard.press('Escape')

  // Create Branch Here and Create Tag Here point the new refs at the picked commit.
  await menuAction(orcaPage, commitRow(second), 'scm-commit-menu-create-branch')
  await prompt.getByLabel('Branch name').fill('from-second')
  await prompt.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(orcaPage.getByText(/Branch from-second created at/)).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'rev-parse', 'from-second')).toBe(second)
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(third)

  await menuAction(orcaPage, commitRow(second), 'scm-commit-menu-create-tag')
  await prompt.getByLabel('Tag name').fill('v-second')
  await prompt.getByLabel('Message (optional)').fill('tag at second')
  await prompt.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(orcaPage.getByText(/Tag v-second created at/)).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'rev-parse', 'v-second^{commit}')).toBe(second)

  // Undo Commit on HEAD (no upstream, so not pushed: no confirmation) keeps its changes staged.
  await menuAction(orcaPage, commitRow(third), 'scm-commit-menu-undo')
  await expect(orcaPage.getByTestId('scm-view-confirm')).toHaveCount(0)
  await expect(orcaPage.getByText(/Commit .* undone\./)).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(second)
  expect(git(repoPath, 'diff', '--cached', '--name-only')).toBe('three.txt')
  await expect(commitRow(third)).toHaveCount(0, { timeout: 30_000 })

  // Reset soft keeps the reset commits' changes staged.
  git(repoPath, 'commit', '-m', 'third')
  third = git(repoPath, 'rev-parse', 'HEAD')
  await resetTo(orcaPage, commitRow(second), 'soft')
  await expect(orcaPage.getByText(/Reset to /)).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(second)
  expect(git(repoPath, 'diff', '--cached', '--name-only')).toBe('three.txt')
  git(repoPath, 'commit', '-m', 'third')
  third = git(repoPath, 'rev-parse', 'HEAD')

  // Revert adds a commit undoing the picked one.
  await menuAction(orcaPage, commitRow(second), 'scm-commit-menu-revert')
  await expect(orcaPage.getByText(/Reverted /)).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'log', '-1', '--format=%s')).toBe('Revert "second"')
  expect(git(repoPath, 'rev-parse', 'HEAD~1')).toBe(third)

  // Reset mixed leaves the reset changes unstaged; reset hard asks first, then discards them.
  await resetTo(orcaPage, commitRow(third), 'mixed')
  await expect.poll(() => git(repoPath, 'rev-parse', 'HEAD'), { timeout: 30_000 }).toBe(third)
  expect(git(repoPath, 'status', '--porcelain')).toBe('D two.txt')
  await resetTo(orcaPage, commitRow(third), 'hard')
  await confirmViewDialog(orcaPage, 'Reset Hard')
  await expect.poll(() => git(repoPath, 'status', '--porcelain'), { timeout: 30_000 }).toBe('')
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(third)

  // Cherry Pick applies another branch's commit onto HEAD.
  await showView(orcaPage, 'branches')
  const branchesView = orcaPage.getByTestId('scm-branches-view')
  const featureRow = branchesView.locator(
    '[data-testid="folder-branch-row"][data-branch="feature"]'
  )
  await expect(featureRow).toBeVisible({ timeout: 30_000 })
  await featureRow.locator(':scope > button').click()
  const featureCommitRow = branchesView.locator(
    `[data-testid="folder-branch-history"][data-branch="feature"] [data-testid="scm-commit-row"][data-commit="${featureCommit}"]`
  )
  await menuAction(orcaPage, featureCommitRow, 'scm-commit-menu-cherry-pick')
  await expect(orcaPage.getByText(/Cherry-picked /)).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'log', '-1', '--format=%s')).toBe('feature change')
  expect(git(repoPath, 'rev-parse', 'HEAD~1')).toBe(third)
  expect(readFileSync(path.join(repoPath, 'feature.txt'), 'utf8')).toBe('feature\n')
})

test('folder branches view merges, rebases, pushes, renames and deletes branches', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-branch-actions-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-branch-actions-bare-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(remoteRoot, { recursive: true, force: true })
  )
  const repoPath = createRepo(root, 'branch-repo')
  const origin = createBare(remoteRoot, 'origin')
  git(repoPath, 'remote', 'add', 'origin', origin)
  git(repoPath, 'push', '-u', 'origin', 'main')
  const initial = git(repoPath, 'rev-parse', 'HEAD')
  const sideBranch = (name: string, file: string, content: string): string => {
    git(repoPath, 'checkout', '-q', '-b', name, initial)
    const sha = commitFile(repoPath, file, content, `${name} change`)
    git(repoPath, 'checkout', '-q', 'main')
    return sha
  }
  const rebaseTip = sideBranch('topic-rebase', 'rebase.txt', 'rebase\n')
  sideBranch('topic-unmerged', 'unmerged.txt', 'unmerged\n')
  sideBranch('topic-conflict', 'README.md', 'topic side\n')
  commitFile(repoPath, 'README.md', 'main side\n', 'main readme')
  git(repoPath, 'checkout', '-q', '-b', 'topic-merge')
  const mergeTip = commitFile(repoPath, 'merge.txt', 'merge\n', 'topic-merge change')
  git(repoPath, 'checkout', '-q', 'main')

  await openRepo(orcaPage, root, 'Nested Git Branch Actions', 'branch-repo')
  await showView(orcaPage, 'branches')
  const branchesView = orcaPage.getByTestId('scm-branches-view')
  const branchRow = (name: string) =>
    branchesView.locator(`[data-testid="folder-branch-row"][data-branch="${name}"]`)
  await expect(branchRow('main')).toHaveAttribute('aria-current', 'true', { timeout: 60_000 })

  // The current branch offers no merge, rebase or delete onto itself.
  await branchRow('main').click({ button: 'right' })
  await expect(orcaPage.getByTestId('scm-branch-menu-push')).toBeVisible()
  await expect(orcaPage.getByTestId('scm-branch-menu-merge')).toHaveCount(0)
  await expect(orcaPage.getByTestId('scm-branch-menu-delete')).toHaveCount(0)
  await orcaPage.keyboard.press('Escape')

  await menuAction(orcaPage, branchRow('topic-merge'), 'scm-branch-menu-merge')
  await expect(orcaPage.getByText('Merged topic-merge into the current branch.')).toBeVisible({
    timeout: 30_000
  })
  expect(isAncestor(repoPath, mergeTip, 'main')).toBe(true)

  await menuAction(orcaPage, branchRow('topic-rebase'), 'scm-branch-menu-rebase')
  await expect(orcaPage.getByText('Rebased the current branch onto topic-rebase.')).toBeVisible({
    timeout: 30_000
  })
  expect(isAncestor(repoPath, rebaseTip, 'main')).toBe(true)
  expect(git(repoPath, 'log', '-1', '--format=%s', 'main')).toBe('topic-merge change')

  // The current row uses the ordinary Push and refreshes the branch's ahead count.
  const current = branchRow('main')
  await current.hover()
  await current.getByTestId('scm-branch-push').click()
  await expect(current.getByTestId('scm-branch-fetch')).toBeVisible({ timeout: 30_000 })
  expect(git(origin, 'rev-parse', 'main')).toBe(git(repoPath, 'rev-parse', 'main'))

  // A branch without an upstream publishes to the only remote and tracks it.
  await menuAction(orcaPage, branchRow('topic-merge'), 'scm-branch-menu-push')
  await expect(orcaPage.getByText('Pushed topic-merge to origin.')).toBeVisible({
    timeout: 30_000
  })
  expect(git(repoPath, 'rev-parse', '--abbrev-ref', 'topic-merge@{upstream}')).toBe(
    'origin/topic-merge'
  )

  await menuAction(orcaPage, branchRow('topic-rebase'), 'scm-branch-menu-rename')
  const prompt = orcaPage.getByRole('dialog')
  await expect(prompt.getByLabel('Branch name')).toHaveValue('topic-rebase')
  await prompt.getByLabel('Branch name').fill('topic-renamed')
  await prompt.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(orcaPage.getByText('Renamed topic-rebase to topic-renamed.')).toBeVisible({
    timeout: 30_000
  })
  await expect(branchRow('topic-renamed')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'branch', '--list', 'topic-rebase')).toBe('')

  // A merged branch goes after one confirmation; an unmerged one needs a second, forced one.
  await menuAction(orcaPage, branchRow('topic-renamed'), 'scm-branch-menu-delete')
  await confirmViewDialog(orcaPage, 'Delete Branch')
  await expect(orcaPage.getByText('Branch topic-renamed deleted.')).toBeVisible({ timeout: 30_000 })
  await expect(branchRow('topic-renamed')).toHaveCount(0, { timeout: 30_000 })

  await menuAction(orcaPage, branchRow('topic-unmerged'), 'scm-branch-menu-delete')
  await confirmViewDialog(orcaPage, 'Delete Branch', false)
  await expect(orcaPage.getByTestId('scm-view-confirm')).toContainText(
    'Delete an unmerged branch?',
    { timeout: 30_000 }
  )
  expect(git(repoPath, 'branch', '--list', 'topic-unmerged')).toContain('topic-unmerged')
  await confirmViewDialog(orcaPage, 'Force Delete')
  await expect(orcaPage.getByText('Branch topic-unmerged deleted.')).toBeVisible({
    timeout: 30_000
  })
  expect(git(repoPath, 'branch', '--list', 'topic-unmerged')).toBe('')

  // A conflicting merge pauses and shows the conflict in Changes, where it is aborted...
  const changes = orcaPage.locator('[data-scm-pane-id="changes"]')
  const operationRow = changes.getByTestId('source-control-operation-row')
  const mergeConflict = async (): Promise<void> => {
    await menuAction(orcaPage, branchRow('topic-conflict'), 'scm-branch-menu-merge')
    await expect(orcaPage.getByText(/Resolve the conflicts in Source Control/).first()).toBeVisible(
      { timeout: 30_000 }
    )
    await expect(operationRow.getByRole('status')).toHaveText('Merging main', { timeout: 30_000 })
    await expect(
      changes.getByRole('img', { name: 'Unresolved conflict (both modified)' })
    ).toHaveCount(1)
  }
  await mergeConflict()
  // Abort sits in the operation row's menu and confirms in place with a second, separate press.
  await operationRow.getByRole('button', { name: 'More actions' }).click()
  await orcaPage.getByRole('menuitem', { name: 'Abort merge' }).click()
  // Why: a second press within 500ms counts as the same gesture (a double-click), not a confirmation.
  // ast-grep-ignore: test-no-real-time-wait -- the in-place abort confirm ignores a second select within 500ms.
  await orcaPage.waitForTimeout(600)
  await orcaPage.getByRole('menuitem', { name: 'Select again to abort' }).click()
  await expect.poll(() => git(repoPath, 'status', '--porcelain'), { timeout: 30_000 }).toBe('')
  expect(readFileSync(path.join(repoPath, 'README.md'), 'utf8')).toBe('main side\n')

  // ...or resolved and continued with Complete merge.
  await mergeConflict()
  writeFileSync(path.join(repoPath, 'README.md'), 'resolved\n')
  // Row actions show on hover.
  await changes.getByText('README.md', { exact: true }).hover()
  await changes.getByRole('button', { name: 'Mark as resolved' }).click()
  const completeMerge = operationRow.getByRole('button', { name: 'Complete merge' })
  await expect(completeMerge).toBeEnabled({ timeout: 30_000 })
  await completeMerge.click()
  await expect
    .poll(() => git(repoPath, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ').length, {
      timeout: 30_000
    })
    .toBe(3)
  expect(isAncestor(repoPath, 'topic-conflict', 'main')).toBe(true)
  expect(git(repoPath, 'status', '--porcelain')).toBe('')
})

test('folder remotes view prunes and tags view pushes to a picked remote', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-ref-push-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-ref-push-bare-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(remoteRoot, { recursive: true, force: true })
  )
  const repoPath = createRepo(root, 'push-repo')
  const alpha = createBare(remoteRoot, 'alpha')
  const beta = createBare(remoteRoot, 'beta')
  git(repoPath, 'remote', 'add', 'alpha', alpha)
  git(repoPath, 'remote', 'add', 'beta', beta)
  git(repoPath, 'push', 'alpha', 'main', 'main:gone-branch')
  // Git >= 2.48 fetch also creates refs/remotes/alpha/HEAD; older Git ignores this key.
  git(repoPath, '-c', 'remote.alpha.followRemoteHEAD=never', 'fetch', 'alpha')
  git(alpha, 'branch', '-D', 'gone-branch')
  git(repoPath, 'tag', 'v-push')

  await openRepo(orcaPage, root, 'Nested Git Ref Push', 'push-repo')
  await showView(orcaPage, 'remotes')
  const remotesView = orcaPage.getByTestId('scm-remotes-view')
  const alphaRow = remotesView.locator('[data-testid="folder-remote-row"][data-remote="alpha"]')
  await menuAction(orcaPage, alphaRow, 'scm-remote-menu-prune')
  await expect(orcaPage.getByText('Pruned alpha.')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'for-each-ref', '--format=%(refname)', 'refs/remotes/alpha/')).toBe(
    'refs/remotes/alpha/main'
  )

  // Without origin and with two remotes, Push Tag asks which remote to push to.
  await showView(orcaPage, 'tags')
  const tagRow = orcaPage.locator('[data-testid="scm-tag-row"][data-tag="v-push"]')
  await menuAction(orcaPage, tagRow, 'scm-tag-menu-push')
  const dialog = orcaPage.getByTestId('scm-view-confirm')
  await dialog.getByRole('combobox', { name: 'Remote' }).click()
  await orcaPage.getByRole('option', { name: 'beta', exact: true }).click()
  await confirmViewDialog(orcaPage, 'Push')
  await expect(orcaPage.getByText('Pushed tag v-push to beta.')).toBeVisible({ timeout: 30_000 })
  expect(git(beta, 'tag', '--list')).toBe('v-push')
  expect(git(alpha, 'tag', '--list')).toBe('')
})

test('folder Repositories menu merges, rebases and deletes branches and picks remotes, tags and stashes', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-repo-menu-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-repo-menu-bare-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(remoteRoot, { recursive: true, force: true })
  )
  const repoPath = createRepo(root, 'menu-repo')
  const initial = git(repoPath, 'rev-parse', 'HEAD')
  git(repoPath, 'branch', 'menu-delete')
  git(repoPath, 'checkout', '-q', '-b', 'menu-rebase')
  const rebaseTip = commitFile(repoPath, 'rebase.txt', 'rebase\n', 'menu-rebase change')
  git(repoPath, 'checkout', '-q', '-b', 'menu-merge', initial)
  const mergeTip = commitFile(repoPath, 'merge.txt', 'merge\n', 'menu-merge change')
  git(repoPath, 'checkout', '-q', 'main')
  git(repoPath, 'remote', 'add', 'menu-remote', createBare(remoteRoot, 'menu-remote'))
  git(repoPath, 'tag', 'menu-tag')
  writeFileSync(path.join(repoPath, 'README.md'), 'first stash\n')
  git(repoPath, 'stash', 'push', '-m', 'first stash')
  writeFileSync(path.join(repoPath, 'README.md'), 'second stash\n')
  git(repoPath, 'stash', 'push', '-m', 'second stash')

  await openRepo(orcaPage, root, 'Nested Git Repository Menu', 'menu-repo')
  const rowActions = orcaPage.locator('[data-testid="folder-repo-actions"][data-repo="menu-repo"]')
  const submenu = orcaPage.locator('[data-slot=dropdown-menu-sub-content]')
  const prompt = orcaPage.getByRole('dialog')
  const runMenuItem = async (menu: string, item: string): Promise<void> => {
    await rowActions.click()
    // Open the submenu from the keyboard: a pointer path to it can cross other rows and close it.
    const menuItem = orcaPage.getByRole('menuitem', { name: menu, exact: true })
    await menuItem.hover()
    await menuItem.press('ArrowRight')
    await expect(submenu).toBeVisible()
    await submenu.getByRole('menuitem', { name: item, exact: true }).press('Enter')
    await expect(prompt).toBeVisible({ timeout: 30_000 })
  }
  const pick = async (label: string, option: string | RegExp): Promise<void> => {
    await prompt.getByRole('combobox', { name: label }).click()
    await orcaPage.getByRole('option', { name: option, exact: typeof option === 'string' }).click()
  }

  await runMenuItem('Branch', 'Merge Branch…')
  await pick('Branch to merge into the current branch', 'menu-merge')
  await prompt.getByRole('button', { name: 'Merge', exact: true }).click()
  await expect(orcaPage.getByText('Merged menu-merge.')).toBeVisible({ timeout: 30_000 })
  expect(isAncestor(repoPath, mergeTip, 'main')).toBe(true)

  await runMenuItem('Branch', 'Rebase Branch…')
  await pick('Branch to rebase the current branch onto', 'menu-rebase')
  await prompt.getByRole('button', { name: 'Rebase', exact: true }).click()
  await expect(orcaPage.getByText('Rebased onto menu-rebase.')).toBeVisible({ timeout: 30_000 })
  expect(isAncestor(repoPath, rebaseTip, 'main')).toBe(true)

  await runMenuItem('Branch', 'Delete Branch…')
  await pick('Branch name', 'menu-delete')
  await prompt.getByRole('button', { name: 'Delete Branch', exact: true }).click()
  await expect(orcaPage.getByText('Branch menu-delete deleted.')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'branch', '--list', 'menu-delete')).toBe('')

  await runMenuItem('Remote', 'Remove Remote…')
  await prompt.getByRole('button', { name: 'Remove Remote', exact: true }).click()
  await expect(orcaPage.getByText('Remote menu-remote removed.')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'remote')).toBe('')

  await runMenuItem('Tags', 'Delete Tag…')
  await prompt.getByRole('button', { name: 'Delete Tag', exact: true }).click()
  await expect(orcaPage.getByText('Tag menu-tag deleted.')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'tag', '--list')).toBe('')

  // Stash pickers act on the picked entry, not only the newest.
  await runMenuItem('Stash', 'Drop Stash…')
  await pick('Stash', /^stash@\{1\}: .*first stash$/)
  await prompt.getByRole('button', { name: 'Drop Stash', exact: true }).click()
  await expect(orcaPage.getByText('Stash dropped.')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'stash', 'list')).not.toContain('first stash')
  expect(git(repoPath, 'stash', 'list')).toContain('second stash')

  await runMenuItem('Stash', 'Apply Stash…')
  await prompt.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(orcaPage.getByText('Stash applied.')).toBeVisible({ timeout: 30_000 })
  expect(readFileSync(path.join(repoPath, 'README.md'), 'utf8')).toBe('second stash\n')
  expect(git(repoPath, 'stash', 'list')).toContain('second stash')

  git(repoPath, 'checkout', '--', 'README.md')
  await runMenuItem('Stash', 'Pop Stash…')
  await prompt.getByRole('button', { name: 'Pop', exact: true }).click()
  await expect(orcaPage.getByText('Stash popped.')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'stash', 'list')).toBe('')
  expect(readFileSync(path.join(repoPath, 'README.md'), 'utf8')).toBe('second stash\n')
})

test('folder views delete remote branches and tags, stash staged changes and drop all stashes', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-remote-delete-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-remote-delete-bare-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(remoteRoot, { recursive: true, force: true })
  )
  const repoPath = createRepo(root, 'delete-repo')
  const origin = createBare(remoteRoot, 'origin')
  const backup = createBare(remoteRoot, 'backup')
  git(repoPath, 'remote', 'add', 'origin', origin)
  git(repoPath, 'remote', 'add', 'backup', backup)
  git(repoPath, 'branch', 'gone-topic')
  git(repoPath, 'branch', 'tracked-topic')
  git(repoPath, 'tag', 'v-delete')
  git(repoPath, 'push', 'origin', 'main', 'gone-topic', 'refs/tags/v-delete')
  git(repoPath, 'push', '-u', 'origin', 'tracked-topic')
  git(repoPath, 'push', 'backup', 'refs/tags/v-delete')
  git(repoPath, '-c', 'remote.origin.followRemoteHEAD=never', 'fetch', 'origin')
  writeFileSync(path.join(repoPath, 'README.md'), 'first stash\n')
  git(repoPath, 'stash', 'push', '-m', 'first stash')
  writeFileSync(path.join(repoPath, 'README.md'), 'second stash\n')
  git(repoPath, 'stash', 'push', '-m', 'second stash')
  const originRefs = (): string => git(origin, 'for-each-ref', '--format=%(refname)')

  await openRepo(orcaPage, root, 'Nested Git Remote Delete', 'delete-repo')

  // Remotes view: a remote branch row deletes that branch on its remote after a confirmation.
  await showView(orcaPage, 'remotes')
  const remotesView = orcaPage.getByTestId('scm-remotes-view')
  await remotesView.locator('[data-testid="folder-remote-row"][data-remote="origin"]').click()
  const goneRow = remotesView.locator(
    '[data-testid="scm-remote-branch-row"][data-branch="origin/gone-topic"]'
  )
  await menuAction(orcaPage, goneRow, 'scm-remote-branch-menu-delete')
  await confirmViewDialog(orcaPage, 'Delete Remote Branch')
  await expect(orcaPage.getByText('Deleted gone-topic on origin.')).toBeVisible({
    timeout: 30_000
  })
  expect(originRefs()).not.toContain('refs/heads/gone-topic')
  expect(git(repoPath, 'branch', '--list', 'gone-topic')).toBe('gone-topic')

  // Branches view: a branch with an upstream deletes the upstream; the local branch stays.
  await showView(orcaPage, 'branches')
  const trackedRow = orcaPage
    .getByTestId('scm-branches-view')
    .locator('[data-testid="folder-branch-row"][data-branch="tracked-topic"]')
  await menuAction(orcaPage, trackedRow, 'scm-branch-menu-delete-remote')
  await confirmViewDialog(orcaPage, 'Delete Remote Branch')
  await expect(orcaPage.getByText('Deleted tracked-topic on origin.')).toBeVisible({
    timeout: 30_000
  })
  expect(originRefs()).not.toContain('refs/heads/tracked-topic')
  expect(git(repoPath, 'branch', '--list', 'tracked-topic')).toBe('tracked-topic')

  // Tags view: origin is taken unasked, then the deletion is confirmed; backup keeps its tag.
  await showView(orcaPage, 'tags')
  const tagRow = orcaPage.locator('[data-testid="scm-tag-row"][data-tag="v-delete"]')
  await menuAction(orcaPage, tagRow, 'scm-tag-menu-delete-remote')
  await confirmViewDialog(orcaPage, 'Delete Remote Tag')
  await expect(orcaPage.getByText('Deleted tag v-delete on origin.')).toBeVisible({
    timeout: 30_000
  })
  expect(originRefs()).not.toContain('refs/tags/v-delete')
  expect(git(backup, 'tag', '--list')).toBe('v-delete')
  expect(git(repoPath, 'tag', '--list')).toBe('v-delete')

  // Stashes view: Stash Staged keeps unstaged changes in the working tree (Git 2.35+).
  await showView(orcaPage, 'stashes')
  writeFileSync(path.join(repoPath, 'README.md'), 'staged change\n')
  git(repoPath, 'add', 'README.md')
  writeFileSync(path.join(repoPath, 'notes.txt'), 'untracked\n')
  const runStashMenu = async (item: string): Promise<void> => {
    await revealViewsHeader(orcaPage)
    await orcaPage.getByTestId('scm-stashes-more').click()
    await orcaPage.getByRole('menuitem', { name: item, exact: true }).click()
  }
  await runStashMenu('Stash Staged…')
  const prompt = orcaPage.getByRole('dialog')
  await prompt.getByLabel('Message (optional)').fill('staged only')
  await prompt.getByRole('button', { name: 'Stash', exact: true }).click()
  const [major, minor] = (/\d+\.\d+/.exec(git(repoPath, '--version'))?.[0] ?? '0.0')
    .split('.')
    .map(Number)
  if (major > 2 || (major === 2 && minor >= 35)) {
    await expect(orcaPage.getByText('Staged changes stashed.')).toBeVisible({ timeout: 30_000 })
    expect(git(repoPath, 'stash', 'list', '--format=%gs')).toContain('staged only')
    expect(git(repoPath, 'diff', '--cached', '--name-only')).toBe('')
    expect(readFileSync(path.join(repoPath, 'notes.txt'), 'utf8')).toBe('untracked\n')
  } else {
    await expect(orcaPage.getByText(/Stash Staged needs Git 2\.35 or later/)).toBeVisible({
      timeout: 30_000
    })
    expect(git(repoPath, 'diff', '--cached', '--name-only')).toBe('README.md')
  }

  // Drop All drops the entries listed when it asks, after a destructive confirmation.
  const count = git(repoPath, 'stash', 'list').split('\n').filter(Boolean).length
  await runStashMenu('Drop All Stashes…')
  await confirmViewDialog(orcaPage, 'Drop All')
  await expect(orcaPage.getByText(`Dropped ${count} stashes.`)).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'stash', 'list')).toBe('')
  await expect(orcaPage.getByTestId('scm-stashes-view').getByText('No stashes')).toBeVisible({
    timeout: 30_000
  })
})

test('folder commits view asks before undoing a pushed commit and backfills its message as the draft', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git upstream state, confirmation dialog and commit draft round-trip need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-undo-pushed-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-undo-pushed-bare-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(remoteRoot, { recursive: true, force: true })
  )
  const repoPath = createRepo(root, 'undo-repo')
  const origin = createBare(remoteRoot, 'origin')
  git(repoPath, 'remote', 'add', 'origin', origin)
  git(repoPath, 'push', '-u', 'origin', 'main')
  const parent = git(repoPath, 'rev-parse', 'HEAD')
  const pushed = commitFile(repoPath, 'undo.txt', 'undo\n', 'pushed change')
  git(repoPath, 'push', 'origin', 'main')

  await openRepo(orcaPage, root, 'Nested Git Undo Pushed', 'undo-repo')
  const repoRowLocator = orcaPage.locator(
    '[data-testid="folder-repo-row"][data-relative-path="undo-repo"]'
  )
  await repoRowLocator.getByText('undo-repo', { exact: true }).click()
  await expect(repoRowLocator).toHaveAttribute('aria-current', 'true')
  await showView(orcaPage, 'commits')
  const composer = orcaPage.getByRole('textbox', { name: 'Commit message' })
  await expect(composer).toBeVisible({ timeout: 60_000 })
  await expect(composer).toHaveValue('')
  const commitsView = orcaPage.getByTestId('scm-commits-view')
  const headRow = commitsView.locator(`[data-testid="scm-commit-row"][data-commit="${pushed}"]`)
  await expect(headRow).toBeVisible({ timeout: 60_000 })

  // Cancelling the pushed-commit confirmation leaves HEAD, the index and the draft untouched.
  await menuAction(orcaPage, headRow, 'scm-commit-menu-undo')
  const prompt = orcaPage.getByRole('dialog').filter({ hasText: 'Undo a pushed commit?' })
  await expect(prompt).toBeVisible({ timeout: 30_000 })
  await prompt.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(prompt).toHaveCount(0)
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(pushed)
  expect(git(repoPath, 'diff', '--cached', '--name-only')).toBe('')
  await expect(composer).toHaveValue('')

  // Confirming undoes the pushed commit, keeps its changes staged and restores its message.
  await menuAction(orcaPage, headRow, 'scm-commit-menu-undo')
  const confirmedPrompt = orcaPage.getByRole('dialog').filter({ hasText: 'Undo a pushed commit?' })
  await expect(confirmedPrompt).toBeVisible({ timeout: 30_000 })
  await confirmedPrompt.getByRole('button', { name: 'Undo Commit', exact: true }).click()
  await expect(orcaPage.getByText(/Commit .* undone\./)).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(parent)
  expect(git(repoPath, 'diff', '--cached', '--name-only')).toBe('undo.txt')
  await expect(composer).toHaveValue('pushed change', { timeout: 30_000 })
  await expect(headRow).toHaveCount(0, { timeout: 30_000 })
})

test('folder commit resets honor cancel, show the conflict reason and refuse bypass through dialog or keyboard', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real conflict operations plus confirmation, menu and reset keyboard round-trips need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-reset-guard-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'reset-guard-repo')
  const base = git(repoPath, 'rev-parse', 'HEAD')
  git(repoPath, 'checkout', '-q', '-b', 'topic-conflict')
  commitFile(repoPath, 'README.md', 'topic side\n', 'topic conflict')
  git(repoPath, 'checkout', '-q', 'main')
  const head = commitFile(repoPath, 'README.md', 'main side\n', 'main tip')
  const conflictMerge = (): void => {
    try {
      git(repoPath, 'merge', 'topic-conflict')
    } catch {
      // The conflicting merge exits non-zero; each caller asserts the conflict status below.
    }
  }

  await openRepo(orcaPage, root, 'Nested Git Reset Guard', 'reset-guard-repo')
  await showView(orcaPage, 'commits')
  const commitsView = orcaPage.getByTestId('scm-commits-view')
  const headRow = commitsView.locator(`[data-testid="scm-commit-row"][data-commit="${head}"]`)
  const baseRow = commitsView.locator(`[data-testid="scm-commit-row"][data-commit="${base}"]`)
  await expect(headRow).toBeVisible({ timeout: 60_000 })
  const changes = orcaPage.locator('[data-scm-pane-id="changes"]')
  const entry = (area: 'staged' | 'unstaged', name: string) =>
    changes
      .locator(`[data-testid="source-control-entry"][data-source-control-area="${area}"]`)
      .filter({ hasText: name })
  const operationRow = changes.getByTestId('source-control-operation-row')
  const conflictReason = 'Finish or abort the merge first.'
  const blockedToast = () =>
    orcaPage.locator('[data-sonner-toast]').filter({ hasText: conflictReason })

  // A keyboard Reset Mixed on a non-HEAD commit that races a conflict is refused, not applied.
  await baseRow.click({ button: 'right' })
  const resetTrigger = orcaPage.getByTestId('scm-commit-menu-reset')
  await resetTrigger.hover()
  await resetTrigger.press('ArrowRight')
  const mixedReset = orcaPage.getByTestId('scm-commit-menu-reset-mixed')
  await expect(mixedReset).toBeVisible({ timeout: 30_000 })
  conflictMerge()
  await mixedReset.press('Enter')
  await expect(blockedToast().first()).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(head)
  expect(git(repoPath, 'status', '--porcelain')).toContain('UU README.md')
  await expect(operationRow).toBeVisible({ timeout: 30_000 })

  // Abort clears the conflict; Refresh brings the Changes pane back to a clean tree.
  git(repoPath, 'merge', '--abort')
  await refreshChangesStatus(orcaPage)
  await expect(operationRow).toHaveCount(0, { timeout: 30_000 })
  await expect(blockedToast()).toHaveCount(0, { timeout: 30_000 })

  // A conflict that appears while Reset Hard's dialog is open is checked again when it confirms.
  await resetTo(orcaPage, baseRow, 'hard')
  const raceDialog = orcaPage.getByRole('dialog').filter({ hasText: 'Reset hard to this commit?' })
  await expect(raceDialog).toBeVisible({ timeout: 30_000 })
  conflictMerge()
  expect(git(repoPath, 'status', '--porcelain')).toContain('UU README.md')
  await raceDialog.getByRole('button', { name: 'Reset Hard', exact: true }).click()
  await expect(blockedToast().first()).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(head)
  expect(git(repoPath, 'status', '--porcelain')).toContain('UU README.md')

  // The commit menu disables HEAD-moving writes and names the conflict reason.
  await headRow.click({ button: 'right' })
  const undoItem = orcaPage.getByTestId('scm-commit-menu-undo')
  const resetItem = orcaPage.getByTestId('scm-commit-menu-reset')
  await expect(undoItem).toHaveAttribute('aria-label', `Undo Commit. ${conflictReason}`)
  await expect(undoItem).toBeDisabled()
  await expect(resetItem).toHaveAttribute(
    'aria-label',
    `Reset Current Branch to Commit. ${conflictReason}`
  )
  await expect(resetItem).toBeDisabled()
  await orcaPage.keyboard.press('Escape')

  // Cancel on a non-HEAD commit with staged and unstaged changes leaves HEAD, index and bytes.
  git(repoPath, 'merge', '--abort')
  const stagedPath = path.join(repoPath, 'staged.txt')
  const readmePath = path.join(repoPath, 'README.md')
  writeFileSync(stagedPath, 'staged before cancel\n')
  git(repoPath, 'add', 'staged.txt')
  writeFileSync(readmePath, 'unstaged before cancel\n')
  await refreshChangesStatus(orcaPage)
  await expect(entry('staged', 'staged.txt')).toBeVisible({ timeout: 30_000 })
  await expect(entry('unstaged', 'README.md')).toBeVisible({ timeout: 30_000 })
  const headBeforeCancel = git(repoPath, 'rev-parse', 'HEAD')
  const branchBeforeCancel = git(repoPath, 'branch', '--show-current')
  const statusBeforeCancel = git(repoPath, 'status', '--porcelain')
  const indexBeforeCancel = git(repoPath, 'ls-files', '--stage')
  const stagedBytesBeforeCancel = readFileSync(stagedPath)
  const readmeBytesBeforeCancel = readFileSync(readmePath)

  await resetTo(orcaPage, baseRow, 'hard')
  const dialog = orcaPage.getByRole('dialog').filter({ hasText: 'Reset hard to this commit?' })
  await expect(dialog).toBeVisible({ timeout: 30_000 })
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(headBeforeCancel)
  expect(git(repoPath, 'branch', '--show-current')).toBe(branchBeforeCancel)
  expect(git(repoPath, 'status', '--porcelain')).toBe(statusBeforeCancel)
  expect(git(repoPath, 'ls-files', '--stage')).toBe(indexBeforeCancel)
  expect(
    readFileSync(stagedPath).equals(stagedBytesBeforeCancel) &&
      readFileSync(readmePath).equals(readmeBytesBeforeCancel)
  ).toBe(true)
})

test('folder branches publish asks which remote and pushes only the chosen remote', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git pushes to two bare remotes plus the publish picker need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-publish-pick-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-publish-pick-bare-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(remoteRoot, { recursive: true, force: true })
  )
  const repoPath = createRepo(root, 'publish-repo')
  const alpha = createBare(remoteRoot, 'alpha')
  const beta = createBare(remoteRoot, 'beta')
  git(repoPath, 'remote', 'add', 'alpha', alpha)
  git(repoPath, 'remote', 'add', 'beta', beta)
  git(repoPath, 'checkout', '-q', '-b', 'topic')
  const topicTip = commitFile(repoPath, 'topic.txt', 'topic\n', 'topic change')
  git(repoPath, 'checkout', '-q', 'main')

  await openRepo(orcaPage, root, 'Nested Git Publish Pick', 'publish-repo')
  await showView(orcaPage, 'branches')
  const branchesView = orcaPage.getByTestId('scm-branches-view')
  const topicRow = branchesView.locator('[data-testid="folder-branch-row"][data-branch="topic"]')
  await expect(topicRow).toBeVisible({ timeout: 60_000 })
  await menuAction(orcaPage, topicRow, 'scm-branch-menu-push')
  const dialog = orcaPage.getByTestId('scm-view-confirm')
  await expect(dialog).toContainText('Publish Branch', { timeout: 30_000 })
  await dialog.getByRole('combobox', { name: 'Remote' }).click()
  await orcaPage.getByRole('option', { name: 'beta', exact: true }).click()
  await dialog.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(orcaPage.getByText('Pushed topic to beta.')).toBeVisible({ timeout: 30_000 })
  expect(git(beta, 'rev-parse', 'refs/heads/topic')).toBe(topicTip)
  expect(git(alpha, 'for-each-ref', '--format=%(refname)', 'refs/heads/')).toBe('')
  expect(git(repoPath, 'rev-parse', '--abbrev-ref', 'topic@{upstream}')).toBe('beta/topic')
})

test('folder remotes delete custom-refspec branches on the remote and leave it unchanged when refused', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real custom fetch refspecs, remote deletion and server-side refusal need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-refspec-delete-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-refspec-delete-bare-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(remoteRoot, { recursive: true, force: true })
  )
  const repoPath = createRepo(root, 'refspec-repo')
  const origin = createBare(remoteRoot, 'origin')
  git(repoPath, 'remote', 'add', 'origin', origin)
  const initial = git(repoPath, 'rev-parse', 'HEAD')
  git(repoPath, 'checkout', '-q', '-b', 'release/feature', initial)
  commitFile(repoPath, 'feature.txt', 'feature\n', 'release feature')
  git(repoPath, 'checkout', '-q', '-b', 'release/keep', initial)
  commitFile(repoPath, 'keep.txt', 'keep\n', 'release keep')
  git(repoPath, 'checkout', '-q', 'main')
  git(repoPath, 'push', 'origin', 'release/feature', 'release/keep')
  git(
    repoPath,
    'config',
    '--replace-all',
    'remote.origin.fetch',
    '+refs/heads/release/feature:refs/remotes/origin/renamed-feature'
  )
  git(
    repoPath,
    'config',
    '--add',
    'remote.origin.fetch',
    '+refs/heads/release/keep:refs/remotes/origin/renamed-keep'
  )
  git(repoPath, '-c', 'remote.origin.followRemoteHEAD=never', 'fetch', 'origin')
  const originRefs = (): string => git(origin, 'for-each-ref', '--format=%(refname)', 'refs/heads/')

  await openRepo(orcaPage, root, 'Nested Git Refspec Delete', 'refspec-repo')
  await showView(orcaPage, 'remotes')
  const remotesView = orcaPage.getByTestId('scm-remotes-view')
  const originRow = remotesView.locator('[data-testid="folder-remote-row"][data-remote="origin"]')
  await expect(originRow).toBeVisible({ timeout: 60_000 })
  await originRow.getByRole('button').first().click()
  const renamedFeature = remotesView.locator(
    '[data-testid="scm-remote-branch-row"][data-branch="origin/renamed-feature"]'
  )
  await expect(renamedFeature).toBeVisible({ timeout: 30_000 })
  await menuAction(orcaPage, renamedFeature, 'scm-remote-branch-menu-delete')
  await confirmViewDialog(orcaPage, 'Delete Remote Branch')
  await expect(orcaPage.getByText('Deleted release/feature on origin.')).toBeVisible({
    timeout: 30_000
  })
  expect(originRefs()).toBe('refs/heads/release/keep')
  await expect(renamedFeature).toHaveCount(0, { timeout: 30_000 })

  // The bare remote refuses deletions: the menu error is shown and the remote keeps its branch.
  git(origin, 'config', 'receive.denyDeletes', 'true')
  const renamedKeep = remotesView.locator(
    '[data-testid="scm-remote-branch-row"][data-branch="origin/renamed-keep"]'
  )
  await expect(renamedKeep).toBeVisible({ timeout: 30_000 })
  const beforeRefusal = originRefs()
  await menuAction(orcaPage, renamedKeep, 'scm-remote-branch-menu-delete')
  const refusalDialog = orcaPage.getByTestId('scm-view-confirm')
  await expect(refusalDialog).toBeVisible({ timeout: 30_000 })
  await refusalDialog.getByRole('button', { name: 'Delete Remote Branch', exact: true }).click()
  await expect(
    orcaPage
      .locator('[data-sonner-toast]')
      .filter({ hasText: /failed to push|deletion prohibited|denying ref deletion/i })
      .first()
  ).toBeVisible({ timeout: 30_000 })
  await expect(refusalDialog).toHaveCount(0, { timeout: 30_000 })
  expect(originRefs()).toBe(beforeRefusal)
  expect(git(repoPath, 'rev-parse', '--verify', 'refs/remotes/origin/renamed-keep')).toBeTruthy()
  await expect(renamedKeep).toBeVisible({ timeout: 30_000 })
})
