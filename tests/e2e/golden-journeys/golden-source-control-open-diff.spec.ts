import { realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from '../desktop/electron-fixtures/orca-app'
import { expect } from '@stablyai/playwright-test'
import {
  cleanupGoldenWorktree,
  createGoldenWorktree,
  GOLDEN_ADDED_LINE,
  GOLDEN_CHANGED_PATH,
  GOLDEN_REMOVED_LINE,
  openGoldenSourceControl,
  seedGoldenSourceEdit
} from './golden-source-control'
import { waitForSessionReady } from '../desktop/renderer-probes/store'

test('@golden opens an unstaged file diff from Source Control', async ({
  orcaPage,
  testRepoPath,
  registerPostElectronShutdownCleanup
}) => {
  const fixture = createGoldenWorktree(testRepoPath, 'open-diff')
  registerPostElectronShutdownCleanup(async () => cleanupGoldenWorktree(testRepoPath, fixture))
  seedGoldenSourceEdit(fixture.worktreePath)

  await waitForSessionReady(orcaPage)
  await openGoldenSourceControl(orcaPage, testRepoPath, fixture)

  const changedFile = orcaPage
    .locator('[data-testid="source-control-entry"]')
    .filter({ hasText: path.basename(GOLDEN_CHANGED_PATH) })
  await expect(changedFile).toBeVisible({ timeout: 15_000 })
  await changedFile.click()

  await expect(orcaPage.locator('.monaco-diff-editor')).toBeVisible({ timeout: 20_000 })
  await expect(
    orcaPage
      .locator('.original-in-monaco-diff-editor .view-line')
      .filter({ hasText: GOLDEN_REMOVED_LINE })
  ).toBeVisible()
  await expect(
    orcaPage
      .locator('.modified-in-monaco-diff-editor .view-line')
      .filter({ hasText: GOLDEN_ADDED_LINE })
  ).toBeVisible()
  await expect(orcaPage.locator('.editor-header-path').first()).toHaveAttribute(
    'title',
    `${realpathSync(path.join(fixture.worktreePath, GOLDEN_CHANGED_PATH)).replaceAll('\\', '/')} (diff)`
  )

  const original = orcaPage
    .locator('.original-in-monaco-diff-editor .view-line')
    .filter({ hasText: GOLDEN_REMOVED_LINE })
  await original.click({ force: true })
  await orcaPage.keyboard.press('End')
  await orcaPage.keyboard.insertText('cannot edit Git original')
  await expect(original).not.toContainText('cannot edit Git original')

  const probe = orcaPage.getByRole('button', { name: /Source Control/ })
  await probe.focus()
  await expect(probe).toBeFocused()
})

test('@golden keeps the sticky file filter in place while collapsing a section', async ({
  orcaPage,
  testRepoPath,
  registerPostElectronShutdownCleanup
}) => {
  const fixture = createGoldenWorktree(testRepoPath, 'filter-collapse')
  registerPostElectronShutdownCleanup(async () => cleanupGoldenWorktree(testRepoPath, fixture))
  for (let file = 0; file < 40; file++) {
    writeFileSync(
      path.join(fixture.worktreePath, `settings-${file}.ts`),
      'export const value = 1\n'
    )
  }
  await orcaPage.setViewportSize({ width: 1000, height: 720 })
  await waitForSessionReady(orcaPage)
  await openGoldenSourceControl(orcaPage, testRepoPath, fixture)
  const search = orcaPage.getByTestId('source-control-filter-toggle')
  await search.click()
  const input = orcaPage.getByTestId('source-control-filter-input')
  await input.fill('settings-')

  const header = orcaPage.locator('[data-file-list-header]')
  // The pane header and the Changes group header both toggle "Changes"; this case means the group.
  const changesPane = orcaPage.getByTestId('scm-changes-pane')
  const expanded = changesPane.getByRole('button', { name: /^Changes\b/i, expanded: true })
  const collapsed = changesPane.getByRole('button', { name: /^Changes\b/i, expanded: false })
  await expect(expanded).toBeVisible()
  const restingTop = (await header.boundingBox())!.y
  // The filter row leads the pane scroller and stays pinned while the lists scroll.
  const maxScrollTop = await changesPane.evaluate((node) => node.scrollHeight - node.clientHeight)
  expect(maxScrollTop).toBeGreaterThan(40)
  await changesPane.evaluate((node) => {
    node.scrollTop = node.scrollHeight
  })
  await expect.poll(() => changesPane.evaluate((node) => node.scrollTop)).toBeGreaterThan(40)
  await expect.poll(async () => (await header.boundingBox())!.y).toBe(restingTop)

  await expanded.click()
  await expect(collapsed).toBeVisible()
  await expect(input).toHaveValue('settings-')
  await expect.poll(async () => (await header.boundingBox())!.y).toBe(restingTop)
  await collapsed.click()
  await expect(expanded).toBeVisible()
  await expect.poll(async () => (await header.boundingBox())!.y).toBe(restingTop)

  await orcaPage.getByRole('button', { name: 'Clear and close filter' }).click()
  await expect(search).toBeFocused()
  await expect(header).toHaveCount(0)
  await search.press('Enter')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('')
})
