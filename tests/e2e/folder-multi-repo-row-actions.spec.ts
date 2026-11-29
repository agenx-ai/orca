import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { showRepositoriesPane } from './source-control/scm-panes'

function git(repo: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-C', repo, '-c', 'user.name=Orca Test', '-c', 'user.email=orca@test.local', ...args],
    {
      encoding: 'utf8'
    }
  ).trim()
}

function commit(repo: string, file: string, message: string): string {
  writeFileSync(path.join(repo, file), `${message}\n`)
  git(repo, 'add', file)
  git(repo, 'commit', '-m', message)
  return git(repo, 'rev-parse', 'HEAD')
}

async function openFolderWorkspace(page: Page, parentPath: string): Promise<void> {
  await waitForSessionReady(page)
  await page.evaluate(async (folderPath) => {
    const store = window.__store
    if (!store) {
      throw new Error('window.__store is not available')
    }
    await store.getState().updateSettings({ floatingTerminalEnabled: false })
    const name = 'SCM Row Actions'
    const group = await window.api.projectGroups.create({
      name,
      parentPath: folderPath,
      createdFrom: 'folder-scan'
    })
    await store.getState().fetchProjectGroups({ runtimeEnvironmentId: null, throwOnError: true })
    const result = await store
      .getState()
      .createFolderWorkspace(
        { projectGroupId: group.id, name, folderPath },
        { runtimeEnvironmentId: null }
      )
    if (!result) {
      throw new Error('folder workspace creation returned nothing')
    }
    const state = store.getState()
    state.setActiveWorktree(`folder:${result.folderWorkspace.id}`)
    state.setRightSidebarTab('source-control')
    state.setRightSidebarOpen(true)
  }, parentPath)
  await showRepositoriesPane(page)
  // Why: the folder scanner starts after the new workspace is activated.
  await expect(
    page.locator('[data-testid="folder-repo-row"][data-relative-path="repo"]')
  ).toBeVisible({ timeout: 60_000 })
}

async function showView(page: Page, view: string): Promise<void> {
  const icon = page.locator(`[data-scm-view-icon="${view}"]`)
  if ((await icon.getAttribute('aria-pressed')) !== 'true') {
    await icon.click()
  }
  await expect(icon).toHaveAttribute('aria-pressed', 'true')
}

test('switches branches from an unselected row after moving the pointer into its picker', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-row-branch-picker-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repo = path.join(root, 'repo')
  mkdirSync(repo)
  git(repo, 'init', '-b', 'main')
  commit(repo, 'README.md', 'initial')
  git(repo, 'branch', 'topic')

  await openFolderWorkspace(orcaPage, root)
  await showView(orcaPage, 'branches')
  const main = orcaPage.locator('[data-testid="folder-branch-row"][data-branch="main"]')
  const topic = orcaPage.locator('[data-testid="folder-branch-row"][data-branch="topic"]')
  await main.hover()
  await expect(main).not.toHaveAttribute('data-current', 'true')
  await main.getByTestId('scm-branch-switch').click()
  const option = orcaPage.getByRole('option', { name: /^topic\b/ })
  await expect(option).toBeEnabled()
  const position = await option.boundingBox()
  if (!position) {
    throw new Error('The branch picker option has no bounding box')
  }
  await orcaPage.mouse.move(position.x + position.width / 2, position.y + position.height / 2, {
    steps: 12
  })
  await expect(option).toBeVisible()
  await option.click()
  await expect(topic).toHaveAttribute('aria-current', 'true')
  expect(git(repo, 'branch', '--show-current')).toBe('topic')
})

test('folder branch and commit actions switch with Alt and target the selected repository', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: the test drives several real Git writes and a fresh folder scan on CI.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-row-actions-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const folder = path.join(root, 'folder')
  const repo = path.join(folder, 'repo')
  const origin = path.join(root, 'origin.git')
  const peer = path.join(root, 'peer')
  mkdirSync(repo, { recursive: true })
  git(root, 'init', '--bare', '-b', 'main', origin)
  git(repo, 'init', '-b', 'main')
  const initial = commit(repo, 'README.md', 'initial')
  git(repo, 'remote', 'add', 'origin', origin)
  git(repo, 'push', '-u', 'origin', 'main')
  git(repo, 'branch', 'topic')
  git(repo, 'push', 'origin', 'topic')
  git(repo, 'branch', '--set-upstream-to=origin/topic', 'topic')
  git(repo, 'branch', 'publish-me')
  git(root, 'clone', '-b', 'topic', origin, peer)
  const topicTip = commit(peer, 'new-topic.txt', 'advance topic')
  git(peer, 'push', 'origin', 'topic')
  git(repo, 'fetch', 'origin')
  const middle = commit(repo, 'first.txt', 'first local')
  const head = commit(repo, 'second.txt', 'second local')
  writeFileSync(path.join(repo, 'untracked.txt'), 'working tree\n')

  await openFolderWorkspace(orcaPage, folder)
  await showView(orcaPage, 'branches')
  const branch = (name: string) =>
    orcaPage.locator(`[data-testid="folder-branch-row"][data-branch="${name}"]`)
  const main = branch('main')
  const topic = branch('topic')
  await main.hover()
  await expect(main.getByTestId('scm-branch-push')).toBeVisible()
  await expect(main.getByTestId('scm-branch-compare-working')).toBeVisible()
  await main.getByTestId('scm-branch-switch').click()
  await expect(orcaPage.getByPlaceholder('Search branches')).toBeVisible()
  await orcaPage.keyboard.press('Escape')
  const publish = branch('publish-me')
  await expect(publish.getByTestId('scm-branch-publish')).toHaveCount(0)
  await publish.hover()
  await expect(publish.getByTestId('scm-branch-publish')).toBeVisible()
  await topic.hover()
  await expect(topic.getByTestId('scm-branch-pull')).toBeVisible()
  await expect(topic.getByTestId('scm-branch-create-review')).toHaveCount(0)
  await expect(topic.getByTestId('scm-branch-compare-head')).toBeVisible()
  await orcaPage.keyboard.down('Alt')
  await expect(topic.getByTestId('scm-branch-fetch')).toBeVisible()
  await expect(topic.getByTestId('scm-branch-compare-working')).toBeVisible()
  await orcaPage.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(topic.getByTestId('scm-branch-pull')).toBeVisible()
  await orcaPage.keyboard.up('Alt')
  await topic.getByTestId('scm-branch-pull').click()
  await expect(orcaPage.getByText('Pulled topic.')).toBeVisible()
  expect(git(repo, 'rev-parse', 'topic')).toBe(topicTip)
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(head)
  await expect(topic.getByTestId('scm-branch-fetch')).toBeVisible()
  await orcaPage.keyboard.down('Alt')
  await topic.getByTestId('scm-branch-compare-working').click()
  await orcaPage.keyboard.up('Alt')
  await expect(orcaPage.getByText('topic ↔ Working Tree', { exact: true }).first()).toBeVisible()

  await showView(orcaPage, 'remotes')
  await orcaPage
    .locator('[data-testid="folder-remote-row"][data-remote="origin"]')
    .getByRole('button', { name: /^origin/ })
    .click()
  const remoteTopic = orcaPage.locator(
    '[data-testid="scm-remote-branch-row"][data-branch="origin/topic"]'
  )
  await remoteTopic.hover()
  await expect(remoteTopic.getByTestId('scm-branch-fetch')).toBeVisible()
  await expect(remoteTopic.getByTestId('folder-branch-checkout')).toHaveCount(0)

  await showView(orcaPage, 'commits')
  const row = (id: string) =>
    orcaPage.locator(`[data-testid="scm-commit-row"][data-commit="${id}"]`)
  await row(head).hover()
  await expect(row(head).getByTestId('scm-commit-undo')).toBeVisible()
  await expect(row(head).getByTestId('scm-commit-push')).toBeVisible()
  await expect(row(head).getByTestId('scm-commit-push-to')).toHaveCount(0)
  await row(initial).hover()
  await expect(row(initial).getByTestId('scm-commit-copy-sha')).toBeVisible()
  await expect(row(initial).getByTestId('scm-commit-push-to')).toHaveCount(0)
  await row(middle).hover()
  await expect(row(middle).getByTestId('scm-commit-push-to')).toBeVisible()
  await expect(row(middle).getByTestId('scm-commit-open-changes')).toBeVisible()
  await expect(row(middle).getByTestId('scm-commit-copy-sha')).toBeVisible()
  await row(middle).getByTestId('scm-commit-compare-head').click()
  await expect(
    orcaPage.getByText(`Branch Changes (${middle})`, { exact: true }).first()
  ).toBeVisible()
  await row(middle).hover()
  await orcaPage.keyboard.down('Alt')
  await expect(row(middle).getByTestId('scm-commit-copy-message')).toBeVisible()
  await expect(row(middle).getByTestId('scm-commit-compare-working')).toBeVisible()
  await row(middle).getByTestId('scm-commit-open-working-changes').click()
  await orcaPage.keyboard.up('Alt')
  await expect(
    orcaPage.getByText(`${middle.slice(0, 7)} ↔ Working Tree`, { exact: true }).first()
  ).toBeVisible()
  await row(middle).hover()
  await expect(row(middle)).not.toHaveAttribute('data-current', 'true')
  await row(middle).getByTestId('scm-commit-push-to').click()
  const dialog = orcaPage.getByRole('dialog', { name: 'Push to This Commit?' })
  await expect(dialog).toContainText('origin/main')
  const confirmPush = dialog.getByRole('button', { name: 'Push', exact: true })
  await confirmPush.hover()
  await expect(dialog).toBeVisible()
  await confirmPush.click()
  await expect.poll(() => git(origin, 'rev-parse', 'main')).toBe(middle)
  await row(middle).hover()
  await expect(row(middle).getByTestId('scm-commit-copy-sha')).toBeVisible()
  await expect(row(middle).getByTestId('scm-commit-push-to')).toHaveCount(0)
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(head)
})
