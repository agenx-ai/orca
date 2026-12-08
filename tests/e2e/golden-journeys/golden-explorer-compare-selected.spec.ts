import { mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from '../desktop/renderer-probes/store'

test('@golden compares selected working files in a non-Git folder', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-compare-selected-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  mkdirSync(path.join(root, 'a'))
  mkdirSync(path.join(root, 'b'))
  const leftPath = path.join(root, 'a', 'same.txt')
  writeFileSync(leftPath, 'left on disk\n')
  writeFileSync(path.join(root, 'b', 'same.txt'), 'right on disk\n')
  writeFileSync(path.join(root, 'third.txt'), 'third on disk\n')
  writeFileSync(path.join(root, 'bytes.bin'), Buffer.from([0, 1, 2, 3]))

  await orcaPage.setViewportSize({ width: 1150, height: 760 })
  await waitForSessionReady(orcaPage)
  const workspace = await orcaPage.evaluate(
    async ({ folderPath, draftFolderPath }) => {
      const state = window.__store!.getState()
      await state.updateSettings({ floatingTerminalEnabled: false })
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
      return `folder:${folder.folderWorkspace.id}`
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

  for (const [lines, text] of [
    [original, 'draft'],
    [modified, 'right']
  ] as const) {
    await lines.locator('.view-line').filter({ hasText: text }).click({ force: true })
    await orcaPage.keyboard.press('End')
    await orcaPage.keyboard.type(' should not edit')
    await expect(lines).not.toContainText('should not edit')
  }
  await orcaPage.keyboard.press('ControlOrMeta+S')
  expect(readFileSync(leftPath, 'utf8')).toBe('left on disk\n')

  await left.click({ button: 'right' })
  await compare.click()
  await expect(sameNameTab).toHaveCount(1)
  await expect(original).toContainText('left on disk plus draft')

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
  await expect(original).toContainText('right on disk')
  await expect(modified).toContainText('third on disk')

  await right.click({ modifiers: ['ControlOrMeta'] })
  await left.click({ modifiers: ['ControlOrMeta'] })
  await third.click({ button: 'right' })
  await compare.click()
  const duplicatePairTabs = tab('same.txt ↔ third.txt')
  await expect(duplicatePairTabs).toHaveCount(2)
  await expect(duplicatePairTabs.filter({ hasText: 'a ↔ ./' })).toBeVisible()
  await expect(duplicatePairTabs.filter({ hasText: 'b ↔ ./' })).toBeVisible()
  await expect(original).toContainText('left on disk plus draft')

  await row('bytes.bin').click()
  await third.click({ modifiers: ['ControlOrMeta'] })
  await third.click({ button: 'right' })
  await compare.click()
  await expect(orcaPage.getByText('Left: bytes.bin')).toBeVisible()
  await expect(orcaPage.getByText('Text diff is unavailable for this file.')).toBeVisible()
  await expect(diff).toHaveCount(0)
  writeFileSync(path.join(root, 'bytes.bin'), 'recovered text\n')
  await orcaPage.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(original).toContainText('recovered text')
  await expect(modified).toContainText('third on disk')

  const thirdPath = path.join(root, 'third.txt')
  // A sparse fixture hits the reader's 50 MB limit without writing 51 MB to disk.
  truncateSync(thirdPath, 51 * 1024 * 1024)
  await third.click({ button: 'right' })
  await compare.click()
  await expect(orcaPage.getByText('Right: third.txt')).toBeVisible()
  await expect(orcaPage.getByText(/File too large:/)).toBeVisible()
  await expect(diff).toHaveCount(0)
  writeFileSync(thirdPath, 'right recovered\n')
  await orcaPage.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(original).toContainText('recovered text')
  await expect(modified).toContainText('right recovered')

  await sameNameTab.click()
  await sameNameTab.getByRole('button', { name: 'Close tab' }).click()
  await expect(sameNameTab).toHaveCount(0)
  await orcaPage.keyboard.press('ControlOrMeta+Shift+T')
  await expect(sameNameTab).toHaveCount(1)
  await expect(original).toContainText('left on disk plus draft')
  await expect(modified).toContainText('right on disk')
})
