import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { showRepositoriesPane } from './source-control/scm-panes'

test('Commits draws merge lanes and continues them through the nested views rows', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: the fixture creates a second history page and opens a real isolated Electron workspace.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-commits-graph-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repo = path.join(root, 'graph-repo')
  mkdirSync(repo)
  const now = new Date().setUTCHours(12, 0, 0, 0)
  const git = (daysAgo: number, ...args: string[]): void => {
    const date = new Date(now - daysAgo * 86_400_000).toISOString()
    execFileSync(
      'git',
      ['-c', 'user.name=Orca Test', '-c', 'user.email=orca@test.local', ...args],
      {
        cwd: repo,
        env: {
          ...process.env,
          GIT_CEILING_DIRECTORIES: root,
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date
        }
      }
    )
  }
  git(30, 'init', '-b', 'main')
  git(30, 'commit', '--allow-empty', '-m', 'initial graph commit')
  git(15, 'switch', '-c', 'topic')
  writeFileSync(path.join(repo, 'topic.txt'), 'topic content\n')
  git(15, 'add', 'topic.txt')
  git(15, 'commit', '-m', 'topic graph commit')
  git(15, 'tag', 'v1-graph')
  git(2, 'switch', 'main')
  for (let index = 0; index < 49; index += 1) {
    git(2, 'commit', '--allow-empty', '-m', `main graph commit ${index}`)
  }
  git(0, 'merge', '--no-ff', 'topic', '-m', 'merge graph commit')

  await waitForSessionReady(orcaPage)
  await orcaPage.setViewportSize({ width: 1280, height: 800 })
  await orcaPage.clock.setFixedTime(now)
  await orcaPage.evaluate(async (folderPath) => {
    const store = window.__store!
    await store.getState().updateSettings({ floatingTerminalEnabled: false })
    const name = 'Nested Commits Graph'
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
    store.getState().setActiveWorktree(`folder:${folder!.folderWorkspace.id}`)
    store.getState().setRightSidebarTab('source-control')
    store.getState().setRightSidebarOpen(true)
  }, root)
  await showRepositoriesPane(orcaPage)
  await expect(
    orcaPage.locator('[data-testid="folder-repo-row"][data-relative-path="graph-repo"]')
  ).toBeVisible()
  const showView = async (view: string): Promise<void> => {
    const icon = orcaPage.locator(`[data-scm-view-icon="${view}"]`)
    if ((await icon.getAttribute('aria-pressed')) !== 'true') {
      await icon.click()
    }
  }
  await showView('commits')

  const view = orcaPage.getByTestId('scm-commits-view')
  const rows = view.getByTestId('scm-commit-row')
  const merge = rows.filter({ hasText: 'merge graph commit' })
  const graph = merge.getByTestId('scm-commit-graph')
  await expect(graph).toBeVisible()
  await expect(rows.filter({ hasText: 'initial graph commit' })).toHaveCount(0)
  expect(
    await graph.evaluate((column) =>
      Array.from(column.querySelectorAll('path')).some((lane) => lane.getBBox().width >= 8)
    )
  ).toBe(true)
  await expect(
    view
      .getByTestId('scm-commits-compare')
      .getByTestId('scm-commit-graph-continuation')
      .locator('line')
  ).toHaveCount(1)
  const dateGraph = view
    .getByTestId('scm-commit-date-marker')
    .first()
    .getByTestId('scm-commit-graph-continuation')
  await expect(dateGraph).toBeVisible()
  await expect(dateGraph.locator('line')).toHaveCount(2)

  const mergeButton = merge
    .getByRole('button', { name: 'merge graph commit', exact: false })
    .first()
  const mergeGraphBox = await graph.boundingBox()
  const chevron = mergeButton.locator(':scope > svg').first()
  const chevronBox = await chevron.boundingBox()
  expect(chevronBox!.x).toBeGreaterThanOrEqual(mergeGraphBox!.x + mergeGraphBox!.width)
  await mergeButton.click()
  const file = view.getByTestId('git-history-commit-file').filter({ hasText: 'topic.txt' })
  await expect(file).toBeVisible()
  const fileGraph = merge.locator('+ div').getByTestId('scm-commit-graph-continuation')
  await expect(fileGraph.locator('line')).toHaveCount(2)
  await expect(fileGraph.locator('circle')).toHaveCount(0)
  const fileGraphBox = (await fileGraph.boundingBox())!
  const fileBox = (await file.boundingBox())!
  expect(Math.abs(fileGraphBox.x - mergeGraphBox!.x)).toBeLessThanOrEqual(1)
  expect(fileGraphBox.y).toBeLessThanOrEqual(fileBox.y)
  expect(fileGraphBox.y + fileGraphBox.height).toBeGreaterThanOrEqual(fileBox.y + fileBox.height)
  await mergeButton.click()

  const more = view.getByTestId('scm-commits-load-more')
  const moreGraph = more.getByTestId('scm-commit-graph-continuation')
  await expect(moreGraph).toBeVisible()
  await expect(moreGraph.locator('line')).toHaveCount(2)
  await more.getByRole('button').click()
  await expect(
    rows.filter({ hasText: 'initial graph commit' }).getByTestId('scm-commit-graph')
  ).toBeVisible()
  await expect(more).toHaveCount(0)

  await showView('branches')
  await orcaPage.locator('[data-testid="folder-branch-row"][data-branch="topic"] > button').click()
  await expect(
    orcaPage.getByTestId('scm-commit-row').filter({ hasText: 'topic graph commit' })
  ).toBeVisible()
  await expect(orcaPage.getByTestId('scm-commit-graph')).toHaveCount(0)

  await showView('tags')
  await orcaPage.locator('[data-testid="scm-tag-row"][data-tag="v1-graph"] > button').click()
  await expect(
    orcaPage.getByTestId('scm-commit-row').filter({ hasText: 'topic graph commit' })
  ).toBeVisible()
  await expect(orcaPage.getByTestId('scm-commit-graph')).toHaveCount(0)
})
