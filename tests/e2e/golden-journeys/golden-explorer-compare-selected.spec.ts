import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from '../desktop/renderer-probes/store'
import { BINARY_PROBE_BYTES } from '../../../src/shared/file-preview/binary-buffer'

/** Sparse past the reader's 50 MB limit; the text prefix keeps the binary probe from claiming it first. */
function growPastTextLimit(filePath: string): void {
  writeFileSync(filePath, ' '.repeat(BINARY_PROBE_BYTES))
  truncateSync(filePath, 51 * 1024 * 1024)
}

test('@golden compares selected working files in a non-Git folder', async ({
  electronApp,
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: use one Electron session to exercise selection, shared drafts, saves, and close recovery.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-compare-selected-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  mkdirSync(path.join(root, 'a'))
  mkdirSync(path.join(root, 'b'))
  const leftPath = path.join(root, 'a', 'same.txt')
  writeFileSync(leftPath, 'left on disk')
  const rightPath = path.join(root, 'b', 'same.txt')
  writeFileSync(rightPath, 'right on disk\n')
  writeFileSync(path.join(root, 'third.txt'), 'third on disk\n')
  writeFileSync(path.join(root, 'bytes.bin'), Buffer.from([0, 1, 2, 3]))
  const retryLeftPath = path.join(root, 'retry-left.txt')
  const retryRightPath = path.join(root, 'retry-right.txt')
  writeFileSync(retryLeftPath, 'retry left original\n')
  writeFileSync(retryRightPath, 'retry right original\n')
  const closeLeftPath = path.join(root, 'close-left.txt')
  const closeRightPath = path.join(root, 'close-right.txt')
  writeFileSync(closeLeftPath, 'close left original\n')
  writeFileSync(closeRightPath, 'close right original\n')

  await orcaPage.setViewportSize({ width: 1150, height: 760 })
  await waitForSessionReady(orcaPage)
  const { workspace, draftWorkspace } = await orcaPage.evaluate(
    async ({ folderPath, draftFolderPath }) => {
      const state = window.__store!.getState()
      await state.updateSettings({
        floatingTerminalEnabled: false,
        editorAutoSave: false,
        editorInsertFinalNewline: true
      })
      const name = 'Compare files'
      const group = await window.api.projectGroups.create({
        name,
        parentPath: folderPath,
        createdFrom: 'folder-scan'
      })
      await state.fetchProjectGroups({ runtimeEnvironmentId: null, throwOnError: true })
      const folder = await state.createFolderWorkspace(
        { projectGroupId: group.id, name, folderPath },
        { runtimeEnvironmentId: null }
      )
      const draftFolder = await state.createFolderWorkspace(
        { projectGroupId: group.id, name: 'Draft folder', folderPath: draftFolderPath },
        { runtimeEnvironmentId: null }
      )
      if (!folder || !draftFolder) {
        throw new Error('Folder workspaces were not created')
      }
      state.setActiveWorktree(`folder:${draftFolder.folderWorkspace.id}`)
      state.setRightSidebarTab('explorer')
      state.setRightSidebarOpen(true)
      state.setSidebarOpen(false)
      return {
        workspace: `folder:${folder.folderWorkspace.id}`,
        draftWorkspace: `folder:${draftFolder.folderWorkspace.id}`
      }
    },
    { folderPath: root, draftFolderPath: path.join(root, 'a') }
  )

  const row = (name: string) =>
    orcaPage.locator('[data-orca-explorer-shell] [data-file-explorer-row]').filter({
      has: orcaPage.getByText(name, { exact: true })
    })
  // Edit through a second workspace before comparing the same physical file in the parent.
  await row('same.txt').click()
  const editor = orcaPage.locator('.monaco-editor:visible .view-line').filter({
    hasText: 'left on disk'
  })
  await editor.click({ force: true })
  await orcaPage.keyboard.press('End')
  await orcaPage.keyboard.type(' plus draft')
  await expect(editor).toContainText('plus draft')
  await orcaPage.evaluate((id) => window.__store!.getState().setActiveWorktree(id), workspace)

  await row('a').click()
  await row('b').click()
  const left = row('same.txt').nth(0)
  const right = row('same.txt').nth(1)
  const third = row('third.txt')
  const compare = orcaPage.getByRole('menuitem', { name: 'Compare Selected' })
  const tab = (name: string) => orcaPage.locator('[data-tab-id]').filter({ hasText: name })
  const diff = orcaPage.locator('.monaco-diff-editor:visible')
  const original = diff.locator('.original-in-monaco-diff-editor .view-lines')
  const modified = diff.locator('.modified-in-monaco-diff-editor .view-lines')

  await left.click({ button: 'right' })
  await expect(orcaPage.getByRole('menu')).toBeVisible()
  await expect(compare).toHaveCount(0)
  await orcaPage.keyboard.press('Escape')

  // Pick the lower row first; the tree order, not selection order, controls the comparison.
  await right.click()
  await left.click({ modifiers: ['ControlOrMeta'] })
  await right.click({ button: 'right' })
  await compare.click()
  const sameNameTab = tab(`a/same.txt ↔ b/same.txt`)
  await expect(sameNameTab).toHaveCount(1)
  await expect(original).toContainText('left on disk plus draft')
  await expect(modified).toContainText('right on disk')

  const typeAtEnd = async (lines: typeof original, match: string, text: string) => {
    await lines.locator('.view-line').filter({ hasText: match }).click({ force: true })
    await orcaPage.keyboard.press('End')
    await orcaPage.keyboard.insertText(text)
  }
  for (const [lines, text] of [
    [original, 'draft'],
    [modified, 'right']
  ] as const) {
    await typeAtEnd(lines, text, '!')
    await expect(lines).toContainText('!')
    await orcaPage.keyboard.press('ControlOrMeta+Z')
    await expect(lines).not.toContainText('!')
  }
  await typeAtEnd(original, 'draft', ' left edit')
  const originalInput = diff.locator('.original-in-monaco-diff-editor').getByRole('textbox')
  await expect(originalInput).toBeFocused()
  writeFileSync(rightPath, 'right refreshed on disk\n')
  await expect(modified).toContainText('right refreshed on disk')
  await expect(originalInput).toBeFocused()
  await expect(original).toContainText('left on disk plus draft left edit')
  await typeAtEnd(modified, 'right', ' right edit')
  await expect(modified).toContainText('right refreshed on disk right edit')

  const activate = (id: string) =>
    orcaPage.evaluate((worktreeId) => window.__store!.getState().setActiveWorktree(worktreeId), id)
  await activate(draftWorkspace)
  await expect(editor).toContainText('plus draft left edit')
  expect(readFileSync(leftPath, 'utf8')).toBe('left on disk')
  await activate(workspace)
  await expect(original).toContainText('left edit')
  await originalInput.focus()
  await expect(originalInput).toBeFocused()
  await orcaPage.keyboard.press('End')
  await orcaPage.keyboard.insertText('#')
  await expect(original).toContainText('left edit#')
  await orcaPage.keyboard.press('ControlOrMeta+S')
  await expect
    .poll(() => readFileSync(leftPath, 'utf8'))
    .toBe('left on disk plus draft left edit#\n')
  expect(readFileSync(rightPath, 'utf8')).toBe('right refreshed on disk\n')
  await originalInput.focus()
  await expect(originalInput).toBeFocused()
  await orcaPage.keyboard.press('ControlOrMeta+Z')
  await expect(original).toContainText('left edit#')
  await orcaPage.keyboard.press('ControlOrMeta+Z')
  await expect(original).not.toContainText('left edit#')
  await orcaPage.keyboard.press('End')
  await orcaPage.keyboard.insertText('!')
  await expect(original).toContainText('left edit!')
  const saveAll = async () => {
    await orcaPage.keyboard.press('ControlOrMeta+Shift+P')
    await orcaPage.getByPlaceholder('Type the name of a command to run.').fill('Save All')
    await orcaPage.getByRole('option', { name: /Save All/i }).click()
  }
  await saveAll()
  await expect
    .poll(() => readFileSync(leftPath, 'utf8'))
    .toBe('left on disk plus draft left edit!\n')
  await expect
    .poll(() => readFileSync(rightPath, 'utf8'))
    .toBe('right refreshed on disk right edit\n')

  await right.click()
  await left.click({ modifiers: ['ControlOrMeta'] })
  await left.click({ button: 'right' })
  await compare.click()
  await expect(sameNameTab).toHaveCount(1)
  await expect(original).toContainText('left on disk plus draft left edit')

  await third.click({ modifiers: ['ControlOrMeta'] })
  await third.click({ button: 'right' })
  await expect(orcaPage.getByRole('menu')).toBeVisible()
  await expect(compare).toHaveCount(0)
  await orcaPage.keyboard.press('Escape')
  await third.click({ modifiers: ['ControlOrMeta'] })
  await third.click({ button: 'right' })
  await expect(orcaPage.getByRole('menu')).toBeVisible()
  await expect(compare).toHaveCount(0)
  await orcaPage.keyboard.press('Escape')

  await row('a').click({ modifiers: ['ControlOrMeta'] })
  await third.click({ button: 'right' })
  await expect(orcaPage.getByRole('menu')).toBeVisible()
  await expect(compare).toHaveCount(0)
  await orcaPage.keyboard.press('Escape')

  await row('a').click({ modifiers: ['ControlOrMeta'] })
  await right.click({ modifiers: ['ControlOrMeta'] })
  await third.click({ button: 'right' })
  await compare.click()
  await expect(tab('same.txt ↔ third.txt')).toHaveCount(1)
  await expect(sameNameTab).toHaveCount(1)
  await expect(original).toContainText('right refreshed on disk right edit')
  await expect(modified).toContainText('third on disk')

  await right.click({ modifiers: ['ControlOrMeta'] })
  await left.click({ modifiers: ['ControlOrMeta'] })
  await third.click({ button: 'right' })
  await compare.click()
  const duplicatePairTabs = tab('same.txt ↔ third.txt')
  await expect(duplicatePairTabs).toHaveCount(2)
  await expect(duplicatePairTabs.filter({ hasText: 'a ↔ ./' })).toBeVisible()
  await expect(duplicatePairTabs.filter({ hasText: 'b ↔ ./' })).toBeVisible()
  await expect(original).toContainText('left on disk plus draft left edit')

  await row('bytes.bin').click()
  await third.click({ modifiers: ['ControlOrMeta'] })
  await third.click({ button: 'right' })
  await compare.click()
  await expect(orcaPage.getByText('Left: bytes.bin')).toBeVisible()
  await expect(orcaPage.getByText('Text diff is unavailable for this file.')).toBeVisible()
  await expect(diff).toHaveCount(0)
  await expect(orcaPage.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
  writeFileSync(path.join(root, 'bytes.bin'), 'recovered text\n')
  await expect(original).toContainText('recovered text')
  await expect(modified).toContainText('third on disk')

  const thirdPath = path.join(root, 'third.txt')
  growPastTextLimit(thirdPath)
  await third.click({ button: 'right' })
  await compare.click()
  await expect(orcaPage.getByText('Right: third.txt')).toBeVisible()
  await expect(orcaPage.getByText(/File too large:/)).toBeVisible()
  await expect(diff).toHaveCount(0)
  await expect(orcaPage.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
  writeFileSync(thirdPath, 'right recovered\n')
  await expect(original).toContainText('recovered text')
  await expect(modified).toContainText('right recovered')

  const binaryPairTab = tab('bytes.bin ↔ third.txt')
  const ordinaryBytesTab = orcaPage.getByRole('button', { name: /^bytes\.bin Close tab$/ })
  await ordinaryBytesTab.hover()
  await ordinaryBytesTab.getByRole('button', { name: 'Close tab' }).click()
  await binaryPairTab.click()
  await typeAtEnd(original, 'recovered text', ' keep left')
  await typeAtEnd(modified, 'right recovered', ' keep right')
  await expect(original).toContainText('keep left')
  await expect(modified).toContainText('keep right')
  await binaryPairTab.hover()
  await binaryPairTab.getByRole('button', { name: 'Close tab' }).click()
  const closeDialog = orcaPage.getByRole('dialog')
  await expect(closeDialog).toContainText('bytes.bin')
  await expect(closeDialog).not.toContainText('third.txt')
  await closeDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(closeDialog).toBeHidden()
  await binaryPairTab.click()
  await expect(original).toContainText('keep left')
  await expect(modified).toContainText('keep right')
  await binaryPairTab.hover()
  await binaryPairTab.getByRole('button', { name: 'Close tab' }).click()
  await closeDialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(binaryPairTab).toHaveCount(0)
  expect(readFileSync(path.join(root, 'bytes.bin'), 'utf8')).toBe('recovered text keep left\n')
  // A surviving comparison continues to own the right-hand draft.
  expect(readFileSync(thirdPath, 'utf8')).toBe('right recovered\n')
  await duplicatePairTabs.filter({ hasText: 'b ↔ ./' }).click()
  await expect(modified).toContainText('keep right')

  const latestClosedTabId = () =>
    orcaPage.evaluate(
      (id) =>
        window.__store!.getState().recentlyClosedEditorTabsByWorktree[id]?.[0]?.reopenId ?? null,
      workspace
    )
  await sameNameTab.click()
  const previousClosedTabId = await latestClosedTabId()
  await sameNameTab.getByRole('button', { name: 'Close tab' }).click()
  await expect(sameNameTab).toHaveCount(0)
  // Why: the tab leaves the strip before the main process confirms and records it as reopenable.
  await expect.poll(latestClosedTabId).not.toBe(previousClosedTabId)
  await orcaPage.keyboard.press('ControlOrMeta+Shift+T')
  await expect(sameNameTab).toHaveCount(1)
  await expect(original).toContainText('left on disk plus draft left edit')
  await expect(modified).toContainText('right refreshed on disk right edit')

  const untitledPath = path.join(root, 'Untitled.md')
  writeFileSync(untitledPath, '')
  await orcaPage.evaluate(
    async ({ filePath, worktreeId }) => {
      const state = window.__store!.getState()
      const id = await state.openFile({
        filePath,
        worktreeId,
        relativePath: 'Untitled.md',
        language: 'markdown',
        mode: 'edit',
        isUntitled: true
      })
      if (!id) {
        throw new Error('Expected openFile to return a tab id')
      }
      state.setMarkdownViewMode(id, 'source')
    },
    { filePath: untitledPath, worktreeId: workspace }
  )
  await orcaPage.locator('.monaco-editor:visible').getByRole('textbox').focus()
  await orcaPage.keyboard.insertText('named through Save All')
  await expect(orcaPage.locator('.monaco-editor:visible .view-lines')).toContainText(
    'named through Save All'
  )
  await sameNameTab.click()
  const saveAs = orcaPage.getByRole('dialog', { name: 'Save as' })
  await saveAll()
  await saveAs.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(saveAs).toBeHidden()
  expect(readFileSync(untitledPath, 'utf8')).toBe('')
  await saveAll()
  await saveAs.getByPlaceholder('file name').fill('named')
  await saveAs.getByRole('button', { name: 'Save', exact: true }).click()
  const namedPath = path.join(root, 'named.md')
  await expect
    .poll(() => (existsSync(namedPath) ? readFileSync(namedPath, 'utf8') : ''))
    .toContain('named through Save All')
  expect(existsSync(untitledPath)).toBe(false)

  // Retry only rereads the failed side, keeps the healthy side's draft, and returns focus to it.
  await row('a').click()
  await row('retry-left.txt').click({ modifiers: ['ControlOrMeta'] })
  await row('a').click({ modifiers: ['ControlOrMeta'] })
  await row('retry-right.txt').click({ modifiers: ['ControlOrMeta'] })
  await row('retry-right.txt').click({ button: 'right' })
  await compare.click()
  const retryPairTab = tab('retry-left.txt ↔ retry-right.txt')
  await expect(retryPairTab).toHaveCount(1)
  const retryDiff = orcaPage.locator('.monaco-diff-editor:visible')
  const retryOriginal = retryDiff.locator('.original-in-monaco-diff-editor')
  const retryModified = retryDiff.locator('.modified-in-monaco-diff-editor')
  const retryModifiedInput = retryModified.getByRole('textbox')
  await expect(retryOriginal.locator('.view-lines')).toContainText('retry left original')
  await expect(retryModified.locator('.view-lines')).toContainText('retry right original')
  await retryModified.locator('.view-line').filter({ hasText: 'retry right original' }).click({
    force: true
  })
  await orcaPage.keyboard.press('End')
  await orcaPage.keyboard.insertText(' right draft')
  await expect(retryModifiedInput).toBeFocused()
  await expect(retryModified.locator('.view-lines')).toContainText('right draft')
  growPastTextLimit(retryLeftPath)
  await expect(orcaPage.getByText(/File too large:/)).toBeVisible({ timeout: 30_000 })
  await expect(retryDiff).toHaveCount(0)
  await electronApp.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, args: { filePath?: string }) => unknown
    const channel = 'fs:readFile'
    if (!('_invokeHandlers' in ipcMain) || !(ipcMain._invokeHandlers instanceof Map)) {
      throw new Error('Missing filesystem IPC handler map')
    }
    const handlers: Map<string, Handler> = ipcMain._invokeHandlers
    const original = handlers.get(channel)
    if (!original) {
      throw new Error('Missing fs:readFile handler')
    }
    const paths: string[] = []
    Reflect.set(globalThis, '__retryReadPaths', paths)
    handlers.set(channel, async (event, args) => {
      if (typeof args?.filePath === 'string') {
        paths.push(args.filePath)
      }
      const override: unknown = Reflect.get(globalThis, '__retryReadOverride')
      if (
        override !== null &&
        typeof override === 'object' &&
        'filePath' in override &&
        'content' in override &&
        override.filePath === args?.filePath
      ) {
        const content = String(override.content)
        return { content, isBinary: false, size: content.length }
      }
      return original(event, args)
    })
  })
  const retryReads = () =>
    electronApp.evaluate(() => {
      const recorded: unknown = Reflect.get(globalThis, '__retryReadPaths')
      return Array.isArray(recorded) ? recorded.map((entry) => String(entry)) : []
    })
  const retryButton = orcaPage.getByRole('button', { name: 'Retry', exact: true })
  await retryButton.click()
  await expect(orcaPage.getByText(/File too large:/)).toBeVisible({ timeout: 30_000 })
  await expect.poll(retryReads).toContain(retryLeftPath)
  const firstRetryReads = await retryReads()
  expect(firstRetryReads).not.toContain(retryRightPath)
  await electronApp.evaluate(
    (_, value) => {
      Reflect.set(globalThis, '__retryReadOverride', value)
    },
    { filePath: retryLeftPath, content: 'retry left recovered\n' }
  )
  await retryButton.click()
  await expect(orcaPage.getByText(/File too large:/)).toHaveCount(0)
  await expect(retryDiff).toBeVisible({ timeout: 30_000 })
  const recoveredOriginal = retryDiff.locator('.original-in-monaco-diff-editor')
  const recoveredModified = retryDiff.locator('.modified-in-monaco-diff-editor')
  await expect(recoveredOriginal.locator('.view-lines')).toContainText('retry left recovered')
  await expect(recoveredModified.locator('.view-lines')).toContainText(
    'retry right original right draft'
  )
  await expect(recoveredModified.getByRole('textbox')).toBeFocused()
  const allRetryReads = await retryReads()
  expect(allRetryReads).toContain(retryLeftPath)
  expect(allRetryReads).not.toContain(retryRightPath)
  await electronApp.evaluate(() => {
    Reflect.deleteProperty(globalThis, '__retryReadOverride')
  })

  // Both sides of this comparison have no other view, so closing lists both files and Don't Save
  // leaves the disk untouched.
  await row('a').click()
  await row('close-left.txt').click({ modifiers: ['ControlOrMeta'] })
  await row('a').click({ modifiers: ['ControlOrMeta'] })
  await row('close-right.txt').click({ modifiers: ['ControlOrMeta'] })
  await row('close-right.txt').click({ button: 'right' })
  await compare.click()
  const closePairTab = tab('close-left.txt ↔ close-right.txt')
  await expect(closePairTab).toHaveCount(1)
  const closeDiff = orcaPage.locator('.monaco-diff-editor:visible')
  const closeOriginal = closeDiff.locator('.original-in-monaco-diff-editor .view-lines')
  const closeModified = closeDiff.locator('.modified-in-monaco-diff-editor .view-lines')
  await expect(closeOriginal).toContainText('close left original')
  await expect(closeModified).toContainText('close right original')
  await typeAtEnd(closeOriginal, 'close left original', ' left draft')
  await typeAtEnd(closeModified, 'close right original', ' right draft')
  await expect(closeOriginal).toContainText('left draft')
  await expect(closeModified).toContainText('right draft')
  await closePairTab.hover()
  await closePairTab.getByRole('button', { name: 'Close tab' }).click()
  const closeBothDialog = orcaPage.getByRole('dialog')
  await expect(closeBothDialog).toContainText('close-left.txt')
  await expect(closeBothDialog).toContainText('close-right.txt')
  await closeBothDialog.getByRole('button', { name: "Don't Save", exact: true }).click()
  await expect(closePairTab).toHaveCount(0)
  expect(readFileSync(closeLeftPath, 'utf8')).toBe('close left original\n')
  expect(readFileSync(closeRightPath, 'utf8')).toBe('close right original\n')
})
