import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { revealViewsHeader, showRepositoriesPane, showScmView } from './source-control/scm-panes'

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
  git(0, 'switch', '-c', 'next')
  git(0, 'commit', '--allow-empty', '-m', 'incoming graph commit')
  git(0, 'switch', 'main')
  git(0, 'init', '--bare', '.git/graph-origin.git')
  git(0, 'remote', 'add', 'origin', '.git/graph-origin.git')
  git(0, 'push', 'origin', 'main', 'next', 'HEAD^1:refs/heads/topic')
  git(0, 'branch', '--set-upstream-to=origin/next', 'main')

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
  const showView = (view: string): Promise<void> => showScmView(orcaPage, view)
  await showView('commits')
  // The view-specific header buttons keep a fixed slot, so the icon strip stays put across views.
  const strip = orcaPage.getByTestId('scm-views-icon-strip')
  const stripX = async (): Promise<number> => {
    await revealViewsHeader(orcaPage)
    return (await strip.boundingBox())!.x
  }
  const commitsStripX = await stripX()

  // Keyboard alone: the folded actions stay focusable, and focus follows a switch and a closed menu.
  const viewsHeader = orcaPage.locator('[data-scm-pane-id="views"] [data-scm-pane-header]')
  const viewsActions = viewsHeader.locator('[data-scm-pane-actions]')
  await orcaPage.mouse.move(0, 0)
  // Switching views left focus on the icon, which keeps the actions revealed.
  await orcaPage.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
  })
  const canHover = await orcaPage.evaluate(() => window.matchMedia('(hover: hover)').matches)
  const refreshButton = viewsHeader.getByTestId('scm-views-refresh')
  const moreButton = viewsHeader.locator('button[aria-label="More actions"]')
  if (canHover) {
    await expect.poll(async () => (await viewsActions.boundingBox())?.width).toBe(0)
    await expect(viewsActions).toHaveCSS('opacity', '0')
    await expect(refreshButton).toHaveCSS('opacity', '1')
    await expect(moreButton).toHaveCSS('opacity', '1')
    await viewsHeader.hover()
    await expect.poll(async () => (await viewsActions.boundingBox())?.width ?? 0).toBeGreaterThan(0)
    await expect(viewsActions).toHaveCSS('opacity', '1')
    await expect(refreshButton).toHaveCSS('opacity', '1')
    await orcaPage.mouse.move(0, 0)
    await orcaPage.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur()
      }
    })
    await expect.poll(async () => (await viewsActions.boundingBox())?.width).toBe(0)
    await expect(viewsActions).toHaveCSS('opacity', '0')
  } else {
    await expect.poll(async () => (await viewsActions.boundingBox())?.width ?? 0).toBeGreaterThan(0)
    await expect(viewsActions).toHaveCSS('opacity', '1')
  }
  await viewsHeader.locator(':scope > button').focus()
  if (canHover) {
    await expect(viewsActions).toHaveCSS('opacity', '1')
    await expect(refreshButton).toHaveCSS('opacity', '1')
    await expect(moreButton).toHaveCSS('opacity', '1')
  }
  await orcaPage.keyboard.press('Tab')
  await orcaPage.keyboard.press('Tab')
  const worktreesIcon = strip.locator('[data-scm-view-icon="worktrees"]')
  await expect(worktreesIcon).toBeFocused()
  await orcaPage.keyboard.press('Enter')
  await expect(strip).toHaveAttribute('data-current-view', 'worktrees')
  await expect(worktreesIcon).toHaveAttribute('aria-pressed', 'true')
  await expect(worktreesIcon).toBeFocused()
  const selectedBackground = await worktreesIcon.evaluate(
    (element) => getComputedStyle(element).backgroundColor
  )
  const branchesIcon = strip.locator('[data-scm-view-icon="branches"]')
  expect(selectedBackground).not.toBe('rgba(0, 0, 0, 0)')
  expect(await branchesIcon.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
    'rgba(0, 0, 0, 0)'
  )
  if (canHover) {
    await worktreesIcon.hover()
    await expect
      .poll(() => worktreesIcon.evaluate((element) => getComputedStyle(element).backgroundColor))
      .toBe(selectedBackground)
    await branchesIcon.hover()
    await expect
      .poll(() => branchesIcon.evaluate((element) => getComputedStyle(element).backgroundColor))
      .toBe(selectedBackground)
  }
  await moreButton.focus()
  await orcaPage.keyboard.press('Enter')
  await expect(orcaPage.getByRole('menu')).toBeVisible()
  await expect(viewsActions).toHaveCSS('opacity', '1')
  await expect(refreshButton).toHaveCSS('opacity', '1')
  await expect(moreButton).toHaveCSS('opacity', '1')
  await orcaPage.keyboard.press('Escape')
  await expect(orcaPage.getByRole('menu')).toHaveCount(0)
  await expect(moreButton).toBeFocused()
  await expect.poll(async () => (await viewsActions.boundingBox())?.width ?? 0).toBeGreaterThan(0)
  await expect(viewsActions).toHaveCSS('opacity', '1')
  await showView('commits')

  const view = orcaPage.getByTestId('scm-commits-view')
  const rows = view.getByTestId('scm-commit-row')
  const merge = rows.filter({ hasText: 'merge graph commit' })
  const graph = merge.getByTestId('scm-commit-graph')
  await expect(graph).toBeVisible()
  await test.step('Commits hides a same-commit tracking badge but keeps a divergent one', async () => {
    await expect(merge.getByText('main', { exact: true })).toBeVisible()
    await expect(merge.getByText('origin/main', { exact: true })).toHaveCount(0)
    await expect(
      rows.filter({ hasText: 'main graph commit 48' }).getByText('origin/topic', { exact: true })
    ).toBeVisible()
  })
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

  await test.step('Incoming hides the same-commit tracking badge', async () => {
    const incoming = view
      .getByTestId('scm-commits-incoming')
      .getByRole('button', { name: /Incoming/ })
    await incoming.click()
    const row = view
      .getByTestId('folder-branch-commits')
      .getByTestId('scm-commit-row')
      .filter({ hasText: 'incoming graph commit' })
    await expect(row.getByText('next', { exact: true })).toBeVisible()
    await expect.soft(row.getByText('origin/next', { exact: true })).toHaveCount(0)
    await incoming.click()
  })

  await showView('branches')
  expect(await stripX()).toBe(commitsStripX)
  await orcaPage.locator('[data-testid="folder-branch-row"][data-branch="topic"] > button').click()
  // The current branch starts expanded too, so the topic commit is looked up under topic.
  await expect(
    orcaPage
      .locator('[data-testid="folder-branch-history"][data-branch="topic"]')
      .getByTestId('scm-commit-row')
      .filter({ hasText: 'topic graph commit' })
  ).toBeVisible()
  await expect(orcaPage.getByTestId('scm-commit-graph')).toHaveCount(0)
  await test.step('Branches hides the same-commit tracking badge in a nested list', async () => {
    await orcaPage.locator('[data-testid="folder-branch-row"][data-branch="next"] > button').click()
    const row = orcaPage
      .locator('[data-testid="folder-branch-history"][data-branch="next"]')
      .getByTestId('scm-commit-row')
      .filter({ hasText: 'incoming graph commit' })
    await expect(row.getByText('next', { exact: true })).toBeVisible()
    await expect.soft(row.getByText('origin/next', { exact: true })).toHaveCount(0)
  })

  await showView('tags')
  expect(await stripX()).toBe(commitsStripX)
  await orcaPage.locator('[data-testid="scm-tag-row"][data-tag="v1-graph"] > button').click()
  await expect(
    orcaPage.getByTestId('scm-commit-row').filter({ hasText: 'topic graph commit' })
  ).toBeVisible()
  await expect(orcaPage.getByTestId('scm-commit-graph')).toHaveCount(0)

  await showView('stashes')
  await expect(orcaPage.getByTestId('scm-stashes-more')).toBeAttached()
  expect(await stripX()).toBe(commitsStripX)

  // At the narrowest sidebar the chevron and the longest titles stay whole: the icons that do not
  // fit move into "…", as many for every view.
  await orcaPage.evaluate(() => window.__store!.getState().setRightSidebarWidth(220))
  const header = orcaPage.locator('[data-scm-pane-id="views"] [data-scm-pane-header]')
  const title = header.locator('[data-scm-pane-title]')
  const icons = strip.locator('[data-scm-view-icon]')
  const shownIcons: number[] = []
  const narrowStripX: number[] = []
  for (const [id, name] of [
    ['commits', 'Commits'],
    ['contributors', 'Contributors'],
    ['fileHistory', 'File History']
  ] as const) {
    await showView(id)
    await revealViewsHeader(orcaPage)
    await expect(title).toHaveText(name)
    const headerBox = (await header.boundingBox())!
    expect(headerBox.width).toBeLessThanOrEqual(220)
    const chevron = (await header.locator('svg').first().boundingBox())!
    expect(chevron.x).toBeGreaterThanOrEqual(headerBox.x)
    expect(await title.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    const more = (await header.getByRole('button', { name: 'More actions' }).boundingBox())!
    expect(more.x + more.width).toBeLessThanOrEqual(headerBox.x + headerBox.width)
    const titleBox = (await title.boundingBox())!
    expect(titleBox.x + titleBox.width).toBeLessThanOrEqual((await strip.boundingBox())!.x)
    const iconCount = await icons.count()
    shownIcons.push(iconCount)
    narrowStripX.push((await strip.boundingBox())!.x)
    // Every view without an icon is in "…".
    await header.getByRole('button', { name: 'More actions' }).click()
    await expect(orcaPage.locator('[data-scm-view-menu-item]')).toHaveCount(8 - iconCount)
    await orcaPage.keyboard.press('Escape')
    await expect(orcaPage.getByRole('menu')).toHaveCount(0)
  }
  expect(new Set(shownIcons).size).toBe(1)
  expect(new Set(narrowStripX).size).toBe(1)
  expect(shownIcons[0]).toBeLessThan(8)
})
