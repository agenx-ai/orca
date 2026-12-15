import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { showScmView } from './source-control/scm-panes'

function git(ceiling: string, repo: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-C', repo, '-c', 'user.name=Orca Test', '-c', 'user.email=orca@test.local', ...args],
    { encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: ceiling } }
  ).trim()
}

function numberedLines(count: number, changedLine?: number): string {
  return Array.from({ length: count }, (_, index) =>
    index + 1 === changedLine ? `changed line ${index + 1}` : `line ${index + 1}`
  ).join('\n')
}

async function openFolder(page: Page, folderPath: string): Promise<string> {
  await waitForSessionReady(page)
  return page.evaluate(async (folderPath) => {
    const store = window.__store!
    await store.getState().updateSettings({ floatingTerminalEnabled: false })
    const name = 'Commit open workspace'
    const group = await window.api.projectGroups.create({
      name,
      parentPath: folderPath,
      createdFrom: 'folder-scan'
    })
    await store.getState().fetchProjectGroups({ runtimeEnvironmentId: null, throwOnError: true })
    const folder = await store
      .getState()
      .createFolderWorkspace(
        { projectGroupId: group.id, name, folderPath },
        { runtimeEnvironmentId: null }
      )
    if (!folder) {
      throw new Error('folder workspace creation returned nothing')
    }
    const workspaceId = `folder:${folder.folderWorkspace.id}`
    const state = store.getState()
    state.setActiveWorktree(workspaceId)
    state.setRightSidebarTab('source-control')
    state.setRightSidebarOpen(true)
    return workspaceId
  }, folderPath)
}

async function showCommits(page: Page): Promise<void> {
  await showScmView(page, 'commits')
}

/** Browser pages opened for `url`, with the workspace whose tab strip owns them. */
async function browserPagesFor(page: Page, url: string): Promise<string[]> {
  return page.evaluate((url) => {
    const pages = Object.values(window.__store!.getState().browserPagesByWorkspace).flat()
    return pages.filter((entry) => entry.url === url).map((entry) => entry.worktreeId)
  }, url)
}

async function openCommitOnRemote(page: Page, commitId: string): Promise<void> {
  const row = page.locator(`[data-testid="scm-commit-row"][data-commit="${commitId}"]`)
  await expect(row).toBeVisible({ timeout: 60_000 })
  await row.hover()
  await row.getByTestId('scm-commit-open-remote').click()
}

test('a nested repository commit opens on its remote and its diff opens the working-tree file', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: folder scan, commit compare and two editor tabs need several Electron round-trips.
  test.setTimeout(180_000)
  const fixture = mkdtempSync(path.join(os.tmpdir(), 'orca-commit-open-'))
  registerPostElectronShutdownCleanup(async () => rmSync(fixture, { recursive: true, force: true }))
  const folder = path.join(fixture, 'folder')
  const repo = path.join(folder, 'nested-repo')
  mkdirSync(repo, { recursive: true })
  git(fixture, repo, 'init', '-b', 'main')
  writeFileSync(path.join(repo, 'app.txt'), `${numberedLines(200)}\n`)
  writeFileSync(path.join(repo, 'gone.txt'), 'gone\n')
  git(fixture, repo, 'add', '.')
  git(fixture, repo, 'commit', '-m', 'initial files')
  writeFileSync(path.join(repo, 'app.txt'), `${numberedLines(200, 160)}\n`)
  writeFileSync(path.join(repo, 'gone.txt'), 'gone soon\n')
  git(fixture, repo, 'add', '.')
  git(fixture, repo, 'commit', '-m', 'change app and gone')
  const changed = git(fixture, repo, 'rev-parse', 'HEAD')
  unlinkSync(path.join(repo, 'gone.txt'))
  git(fixture, repo, 'add', '-A')
  git(fixture, repo, 'commit', '-m', 'remove gone')
  git(fixture, repo, 'remote', 'add', 'origin', 'https://github.com/example/nested-repo.git')

  const workspaceId = await openFolder(orcaPage, folder)
  await showCommits(orcaPage)

  const remoteUrl = `https://github.com/example/nested-repo/commit/${changed}`
  await openCommitOnRemote(orcaPage, changed)
  await expect.poll(() => browserPagesFor(orcaPage, remoteUrl)).toEqual([workspaceId])

  const view = orcaPage.getByTestId('scm-commits-view')
  const row = view.locator(`[data-testid="scm-commit-row"][data-commit="${changed}"]`)
  await row.getByRole('button', { name: 'change app and gone', exact: false }).first().click()
  const openFile = orcaPage.getByRole('button', { name: 'Open file', exact: true })

  await view.getByTestId('git-history-commit-file').filter({ hasText: 'gone.txt' }).click()
  await expect(orcaPage.getByText('gone soon')).toBeVisible({ timeout: 30_000 })
  await expect(openFile).toBeDisabled()

  await view.getByTestId('git-history-commit-file').filter({ hasText: 'app.txt' }).click()
  await expect(orcaPage.getByText('changed line 160').first()).toBeVisible({ timeout: 30_000 })
  await expect(openFile).toBeEnabled()
  await openFile.click()
  // The working file opens as the folder's own file, the same tab Explorer would open.
  await expect
    .poll(() =>
      orcaPage.evaluate(() => {
        const state = window.__store!.getState()
        const file = state.openFiles.find((entry) => entry.id === state.activeFileId)
        return file ? `${file.mode}:${file.worktreeId}:${file.relativePath}` : null
      })
    )
    .toBe(`edit:${workspaceId}:nested-repo/app.txt`)
  // The edit tab lands on the lines the diff was showing, not on line 1.
  await expect
    .poll(
      () =>
        orcaPage.evaluate(() => {
          const probe = window.__monacoEditorE2E
          return probe?.filePath.endsWith('app.txt')
            ? (probe.snapshot().selection?.selectionStartLineNumber ?? 0)
            : 0
        }),
      { timeout: 30_000 }
    )
    .toBeGreaterThan(120)
})

test('a folder root repository commit opens on its remote', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: folder scan and the commit list load before the browser tab opens.
  test.setTimeout(120_000)
  const fixture = mkdtempSync(path.join(os.tmpdir(), 'orca-commit-open-root-'))
  registerPostElectronShutdownCleanup(async () => rmSync(fixture, { recursive: true, force: true }))
  const root = path.join(fixture, 'root-checkout')
  mkdirSync(root)
  git(fixture, root, 'init', '-b', 'main')
  writeFileSync(path.join(root, 'README.md'), 'root\n')
  git(fixture, root, 'add', 'README.md')
  git(fixture, root, 'commit', '-m', 'root commit')
  const commitId = git(fixture, root, 'rev-parse', 'HEAD')
  git(fixture, root, 'remote', 'add', 'origin', 'https://github.com/example/root-checkout.git')

  const workspaceId = await openFolder(orcaPage, root)
  await showCommits(orcaPage)
  await openCommitOnRemote(orcaPage, commitId)
  await expect
    .poll(() =>
      browserPagesFor(orcaPage, `https://github.com/example/root-checkout/commit/${commitId}`)
    )
    .toEqual([workspaceId])
})

test('a commit opens on the current branch upstream remote rather than origin', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: folder scan and the commit list load before the browser tab opens.
  test.setTimeout(120_000)
  const fixture = mkdtempSync(path.join(os.tmpdir(), 'orca-commit-open-upstream-'))
  registerPostElectronShutdownCleanup(async () => rmSync(fixture, { recursive: true, force: true }))
  const root = path.join(fixture, 'fork-checkout')
  mkdirSync(root)
  git(fixture, root, 'init', '-b', 'main')
  writeFileSync(path.join(root, 'README.md'), 'fork\n')
  git(fixture, root, 'add', 'README.md')
  git(fixture, root, 'commit', '-m', 'fork commit')
  const commitId = git(fixture, root, 'rev-parse', 'HEAD')
  git(fixture, root, 'remote', 'add', 'origin', 'https://gitlab.com/example/fork-checkout.git')
  git(fixture, root, 'remote', 'add', 'upstream', 'https://github.com/example/upstream.git')
  git(fixture, root, 'config', 'branch.main.remote', 'upstream')

  const workspaceId = await openFolder(orcaPage, root)
  await showCommits(orcaPage)
  await openCommitOnRemote(orcaPage, commitId)
  await expect
    .poll(() => browserPagesFor(orcaPage, `https://github.com/example/upstream/commit/${commitId}`))
    .toEqual([workspaceId])
})
