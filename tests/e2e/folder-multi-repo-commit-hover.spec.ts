import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { showScmView } from './source-control/scm-panes'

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
  const initialId = git('rev-parse', 'HEAD')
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
  await showScmView(orcaPage, 'commits')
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
    await expect(hover.getByRole('status')).toHaveText('正在加载…')
    await expect(hover.getByText('Orca Test Author', { exact: true })).toBeVisible()
    await expect(hover.getByText('<orca@example.test>', { exact: true })).toBeVisible()
  } finally {
    await electronApp.evaluate(({ ipcMain }) => {
      ipcMain.emit('e2e:release-commit-compare')
    })
  }

  await expect(hover.getByText('Orca Test Author', { exact: true })).toBeVisible()
  await expect(hover.getByText('<orca@example.test>', { exact: true })).toBeVisible()
  const stats = hover.getByTestId('scm-commit-hover-stats')
  await expect(stats).toContainText('+1 ~1 -1')
  await expect(stats).toContainText('(已添加 1 个文件, 1 个文件已更改, 已删除 1 个文件)')
  await expect(stats).toContainText('3 处新增, 2 处删除')
  const refs = hover.getByTestId('scm-commit-hover-refs')
  for (const ref of ['main', 'another-branch', 'origin/main', 'v1-hover']) {
    await expect(refs.getByText(ref, { exact: true })).toBeVisible()
  }
  await expect(refs).not.toContainText('HEAD')
  const cardMetrics = await hover.evaluate((element) => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    return {
      padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft],
      fontSize: style.fontSize,
      maxWidth: style.maxWidth,
      width: rect.width,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight
    }
  })
  expect(cardMetrics.padding).toEqual(['10px', '10px', '10px', '10px'])
  expect(cardMetrics.fontSize).toBe('12px')
  expect(cardMetrics.maxWidth).toContain('500px')
  expect(cardMetrics.width).toBeLessThanOrEqual(500)
  expect(cardMetrics.left).toBeGreaterThanOrEqual(7)
  expect(cardMetrics.right).toBeLessThanOrEqual(cardMetrics.viewportWidth - 7)
  expect(cardMetrics.top).toBeGreaterThanOrEqual(7)
  expect(cardMetrics.bottom).toBeLessThanOrEqual(cardMetrics.viewportHeight - 7)
  const rowBox = (await row.boundingBox())!
  await expect
    .poll(async () => {
      const box = await hover.boundingBox()
      return box ? box.x + box.width : Number.POSITIVE_INFINITY
    })
    .toBeLessThanOrEqual(rowBox.x + 1)

  const readBadgeColors = () =>
    refs.getByText('main', { exact: true }).evaluate((label) => {
      const badge = label.parentElement
      if (!badge) {
        throw new Error('Missing ref badge')
      }
      const badgeStyle = getComputedStyle(badge)
      const probe = document.createElement('span')
      probe.className = 'bg-git-ref-badge text-git-ref-badge-foreground'
      const host = badge.parentElement
      if (!host) {
        throw new Error('Missing ref badge parent')
      }
      host.append(probe)
      const probeStyle = getComputedStyle(probe)
      const tokenBackground = probeStyle.backgroundColor
      const tokenColor = probeStyle.color
      probe.remove()
      return {
        background: badgeStyle.backgroundColor,
        color: badgeStyle.color,
        tokenBackground,
        tokenColor
      }
    })
  const previousTheme = await orcaPage.evaluate(
    () => window.__store!.getState().settings?.theme ?? 'system'
  )
  await orcaPage.evaluate(async () => {
    await window.__store!.getState().updateSettings({ theme: 'light' })
  })
  await orcaPage.waitForFunction(() => !document.documentElement.classList.contains('dark'))
  const lightBadge = await readBadgeColors()
  expect(lightBadge.background).not.toBe('rgba(0, 0, 0, 0)')
  expect(lightBadge.background).toBe(lightBadge.tokenBackground)
  expect(lightBadge.color).toBe(lightBadge.tokenColor)
  await orcaPage.evaluate(async () => {
    await window.__store!.getState().updateSettings({ theme: 'dark' })
  })
  await orcaPage.waitForFunction(() => document.documentElement.classList.contains('dark'))
  const darkBadge = await readBadgeColors()
  expect(darkBadge.background).not.toBe('rgba(0, 0, 0, 0)')
  expect(darkBadge.background).toBe(darkBadge.tokenBackground)
  expect(darkBadge.color).toBe(darkBadge.tokenColor)
  await orcaPage.evaluate(async (theme) => {
    await window.__store!.getState().updateSettings({ theme })
  }, previousTheme)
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

  // Keyboard: Mod+I on the focused row enters the card; Tab and Shift+Tab wrap inside it.
  const rowButton = row.locator('button').first()
  await expect(rowButton).toHaveAttribute('aria-keyshortcuts', /^(Control|Meta)\+I$/)
  await rowButton.focus()
  await orcaPage.keyboard.press('ControlOrMeta+i')
  const card = orcaPage.getByRole('dialog', { name: SUBJECT })
  await expect(card).toBeFocused()
  const cardSha = card.getByRole('button', { name: commitId.slice(0, 7) })
  const imageLink = card.getByRole('link', { name: 'https://example.test/spot.png' })
  await expect(cardSha).toBeVisible()
  await orcaPage.keyboard.press('Tab')
  await expect(cardSha).toBeFocused()
  await orcaPage.keyboard.press('Tab')
  await expect(imageLink).toBeFocused()
  await orcaPage.keyboard.press('Tab')
  await expect(cardSha).toBeFocused()
  await orcaPage.keyboard.press('Shift+Tab')
  await expect(imageLink).toBeFocused()
  await orcaPage.keyboard.press('Escape')
  await expect(hover).toBeHidden()
  await expect(rowButton).toBeFocused()
  // ast-grep-ignore: test-no-real-time-wait -- the row keeps focus; outlast its focus-open delay (500ms, 1500ms on mac).
  await orcaPage.waitForTimeout(2_000)
  await expect(hover).toBeHidden()

  // The card holding keyboard focus keeps Escape while a later hovered card sits on top.
  const otherRow = commits.filter({ hasText: 'Initial tracked files' })
  const ownCard = hover.filter({ hasText: SUBJECT })
  const otherCard = hover.filter({ hasText: 'Initial tracked files' })
  await orcaPage.keyboard.press('ControlOrMeta+i')
  await expect(card).toBeFocused()
  await otherRow.hover()
  await expect(otherCard).toBeVisible()
  await orcaPage.keyboard.press('Escape')
  await expect(ownCard).toBeHidden()
  await expect(rowButton).toBeFocused()
  await orcaPage.mouse.move(0, 0)
  await expect(otherCard).toBeHidden()

  // From an inline action, Esc returns to the row's main button once that action has unmounted.
  await row.hover()
  const openRemote = row.getByTestId('scm-commit-open-remote')
  await openRemote.focus()
  await orcaPage.keyboard.press('ControlOrMeta+i')
  await expect(card).toBeFocused()
  await orcaPage.mouse.move(0, 0)
  await expect(openRemote).toHaveCount(0)
  await orcaPage.keyboard.press('Escape')
  await expect(ownCard).toBeHidden()
  await expect(rowButton).toBeFocused()

  // Enter on the card's SHA opens that commit in Git Graph.
  await otherRow.locator('button').first().focus()
  await orcaPage.keyboard.press('ControlOrMeta+i')
  const otherDialog = orcaPage.getByRole('dialog', { name: 'Initial tracked files' })
  await expect(otherDialog).toBeFocused()
  const otherSha = otherDialog.getByRole('button', { name: initialId.slice(0, 7) })
  await expect(otherSha).toBeEnabled()
  await orcaPage.keyboard.press('Tab')
  await expect(otherSha).toBeFocused()
  await orcaPage.keyboard.press('Enter')
  await expect(otherDialog).toBeHidden()
  await expect(graph.getByRole('heading', { name: 'Initial tracked files' })).toBeVisible()
  await expect(graph.getByText(initialId, { exact: true })).toBeVisible()
})

test.afterEach(async ({ orcaPage }) => {
  await orcaPage.evaluate(async () => {
    await window.__store?.getState().updateSettings({ uiLanguage: 'en' })
  })
})
