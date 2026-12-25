import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  expect,
  type ElectronApplication,
  type Locator,
  type Page
} from '@stablyai/playwright-test'
import { test as orcaTest } from '../desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from '../desktop/renderer-probes/store'

const viewport = { width: 1500, height: 950 }
const test = orcaTest.extend<{ compareFolder: string }>({
  compareFolder: async ({ orcaPage, registerPostElectronShutdownCleanup }, provideFolder) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'orca-compare-windows-'))
    registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
    writeFileSync(path.join(root, 'a.txt'), 'left on disk\n')
    writeFileSync(path.join(root, 'b.txt'), 'right on disk\n')

    await orcaPage.setViewportSize(viewport)
    await waitForSessionReady(orcaPage)
    await orcaPage.evaluate(async (folderPath) => {
      const state = window.__store!.getState()
      await state.updateSettings({ floatingTerminalEnabled: false, editorAutoSave: false })
      const name = 'Compare files'
      const group = await window.api.projectGroups.create({
        name,
        parentPath: folderPath,
        createdFrom: 'folder-scan'
      })
      await state.fetchProjectGroups({ runtimeEnvironmentId: null, throwOnError: true })
      const workspace = await state.createFolderWorkspace(
        { projectGroupId: group.id, name, folderPath },
        { runtimeEnvironmentId: null }
      )
      if (!workspace) {
        throw new Error('Folder workspace was not created')
      }
      state.setActiveWorktree(`folder:${workspace.folderWorkspace.id}`)
      state.setRightSidebarTab('explorer')
      state.setRightSidebarOpen(true)
      state.setSidebarOpen(false)
    }, root)
    await provideFolder(root)
  }
})

test.use({ seedTestRepo: false })
// Multi-window comparison tests open, save, rename, and transfer diff tabs across Electron windows.
test.setTimeout(120_000)

const explorer = (page: Page) => page.locator('[data-orca-explorer-shell]:visible')
const row = (page: Page, name: string) =>
  explorer(page)
    .locator('[data-file-explorer-row]')
    .filter({ has: page.getByText(name, { exact: true }) })
const comparisonTabs = (page: Page) =>
  page.locator('[data-tab-id]:visible').filter({ hasText: '↔' })
const comparisonTabById = (page: Page, id: string) =>
  page.locator(`[data-tab-id=${JSON.stringify(id)}]`)
const diffEditors = (scope: Page | Locator) => {
  const diff = scope.locator('.monaco-diff-editor:visible')
  return {
    left: diff.locator('.original-in-monaco-diff-editor'),
    right: diff.locator('.modified-in-monaco-diff-editor')
  }
}

async function openComparison(page: Page, first: string, second: string): Promise<void> {
  await row(page, first).click()
  await row(page, second).click({ modifiers: ['ControlOrMeta'] })
  await row(page, first).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Compare Selected', exact: true }).click()
}

async function renameFile(page: Page, from: string, to: string): Promise<void> {
  await row(page, from).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Rename(?:\s|$)/ }).click()
  const input = explorer(page).getByRole('textbox', { name: 'Rename', exact: true })
  await input.fill(to)
  await input.press('Enter')
  await expect(row(page, to)).toBeVisible()
}

async function expectSides(scope: Page | Locator, left: string, right: string): Promise<void> {
  const editors = diffEditors(scope)
  await expect(editors.left.locator('.view-lines')).toHaveText(left, { timeout: 25_000 })
  await expect(editors.right.locator('.view-lines')).toHaveText(right, { timeout: 25_000 })
}

async function focusLineEnd(editor: Locator): Promise<void> {
  await editor.locator('.view-line').first().click()
  await editor.page().keyboard.press('End')
}

async function append(editor: Locator, text: string): Promise<void> {
  await focusLineEnd(editor)
  await editor.page().keyboard.insertText(text)
}

async function saveSide(editor: Locator): Promise<void> {
  await editor.getByRole('textbox').focus()
  await editor.page().keyboard.press('ControlOrMeta+S')
}

async function getTabId(tab: Locator): Promise<string> {
  const id = await tab.getAttribute('data-tab-id')
  if (!id) {
    throw new Error('Comparison tab has no DOM id')
  }
  return id
}

async function moveToNewWindow(app: ElectronApplication, tab: Locator): Promise<Page> {
  const page = tab.page()
  await tab.click({ button: 'right' })
  const [child] = await Promise.all([
    app.waitForEvent('window', { timeout: 25_000 }),
    page.getByRole('menuitem', { name: 'Move to New Window', exact: true }).click()
  ])
  await child.waitForLoadState('domcontentloaded')
  await child.setViewportSize(viewport)
  await waitForSessionReady(child)
  await expect(tab).toHaveCount(0)
  return child
}

async function closeWindow(app: ElectronApplication, child: Page): Promise<void> {
  const browserWindow = await app.browserWindow(child)
  // Match the native window close, not the separate titlebar Move Back action.
  await Promise.all([
    child.waitForEvent('close'),
    browserWindow.evaluate((window) => window.close())
  ])
}

const read = (file: string) => readFileSync(file, 'utf8')

test('@golden reuses a renamed comparison in reverse tree order and saves to the right paths across windows', async ({
  orcaPage,
  electronApp,
  compareFolder
}) => {
  const oldLeft = path.join(compareFolder, 'a.txt')
  const newLeft = path.join(compareFolder, 'z.txt')
  const rightPath = path.join(compareFolder, 'b.txt')
  await openComparison(orcaPage, 'b.txt', 'a.txt')
  const id = await getTabId(comparisonTabs(orcaPage))
  const tab = comparisonTabById(orcaPage, id)
  const main = diffEditors(orcaPage)
  await expectSides(orcaPage, 'left on disk', 'right on disk')
  await append(main.left, ' left draft')
  await append(main.right, ' right draft')
  await expectSides(orcaPage, 'left on disk left draft', 'right on disk right draft')

  await renameFile(orcaPage, 'a.txt', 'z.txt')
  await expect(explorer(orcaPage).getByText(/^(b|z)\.txt$/)).toHaveText(['b.txt', 'z.txt'])
  await openComparison(orcaPage, 'z.txt', 'b.txt')
  await expect(comparisonTabs(orcaPage)).toHaveCount(1)
  await expect(tab).toContainText('z.txt ↔ b.txt')
  await expectSides(orcaPage, 'left on disk left draft', 'right on disk right draft')

  const child = await moveToNewWindow(electronApp, tab)
  await expect(comparisonTabById(child, id)).toContainText('z.txt ↔ b.txt')
  await expectSides(child, 'left on disk left draft', 'right on disk right draft')
  expect(read(newLeft)).toBe('left on disk\n')
  expect(read(rightPath)).toBe('right on disk\n')

  const popped = diffEditors(child)
  await saveSide(popped.right)
  await expect.poll(() => read(rightPath)).toBe('right on disk right draft\n')
  expect(read(newLeft)).toBe('left on disk\n')
  await append(popped.right, ' latest')
  await expectSides(child, 'left on disk left draft', 'right on disk right draft latest')

  await child.getByTestId('titlebar-move-back').click()
  await expect(tab).toContainText('z.txt ↔ b.txt', { timeout: 25_000 })
  await tab.click()
  await expectSides(orcaPage, 'left on disk left draft', 'right on disk right draft latest')
  await saveSide(main.left)
  await expect.poll(() => read(newLeft)).toBe('left on disk left draft\n')
  expect(existsSync(oldLeft)).toBe(false)
  expect(read(rightPath)).toBe('right on disk right draft\n')
  await saveSide(main.right)
  await expect.poll(() => read(rightPath)).toBe('right on disk right draft latest\n')
})

test('@golden returns a split comparison with an inherited draft restored to its disk baseline', async ({
  orcaPage,
  electronApp,
  compareFolder
}) => {
  const rightPath = path.join(compareFolder, 'b.txt')
  const renamedLeft = path.join(compareFolder, 'renamed.txt')
  await openComparison(orcaPage, 'b.txt', 'a.txt')
  await expectSides(orcaPage, 'left on disk', 'right on disk')
  await append(diffEditors(orcaPage).right, ' inherited')
  await expectSides(orcaPage, 'left on disk', 'right on disk inherited')

  const tabs = comparisonTabs(orcaPage)
  await tabs.click({ button: 'right' })
  await orcaPage.getByRole('menuitem', { name: 'Move Tab to Split' }).hover()
  await orcaPage.getByRole('menuitem', { name: /^Right/ }).click()
  await orcaPage.getByRole('button', { name: 'b.txt Close tab', exact: true }).click()
  await openComparison(orcaPage, 'b.txt', 'a.txt')
  await expect(tabs).toHaveCount(2)
  const otherTab = comparisonTabById(orcaPage, await getTabId(tabs.first()))
  const id = await getTabId(tabs.last())
  const tab = comparisonTabById(orcaPage, id)
  const sibling = orcaPage.locator('[data-split-group]').filter({ has: otherTab })
  await expectSides(sibling, 'left on disk', 'right on disk inherited')

  const child = await moveToNewWindow(electronApp, tab)
  await expectSides(child, 'left on disk', 'right on disk inherited')
  await expect(tabs).toHaveCount(1)
  if (!(await explorer(child).isVisible())) {
    await child.keyboard.press('ControlOrMeta+Shift+E')
  }
  await renameFile(child, 'a.txt', 'renamed.txt')
  const popped = diffEditors(child)
  await append(popped.left, ' from child')
  await focusLineEnd(popped.right)
  for (const _ of ' inherited') {
    await child.keyboard.press('Backspace')
  }
  await expectSides(child, 'left on disk from child', 'right on disk')
  await expect(diffEditors(orcaPage).right.locator('.view-lines')).toHaveText(
    'right on disk inherited'
  )

  await closeWindow(electronApp, child)
  await expect(tabs).toHaveCount(2, { timeout: 25_000 })
  await expect(otherTab).toBeVisible()
  await expect(tab).toContainText('renamed.txt ↔ b.txt')
  await tab.click()
  const returnedPane = orcaPage.locator('[data-split-group]').filter({ has: tab })
  await expectSides(returnedPane, 'left on disk from child', 'right on disk')
  expect(read(renamedLeft)).toBe('left on disk\n')
  expect(read(rightPath)).toBe('right on disk\n')
  const returned = diffEditors(returnedPane)
  const closeButton = tab.getByRole('button', { name: 'Close tab', exact: true })
  // Off hover, the selected tab shows its close button only when both sides are clean.
  await focusLineEnd(returned.left)
  await expect(closeButton).toHaveCSS('opacity', '0')
  await saveSide(returned.left)
  await expect.poll(() => read(renamedLeft)).toBe('left on disk from child\n')
  await expect(closeButton).toHaveCSS('opacity', '1')
  expect(existsSync(path.join(compareFolder, 'a.txt'))).toBe(false)
  expect(read(rightPath)).toBe('right on disk\n')
  await expectSides(returnedPane, 'left on disk from child', 'right on disk')

  await append(returned.right, ' after return')
  await expectSides(returnedPane, 'left on disk from child', 'right on disk after return')
  await expect(closeButton).toHaveCSS('opacity', '0')
  await saveSide(returned.right)
  await expect.poll(() => read(rightPath)).toBe('right on disk after return\n')
  await expect(closeButton).toHaveCSS('opacity', '1')
  expect(read(renamedLeft)).toBe('left on disk from child\n')
})

test('@golden keeps an externally edited comparison side from overwriting disk on save', async ({
  orcaPage,
  compareFolder
}) => {
  const leftPath = path.join(compareFolder, 'a.txt')
  const rightPath = path.join(compareFolder, 'b.txt')
  await openComparison(orcaPage, 'b.txt', 'a.txt')
  await expectSides(orcaPage, 'left on disk', 'right on disk')
  const editors = diffEditors(orcaPage)
  await append(editors.left, ' left draft')
  await append(editors.right, ' right draft')
  await expectSides(orcaPage, 'left on disk left draft', 'right on disk right draft')

  writeFileSync(rightPath, 'right changed outside Orca\n')
  const conflict = orcaPage.getByRole('alert').filter({
    hasText: 'This file changed on disk while you have unsaved edits'
  })
  await expect(conflict).toBeVisible({ timeout: 25_000 })
  await saveSide(editors.right)
  await expect(orcaPage.getByText(/This file changed on disk since your edits/)).toBeVisible()
  expect(read(rightPath)).toBe('right changed outside Orca\n')
  expect(read(leftPath)).toBe('left on disk\n')

  await saveSide(editors.left)
  await expect.poll(() => read(leftPath)).toBe('left on disk left draft\n')
  await expect(conflict).toBeVisible()
  await expectSides(orcaPage, 'left on disk left draft', 'right on disk right draft')
  expect(read(rightPath)).toBe('right changed outside Orca\n')
})

test('@golden keeps a deleted comparison side read-only after moving and closing its window', async ({
  orcaPage,
  electronApp,
  compareFolder
}) => {
  const leftPath = path.join(compareFolder, 'a.txt')
  const rightPath = path.join(compareFolder, 'b.txt')
  await openComparison(orcaPage, 'b.txt', 'a.txt')
  const id = await getTabId(comparisonTabs(orcaPage))
  const tab = comparisonTabById(orcaPage, id)
  const main = diffEditors(orcaPage)
  await append(main.left, ' left draft')
  await append(main.right, ' lost draft')
  await expectSides(orcaPage, 'left on disk left draft', 'right on disk lost draft')

  const sourceLost = (page: Page) =>
    page.getByRole('alert').filter({ hasText: 'This file was moved or removed' })
  rmSync(rightPath)
  await expect(sourceLost(orcaPage)).toBeVisible({ timeout: 25_000 })
  writeFileSync(rightPath, 'replacement\n')
  await expect(row(orcaPage, 'b.txt')).toBeVisible()

  const child = await moveToNewWindow(electronApp, tab)
  await expect(comparisonTabById(child, id)).toContainText('a.txt ↔ b.txt')
  await expect(sourceLost(child)).toBeVisible()
  await expectSides(child, 'left on disk left draft', 'right on disk lost draft')
  const popped = diffEditors(child)
  await append(popped.right, ' must not edit')
  await saveSide(popped.right)
  await append(popped.left, ' latest')
  await expectSides(child, 'left on disk left draft latest', 'right on disk lost draft')
  expect(read(leftPath)).toBe('left on disk\n')
  expect(read(rightPath)).toBe('replacement\n')

  await closeWindow(electronApp, child)
  await expect(tab).toContainText('a.txt ↔ b.txt', { timeout: 25_000 })
  await tab.click()
  await expect(sourceLost(orcaPage)).toBeVisible()
  await expectSides(orcaPage, 'left on disk left draft latest', 'right on disk lost draft')
  await saveSide(main.right)
  await saveSide(main.left)
  await expect.poll(() => read(leftPath)).toBe('left on disk left draft latest\n')
  expect(read(rightPath)).toBe('replacement\n')
})
