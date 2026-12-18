import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from './file-explorer-workspace-fixture'

test('cuts across folders without overwriting a conflict and undoes the move', async ({
  orcaPage,
  explorerWorkspace: { root, open, row }
}) => {
  const source = path.join(root, 'move-me.txt')
  const destination = path.join(root, 'destination')
  const existing = path.join(destination, 'move-me.txt')
  const moved = path.join(destination, 'move-me copy.txt')
  mkdirSync(destination)
  writeFileSync(source, 'source bytes\n')
  writeFileSync(existing, 'existing destination bytes\n')
  await open()

  const sourceRow = row('move-me.txt')
  const destinationRow = row('destination')
  await sourceRow.click()
  await expect(sourceRow).toBeFocused()
  await orcaPage.keyboard.press('ControlOrMeta+X')
  await expect(sourceRow).toHaveCSS('opacity', '0.5')

  await destinationRow.click()
  await expect(destinationRow).toBeFocused()
  await orcaPage.keyboard.press('ControlOrMeta+V')
  await expect(row('move-me copy.txt')).toBeVisible()
  expect(existsSync(source)).toBe(false)
  expect(readFileSync(moved, 'utf8')).toBe('source bytes\n')
  expect(readFileSync(existing, 'utf8')).toBe('existing destination bytes\n')

  await destinationRow.focus()
  await orcaPage.keyboard.press('ControlOrMeta+Z')
  await expect(row('move-me copy.txt')).toHaveCount(0)
  expect(existsSync(moved)).toBe(false)
  expect(readFileSync(source, 'utf8')).toBe('source bytes\n')
  expect(readFileSync(existing, 'utf8')).toBe('existing destination bytes\n')
  await destinationRow.click()
  await expect(sourceRow).toHaveCount(1)
  await expect(sourceRow).toHaveCSS('opacity', '1')
})
