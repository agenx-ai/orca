import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'

const SUBJECT = 'Adjust tracked files'

test('folder commit hover loads stats and refs together and opens the selected commit in Git Graph', async ({
  electronApp,
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: creating a folder workspace and loading two Git views requires multiple Electron round-trips.
  test.setTimeout(90_000)
  const folderPath = mkdtempSync(path.join(os.tmpdir(), 'orca-commit-hover-'))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(folderPath, { recursive: true, force: true })
  )
  const repoPath = path.join(folderPath, 'hover-repo')
  mkdirSync(repoPath)
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repoPath, encoding: 'utf8' }).trim()
  git('init', '-b', 'main')
  git('config', 'user.name', 'Orca Test Author')
  git('config', 'user.email', 'orca@example.test')
  writeFileSync(path.join(repoPath, 'edit.txt'), 'old\n')
  writeFileSync(path.join(repoPath, 'remove.txt'), 'remove\n')
  git('add', '.')
  git('commit', '--author=Other Author <other@example.test>', '-m', 'Initial tracked files')
  writeFileSync(path.join(repoPath, 'edit.txt'), 'new\n')
  writeFileSync(path.join(repoPath, 'add.txt'), 'added one\nadded two\n')
  unlinkSync(path.join(repoPath, 'remove.txt'))
  git('add', '-A')
  git(
    'commit',
    '-m',
    SUBJECT,
    '-m',
    'First :sparkles:\nSecond **bold** with `<literal>`\n\n- List item\n\n<keep>HTML</keep>\n\n![spot](https://example.test/spot.png)'
  )
  const commitId = git('rev-parse', 'HEAD')
  git('branch', 'another-branch')
  git('tag', 'v1-hover')
  git('remote', 'add', 'origin', 'https://github.com/example/hover.git')
  git('update-ref', 'refs/remotes/origin/main', commitId)
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')

  await waitForSessionReady(orcaPage)
  await orcaPage.evaluate(async (folderPath) => {
    const store = window.__store!
    await store.getState().updateSettings({ floatingTerminalEnabled: false, uiLanguage: 'zh' })
    const name = 'Commit hover workspace'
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
    const state = store.getState()
    state.setActiveWorktree(`folder:${folder.folderWorkspace.id}`)
    state.setRightSidebarTab('source-control')
    state.setRightSidebarOpen(true)
  }, folderPath)
  const commitsIcon = orcaPage.locator('[data-scm-view-icon="commits"]')
  if ((await commitsIcon.getAttribute('aria-pressed')) !== 'true') {
    await commitsIcon.click()
  }
  const commits = orcaPage.getByTestId('scm-commit-row')
  const row = commits.filter({ hasText: SUBJECT })
  await expect(row).toContainText('你,')
  await expect(commits.filter({ hasText: 'Initial tracked files' })).toContainText('Other Author')

  // Hold the real compare request until the loading line is visible; no timing dependency on Git.
  await electronApp.evaluate(({ ipcMain }, commitId) => {
    type Handler = (
      event: unknown,
      args: { method: string; params?: { commitId?: string } }
    ) => unknown
    const channel = 'runtime:call'
    if (!('_invokeHandlers' in ipcMain) || !(ipcMain._invokeHandlers instanceof Map)) {
      throw new Error('Missing runtime IPC handler map')
    }
    const handlers: Map<string, Handler> = ipcMain._invokeHandlers
    const original = handlers.get(channel)
    if (!original) {
      throw new Error('Missing runtime IPC handler')
    }
    const pending = new Promise<void>((resolve) =>
      ipcMain.once('e2e:release-commit-compare', () => resolve())
    )
    handlers.set(channel, async (event, args) => {
      if (args.method === 'git.commitCompare' && args.params?.commitId === commitId) {
        await pending
      }
      return original(event, args)
    })
  }, commitId)

  const hover = orcaPage.getByTestId('scm-commit-hover')
  try {
    await row.hover()
    await expect(hover).toHaveText('正在加载…')
  } finally {
    await electronApp.evaluate(({ ipcMain }) => {
      ipcMain.emit('e2e:release-commit-compare')
    })
  }

  await expect(hover.getByText('你', { exact: true })).toBeVisible()
  const stats = hover.getByTestId('scm-commit-hover-stats')
  await expect(stats).toContainText('+1 ~1 -1')
  await expect(stats).toContainText('(已添加 1 个文件, 1 个文件已更改, 已删除 1 个文件)')
  await expect(stats).toContainText('3 处新增, 2 处删除')
  const refs = hover.getByTestId('scm-commit-hover-refs')
  for (const ref of ['main', 'another-branch', 'origin/main', 'v1-hover']) {
    await expect(refs.getByText(ref, { exact: true })).toBeVisible()
  }
  await expect(refs).not.toContainText('HEAD')
  await expect(hover).toContainText('First ✨')
  await expect(hover.getByText('bold', { exact: true })).toBeVisible()
  await expect(hover.getByText('<literal>', { exact: true })).toBeVisible()
  await expect(hover.getByText('<keep>HTML</keep>', { exact: true })).toBeVisible()
  await expect(hover).toContainText('![spot]')
  await expect(hover.getByRole('img', { name: 'spot' })).toHaveCount(0)

  const sha = hover.getByRole('button', { name: commitId.slice(0, 7) })
  await sha.hover()
  await expect(sha).toBeEnabled()
  await sha.click()
  const graph = orcaPage.getByTestId('git-graph-tab')
  await expect(graph.getByRole('heading', { name: SUBJECT })).toBeVisible()
  await expect(graph.getByText(commitId, { exact: true })).toBeVisible()
})
