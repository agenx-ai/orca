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

const repoRow = (orcaPage: Page, relativePath: string) =>
  orcaPage.locator(`[data-testid="folder-repo-row"][data-relative-path="${relativePath}"]`)

const showView = showScmView

test('folder nested repo stashes, applies, and drops changes', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-stash-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'stash-repo')
  writeFileSync(path.join(repoPath, 'README.md'), 'changed\n')
  writeFileSync(path.join(repoPath, 'untracked.txt'), 'new\n')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Stash')
  await showRepositoriesPane(orcaPage)
  await expect(repoRow(orcaPage, 'stash-repo')).toBeVisible({ timeout: 60_000 })
  await showView(orcaPage, 'stashes')
  const stashesView = orcaPage.getByTestId('scm-stashes-view')
  await expect(stashesView).toContainText('No stashes', { timeout: 60_000 })

  await revealViewsHeader(orcaPage)
  await orcaPage.getByTestId('scm-stashes-create').click()
  await orcaPage.getByLabel('Stash message (optional)').fill('e2e stash one')
  await orcaPage.getByRole('checkbox', { name: 'Include untracked' }).click()
  await orcaPage.getByRole('button', { name: 'Stash', exact: true }).click()
  await expect(orcaPage.getByText('Changes stashed.')).toBeVisible({ timeout: 30_000 })

  const stashRow = stashesView.getByTestId('scm-stash-row')
  await expect(stashRow).toContainText('e2e stash one', { timeout: 30_000 })
  expect(git(repoPath, 'status', '--porcelain')).toBe('')
  expect(git(repoPath, 'stash', 'list')).toContain('e2e stash one')

  // The stash lists its tracked and its untracked files; an untracked one opens as an added file.
  await stashRow.locator(':scope > button').click()
  const stashFiles = stashesView.getByTestId('git-history-commit-file')
  await expect(stashFiles.filter({ hasText: 'README.md' })).toHaveCount(1, { timeout: 30_000 })
  await stashFiles.filter({ hasText: 'untracked.txt' }).click()
  await expect(orcaPage.locator('.editor-header-path').first()).toContainText('untracked.txt', {
    timeout: 30_000
  })
  await expect(
    orcaPage.locator('.modified-in-monaco-diff-editor .view-line').filter({ hasText: 'new' })
  ).toBeVisible({ timeout: 30_000 })
  await expect(orcaPage.getByText(/Error loading diff/)).toHaveCount(0)
  await stashRow.locator(':scope > button').click()

  // Apply keeps the entry and restores the tracked and untracked changes.
  await stashRow.hover()
  await stashRow.getByTestId('scm-stash-apply').click()
  await expect(orcaPage.getByText('Stash applied.')).toBeVisible({ timeout: 30_000 })
  await expect(stashRow).toHaveCount(1)
  expect(git(repoPath, 'status', '--porcelain')).toContain('README.md')
  expect(git(repoPath, 'status', '--porcelain')).toContain('untracked.txt')

  // A stash from the Repositories row shows in the view; Pop Latest Stash pops that newest entry.
  const rowActions = orcaPage.locator('[data-testid="folder-repo-actions"][data-repo="stash-repo"]')
  const stashSubmenu = orcaPage.locator('[data-slot=dropdown-menu-sub-content]')
  const openStashSubmenu = async (): Promise<void> => {
    await rowActions.click()
    // Open the submenu from the keyboard: a pointer path to it can cross other rows and close it.
    const stashItem = orcaPage.getByRole('menuitem', { name: 'Stash', exact: true })
    await stashItem.hover()
    await stashItem.press('ArrowRight')
    await expect(stashSubmenu).toBeVisible()
  }
  await openStashSubmenu()
  await stashSubmenu.getByRole('menuitem', { name: 'Stash…', exact: true }).press('Enter')
  const prompt = orcaPage.getByRole('dialog')
  await prompt.getByLabel('Message (optional)').fill('e2e row stash')
  await prompt.getByRole('button', { name: 'Stash', exact: true }).click()
  await expect(stashRow).toHaveCount(2, { timeout: 30_000 })
  await expect(stashRow.first()).toContainText('e2e row stash')
  expect(git(repoPath, 'status', '--porcelain')).not.toContain('README.md')

  await openStashSubmenu()
  const popLatest = stashSubmenu.getByRole('menuitem', { name: 'Pop Latest Stash', exact: true })
  await expect(popLatest).toBeEnabled({ timeout: 30_000 })
  await popLatest.press('Enter')
  await expect(orcaPage.getByText('Stash popped.')).toBeVisible({ timeout: 30_000 })
  await expect(stashRow).toHaveCount(1, { timeout: 30_000 })
  expect(git(repoPath, 'stash', 'list')).not.toContain('e2e row stash')
  expect(git(repoPath, 'status', '--porcelain')).toContain('README.md')

  // Drop permanently removes the entry through the confirmation dialog.
  await stashRow.hover()
  await stashRow.getByTestId('scm-stash-drop').click()
  await orcaPage.getByRole('dialog').getByRole('button', { name: 'Drop stash' }).click()
  await expect(orcaPage.getByText('Stash dropped.')).toBeVisible({ timeout: 30_000 })
  await expect(stashRow).toHaveCount(0)
  expect(git(repoPath, 'stash', 'list')).toBe('')

  // Without stashes the Repositories row cannot apply or pop one.
  await openStashSubmenu()
  await expect(
    stashSubmenu.getByRole('menuitem', { name: 'Apply Latest Stash', exact: true })
  ).toBeDisabled()
  await expect(popLatest).toBeDisabled()
  await orcaPage.keyboard.press('Escape')
})

test('folder nested repo creates and deletes tags', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-tag-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'tag-repo')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Tags')
  await showRepositoriesPane(orcaPage)
  await expect(repoRow(orcaPage, 'tag-repo')).toBeVisible({ timeout: 60_000 })
  await showView(orcaPage, 'tags')
  const tagsView = orcaPage.getByTestId('scm-tags-view')
  await expect(tagsView).toContainText('No tags', { timeout: 60_000 })

  await revealViewsHeader(orcaPage)
  await orcaPage.getByTestId('scm-tags-create').click()
  await orcaPage.getByLabel('Tag name').fill('v1.0.0-e2e')
  await orcaPage.getByLabel('Message (optional)').fill('release candidate')
  await orcaPage.getByRole('button', { name: 'Create tag', exact: true }).click()
  await expect(orcaPage.getByText('Tag v1.0.0-e2e created.')).toBeVisible({ timeout: 30_000 })

  const tagRow = tagsView.getByTestId('scm-tag-row')
  await expect(tagRow).toContainText('v1.0.0-e2e', { timeout: 30_000 })
  expect(git(repoPath, 'tag', '--list')).toBe('v1.0.0-e2e')
  expect(git(repoPath, 'tag', '--list', '--format=%(contents)')).toContain('release candidate')

  // A tag expands to the commits it reaches, and each commit to its files.
  await tagRow.locator(':scope > button').click()
  const tagCommit = tagsView.getByTestId('scm-commit-row').filter({ hasText: 'initial' })
  await expect(tagCommit).toBeVisible({ timeout: 30_000 })
  await tagCommit.locator(':scope > button').click()
  await expect(
    tagsView.getByTestId('git-history-commit-file').filter({ hasText: 'README.md' })
  ).toBeVisible({ timeout: 30_000 })
  await tagRow.locator(':scope > button').click()

  // Switch to Tag checks out the tagged commit, detached.
  const tagged = git(repoPath, 'rev-parse', 'HEAD')
  git(repoPath, 'commit', '--allow-empty', '-m', 'after tag')
  await tagRow.hover()
  await tagRow.getByTestId('scm-tag-switch').click()
  await expect(orcaPage.getByText('Switched to v1.0.0-e2e.')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(tagged)
  expect(git(repoPath, 'branch', '--show-current')).toBe('')
  git(repoPath, 'checkout', '-q', 'main')

  // The tag row's right-click Switch also detaches HEAD at the tagged commit.
  await expect(orcaPage.getByText('Switched to v1.0.0-e2e.')).toHaveCount(0, { timeout: 30_000 })
  await tagRow.click({ button: 'right' })
  await orcaPage.getByRole('menuitem', { name: 'Switch to Tag', exact: true }).click()
  await expect(orcaPage.getByText('Switched to v1.0.0-e2e.')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'rev-parse', 'HEAD')).toBe(tagged)
  expect(git(repoPath, 'branch', '--show-current')).toBe('')
  git(repoPath, 'checkout', '-q', 'main')

  // A tag named like a branch is listed and addressed as the tag, not `tags/main`.
  git(repoPath, 'tag', 'main', tagged)
  const mainTag = tagsView.locator('[data-testid="scm-tag-row"][data-tag="main"]')
  await revealViewsHeader(orcaPage)
  await orcaPage.getByTestId('scm-views-refresh').click()
  await expect(mainTag).toBeVisible({ timeout: 30_000 })
  await mainTag.locator(':scope > button').click()
  await expect(tagsView.getByTestId('scm-commit-row').filter({ hasText: 'initial' })).toBeVisible({
    timeout: 30_000
  })
  await expect(tagsView.getByTestId('scm-commit-row').filter({ hasText: 'after tag' })).toHaveCount(
    0
  )
  await mainTag.locator(':scope > button').click()
  git(repoPath, 'tag', '-d', 'main')
  await revealViewsHeader(orcaPage)
  await orcaPage.getByTestId('scm-views-refresh').click()
  await expect(mainTag).toHaveCount(0, { timeout: 30_000 })

  await tagRow.click({ button: 'right' })
  await orcaPage.getByRole('menuitem', { name: 'Delete Tag...' }).click()
  await orcaPage.getByRole('dialog').getByRole('button', { name: 'Delete tag' }).click()
  await expect(orcaPage.getByText('Tag v1.0.0-e2e deleted.')).toBeVisible({ timeout: 30_000 })
  await expect(tagRow).toHaveCount(0)
  expect(git(repoPath, 'tag', '--list')).toBe('')
})

test('folder nested repo adds, fetches, and removes a remote', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-remote-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-remote-bare-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(remoteRoot, { recursive: true, force: true })
  )
  const repoPath = createRepo(root, 'remote-repo')
  const remotePath = path.join(remoteRoot, 'backup.git')
  execFileSync('git', ['init', '--bare', remotePath], { encoding: 'utf8' })
  git(repoPath, 'push', remotePath, 'main')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Remotes')
  await showRepositoriesPane(orcaPage)
  await expect(repoRow(orcaPage, 'remote-repo')).toBeVisible({ timeout: 60_000 })
  await showView(orcaPage, 'remotes')
  const remotesView = orcaPage.getByTestId('scm-remotes-view')
  await expect(remotesView).toContainText('No remotes', { timeout: 60_000 })

  await remotesView.getByTestId('scm-remote-add').click()
  await orcaPage.getByLabel('Remote name').fill('backup')
  await orcaPage.getByLabel('Remote URL').fill(remotePath)
  await remotesView.getByRole('button', { name: 'Add remote' }).click()
  await expect(orcaPage.getByText('Remote backup added.')).toBeVisible({ timeout: 30_000 })

  const remoteRow = remotesView.locator('[data-testid="folder-remote-row"][data-remote="backup"]')
  await expect(remoteRow).toContainText('backup', { timeout: 30_000 })
  expect(git(repoPath, 'remote')).toBe('backup')

  await remoteRow.hover()
  await remoteRow.getByTestId('scm-remote-fetch').click()
  await expect(orcaPage.getByText('Fetched backup.')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'rev-parse', '--verify', 'refs/remotes/backup/main')).toBeTruthy()

  await remoteRow.click({ button: 'right' })
  await orcaPage.getByTestId('scm-remote-menu-remove').click()
  await orcaPage.getByRole('dialog').getByRole('button', { name: 'Remove remote' }).click()
  await expect(orcaPage.getByText('Remote backup removed.')).toBeVisible({ timeout: 30_000 })
  await expect(remoteRow).toHaveCount(0)
  expect(git(repoPath, 'remote')).toBe('')
})

test('folder views pane follows the focused repository', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-focus-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  for (const name of ['a', 'b']) {
    const repoPath = createRepo(root, `focus-repo-${name}`)
    writeFileSync(path.join(repoPath, `${name}.txt`), `${name}\n`)
    git(repoPath, 'add', '.')
    git(repoPath, 'commit', '-m', `only in ${name}`)
  }

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Focus')
  await expect(repoRow(orcaPage, 'focus-repo-a')).toBeVisible({ timeout: 60_000 })
  await expect(repoRow(orcaPage, 'focus-repo-b')).toBeVisible()
  await showView(orcaPage, 'commits')

  const commitsView = orcaPage.getByTestId('scm-commits-view')
  const commitRows = commitsView.getByTestId('scm-commit-row')
  await repoRow(orcaPage, 'focus-repo-b').getByText('focus-repo-b', { exact: true }).click()
  await expect(repoRow(orcaPage, 'focus-repo-b')).toHaveAttribute('aria-current', 'true')
  await expect(commitRows.filter({ hasText: 'only in b' })).toBeVisible({ timeout: 30_000 })
  await expect(commitsView).toHaveCount(1)
  const selected = commitRows.filter({ hasText: 'only in b' })
  await selected.getByRole('button', { name: /only in b/ }).click()
  await expect(selected).toHaveAttribute('data-current', 'true')

  await repoRow(orcaPage, 'focus-repo-a').getByText('focus-repo-a', { exact: true }).click()
  await expect(repoRow(orcaPage, 'focus-repo-a')).toHaveAttribute('aria-current', 'true')
  await expect(commitRows.filter({ hasText: 'only in b' })).toHaveCount(0, { timeout: 30_000 })
  await expect(commitRows.filter({ hasText: 'only in a' })).toBeVisible({ timeout: 30_000 })
  await expect(commitsView).toHaveCount(1)

  // With several repositories selected, the views follow the last clicked one.
  await repoRow(orcaPage, 'focus-repo-b')
    .getByText('focus-repo-b', { exact: true })
    .click({ modifiers: ['ControlOrMeta'] })
  await expect(repoRow(orcaPage, 'focus-repo-b')).toHaveAttribute('aria-current', 'true')
  await expect(repoRow(orcaPage, 'focus-repo-a')).toHaveAttribute('aria-selected', 'true')
  await expect(commitRows.filter({ hasText: 'only in a' })).toHaveCount(0, { timeout: 30_000 })
  await expect(selected).toBeVisible({ timeout: 30_000 })
  await expect(selected).not.toHaveAttribute('data-current', 'true')
  await expect(commitsView).toHaveCount(1)
})

test('folder Views select commit and file rows and show unpublished icons and date markers', async ({
  orcaPage,
  electronApp,
  registerPostElectronShutdownCleanup
}) => {
  // Why: configuring a local upstream and loading the isolated Electron workspace takes multiple Git and UI round-trips.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-commit-rows-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'history-repo')
  const now = new Date().setUTCHours(12, 0, 0, 0)
  const date = (days: number): string => new Date(now - days * 86_400_000).toISOString()
  // The author dates are all recent; only the committer dates cross marker boundaries.
  const datedCommit = (committerDaysAgo: number, ...args: string[]): string => {
    execFileSync('git', ['-C', repoPath, 'commit', '--quiet', '--date', date(1), ...args], {
      env: { ...process.env, GIT_COMMITTER_DATE: date(committerDaysAgo) }
    })
    return git(repoPath, 'rev-parse', 'HEAD')
  }
  datedCommit(125, '--amend', '--no-edit')
  const quarter = datedCommit(77, '--allow-empty', '-m', 'quarter change')
  datedCommit(76, '--allow-empty', '-m', 'before quarter boundary')
  const month = datedCommit(25, '--allow-empty', '-m', 'month change')
  datedCommit(24, '--allow-empty', '-m', 'before month boundary')
  // Keep the 77-day boundary just after the first page of 50 commits.
  for (let i = 0; i < 44; i++) {
    datedCommit(11, '--allow-empty', '-m', `padding ${i}`)
  }
  const week = datedCommit(7, '--allow-empty', '-m', 'week change')
  const remote = path.join(root, '.origin.git')
  mkdirSync(remote)
  git(remote, 'init', '--bare')
  git(repoPath, 'remote', 'add', 'origin', remote)
  git(repoPath, 'push', '-u', 'origin', 'main')
  datedCommit(6, '--allow-empty', '-m', 'before week boundary')
  writeFileSync(path.join(repoPath, 'local.txt'), 'local only\n')
  git(repoPath, 'add', 'local.txt')
  datedCommit(0, '-m', 'local change')

  await waitForSessionReady(orcaPage)
  await orcaPage.clock.setFixedTime(now)
  await electronApp.evaluate(({ session }) => {
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['https://www.gravatar.com/*', 'https://avatars.githubusercontent.com/*'] },
      (_request, respond) => respond({ cancel: true })
    )
  })
  await orcaPage.evaluate(() =>
    window.__store?.getState().updateSettings({ sourceControlShowAvatars: true })
  )
  await openFolderWorkspace(orcaPage, root, 'Nested Git Commit Rows')
  await showRepositoriesPane(orcaPage)
  // Why: the isolated workspace must finish its scan before a nested repository appears.
  await expect(repoRow(orcaPage, 'history-repo')).toBeVisible({ timeout: 60_000 })
  await showView(orcaPage, 'commits')
  const view = orcaPage.getByTestId('scm-commits-view')
  const rows = view.getByTestId('scm-commit-row')
  const unpublished = rows.filter({ hasText: 'local change' })
  const arrow = unpublished.getByTestId('scm-commit-unpushed')
  // Why: the row gets its unpublished icon after reading the repository history snapshot.
  await expect(arrow).toBeVisible({ timeout: 30_000 })
  await expect(unpublished.locator('img')).toHaveCount(0)
  const upstream = rows.filter({ hasText: 'week change' })
  await expect(upstream.getByTestId('scm-commit-unpushed')).toHaveCount(0)
  // The hidden Electron window does not trigger Chromium's viewport-based lazy image loading.
  await upstream.evaluate((row) => {
    const image = row.querySelector('img')
    if (image) {
      image.loading = 'eager'
    }
  })
  await expect(upstream.locator('img')).toHaveCount(0)
  await expect(upstream.getByText('OT', { exact: true })).toBeVisible()
  const markerRows = '[data-testid="scm-commit-date-marker"] + [data-testid="scm-commit-row"]'
  const markers = view.getByTestId('scm-commit-date-marker')
  await expect(markers).toHaveCount(2)
  await expect(view.locator(markerRows).nth(0)).toHaveAttribute('data-commit', week)
  await expect(view.locator(markerRows).nth(1)).toHaveAttribute('data-commit', month)
  await view.getByTestId('scm-commits-load-more').getByRole('button').click()
  await expect(markers).toHaveCount(3)
  await expect(view.locator(markerRows).nth(0)).toHaveAttribute('data-commit', week)
  await expect(view.locator(markerRows).nth(1)).toHaveAttribute('data-commit', month)
  await expect(view.locator(markerRows).nth(2)).toHaveAttribute('data-commit', quarter)

  await unpublished.getByRole('button', { name: /local change/ }).click()
  await expect(unpublished).toHaveAttribute('data-current', 'true')
  const file = view.getByTestId('git-history-commit-file').filter({ hasText: 'local.txt' })
  await file.click()
  await expect(orcaPage.locator('.editor-header-path').first()).toContainText('local.txt')
  await expect(file).toHaveAttribute('data-current', 'true')
  await expect(unpublished).not.toHaveAttribute('data-current', 'true')
  await upstream.getByRole('button', { name: /week change/ }).click()
  await expect(upstream).toHaveAttribute('data-current', 'true')
  await expect(file).not.toHaveAttribute('data-current', 'true')

  await showView(orcaPage, 'remotes')
  await orcaPage.getByTestId('folder-remote-row').getByRole('button').first().click()
  await orcaPage
    .getByTestId('scm-remote-branch-row')
    .getByRole('button', { name: /^main\b/ })
    .click()
  const remoteHistory = orcaPage.getByTestId('folder-branch-commits')
  await expect(remoteHistory.getByTestId('scm-commit-row').first()).toHaveAttribute(
    'data-commit',
    week
  )
  await expect(remoteHistory.getByTestId('scm-commit-date-marker')).toHaveCount(2)
  await expect(remoteHistory.locator(markerRows).nth(0)).toHaveAttribute('data-commit', month)
  await expect(remoteHistory.locator(markerRows).nth(1)).toHaveAttribute('data-commit', quarter)
  await expect(remoteHistory.getByTestId('scm-commit-unpushed')).toHaveCount(0)
  await showView(orcaPage, 'commits')
  await expect(upstream).toBeVisible()
  await expect(view.locator('[data-current="true"]')).toHaveCount(0)
})

test('folder commits view compares HEAD with another ref', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-compare-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'compare-repo')
  git(repoPath, 'checkout', '-b', 'feature/two')
  writeFileSync(path.join(repoPath, 'two.txt'), 'two\n')
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', 'two change')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Compare')
  await showRepositoriesPane(orcaPage)
  await expect(repoRow(orcaPage, 'compare-repo')).toBeVisible({ timeout: 60_000 })

  // Commits compares HEAD (feature/two) with a picked ref and lists the files HEAD changed.
  const commitsView = orcaPage.getByTestId('scm-commits-view')
  const compareRow = commitsView.getByTestId('scm-commits-compare')
  await expect(compareRow).toContainText('Compare feature/two with', { timeout: 60_000 })
  await expect(
    commitsView
      .getByTestId('scm-commit-row')
      .filter({ hasText: 'two change' })
      .getByTestId('scm-commit-unpushed')
  ).toBeVisible()
  await compareRow.click()
  const picker = orcaPage.getByTestId('scm-commits-compare-picker')
  await expect(picker).toBeVisible()
  const options = picker.getByRole('option')
  await expect(options.first()).toBeVisible({ timeout: 30_000 })
  const input = picker.locator('[data-slot="command-input"]')
  await expect(input).toBeFocused()
  const inputMetrics = await input.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      fontSize: style.fontSize,
      paddingTop: style.paddingTop,
      height: style.height
    }
  })
  expect(inputMetrics).toEqual({ fontSize: '12px', paddingTop: '12px', height: '40px' })
  const inputWrapperMetrics = await picker
    .locator('[data-cmdk-input-wrapper]')
    .evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        paddingLeft: style.paddingLeft,
        paddingTop: style.paddingTop,
        height: style.height
      }
    })
  expect(inputWrapperMetrics).toEqual({ paddingLeft: '12px', paddingTop: '4px', height: '49px' })
  const itemMetrics = await options.first().evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      fontSize: style.fontSize,
      paddingLeft: style.paddingLeft,
      paddingTop: style.paddingTop,
      height: style.height
    }
  })
  expect(itemMetrics).toEqual({
    fontSize: '12px',
    paddingLeft: '12px',
    paddingTop: '6px',
    height: '28px'
  })
  const listMetrics = await picker.locator('[data-slot="command-list"]').evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      maxHeight: style.maxHeight,
      scrollPaddingTop: style.scrollPaddingTop,
      scrollPaddingBottom: style.scrollPaddingBottom
    }
  })
  expect(listMetrics).toEqual({
    maxHeight: '420px',
    scrollPaddingTop: '16px',
    scrollPaddingBottom: '16px'
  })
  const pickerPadding = await picker.evaluate((element) => {
    const style = getComputedStyle(element)
    return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]
  })
  expect(pickerPadding).toEqual(['0px', '0px', '0px', '0px'])
  let reachedMain = false
  for (let index = 0; index < 8; index += 1) {
    const selectedText = await picker
      .locator('[data-slot="command-item"][data-selected="true"]')
      .first()
      .textContent()
      .catch(() => null)
    if (selectedText?.trim() === 'main') {
      reachedMain = true
      break
    }
    await orcaPage.keyboard.press('ArrowDown')
  }
  expect(reachedMain).toBe(true)
  const mainOption = picker.getByRole('option', { name: 'main', exact: true })
  await expect(mainOption).toHaveAttribute('data-selected', 'true')
  await orcaPage.keyboard.press('ArrowUp')
  await expect(mainOption).not.toHaveAttribute('data-selected', 'true')
  await orcaPage.keyboard.press('ArrowDown')
  await expect(mainOption).toHaveAttribute('data-selected', 'true')
  await orcaPage.keyboard.press('Enter')
  await expect(compareRow).toContainText('Compare feature/two with main', { timeout: 30_000 })
  const changedFile = commitsView.getByText('two.txt', { exact: true }).first()
  await expect(changedFile).toBeVisible({ timeout: 30_000 })
  await changedFile.click()
  await expect(orcaPage.locator('.editor-header-path').first()).toContainText('two.txt', {
    timeout: 30_000
  })
  await expect(orcaPage.getByText(/Error loading diff/)).toHaveCount(0)
})

test('folder nested repo opens the Git Graph and commit diffs on the folder workspace', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-graph-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'graph-repo')
  writeFileSync(path.join(repoPath, 'graph-file.txt'), 'graph\n')
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', 'graph change')

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Graph')
  await showRepositoriesPane(orcaPage)
  await expect(repoRow(orcaPage, 'graph-repo')).toBeVisible({ timeout: 60_000 })
  await expect(
    orcaPage.getByTestId('scm-commit-row').filter({ hasText: 'graph change' })
  ).toBeVisible({ timeout: 60_000 })

  // The Commits view header opens the Git Graph of the active repository.
  const graphButton = orcaPage.getByTestId('scm-views-open-git-graph')
  await revealViewsHeader(orcaPage)
  await expect(graphButton).toBeEnabled({ timeout: 60_000 })
  await graphButton.click()

  const graphTab = orcaPage.getByTestId('git-graph-tab')
  await expect(graphTab).toBeVisible({ timeout: 30_000 })
  await expect(graphTab.getByText('graph change').first()).toBeVisible({ timeout: 30_000 })

  // The graph splits into rows plus a details pane; free the sidebars so the commit row is clickable.
  await orcaPage.evaluate(() => {
    const state = window.__store?.getState()
    state?.setRightSidebarOpen(false)
    state?.setSidebarOpen(false)
  })

  // Commit diffs from a nested repo open on the folder workspace, not the synthetic worktree.
  const diffLine = orcaPage
    .locator('.modified-in-monaco-diff-editor .view-line:visible')
    .filter({ hasText: 'graph' })
  await graphTab.getByRole('button', { name: 'graph change' }).click()
  const commitFile = graphTab
    .getByTestId('git-history-commit-file')
    .filter({ hasText: 'graph-file.txt' })
  await expect(commitFile).toBeVisible({ timeout: 30_000 })
  await commitFile.click()
  await expect(orcaPage.locator('.editor-header-path').first()).toContainText('graph-file.txt', {
    timeout: 30_000
  })
  // The diff tab must reach the commit content, not stop at host verification.
  await expect(diffLine.first()).toBeVisible({ timeout: 30_000 })
  await expect(orcaPage.getByText(/Couldn't verify which host owns this file/)).toHaveCount(0)
  await expect(orcaPage.getByText(/Error loading diff/)).toHaveCount(0)

  await orcaPage.locator('[data-tab-id]').filter({ hasText: 'Git Graph' }).first().click()
  await expect(graphTab).toBeVisible({ timeout: 30_000 })
  await graphTab.getByRole('button', { name: 'graph change' }).dblclick()
  await expect(orcaPage.getByRole('button', { name: /Commit .*graph change/ })).toBeVisible({
    timeout: 30_000
  })
  await expect(diffLine.first()).toBeVisible({ timeout: 30_000 })
  await expect(orcaPage.getByText(/Couldn't verify which host owns this file/)).toHaveCount(0)
  await expect(orcaPage.getByText(/Error loading diff/)).toHaveCount(0)
})

test('folder remotes view shows remote URLs and refreshes branch times through right-click Fetch', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real remote tip commits, fixed clock rendering and a right-click Fetch need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-remote-time-'))
  const remoteRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-remote-time-bare-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(remoteRoot, { recursive: true, force: true })
  )
  const repoPath = createRepo(root, 'remote-time-repo')
  const remotePath = path.join(remoteRoot, 'origin.git')
  execFileSync('git', ['init', '--bare', '-b', 'main', remotePath], { encoding: 'utf8' })
  const now = new Date().setUTCHours(12, 0, 0, 0)
  const date = (days: number): string => new Date(now - days * 86_400_000).toISOString()
  const commitDated = (cwd: string, days: number, file: string, message: string): string => {
    writeFileSync(path.join(cwd, file), `${message}\n`)
    execFileSync('git', ['-C', cwd, 'add', file], { encoding: 'utf8' })
    execFileSync('git', ['-C', cwd, 'commit', '--quiet', '--date', date(days), '-m', message], {
      env: { ...process.env, GIT_COMMITTER_DATE: date(days) }
    })
    return git(cwd, 'rev-parse', 'HEAD')
  }
  const oldTip = commitDated(repoPath, 5, 'remote-old.txt', 'old remote tip')
  git(repoPath, 'remote', 'add', 'origin', remotePath)
  git(repoPath, 'push', '-u', 'origin', 'main')
  const writerPath = path.join(remoteRoot, 'writer')
  execFileSync('git', ['clone', '--quiet', remotePath, writerPath], { encoding: 'utf8' })
  git(writerPath, 'config', 'user.name', 'Orca Test')
  git(writerPath, 'config', 'user.email', 'orca@test.local')
  const newTip = commitDated(writerPath, 0, 'remote-new.txt', 'new remote tip')
  git(writerPath, 'push', 'origin', 'main')
  expect(git(repoPath, 'rev-parse', 'refs/remotes/origin/main')).toBe(oldTip)
  expect(git(remotePath, 'rev-parse', 'refs/heads/main')).toBe(newTip)

  await waitForSessionReady(orcaPage)
  await orcaPage.clock.setFixedTime(now)
  await openFolderWorkspace(orcaPage, root, 'Nested Git Remote Time')
  await showRepositoriesPane(orcaPage)
  await expect(repoRow(orcaPage, 'remote-time-repo')).toBeVisible({ timeout: 60_000 })
  await showView(orcaPage, 'remotes')
  const remotesView = orcaPage.getByTestId('scm-remotes-view')
  const remoteRow = remotesView.locator('[data-testid="folder-remote-row"][data-remote="origin"]')
  await expect(remoteRow).toContainText(remotePath, { timeout: 60_000 })
  await expect(remoteRow).toContainText('origin')
  await remoteRow.getByRole('button').first().click()
  const branchRow = remotesView.locator(
    '[data-testid="scm-remote-branch-row"][data-branch="origin/main"]'
  )
  await expect(branchRow).toContainText('5 days ago', { timeout: 30_000 })

  // The remote tip advanced, but this checkout still shows its old fetched time until Fetch runs.
  await expect(branchRow).toContainText('5 days ago')
  await remoteRow.click({ button: 'right' })
  await expect(orcaPage.getByTestId('scm-remote-menu-fetch')).toBeVisible({ timeout: 30_000 })
  await orcaPage.getByTestId('scm-remote-menu-fetch').click()
  await expect(orcaPage.getByText('Fetched origin.')).toBeVisible({ timeout: 30_000 })
  expect(git(repoPath, 'rev-parse', 'refs/remotes/origin/main')).toBe(newTip)
  await expect(branchRow).toContainText('this minute', { timeout: 30_000 })
})
