import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { showRepositoriesPane } from './source-control/scm-panes'

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-c', 'user.name=Orca Test', '-c', 'user.email=orca@test.local', ...args],
    { cwd, encoding: 'utf8' }
  ).trim()
}

function gitFails(cwd: string, ...args: string[]): boolean {
  try {
    git(cwd, ...args)
    return false
  } catch {
    return true
  }
}

function createRepo(parentPath: string, relativePath: string): string {
  const repoPath = path.join(parentPath, relativePath)
  mkdirSync(repoPath, { recursive: true })
  git(repoPath, 'init', '-b', 'main')
  git(repoPath, 'config', 'user.name', 'Orca Test')
  git(repoPath, 'config', 'user.email', 'orca@test.local')
  // Git for Windows defaults core.autocrlf=true, which would change the LF content asserted below.
  git(repoPath, 'config', 'core.autocrlf', 'false')
  writeFileSync(path.join(repoPath, 'README.md'), `${relativePath}\n`)
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', 'initial')
  return repoPath
}

function commitFile(repoPath: string, file: string, content: string, message: string): string {
  const filePath = path.join(repoPath, file)
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, content)
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', message)
  return git(repoPath, 'rev-parse', 'HEAD')
}

async function createFolderWorkspace(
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
      return `folder:${folder.folderWorkspace.id}`
    },
    { parentPath, name }
  )
}

async function activateFolderWorkspace(orcaPage: Page, key: string): Promise<void> {
  await orcaPage.evaluate((folderKey) => {
    const store = window.__store
    if (!store) {
      throw new Error('window.__store is not available')
    }
    const state = store.getState()
    state.setActiveWorktree(folderKey)
    state.setRightSidebarTab('source-control')
    state.setRightSidebarOpen(true)
  }, key)
}

async function openFolderWorkspace(
  orcaPage: Page,
  parentPath: string,
  name: string
): Promise<string> {
  const key = await createFolderWorkspace(orcaPage, parentPath, name)
  await activateFolderWorkspace(orcaPage, key)
  return key
}

function repoRow(orcaPage: Page, relativePath: string) {
  return orcaPage.locator(`[data-testid="folder-repo-row"][data-relative-path="${relativePath}"]`)
}

test('folder nested repos keep simultaneous cherry-pick and revert pauses on disk and finish them per repo', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations, conflict resolution and Electron UI round-trips need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-sequencer-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const cherryPath = createRepo(root, 'a-cherry')
  commitFile(cherryPath, 'shared.txt', 'base\n', 'shared base')
  git(cherryPath, 'checkout', '-q', '-b', 'topic')
  commitFile(cherryPath, 'shared.txt', 'topic\n', 'topic change')
  git(cherryPath, 'checkout', '-q', 'main')
  commitFile(cherryPath, 'shared.txt', 'main\n', 'main change')
  expect(gitFails(cherryPath, 'cherry-pick', 'topic')).toBe(true)

  const revertPath = createRepo(root, 'b-revert')
  commitFile(revertPath, 'shared.txt', 'base\n', 'shared base')
  const revertTarget = commitFile(revertPath, 'shared.txt', 'first\n', 'first change')
  commitFile(revertPath, 'shared.txt', 'second\n', 'second change')
  expect(gitFails(revertPath, 'revert', '--no-edit', revertTarget)).toBe(true)

  expect(existsSync(path.join(cherryPath, '.git', 'CHERRY_PICK_HEAD'))).toBe(true)
  expect(existsSync(path.join(revertPath, '.git', 'REVERT_HEAD'))).toBe(true)

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Nested Sequencer')
  await showRepositoriesPane(orcaPage)
  await expect(repoRow(orcaPage, 'a-cherry')).toBeVisible({ timeout: 60_000 })
  await expect(repoRow(orcaPage, 'b-revert')).toBeVisible()

  const changes = orcaPage.locator('[data-scm-pane-id="changes"]')
  const operationRow = changes.getByTestId('source-control-operation-row')
  await repoRow(orcaPage, 'a-cherry').getByText('a-cherry', { exact: true }).click()
  await expect(operationRow.getByRole('status')).toHaveText('Cherry-picking main', {
    timeout: 30_000
  })
  // Unresolved conflicts leave no Continue action; resolving the file enables it.
  await expect(operationRow.getByRole('button', { name: 'Continue', exact: true })).toHaveCount(0)
  writeFileSync(path.join(cherryPath, 'shared.txt'), 'resolved\n')
  await changes.getByText('shared.txt', { exact: true }).hover()
  await changes.getByRole('button', { name: 'Mark as resolved' }).click()
  const continueButton = operationRow.getByRole('button', { name: 'Continue', exact: true })
  await expect(continueButton).toBeEnabled({ timeout: 30_000 })
  await continueButton.click()
  await expect(operationRow).toHaveCount(0, { timeout: 30_000 })
  expect(existsSync(path.join(cherryPath, '.git', 'CHERRY_PICK_HEAD'))).toBe(false)
  expect(git(cherryPath, 'log', '-1', '--format=%s')).toBe('topic change')
  expect(git(cherryPath, 'status', '--porcelain')).toBe('')
  expect(readFileSync(path.join(cherryPath, 'shared.txt'), 'utf8')).toBe('resolved\n')

  // The other nested repository keeps its paused revert on disk while the cherry-pick ran.
  expect(existsSync(path.join(revertPath, '.git', 'REVERT_HEAD'))).toBe(true)
  await repoRow(orcaPage, 'b-revert').getByText('b-revert', { exact: true }).click()
  await expect(operationRow.getByRole('status')).toHaveText('Reverting main', { timeout: 30_000 })
  await operationRow.getByRole('button', { name: 'More actions' }).click()
  await orcaPage.getByRole('menuitem', { name: 'Abort Revert' }).click()
  // Why: a second press within 500ms counts as the same gesture (a double-click), not a confirmation.
  // ast-grep-ignore: test-no-real-time-wait -- the in-place abort confirm ignores a second select within 500ms.
  await orcaPage.waitForTimeout(600)
  await orcaPage.getByRole('menuitem', { name: 'Select again to abort' }).click()
  await expect(operationRow).toHaveCount(0, { timeout: 30_000 })
  expect(existsSync(path.join(revertPath, '.git', 'REVERT_HEAD'))).toBe(false)
  expect(git(revertPath, 'status', '--porcelain')).toBe('')
  expect(git(revertPath, 'log', '-1', '--format=%s')).toBe('second change')
  expect(readFileSync(path.join(revertPath, 'shared.txt'), 'utf8')).toBe('second\n')
})

test('folder Changes Scope submenu scrolls long history and keeps arrow keys in the filter during IME composition', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: Electron startup, history load and real wheel/IME DOM interactions need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-scope-menu-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'history-repo')
  for (let index = 1; index <= 32; index += 1) {
    git(repoPath, 'commit', '--allow-empty', '-m', `commit ${String(index).padStart(2, '0')}`)
  }
  await orcaPage.setViewportSize({ width: 900, height: 620 })
  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Scope Menu')
  await expect(orcaPage.locator('[data-scm-changes-repo]').first()).toBeAttached({
    timeout: 60_000
  })

  const changes = orcaPage.locator('[data-scm-pane-id="changes"]')
  await changes.hover()
  await changes
    .locator('[data-scm-pane-header]')
    .getByRole('button', { name: 'More actions' })
    .click()
  const scopeTrigger = orcaPage.getByTestId('scm-changes-scope-trigger')
  await expect(scopeTrigger).toBeVisible({ timeout: 30_000 })
  await scopeTrigger.hover()
  await scopeTrigger.press('ArrowRight')
  const submenu = orcaPage.locator('[data-slot="dropdown-menu-sub-content"]')
  await expect(submenu).toBeVisible({ timeout: 30_000 })
  const filter = submenu.getByRole('textbox', { name: 'Filter commits' })
  await expect(filter).toBeVisible({ timeout: 30_000 })

  await filter.focus()
  await expect(filter).toBeFocused()
  await filter.evaluate((element) => {
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
    const imeKey = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true
    })
    Object.defineProperty(imeKey, 'isComposing', { value: true })
    element.dispatchEvent(imeKey)
  })
  await expect(filter).toBeFocused()
  await expect(submenu.getByRole('menuitemradio', { name: /commit 32/ })).not.toBeFocused()
  await filter.evaluate((element) => {
    element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }))
  })
  await filter.press('ArrowDown')
  await expect(submenu.getByRole('menuitemradio', { name: /commit 32/ })).toBeFocused()
  await orcaPage.keyboard.press('ArrowUp')
  await expect(filter).toBeFocused()

  const scrollMetrics = await submenu.evaluate((element) => ({
    overflowY: getComputedStyle(element).overflowY,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight
  }))
  expect(scrollMetrics.overflowY).toBe('auto')
  expect(scrollMetrics.scrollHeight).toBeGreaterThan(scrollMetrics.clientHeight)

  await submenu.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await expect.poll(() => submenu.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  const oldestCommit = submenu.getByRole('menuitemradio', { name: /commit 01/ })
  await expect(oldestCommit).toBeAttached()
  const submenuBox = await submenu.boundingBox()
  const oldestBox = await oldestCommit.boundingBox()
  if (!submenuBox || !oldestBox) {
    throw new Error('Expected the scrolled Scope submenu and its oldest commit to be visible')
  }
  expect(oldestBox.y).toBeGreaterThanOrEqual(submenuBox.y - 1)
  expect(oldestBox.y + oldestBox.height).toBeLessThanOrEqual(submenuBox.y + submenuBox.height + 1)
})

test('folder Changes Add to .gitignore writes the nested repository rule and refreshes the untracked file', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: Electron startup plus a real Git status refresh round trip need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-gitignore-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, path.join('nested', 'repo'))
  mkdirSync(path.join(repoPath, 'notes'), { recursive: true })
  writeFileSync(path.join(repoPath, 'notes', 'secret.txt'), 'secret\n')
  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Gitignore')
  await expect(orcaPage.locator('[data-scm-changes-repo]').first()).toBeAttached({
    timeout: 60_000
  })

  const secret = orcaPage.locator(
    '[data-testid="source-control-entry"][data-source-control-path="notes/secret.txt"]'
  )
  await expect(secret).toBeVisible({ timeout: 30_000 })
  await secret.click({ button: 'right' })
  await orcaPage.getByRole('menuitem', { name: 'Add to .gitignore', exact: true }).click()
  await expect(secret).toHaveCount(0, { timeout: 30_000 })
  await expect(
    orcaPage.locator('[data-testid="source-control-entry"][data-source-control-path=".gitignore"]')
  ).toBeVisible({ timeout: 30_000 })
  expect(readFileSync(path.join(repoPath, '.gitignore'), 'utf8')).toBe('notes/secret.txt\n')
  expect(existsSync(path.join(root, '.gitignore'))).toBe(false)
  expect(git(repoPath, 'status', '--porcelain', '--', 'notes/secret.txt')).toBe('')
})

test('folder Changes keyboard focus on a just-scrolled row keeps it below the sticky filter and closing returns focus to search', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: Electron startup plus real layout, focus scrolling and sticky header measurement need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-sticky-filter-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'filter-repo')
  for (let index = 0; index < 45; index += 1) {
    writeFileSync(
      path.join(repoPath, `settings-${String(index).padStart(2, '0')}.ts`),
      'export const value = 1\n'
    )
  }
  await orcaPage.setViewportSize({ width: 1000, height: 720 })
  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Sticky Filter')
  await expect(orcaPage.locator('[data-scm-changes-repo]').first()).toBeAttached({
    timeout: 60_000
  })
  const firstEntry = orcaPage.locator('[data-testid="source-control-entry"]').first()
  await expect(firstEntry).toBeVisible({ timeout: 30_000 })

  const search = orcaPage.getByTestId('source-control-filter-toggle')
  await search.click()
  const input = orcaPage.getByTestId('source-control-filter-input')
  await input.fill('settings-')
  const header = orcaPage.locator('[data-file-list-header]')
  await expect(header).toBeVisible()
  const pane = orcaPage.getByTestId('scm-changes-pane')
  const panelMetrics = await pane.evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight
  }))
  expect(panelMetrics.scrollHeight - panelMetrics.clientHeight).toBeGreaterThan(40)
  const headerRestY = (await header.boundingBox())?.y
  if (headerRestY === undefined) {
    throw new Error('Expected the sticky filter header to have a box')
  }

  const targetPath = await orcaPage.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('[data-testid="source-control-entry"]'))
    const index = Math.min(rows.length - 1, 35)
    return rows[index]?.getAttribute('data-source-control-path') ?? null
  })
  if (!targetPath) {
    throw new Error('Expected filtered file rows')
  }
  let reachedTarget = false
  for (let step = 0; step < 250; step += 1) {
    await orcaPage.keyboard.press('Tab')
    const activePath = await orcaPage.evaluate(() => {
      const active = document.activeElement
      return active instanceof Element
        ? (active
            .closest('[data-testid="source-control-entry"]')
            ?.getAttribute('data-source-control-path') ?? null)
        : null
    })
    if (activePath === targetPath) {
      reachedTarget = true
      break
    }
  }
  expect(reachedTarget).toBe(true)
  await expect.poll(() => pane.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await expect.poll(async () => (await header.boundingBox())?.y).toBe(headerRestY)

  let justScrolled = false
  let rowTop = 0
  let rowBottom = 0
  let headerBottom = 0
  for (let step = 0; step < 250; step += 1) {
    const beforeScrollTop = await pane.evaluate((element) => element.scrollTop)
    await orcaPage.keyboard.press('Shift+Tab')
    const state = await orcaPage.evaluate(() => {
      const active = document.activeElement
      const row =
        active instanceof Element ? active.closest('[data-testid="source-control-entry"]') : null
      const headerElement = document.querySelector('[data-file-list-header]')
      const paneElement = document.querySelector('[data-testid="scm-changes-pane"]')
      if (!row || !headerElement || !paneElement) {
        return { rowPath: null, rowTop: 0, rowBottom: 0, headerBottom: 0, scrollTop: 0 }
      }
      const rowBox = row.getBoundingClientRect()
      return {
        rowPath: row.getAttribute('data-source-control-path'),
        rowTop: rowBox.top,
        rowBottom: rowBox.bottom,
        headerBottom: headerElement.getBoundingClientRect().bottom,
        scrollTop: paneElement.scrollTop
      }
    })
    if (state.rowPath !== null && state.scrollTop < beforeScrollTop - 1) {
      justScrolled = true
      rowTop = state.rowTop
      rowBottom = state.rowBottom
      headerBottom = state.headerBottom
      break
    }
  }
  expect(justScrolled).toBe(true)
  // The sticky border may overlap one CSS pixel of the row's top padding; the row stays visible.
  expect(rowTop).toBeGreaterThanOrEqual(headerBottom - 1)
  expect(rowBottom).toBeGreaterThan(headerBottom + 10)

  await header.getByRole('button', { name: 'Clear and close filter' }).click()
  await expect(header).toHaveCount(0)
  await expect(search).toBeFocused()
})

test('folder editing a two-level submodule file refreshes every parent Changes while an independent nested repo leaves its parent alone', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: two-level submodule setup, selected status reads and paused-clock watch refreshes need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-submodule-chain-'))
  const sources = mkdtempSync(path.join(os.tmpdir(), 'orca-submodule-chain-src-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  registerPostElectronShutdownCleanup(async () => rmSync(sources, { recursive: true, force: true }))

  const grandSource = createRepo(sources, 'grand-source')
  commitFile(grandSource, 'deep.txt', 'base\n', 'deep base')
  const childSource = createRepo(sources, 'child-source')
  git(
    childSource,
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    grandSource,
    'libs/grand'
  )
  git(childSource, 'commit', '-m', 'add grand submodule')
  const parentPath = createRepo(root, 'chain-parent')
  git(parentPath, '-c', 'protocol.file.allow=always', 'submodule', 'add', childSource, 'libs/child')
  git(parentPath, 'commit', '-m', 'add child submodule')
  git(
    parentPath,
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'update',
    '--init',
    '--recursive'
  )
  const childPath = path.join(parentPath, 'libs', 'child')
  const grandPath = path.join(childPath, 'libs', 'grand')
  expect(existsSync(path.join(grandPath, '.git'))).toBe(true)

  const toolsPath = createRepo(root, 'tools')
  commitFile(toolsPath, 'p.txt', 'parent\n', 'tools file')
  const standalonePath = createRepo(toolsPath, 'standalone')
  commitFile(standalonePath, 'v.txt', 'nested base\n', 'standalone file')
  git(toolsPath, 'add', 'standalone')
  git(toolsPath, 'commit', '-m', 'track embedded standalone')
  expect(git(toolsPath, 'status', '--porcelain')).toBe('')
  expect(git(parentPath, 'status', '--porcelain')).toBe('')

  await waitForSessionReady(orcaPage)
  const folderKey = await createFolderWorkspace(orcaPage, root, 'Submodule Chain')
  await orcaPage.clock.install()
  await activateFolderWorkspace(orcaPage, folderKey)
  await expect(repoRow(orcaPage, 'chain-parent')).toBeVisible({ timeout: 60_000 })
  await expect(repoRow(orcaPage, 'chain-parent/libs/child')).toBeVisible()
  await expect(repoRow(orcaPage, 'chain-parent/libs/child/libs/grand')).toBeVisible()
  await expect(repoRow(orcaPage, 'tools')).toBeVisible()
  await expect(repoRow(orcaPage, 'tools/standalone')).toBeVisible()

  await repoRow(orcaPage, 'chain-parent').getByText('chain-parent', { exact: true }).click()
  for (const [relativePath, name] of [
    ['chain-parent/libs/child', 'child'],
    ['chain-parent/libs/child/libs/grand', 'grand'],
    ['tools', 'tools'],
    ['tools/standalone', 'standalone']
  ]) {
    await repoRow(orcaPage, relativePath)
      .getByText(name, { exact: true })
      .click({ modifiers: ['ControlOrMeta'] })
  }
  const repoNodeRows = orcaPage.getByTestId('scm-changes-repo-row')
  await expect(repoNodeRows).toHaveCount(5, { timeout: 30_000 })
  await expect
    .poll(
      () =>
        orcaPage.evaluate(() => {
          const store = window.__store
          return store ? Object.keys(store.getState().gitStatusByWorktree ?? {}).length : 0
        }),
      { timeout: 30_000 }
    )
    .toBeGreaterThanOrEqual(5)

  const nodeFor = (name: string) =>
    orcaPage.locator(
      `[data-scm-changes-repo]:has([data-testid="scm-changes-repo-row"][data-repo="${name}"])`
    )
  // Why: nodes scrolled out of the Changes pane freeze their rows, so keep every checked node in view.
  for (const pane of ['Repositories', /^Commits main/]) {
    const header = orcaPage.getByRole('button', { name: pane, expanded: true }).first()
    await header.click()
    await expect(orcaPage.getByRole('button', { name: pane, expanded: false })).toBeVisible()
  }
  const showOnly = async (shown: readonly string[]) => {
    for (const name of ['chain-parent', 'child', 'grand', 'tools', 'standalone']) {
      const toggle = nodeFor(name)
        .getByTestId('scm-changes-repo-row')
        .locator('button[aria-expanded]')
        .first()
      const expanded = String(shown.includes(name))
      if ((await toggle.getAttribute('aria-expanded')) !== expanded) {
        await toggle.click()
      }
      await expect(toggle).toHaveAttribute('aria-expanded', expanded)
    }
    for (const name of shown) {
      await expect(nodeFor(name)).toBeInViewport({ ratio: 1 })
    }
  }
  await showOnly(['chain-parent', 'child', 'grand'])
  const entryFor = (name: string, entryPath: string) =>
    nodeFor(name).locator(
      `[data-testid="source-control-entry"][data-source-control-path="${entryPath}"]`
    )

  await orcaPage.clock.pauseAt((await orcaPage.evaluate(() => Date.now())) + 10_000)
  let advancedMs = 0
  const stepUntil = (stepMs: number, condition: () => Promise<boolean>, timeout: number) =>
    expect
      .poll(
        async () => {
          await orcaPage.clock.fastForward(stepMs)
          advancedMs += stepMs
          return condition()
        },
        { timeout }
      )
      .toBe(true)

  writeFileSync(path.join(grandPath, 'deep.txt'), 'edited in grand\n')
  advancedMs = 0
  await stepUntil(
    250,
    async () =>
      (await entryFor('chain-parent', 'libs/child').count()) === 1 &&
      (await entryFor('child', 'libs/grand').count()) === 1 &&
      (await entryFor('grand', 'deep.txt').count()) === 1,
    60_000
  )
  expect(advancedMs).toBeLessThan(15_000)

  await showOnly(['tools', 'standalone'])
  // Why: a fresh read of tools restarts its 15 s poll, which would list the nested repo by itself.
  writeFileSync(path.join(toolsPath, 'marker.txt'), 'marker\n')
  await stepUntil(250, async () => (await entryFor('tools', 'marker.txt').count()) === 1, 60_000)

  writeFileSync(path.join(standalonePath, 'v.txt'), 'edited in standalone\n')
  advancedMs = 0
  await stepUntil(250, async () => (await entryFor('standalone', 'v.txt').count()) === 1, 60_000)
  for (let step = 0; step < 8; step += 1) {
    await orcaPage.clock.fastForward(250)
    advancedMs += 250
  }
  expect(advancedMs).toBeLessThan(15_000)
  await expect(nodeFor('tools').getByTestId('source-control-entry')).toHaveCount(1)

  expect(git(grandPath, 'status', '--porcelain')).toContain('deep.txt')
  expect(git(childPath, 'status', '--porcelain')).toContain('libs/grand')
  expect(git(parentPath, 'status', '--porcelain')).toContain('libs/child')
  expect(git(standalonePath, 'status', '--porcelain')).toContain('v.txt')
  expect(git(toolsPath, 'status', '--porcelain')).toContain('standalone')
})

test('folder Repositories Stash menu applies and pops a picked non-latest stash', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git stash operations and Electron UI round trips need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-stash-picker-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repoPath = createRepo(root, 'stash-repo')
  writeFileSync(path.join(repoPath, 'README.md'), 'older stash\n')
  git(repoPath, 'stash', 'push', '-m', 'older stash')
  writeFileSync(path.join(repoPath, 'README.md'), 'newer stash\n')
  git(repoPath, 'stash', 'push', '-m', 'newer stash')
  expect(git(repoPath, 'stash', 'list', '--format=%gs').split('\n')).toEqual([
    'On main: newer stash',
    'On main: older stash'
  ])

  await waitForSessionReady(orcaPage)
  await openFolderWorkspace(orcaPage, root, 'Stash Picker')
  await showRepositoriesPane(orcaPage)
  const rowActions = orcaPage.locator('[data-testid="folder-repo-actions"][data-repo="stash-repo"]')
  const submenu = orcaPage.locator('[data-slot=dropdown-menu-sub-content]')
  const prompt = orcaPage.getByRole('dialog')
  const pickStashAction = async (item: string): Promise<void> => {
    await expect(rowActions).toBeEnabled({ timeout: 30_000 })
    await rowActions.click()
    const menuItem = orcaPage.getByRole('menuitem', { name: 'Stash', exact: true })
    await menuItem.hover()
    await menuItem.press('ArrowRight')
    await expect(submenu).toBeVisible()
    await submenu.getByRole('menuitem', { name: item, exact: true }).press('Enter')
    await expect(prompt).toBeVisible({ timeout: 30_000 })
  }
  const chooseOlderStash = async (): Promise<void> => {
    await prompt.getByRole('combobox', { name: 'Stash' }).click()
    await orcaPage.getByRole('option', { name: /^stash@\{1\}: .*older stash$/ }).click()
  }

  await pickStashAction('Apply Stash…')
  await chooseOlderStash()
  await prompt.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(orcaPage.getByText('Stash applied.')).toBeVisible({ timeout: 30_000 })
  expect(readFileSync(path.join(repoPath, 'README.md'), 'utf8')).toBe('older stash\n')
  expect(git(repoPath, 'stash', 'list', '--format=%gs')).toBe(
    'On main: newer stash\nOn main: older stash'
  )

  git(repoPath, 'checkout', '--', 'README.md')
  await pickStashAction('Pop Stash…')
  await chooseOlderStash()
  await prompt.getByRole('button', { name: 'Pop', exact: true }).click()
  await expect(orcaPage.getByText('Stash popped.')).toBeVisible({ timeout: 30_000 })
  expect(readFileSync(path.join(repoPath, 'README.md'), 'utf8')).toBe('older stash\n')
  expect(git(repoPath, 'stash', 'list', '--format=%gs')).toBe('On main: newer stash')
})
