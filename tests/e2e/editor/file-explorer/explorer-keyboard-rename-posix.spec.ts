import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from './file-explorer-workspace-fixture'

test.skip(process.platform === 'win32', 'Linux and macOS rename an Explorer row with Enter')

test('renames a focused explorer file with Enter on Linux and macOS', async ({
  orcaPage,
  explorerWorkspace: { root, open, row, shell }
}) => {
  const folder = path.join(root, 'src')
  const before = path.join(folder, 'before.ts')
  const after = path.join(folder, 'after.ts')
  const contents = 'export const renamed = true\n'
  mkdirSync(folder, { recursive: true })
  writeFileSync(before, contents)
  await open()

  const rename = shell.getByRole('textbox', { name: 'Rename', exact: true })
  await row('src').click()
  await expect(row('before.ts')).toBeVisible({ timeout: 20_000 })
  await expect(row('src')).toBeFocused()
  await orcaPage.keyboard.press('ArrowDown')
  await expect(row('before.ts')).toBeFocused()
  expect(await orcaPage.evaluate(() => window.__store!.getState().openFiles.length)).toBe(0)
  await orcaPage.keyboard.press('Enter')
  await expect(rename).toBeFocused()
  await expect(rename).toHaveValue('before.ts')
  await rename.fill('after.ts')
  await orcaPage.keyboard.press('Enter')
  await expect(row('after.ts')).toBeVisible({ timeout: 20_000 })
  await expect(rename).toBeHidden()
  expect(existsSync(before)).toBe(false)
  expect(readFileSync(after, 'utf8')).toBe(contents)
  expect(await orcaPage.evaluate(() => window.__store!.getState().openFiles.length)).toBe(0)
})
