import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import {
  cursorLeftsOnLine,
  inlineBlameLineGeometry,
  inlineBlameOnLine
} from './desktop/renderer-probes/git-inline-blame'
import { waitForSessionReady } from './desktop/renderer-probes/store'

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(cwd) }
  }).trim()
}

async function openSampleInFolder(orcaPage: Page, root: string, filePath: string): Promise<void> {
  await orcaPage.evaluate(
    async ({ root, filePath }) => {
      const store = window.__store!
      await store.getState().updateSettings({
        floatingTerminalEnabled: false,
        uiLanguage: 'zh',
        editorWordWrap: true
      })
      const name = 'Blame cursor folder'
      const group = await window.api.projectGroups.create({
        name,
        parentPath: root,
        createdFrom: 'folder-scan'
      })
      await store.getState().fetchProjectGroups({ runtimeEnvironmentId: null, throwOnError: true })
      const folder = await store
        .getState()
        .createFolderWorkspace(
          { projectGroupId: group.id, name, folderPath: root },
          { runtimeEnvironmentId: null }
        )
      if (!folder) {
        throw new Error('folder workspace creation returned nothing')
      }
      const worktreeId = `folder:${folder.folderWorkspace.id}`
      store.getState().setActiveWorktree(worktreeId)
      store.getState().setRightSidebarOpen(false)
      store.getState().openFile({
        filePath,
        relativePath: 'cursor-repo/sample.ts',
        worktreeId,
        language: 'typescript',
        mode: 'edit'
      })
    },
    { root, filePath }
  )
}

type Snapshot = { line: number; column: number }

async function snapshot(orcaPage: Page): Promise<Snapshot> {
  return orcaPage.evaluate(() => {
    const value = window.__monacoEditorE2E!.snapshot()
    return {
      line: value.selection!.positionLineNumber,
      column: value.selection!.positionColumn
    }
  })
}

async function expectCursorAtLineEnd(orcaPage: Page, text: string, line: number): Promise<void> {
  await expect
    .poll(() => snapshot(orcaPage).then((value) => [value.line, value.column]))
    .toEqual([line, text.length + 1])
  const geometry = await inlineBlameLineGeometry(orcaPage, text)
  const [cursorLeft] = await cursorLeftsOnLine(orcaPage, geometry.centerY)
  expect(cursorLeft).toBeDefined()
  // Drawn right after the code, the annotation kept clear behind it.
  expect(Math.abs(cursorLeft - geometry.textRight)).toBeLessThanOrEqual(2)
  if (geometry.annotationLeft !== null) {
    expect(geometry.annotationLeft - cursorLeft).toBeGreaterThan(20)
  }
}

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
// editor.action.insertCursorAbove per platform.
const ADD_CURSOR_ABOVE =
  process.platform === 'darwin'
    ? 'Meta+Alt+ArrowUp'
    : process.platform === 'win32'
      ? 'Control+Alt+ArrowUp'
      : 'Shift+Alt+ArrowUp'
const ALPHA = 'const alpha = 1'
const BETA = 'const beta = 2'

test('the cursor line blame takes no editable position, as in GitLens', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: folder discovery, Monaco, and several Git reads need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-blame-cursor-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repo = path.join(root, 'cursor-repo')
  mkdirSync(repo)
  git(repo, 'init', '-b', 'main')
  git(repo, 'config', 'user.name', 'Orca Test')
  git(repo, 'config', 'user.email', 'orca@test.local')
  const sample = path.join(repo, 'sample.ts')
  writeFileSync(sample, [ALPHA, BETA, 'const gamma = 3', ''].join('\n'))
  git(repo, 'add', '.')
  git(repo, 'commit', '--author=Other Author <other@example.test>', '-m', 'Initial sample')

  await orcaPage.setViewportSize({ width: 1400, height: 900 })
  await waitForSessionReady(orcaPage)
  await openSampleInFolder(orcaPage, root, sample)
  const line = (text: string) =>
    orcaPage.locator('.monaco-editor .view-line').filter({ hasText: text })

  await line(BETA).click()
  const blameOn = (text: string) => () => inlineBlameOnLine(orcaPage, text)
  await expect.poll(blameOn(BETA), { timeout: 30_000 }).toContain('Initial sample')
  // The gap before the annotation is styling, not characters of its text.
  expect(await blameOn(BETA)()).toMatch(/^\S/)

  await orcaPage.keyboard.press('End')
  await expectCursorAtLineEnd(orcaPage, BETA, 2)

  // Clicks in the gap, on the annotation, and past it all land at the end of the code.
  const geometry = await inlineBlameLineGeometry(orcaPage, BETA)
  expect(geometry.annotationLeft).not.toBeNull()
  for (const x of [
    (geometry.textRight + geometry.annotationLeft!) / 2,
    geometry.annotationLeft! + 30,
    geometry.annotationRight! + 40
  ]) {
    await orcaPage.keyboard.press('Home')
    await orcaPage.mouse.click(x, geometry.centerY)
    await expectCursorAtLineEnd(orcaPage, BETA, 2)
  }

  // Arrow keys step straight past the annotation.
  await orcaPage.keyboard.press('ArrowRight')
  await expect
    .poll(() => snapshot(orcaPage).then((value) => [value.line, value.column]))
    .toEqual([3, 1])
  await orcaPage.keyboard.press('ArrowLeft')
  await expectCursorAtLineEnd(orcaPage, BETA, 2)

  // A second cursor at the end of another annotated line draws at its own code end too.
  await orcaPage.keyboard.press(ADD_CURSOR_ABOVE)
  await orcaPage.keyboard.press('End')
  await expect.poll(blameOn(ALPHA)).toContain('Initial sample')
  expect(await blameOn(BETA)()).toContain('Initial sample')
  for (const text of [ALPHA, BETA]) {
    const multi = await inlineBlameLineGeometry(orcaPage, text)
    const [left] = await cursorLeftsOnLine(orcaPage, multi.centerY)
    expect(Math.abs(left - multi.textRight)).toBeLessThanOrEqual(2)
    expect(multi.annotationLeft! - left).toBeGreaterThan(20)
  }
  await orcaPage.keyboard.press('Escape')

  // Typing at the end of the line appends to the code.
  await line(BETA).click()
  await orcaPage.keyboard.press('End')
  await orcaPage.keyboard.type('X')
  await expect(line(`${BETA}X`)).toHaveCount(1)
  await orcaPage.keyboard.press(`${MOD}+Z`)
  await expect(line(`${BETA}X`)).toHaveCount(0)

  // With word wrap on, a line that just fits keeps one row when the annotation appears on it.
  const wrapRows = (): Promise<number[]> =>
    orcaPage.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.monaco-editor .view-line')]
        .map((row) => row.textContent!.replaceAll('\u00a0', ' ').trim())
        .filter((text) => /^x+$/.test(text))
        .map((text) => text.length)
    )
  await orcaPage.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await orcaPage.keyboard.press('Enter')
  await orcaPage.keyboard.insertText('x'.repeat(400))
  await expect.poll(async () => (await wrapRows()).length).toBeGreaterThan(1)
  const long = 'x'.repeat(Math.max(...(await wrapRows())) - 4)
  await orcaPage.keyboard.press(`${MOD}+Z`)
  await expect.poll(wrapRows).toEqual([])
  await orcaPage.keyboard.insertText(long)
  await expect.poll(wrapRows).toEqual([long.length])
  await orcaPage.keyboard.press('ArrowUp')
  await orcaPage.keyboard.press('ArrowDown')
  await expect.poll(blameOn(long)).toContain('未提交的更改')
  expect(await wrapRows()).toEqual([long.length])

  // Without word wrap the cursor still draws at the code end and clicks on the annotation land
  // there.
  await orcaPage.evaluate(() =>
    window.__store!.getState().updateSettings({ editorWordWrap: false })
  )
  await line(BETA).click()
  await orcaPage.keyboard.press('End')
  await expect.poll(blameOn(BETA)).toContain('Initial sample')
  await expectCursorAtLineEnd(orcaPage, BETA, 2)
  const unwrapped = await inlineBlameLineGeometry(orcaPage, BETA)
  await orcaPage.keyboard.press('Home')
  await orcaPage.mouse.click(unwrapped.annotationLeft! + 30, unwrapped.centerY)
  await expectCursorAtLineEnd(orcaPage, BETA, 2)
})

test('the staged attribution follows an index rewrite that keeps the status row', async ({
  orcaPage,
  electronApp,
  registerPostElectronShutdownCleanup
}) => {
  // Why: folder discovery, Monaco, and the 15s Source Control status poll need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-blame-index-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repo = path.join(root, 'cursor-repo')
  mkdirSync(repo)
  git(repo, 'init', '-b', 'main')
  git(repo, 'config', 'user.name', 'Orca Test')
  git(repo, 'config', 'user.email', 'orca@test.local')
  const sample = path.join(repo, 'sample.ts')
  const text = (first: string, second: string) => [first, second, 'const gamma = 3', ''].join('\n')
  const firstEdit = 'const alphaEdited = 10'
  const secondEdit = 'const betaEdited = 20'
  writeFileSync(sample, text(ALPHA, BETA))
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'Initial sample')
  // The index holds the first edit; the working tree has both.
  writeFileSync(sample, text(firstEdit, BETA))
  git(repo, 'add', 'sample.ts')
  writeFileSync(sample, text(firstEdit, secondEdit))

  await orcaPage.setViewportSize({ width: 1400, height: 900 })
  await waitForSessionReady(orcaPage)
  await openSampleInFolder(orcaPage, root, sample)
  await orcaPage.evaluate(() => {
    const state = window.__store!.getState()
    state.setRightSidebarTab('source-control')
    state.setRightSidebarOpen(true)
  })
  await expect(
    orcaPage
      .locator('[data-testid="source-control-entry"][data-source-control-path="sample.ts"]')
      .first()
  ).toBeVisible({ timeout: 30_000 })
  const line = (lineText: string) =>
    orcaPage.locator('.monaco-editor .view-line').filter({ hasText: lineText })
  // Monaco in the hidden test window draws pending decorations when a mouse hit test reads the line.
  const blameOn = (lineText: string) => async () => {
    await line(lineText).hover({ position: { x: 4, y: 4 } })
    return inlineBlameOnLine(orcaPage, lineText)
  }

  await line(firstEdit).click()
  await expect.poll(blameOn(firstEdit), { timeout: 30_000 }).toContain('已暂存的更改')
  await line(secondEdit).click()
  await expect.poll(blameOn(secondEdit)).toContain('未提交的更改')

  // Restage in one index write: the second edit replaces the first, and both rows stay M +1 -1
  // while the staged row's indexOid advances to the new blob.
  const sampleRows = () =>
    orcaPage.evaluate(() =>
      Object.values(window.__store!.getState().gitStatusByWorktree).find((entries) =>
        entries.some((entry) => entry.path === 'sample.ts')
      )
    )
  const stripIndexOid = (rows: Awaited<ReturnType<typeof sampleRows>>) =>
    JSON.stringify(rows?.map(({ indexOid: _indexOid, ...rest }) => rest))
  const rowsBefore = await sampleRows()
  const stagedBefore = rowsBefore?.find(
    (entry) => entry.path === 'sample.ts' && entry.area === 'staged'
  )
  expect(stagedBefore).toBeDefined()
  const blob = execFileSync('git', ['-C', repo, 'hash-object', '-w', '--stdin'], {
    input: text(ALPHA, secondEdit),
    encoding: 'utf8',
    env: { ...process.env, GIT_CEILING_DIRECTORIES: root }
  }).trim()
  await electronApp.evaluate(({ ipcMain }) => {
    const handlers = Reflect.get(ipcMain, '_invokeHandlers')
    if (!(handlers instanceof Map)) {
      throw new Error('Electron ipcMain handlers map is unavailable')
    }
    Reflect.set(globalThis, '__orcaBlameIpcCalls', 0)
    const bump = () => {
      const count = Number(Reflect.get(globalThis, '__orcaBlameIpcCalls') ?? 0)
      Reflect.set(globalThis, '__orcaBlameIpcCalls', count + 1)
    }
    for (const channel of ['git:blame', 'runtime:call']) {
      const original = handlers.get(channel)
      if (typeof original !== 'function') {
        throw new Error(`${channel} handler is not registered`)
      }
      handlers.set(channel, (...callArgs: unknown[]) => {
        if (channel === 'git:blame') {
          bump()
        } else {
          const request = callArgs[1]
          if (
            request !== null &&
            typeof request === 'object' &&
            Reflect.get(request, 'method') === 'git.blame'
          ) {
            bump()
          }
        }
        return Reflect.apply(original, undefined, callArgs)
      })
    }
  })
  const blameCalls = () =>
    electronApp.evaluate(() => Number(Reflect.get(globalThis, '__orcaBlameIpcCalls') ?? -1))
  git(repo, 'update-index', '--cacheinfo', `100644,${blob},sample.ts`)
  // The editor keeps focus, so only the next status read can bring the new index text.
  await expect.poll(blameOn(secondEdit), { timeout: 40_000 }).toContain('已暂存的更改')
  const rowsAfter = await sampleRows()
  const stagedAfter = rowsAfter?.find(
    (entry) => entry.path === 'sample.ts' && entry.area === 'staged'
  )
  expect(stripIndexOid(rowsAfter)).toBe(stripIndexOid(rowsBefore))
  expect(stagedAfter?.indexOid).toBe(blob)
  expect(stagedAfter?.indexOid).not.toBe(stagedBefore?.indexOid)

  // The index rewrite above proves the wrapper sees real blame IPC; a status refresh whose
  // staged index OID stays the same must not request blame again.
  const blameCallsBeforeRefresh = await blameCalls()
  expect(blameCallsBeforeRefresh).toBeGreaterThan(0)
  writeFileSync(path.join(repo, 'untracked.txt'), 'status refresh\n')
  await expect
    .poll(
      () =>
        orcaPage.evaluate(() =>
          Object.values(window.__store!.getState().gitStatusByWorktree).some((entries) =>
            entries.some((entry) => entry.path === 'untracked.txt')
          )
        ),
      { timeout: 40_000 }
    )
    .toBe(true)
  const unchangedStaged = await sampleRows()
  const unchangedStagedRow = unchangedStaged?.find(
    (entry) => entry.path === 'sample.ts' && entry.area === 'staged'
  )
  expect(unchangedStagedRow?.indexOid).toBe(blob)
  expect(await blameCalls()).toBe(blameCallsBeforeRefresh)
})
