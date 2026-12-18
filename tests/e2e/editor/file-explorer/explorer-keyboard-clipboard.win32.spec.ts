import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { windowsPowerShellPath } from '@orca/process-host/windows-system-binary'
import { expect } from '@stablyai/playwright-test'
import { test } from './file-explorer-workspace-fixture'

test.skip(process.platform !== 'win32', 'Windows Explorer keyboard and clipboard behavior')

test('renames a Windows Explorer row with F2 and activates rows with Enter', async ({
  orcaPage,
  explorerWorkspace: { root, open, row, shell }
}) => {
  const folder = path.join(root, 'folder')
  const before = path.join(folder, 'before.txt')
  const after = path.join(folder, 'after.txt')
  const contents = 'opened through Windows Enter\n'
  mkdirSync(folder)
  writeFileSync(before, contents)
  await open()

  const folderRow = row('folder')
  const rename = shell.getByRole('textbox', { name: 'Rename', exact: true })
  const editor = orcaPage.locator('.monaco-editor:visible .view-lines')
  await folderRow.click()
  await expect(row('before.txt')).toBeVisible()
  await expect(folderRow).toBeFocused()
  await orcaPage.keyboard.press('Enter')
  await expect(row('before.txt')).toBeHidden()
  await orcaPage.keyboard.press('Enter')
  await expect(row('before.txt')).toBeVisible()

  await orcaPage.keyboard.press('ArrowDown')
  await expect(row('before.txt')).toBeFocused()
  await orcaPage.keyboard.press('F2')
  await expect(rename).toBeFocused()
  await expect(rename).toHaveValue('before.txt')
  await rename.fill('after.txt')
  await orcaPage.keyboard.press('Enter')
  await expect(row('after.txt')).toBeVisible()
  expect(existsSync(before)).toBe(false)
  expect(readFileSync(after, 'utf8')).toBe(contents)

  await folderRow.focus()
  await orcaPage.keyboard.press('ArrowDown')
  await expect(row('after.txt')).toBeFocused()
  await expect(editor.filter({ hasText: contents.trim() })).toHaveCount(0)
  await orcaPage.keyboard.press('Enter')
  await expect(editor).toContainText(contents.trim())
  await expect(rename).toBeHidden()
})

test.describe('native Windows clipboard', () => {
  // Electron profiles do not isolate the OS clipboard. Opt in only on a dedicated Windows E2E session.
  test.skip(
    process.env.ORCA_E2E_ISOLATED_WINDOWS_CLIPBOARD !== '1',
    'Requires ORCA_E2E_ISOLATED_WINDOWS_CLIPBOARD=1 in an isolated Windows session'
  )

  test('pastes real Windows files and a screenshot into the selected Explorer destination', async ({
    electronApp,
    orcaPage,
    registerPostElectronShutdownCleanup,
    explorerWorkspace: { root, open, row }
  }) => {
    const source = mkdtempSync(path.join(os.tmpdir(), 'orca-explorer-clipboard-'))
    registerPostElectronShutdownCleanup(async () =>
      rmSync(source, { recursive: true, force: true })
    )
    const file = path.join(source, '剪貼簿.txt')
    const directory = path.join(source, '資料')
    const destination = path.join(root, 'imports')
    mkdirSync(directory)
    mkdirSync(destination)
    writeFileSync(file, 'standalone clipboard file\n')
    writeFileSync(path.join(directory, '內文.txt'), 'clipboard folder child\n')
    writeFileSync(path.join(destination, 'anchor.txt'), 'paste beside this file\n')
    await open()

    try {
      await row('imports').click()
      await expect(row('imports')).toBeFocused()
      await electronApp.evaluate(
        (_electron, { powershell, paths }) => {
          // Set-Clipboard publishes CF_HDROP; Electron writeBuffer cannot publish this built-in format.
          process
            .getBuiltinModule('node:child_process')
            .execFileSync(
              powershell,
              [
                '-NoProfile',
                '-NonInteractive',
                '-Command',
                '$files = ConvertFrom-Json $env:ORCA_E2E_FILE_DROP_PATHS; Set-Clipboard -LiteralPath $files -ErrorAction Stop'
              ],
              {
                env: { ...process.env, ORCA_E2E_FILE_DROP_PATHS: JSON.stringify(paths) },
                timeout: 10_000,
                windowsHide: true
              }
            )
        },
        { powershell: windowsPowerShellPath(), paths: [file, directory] }
      )
      await orcaPage.keyboard.press('Control+V')
      await expect(row('剪貼簿.txt')).toBeVisible()
      await row('資料').click()
      await expect(row('內文.txt')).toBeVisible()
      expect(readFileSync(path.join(destination, '剪貼簿.txt'), 'utf8')).toBe(
        'standalone clipboard file\n'
      )
      expect(readFileSync(path.join(destination, '資料', '內文.txt'), 'utf8')).toBe(
        'clipboard folder child\n'
      )

      await row('anchor.txt').click()
      await expect(row('anchor.txt')).toBeFocused()
      const pixels = [0, 0, 255, 255, 0, 255, 0, 255]
      await electronApp.evaluate(async ({ clipboard, ClipboardItem, nativeImage }, bitmap) => {
        const image = nativeImage.createFromBitmap(Buffer.from(bitmap), { width: 2, height: 1 })
        await clipboard.write([
          new ClipboardItem({
            'image/png': new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' })
          })
        ])
      }, pixels)
      await orcaPage.keyboard.press('Control+V')

      const pngFiles = () => readdirSync(destination).filter((name) => name.endsWith('.png'))
      await expect.poll(pngFiles).toHaveLength(1)
      const [pngName] = pngFiles()
      await expect(row(pngName)).toBeVisible()
      const pngPath = path.join(destination, pngName)
      expect(readFileSync(pngPath).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      const decoded = await electronApp.evaluate(({ nativeImage }, imagePath) => {
        const image = nativeImage.createFromPath(imagePath)
        return { size: image.getSize(), pixels: [...image.toBitmap()] }
      }, pngPath)
      expect(decoded).toEqual({ size: { width: 2, height: 1 }, pixels })
    } finally {
      await electronApp.evaluate(({ clipboard }) => clipboard.clear())
    }
  })
})
