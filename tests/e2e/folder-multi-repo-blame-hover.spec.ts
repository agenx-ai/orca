import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import {
  hoverInlineBlame,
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

async function openFolderWorkspace(orcaPage: Page, folderPath: string): Promise<string> {
  return orcaPage.evaluate(async (folderPath) => {
    const store = window.__store!
    await store.getState().updateSettings({ floatingTerminalEnabled: false, uiLanguage: 'zh' })
    const name = 'Blame hover folder'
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
    const key = `folder:${folder.folderWorkspace.id}`
    store.getState().setActiveWorktree(key)
    store.getState().setRightSidebarOpen(false)
    return key
  }, folderPath)
}

async function openSample(orcaPage: Page, worktreeId: string, filePath: string): Promise<void> {
  await orcaPage.evaluate(
    ({ worktreeId, filePath }) => {
      window.__store?.getState().openFile({
        filePath,
        relativePath: 'hover-repo/sample.ts',
        worktreeId,
        language: 'typescript',
        mode: 'edit'
      })
    },
    { worktreeId, filePath }
  )
}

function activeDiffSource(orcaPage: Page): Promise<string | undefined> {
  return orcaPage.evaluate(() => {
    const state = window.__store!.getState()
    const file = state.openFiles.find((entry) => entry.id === state.activeFileId)
    return file?.mode === 'diff' ? file.diffSource : undefined
  })
}

function activeViewMode(orcaPage: Page): Promise<string | undefined> {
  return orcaPage.evaluate(() => {
    const state = window.__store!.getState()
    return state.activeFileId ? state.editorViewMode[state.activeFileId] : undefined
  })
}

const FILLER = Array.from({ length: 150 }, (_, index) => `const filler${index} = ${index}`)

function sampleText(lines: { top: string[]; filler0: string; bottom: string[] }): string {
  return [...lines.top, lines.filler0, ...FILLER.slice(1), ...lines.bottom, ''].join('\n')
}

test('inline blame hover shows commit details and the line change, and runs its links', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: folder discovery, Monaco, the TypeScript worker, and several Git reads need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-blame-hover-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repo = path.join(root, 'hover-repo')
  mkdirSync(repo)
  git(repo, 'init', '-b', 'main')
  git(repo, 'config', 'user.name', 'Orca Test')
  git(repo, 'config', 'user.email', 'orca@test.local')
  const sample = path.join(repo, 'sample.ts')
  writeFileSync(
    sample,
    sampleText({
      top: ['const alpha = 1', 'const beta = 2'],
      filler0: FILLER[0],
      bottom: ['const omega = 0']
    })
  )
  git(repo, 'add', '.')
  git(repo, 'commit', '--author=Other Author <other@example.test>', '-m', 'Initial sample')
  // One commit with two hunks far apart: the top lines and the last line.
  writeFileSync(
    sample,
    sampleText({
      top: ['const alpha = 1', '    const beta = 3', 'const gamma = alpha + 4'],
      filler0: FILLER[0],
      bottom: ['const omega = 9']
    })
  )
  git(repo, 'commit', '-am', 'feat: change beta', '-m', 'Body line one\nBody line two')
  const sha = git(repo, 'rev-parse', 'HEAD')
  const previousSha = git(repo, 'rev-parse', 'HEAD~1')
  // Uncommitted changes far apart too: the first filler line and a new last line.
  writeFileSync(
    sample,
    sampleText({
      top: ['const alpha = 1', '    const beta = 3', 'const gamma = alpha + 4'],
      filler0: 'const filler0 = 100',
      bottom: ['const omega = 9', 'const delta = 5']
    })
  )

  await orcaPage.setViewportSize({ width: 1400, height: 900 })
  await waitForSessionReady(orcaPage)
  await orcaPage.evaluate(() =>
    window.__store!.getState().updateSettings({ diffCollapseUnchangedRegions: false })
  )
  const workspaceKey = await openFolderWorkspace(orcaPage, root)
  await openSample(orcaPage, workspaceKey, sample)
  const blameOn = (text: string) => () => inlineBlameOnLine(orcaPage, text)
  const line = (text: string) =>
    orcaPage.locator('.monaco-editor .view-line').filter({ hasText: text })
  const hover = orcaPage.locator('.monaco-editor .monaco-hover:visible')
  const blameHover = (text: string) => hover.filter({ hasText: text })
  const modifiedLine = (text: string) =>
    orcaPage.locator('.modified-in-monaco-diff-editor .view-line').filter({ hasText: text })

  // Modified line: details then the old and new line in one card, both revisions linked.
  await line('const beta').click()
  await expect.poll(blameOn('const beta'), { timeout: 30_000 }).toContain('你, ')
  await expect.poll(blameOn('const beta')).toContain('feat: change beta')
  await hoverInlineBlame(orcaPage, 'const beta')
  await expect(hover).toContainText('Body line one', { timeout: 30_000 })
  await expect(hover).toContainText('+const beta = 3')
  await expect(hover).toHaveCount(1)
  await expect(hover).toContainText('Body line two')
  await expect(hover.getByText('你', { exact: true })).toBeVisible()
  await expect(hover).toContainText('-const beta = 2')
  await expect(hover).toContainText(`更改 ${previousSha.slice(0, 7)} ⟷ ${sha.slice(0, 7)}`)
  await expect(hover.locator('a[title="在 Git Graph 中打开"]')).toHaveCount(1)
  await expect(hover.locator('a[title="在远程上打开提交"]')).toHaveCount(0)

  await orcaPage.evaluate(() => window.api.ui.writeClipboardText(''))
  await hover.locator('a[title="复制 SHA"]').click()
  await expect.poll(() => orcaPage.evaluate(() => window.api.ui.readClipboardText())).toBe(sha)

  // Added line: only the new line, credited to the commit that added it.
  await line('const gamma').click()
  await expect.poll(blameOn('const gamma'), { timeout: 30_000 }).toContain('feat: change beta')
  await hoverInlineBlame(orcaPage, 'const gamma')
  await expect(hover).toContainText('+const gamma = alpha + 4', { timeout: 30_000 })
  await expect(hover).toContainText(`${sha.slice(0, 7)} 中新增的更改`)
  await expect(hover).not.toContainText('-const')

  // The line's last character shares the annotation's hover range; leaving drops the blame.
  await line('const gamma').getByText('4', { exact: true }).hover()
  await expect(blameHover('中新增的更改')).toHaveCount(0, { timeout: 30_000 })
  await hoverInlineBlame(orcaPage, 'const gamma')
  await expect(blameHover('中新增的更改')).toHaveCount(1, { timeout: 30_000 })
  // The blank space past the annotation is not part of it.
  const gamma = await inlineBlameLineGeometry(orcaPage, 'const gamma')
  await orcaPage.mouse.move(gamma.annotationRight! + 40, gamma.centerY)
  await expect(blameHover('中新增的更改')).toHaveCount(0, { timeout: 30_000 })

  // Code on the annotated line shows only the language hover.
  await line('const gamma').getByText('alpha', { exact: true }).hover()
  await expect(hover).toContainText('const alpha = 1', { timeout: 30_000 })
  await expect(hover).not.toContainText('feat: change beta')
  await expect(hover).not.toContainText('中新增的更改')

  // Uncommitted line: "you", the working-tree label, and only "Open Changes", which shows the
  // editor's Changes view at this line rather than at its first change.
  // Click mid-editor, clear of the last hover, then go to the last line.
  await orcaPage.keyboard.press('Escape')
  await expect(hover).toHaveCount(0)
  const box = await orcaPage.locator('.monaco-editor:visible').first().boundingBox()
  expect(box).not.toBeNull()
  await orcaPage.mouse.click(box!.x + 120, box!.y + box!.height / 2)
  await orcaPage.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await orcaPage.keyboard.press('ArrowUp')
  await expect.poll(blameOn('const delta'), { timeout: 30_000 }).toContain('未提交的更改')
  await hoverInlineBlame(orcaPage, 'const delta')
  await expect(hover).toContainText('未提交的更改', { timeout: 30_000 })
  await expect(hover.getByText('你', { exact: true })).toBeVisible()
  await expect(hover.locator('a[data-href^="command:orca.gitBlame."]')).toHaveCount(1)
  await hover.locator('a[title="打开更改"]').click()
  await expect.poll(() => activeViewMode(orcaPage), { timeout: 30_000 }).toBe('changes')
  await expect(modifiedLine('const delta = 5')).toBeVisible({ timeout: 30_000 })
  await expect(modifiedLine('const filler0 = 100')).toHaveCount(0)
  await orcaPage.evaluate(() => {
    const state = window.__store!.getState()
    state.setEditorViewMode(state.activeFileId!, 'edit')
  })

  // A commit's "Open Changes" opens that commit's diff of this file at the hovered line, which is
  // its second hunk.
  // The editor comes back at the view it had, with the bottom of the file in sight.
  await expect.poll(blameOn('const delta'), { timeout: 30_000 }).toContain('未提交的更改')
  await line('const omega').click()
  await expect.poll(blameOn('const omega'), { timeout: 30_000 }).toContain('feat: change beta')
  await hoverInlineBlame(orcaPage, 'const omega')
  await expect(hover).toContainText('+const omega = 9', { timeout: 30_000 })
  await hover.locator('a[title="打开与上一修订版本的更改比较"]').first().click()
  await expect.poll(() => activeDiffSource(orcaPage), { timeout: 30_000 }).toBe('commit')
  await expect(modifiedLine('const omega = 9')).toBeVisible({ timeout: 30_000 })
  await expect(modifiedLine('const beta = 3')).toHaveCount(0)
  await expect
    .poll(() => orcaPage.evaluate(() => window.__store!.getState().pendingEditorReveal))
    .toBeNull()
})

function activeFile(orcaPage: Page) {
  return orcaPage.evaluate(() => {
    const state = window.__store!.getState()
    const file = state.openFiles.find((entry) => entry.id === state.activeFileId)
    return file
      ? {
          readOnly: file.readOnly,
          revision: file.gitRevision?.oid,
          path: file.gitRevision?.path,
          cursorLine: state.editorCursorLine[file.id]
        }
      : null
  })
}

test('blame prior to a change opens the parent revision read-only, with its own blame', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: folder discovery, Monaco, and Git reads for three editors need CI headroom.
  test.setTimeout(300_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-blame-prior-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repo = path.join(root, 'hover-repo')
  mkdirSync(repo)
  git(repo, 'init', '-b', 'main')
  git(repo, 'config', 'user.name', 'Orca Test')
  git(repo, 'config', 'user.email', 'orca@test.local')
  const older = path.join(repo, 'older.ts')
  writeFileSync(older, 'const alpha = 1\nconst beta = 1\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '--author=Other Author <other@example.test>', '-m', 'Initial sample')
  const rootSha = git(repo, 'rev-parse', 'HEAD')
  // Renamed and edited in one commit: the revision before it only has the old path.
  git(repo, 'mv', 'older.ts', 'sample.ts')
  const sample = path.join(repo, 'sample.ts')
  writeFileSync(sample, 'const alpha = 1\nconst beta = 2\n')
  git(repo, 'commit', '-am', 'feat: rename and change beta')
  const renameSha = git(repo, 'rev-parse', 'HEAD')
  writeFileSync(sample, 'const alpha = 1\nconst beta = 3\n')
  git(repo, 'commit', '-am', 'feat: change beta again')
  // An uncommitted line above moves the working line away from its committed line number.
  const working = 'const top = 0\nconst alpha = 1\nconst beta = 3\n'
  writeFileSync(sample, working)

  await orcaPage.setViewportSize({ width: 1400, height: 900 })
  await waitForSessionReady(orcaPage)
  const workspaceKey = await openFolderWorkspace(orcaPage, root)
  await openSample(orcaPage, workspaceKey, sample)
  const blameOn = (text: string) => () => inlineBlameOnLine(orcaPage, text)
  const line = (text: string) =>
    orcaPage.locator('.monaco-editor .view-line').filter({ hasText: text })
  const hover = orcaPage.locator('.monaco-editor .monaco-hover:visible')
  const blamePrior = hover.locator('a[title="打开此更改之前的追溯"]')
  const noParent = hover.locator('span[title="打开此更改之前的追溯（此提交没有父提交）"]')

  // A line from the root commit has no revision before it.
  await line('const alpha').click()
  await expect.poll(blameOn('const alpha'), { timeout: 30_000 }).toContain('Initial sample')
  await hoverInlineBlame(orcaPage, 'const alpha')
  await expect(hover).toContainText('Initial sample', { timeout: 30_000 })
  await expect(noParent).toHaveCount(1)
  await expect(blamePrior).toHaveCount(0)
  await orcaPage.keyboard.press('Escape')

  await line('const beta = 3').click()
  await expect
    .poll(blameOn('const beta = 3'), { timeout: 30_000 })
    .toContain('feat: change beta again')
  await hoverInlineBlame(orcaPage, 'const beta = 3')
  await expect(blamePrior).toHaveCount(1, { timeout: 30_000 })
  await blamePrior.click()

  // The parent revision, read-only, at the line's committed line number, with its own blame.
  await expect
    .poll(() => activeFile(orcaPage), { timeout: 30_000 })
    .toEqual({ readOnly: true, revision: renameSha, path: 'sample.ts', cursorLine: 2 })
  await expect(
    orcaPage.getByText(`sample.ts (${renameSha.slice(0, 7)})`, { exact: true }).first()
  ).toBeVisible()
  await expect
    .poll(blameOn('const beta = 2'), { timeout: 30_000 })
    .toContain('feat: rename and change beta')

  // Typing and saving change neither the revision nor the working file at its path.
  await line('const beta = 2').click()
  await orcaPage.keyboard.type('typed')
  await orcaPage.keyboard.press('Control+s')
  await orcaPage.keyboard.press('Escape')
  await expect(line('const beta = 2')).toHaveText('const beta = 2')
  expect(
    await orcaPage.evaluate(() => {
      const state = window.__store!.getState()
      const file = state.openFiles.find((entry) => entry.id === state.activeFileId)
      return { dirty: file?.isDirty, draft: file ? state.editorDrafts[file.id] : 'no tab' }
    })
  ).toEqual({ dirty: false, draft: undefined })
  expect(readFileSync(sample, 'utf8')).toBe(working)

  // Its own hover keeps tracing back, across the rename to the old path.
  await hoverInlineBlame(orcaPage, 'const beta = 2')
  await expect(hover).toContainText('feat: rename and change beta', { timeout: 30_000 })
  await expect(blamePrior).toHaveCount(1, { timeout: 30_000 })
  await blamePrior.click()
  await expect
    .poll(() => activeFile(orcaPage), { timeout: 30_000 })
    .toEqual({ readOnly: true, revision: rootSha, path: 'older.ts', cursorLine: 2 })
  await expect(
    orcaPage.getByText(`older.ts (${rootSha.slice(0, 7)})`, { exact: true }).first()
  ).toBeVisible()
  await expect.poll(blameOn('const beta = 1'), { timeout: 30_000 }).toContain('Other Author')
  await expect.poll(blameOn('const beta = 1')).toContain('Initial sample')

  // The root commit has nothing further back.
  await hoverInlineBlame(orcaPage, 'const beta = 1')
  await expect(hover).toContainText('Initial sample', { timeout: 30_000 })
  await expect(noParent).toHaveCount(1)
  await expect(blamePrior).toHaveCount(0)
  expect(existsSync(older)).toBe(false)
})
