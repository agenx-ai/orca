import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@stablyai/playwright-test'
import { expect } from '@stablyai/playwright-test'
import { test } from './file-explorer/file-explorer-workspace-fixture'
import { waitForSessionReady } from '../desktop/renderer-probes/store'
import {
  cleanupGoldenWorktree,
  createGoldenWorktree,
  openGoldenSourceControl
} from '../golden-journeys/golden-source-control'

// The explorer workspace fixture defaults to no seeded repo; the two golden-worktree tests need it.
test.use({ seedTestRepo: true })

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(cwd) }
  }).trim()
}

async function setAppTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.evaluate(async (nextTheme) => {
    await window.__store!.getState().updateSettings({ theme: nextTheme })
  }, theme)
  await expect
    .poll(() => page.evaluate(() => document.documentElement.classList.contains('dark')))
    .toBe(theme === 'dark')
}

async function openWorkingFile(
  page: Page,
  worktreePath: string,
  relativePath: string,
  language: string
): Promise<void> {
  const worktreeId = await page.evaluate(() => {
    const state = window.__store!.getState()
    return state.activeWorktreeId
  })
  if (!worktreeId) {
    throw new Error('No active worktree for opening the working file')
  }
  const filePath = path.join(worktreePath, relativePath)
  await page.evaluate(
    ({ filePath, relativePath, worktreeId, language }) => {
      window
        .__store!.getState()
        .openFile(
          { filePath, relativePath, worktreeId, language, mode: 'edit' },
          { preview: false, focusEditor: true }
        )
    },
    { filePath, relativePath, worktreeId, language }
  )
}

type GutterMark = {
  borderLeftColor: string
  borderLeftWidth: string
  beforeBackground: string
  afterContent: string
  afterBorderLeftColor: string
  afterBorderLeftWidth: string
  display: string
  visibility: string
  opacity: string
  width: number
  height: number
}

async function readQuickDiffGutter(page: Page): Promise<{
  add: GutterMark | null
  modify: GutterMark | null
  delete: GutterMark | null
}> {
  return page.evaluate(() => {
    const read = (type: 'add' | 'modify' | 'delete'): GutterMark | null => {
      const element = document.querySelector<HTMLElement>(
        `.monaco-editor .margin-view-overlays .orca-quick-diff-${type}`
      )
      if (!element) {
        return null
      }
      const style = getComputedStyle(element)
      const before = getComputedStyle(element, '::before')
      const after = getComputedStyle(element, '::after')
      const rect = element.getBoundingClientRect()
      return {
        borderLeftColor: style.borderLeftColor,
        borderLeftWidth: style.borderLeftWidth,
        beforeBackground: before.backgroundColor,
        afterContent: after.content,
        afterBorderLeftColor: after.borderLeftColor,
        afterBorderLeftWidth: after.borderLeftWidth,
        display: style.display,
        visibility: style.visibility,
        opacity: style.opacity,
        width: rect.width,
        height: rect.height
      }
    }
    return { add: read('add'), modify: read('modify'), delete: read('delete') }
  })
}

const QUICK_DIFF_COLORS = {
  light: {
    add: 'rgb(72, 152, 93)',
    modify: 'rgb(32, 144, 211)',
    delete: 'rgb(229, 20, 0)'
  },
  dark: {
    add: 'rgb(72, 126, 2)',
    modify: 'rgb(27, 129, 168)',
    delete: 'rgb(241, 76, 76)'
  }
} as const

function expectGutterMarkVisible(mark: GutterMark | null, label: string): GutterMark {
  expect(mark, label).not.toBeNull()
  const value = mark!
  expect(value.display, label).not.toBe('none')
  expect(value.visibility, label).toBe('visible')
  expect(value.opacity, label).toBe('1')
  expect(value.height, label).toBeGreaterThan(0)
  return value
}

type BlameAppearance = {
  count: number
  text: string
  color: string
  backgroundImage: string
  width: number
  height: number
  editorTextColor: string | null
  editorBackgroundColor: string | null
  visibleTextCount: number
}

async function readWholeFileBlameAppearance(page: Page): Promise<BlameAppearance | null> {
  return page.evaluate(() => {
    const spans = [
      ...document.querySelectorAll<HTMLElement>('.monaco-editor .view-lines .orca-git-blame-file')
    ]
    if (spans.length === 0) {
      return null
    }
    const withText = spans.filter(
      (span) => span.getBoundingClientRect().width > 0 && (span.textContent ?? '').trim().length > 0
    )
    const span = withText[0] ?? spans.find((entry) => entry.getBoundingClientRect().width > 0)
    if (!span) {
      return null
    }
    const style = getComputedStyle(span)
    const rect = span.getBoundingClientRect()
    const lines = span.closest<HTMLElement>('.view-lines')
    const background = document.querySelector<HTMLElement>(
      '.monaco-editor .monaco-editor-background'
    )
    return {
      count: spans.length,
      text: span.textContent ?? '',
      color: style.color,
      backgroundImage: style.backgroundImage,
      width: rect.width,
      height: rect.height,
      editorTextColor: lines ? getComputedStyle(lines).color : null,
      editorBackgroundColor: background ? getComputedStyle(background).backgroundColor : null,
      visibleTextCount: withText.length
    }
  })
}

function backgroundImageHasColor(
  image: string,
  expected: { r: number; g: number; b: number; a: number }
): boolean {
  for (const match of image.matchAll(/rgba?\(([^)]+)\)/g)) {
    const parts = match[1]
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number)
    if (parts.length < 3) {
      continue
    }
    const [r, g, b, a = 1] = parts
    if (
      Math.abs(r - expected.r) <= 0.5 &&
      Math.abs(g - expected.g) <= 0.5 &&
      Math.abs(b - expected.b) <= 0.5 &&
      Math.abs(a - expected.a) <= 0.003
    ) {
      return true
    }
  }
  return false
}

const BLAME_APPEARANCE = {
  light: {
    color: 'rgb(116, 116, 116)',
    background: { r: 0, g: 0, b: 0, a: 0x0c / 255 }
  },
  dark: {
    color: 'rgb(190, 190, 190)',
    background: { r: 255, g: 255, b: 255, a: 0x13 / 255 }
  }
} as const

type HeaderCopyLayout = {
  path: {
    tagName: string
    className: string
    x: number
    width: number
    height: number
    scrollWidth: number
    clientWidth: number
    scrollLeft: number
    display: string
    visibility: string
  }
  row: { x: number; width: number; height: number; gap: number } | null
  toast: {
    className: string
    display: string
    opacity: string
    x: number
    width: number
    height: number
  }
  file: { text: string; width: number; left: number; right: number } | null
}

function visibleFileWidth(layout: HeaderCopyLayout): number {
  if (!layout.file) {
    return 0
  }
  const pathRight = layout.path.x + layout.path.width
  return Math.max(
    0,
    Math.min(layout.file.right, pathRight) - Math.max(layout.file.left, layout.path.x)
  )
}

async function readHeaderCopyLayout(page: Page): Promise<HeaderCopyLayout> {
  return page.evaluate(() => {
    const header = [...document.querySelectorAll<HTMLElement>('.editor-header')].find(
      (element) => element.getBoundingClientRect().width > 0
    )
    if (!header) {
      throw new Error('No visible editor header')
    }
    const pathElement = header.querySelector<HTMLElement>('.editor-header-path')
    const toast = header.querySelector<HTMLElement>('.editor-header-copy-toast')
    if (!pathElement || !toast) {
      throw new Error('Editor header path or copy toast is missing')
    }
    const pathRect = pathElement.getBoundingClientRect()
    const toastRect = toast.getBoundingClientRect()
    const row = pathElement.closest<HTMLElement>('.editor-header-path-row')
    const rowRect = row?.getBoundingClientRect()
    const file = header.querySelector<HTMLElement>('.editor-header-path-file')
    const fileRect = file?.getBoundingClientRect()
    const pathStyle = getComputedStyle(pathElement)
    const toastStyle = getComputedStyle(toast)
    return {
      path: {
        tagName: pathElement.tagName,
        className: pathElement.className,
        x: pathRect.x,
        width: pathRect.width,
        height: pathRect.height,
        scrollWidth: pathElement.scrollWidth,
        clientWidth: pathElement.clientWidth,
        scrollLeft: pathElement.scrollLeft,
        display: pathStyle.display,
        visibility: pathStyle.visibility
      },
      row:
        row && rowRect
          ? {
              x: rowRect.x,
              width: rowRect.width,
              height: rowRect.height,
              gap: Number.parseFloat(getComputedStyle(row).columnGap) || 0
            }
          : null,
      toast: {
        className: toast.className,
        display: toastStyle.display,
        opacity: toastStyle.opacity,
        x: toastRect.x,
        width: toastRect.width,
        height: toastRect.height
      },
      file:
        file && fileRect
          ? {
              text: file.textContent ?? '',
              width: fileRect.width,
              left: fileRect.left,
              right: fileRect.right
            }
          : null
    }
  })
}

test('quick diff gutter marks use three vs code theme colors and stay visible in light and dark themes', async ({
  orcaPage,
  testRepoPath,
  registerPostElectronShutdownCleanup
}) => {
  // Why: creating a golden worktree and checking Monaco colors in two themes needs several Electron round-trips.
  test.setTimeout(240_000)
  const fixture = createGoldenWorktree(testRepoPath, 'quick-diff-colors')
  registerPostElectronShutdownCleanup(async () => cleanupGoldenWorktree(testRepoPath, fixture))

  const relativePath = 'src/quick-diff-sample.ts'
  const filePath = path.join(fixture.worktreePath, relativePath)
  writeFileSync(
    filePath,
    [
      'export const keepTop = 1',
      'export const deletedOnlyLine = 2',
      "export const anchorAfterDeleteA = 'a'",
      "export const anchorAfterDeleteB = 'b'",
      "export const anchorAfterDeleteC = 'c'",
      "export const anchorBeforeModifyA = 'd'",
      'export const modifiedOnlyLine = 3',
      'export const keepBottom = 4',
      ''
    ].join('\n')
  )
  git(fixture.worktreePath, 'add', relativePath)
  writeFileSync(
    filePath,
    [
      'export const keepTop = 1',
      "export const anchorAfterDeleteA = 'a'",
      "export const anchorAfterDeleteB = 'b'",
      'export const addedOnlyLine = 4',
      "export const anchorAfterDeleteC = 'c'",
      "export const anchorBeforeModifyA = 'd'",
      'export const modifiedOnlyLine = 30',
      'export const keepBottom = 4',
      ''
    ].join('\n')
  )

  await orcaPage.setViewportSize({ width: 1280, height: 820 })
  await waitForSessionReady(orcaPage)
  await openGoldenSourceControl(orcaPage, testRepoPath, fixture)
  await openWorkingFile(orcaPage, fixture.worktreePath, relativePath, 'typescript')

  const editor = orcaPage.locator('.monaco-editor:visible').first()
  await expect(editor.locator('.view-lines')).toContainText('export const modifiedOnlyLine = 30', {
    timeout: 30_000
  })
  await setAppTheme(orcaPage, 'light')
  // Focusing the editor loads the index baseline that draws the quick diff marks.
  await editor.locator('.view-lines').click()
  await expect
    .poll(
      async () => {
        const gutter = await readQuickDiffGutter(orcaPage)
        return Boolean(gutter.add && gutter.modify && gutter.delete)
      },
      { timeout: 30_000 }
    )
    .toBe(true)

  const lightGutter = await readQuickDiffGutter(orcaPage)
  const lightAdd = expectGutterMarkVisible(lightGutter.add, 'light add mark')
  const lightModify = expectGutterMarkVisible(lightGutter.modify, 'light modify mark')
  const lightDelete = expectGutterMarkVisible(lightGutter.delete, 'light delete mark')
  expect(lightAdd.borderLeftColor).toBe(QUICK_DIFF_COLORS.light.add)
  expect(lightAdd.borderLeftWidth).toBe('3px')
  expect(lightAdd.beforeBackground).toBe(QUICK_DIFF_COLORS.light.add)
  expect(lightAdd.width).toBeGreaterThan(0)
  expect(lightModify.borderLeftColor).toBe(QUICK_DIFF_COLORS.light.modify)
  expect(lightModify.borderLeftWidth).toBe('3px')
  expect(lightModify.beforeBackground).toBe(QUICK_DIFF_COLORS.light.modify)
  expect(lightModify.width).toBeGreaterThan(0)
  expect(lightDelete.beforeBackground).toBe(QUICK_DIFF_COLORS.light.delete)
  expect(lightDelete.afterContent).toBe('""')
  expect(lightDelete.afterBorderLeftColor).toBe(QUICK_DIFF_COLORS.light.delete)
  expect(lightDelete.afterBorderLeftWidth).toBe('4px')
  expect(
    new Set([
      lightAdd.borderLeftColor,
      lightModify.borderLeftColor,
      lightDelete.afterBorderLeftColor
    ]).size
  ).toBe(3)

  await setAppTheme(orcaPage, 'dark')
  await expect
    .poll(
      async () => {
        const gutter = await readQuickDiffGutter(orcaPage)
        return gutter.add?.borderLeftColor ?? null
      },
      { timeout: 15_000 }
    )
    .toBe(QUICK_DIFF_COLORS.dark.add)
  const darkGutter = await readQuickDiffGutter(orcaPage)
  const darkAdd = expectGutterMarkVisible(darkGutter.add, 'dark add mark')
  const darkModify = expectGutterMarkVisible(darkGutter.modify, 'dark modify mark')
  const darkDelete = expectGutterMarkVisible(darkGutter.delete, 'dark delete mark')
  expect(darkAdd.borderLeftColor).toBe(QUICK_DIFF_COLORS.dark.add)
  expect(darkAdd.beforeBackground).toBe(QUICK_DIFF_COLORS.dark.add)
  expect(darkModify.borderLeftColor).toBe(QUICK_DIFF_COLORS.dark.modify)
  expect(darkModify.beforeBackground).toBe(QUICK_DIFF_COLORS.dark.modify)
  expect(darkDelete.beforeBackground).toBe(QUICK_DIFF_COLORS.dark.delete)
  expect(darkDelete.afterBorderLeftColor).toBe(QUICK_DIFF_COLORS.dark.delete)
  expect(darkDelete.afterContent).toBe('""')
  expect(
    new Set([darkAdd.borderLeftColor, darkModify.borderLeftColor, darkDelete.afterBorderLeftColor])
      .size
  ).toBe(3)
  for (const colorType of ['add', 'modify', 'delete'] as const) {
    const lightColor =
      colorType === 'delete'
        ? lightDelete.afterBorderLeftColor
        : colorType === 'add'
          ? lightAdd.borderLeftColor
          : lightModify.borderLeftColor
    const darkColor =
      colorType === 'delete'
        ? darkDelete.afterBorderLeftColor
        : colorType === 'add'
          ? darkAdd.borderLeftColor
          : darkModify.borderLeftColor
    expect(lightColor).not.toBe(darkColor)
  }
})

test('whole file blame column uses dedicated foreground and background colors in light and dark themes', async ({
  orcaPage,
  testRepoPath,
  registerPostElectronShutdownCleanup
}) => {
  // Why: creating a golden worktree and checking whole-file blame colors in two themes needs Electron round-trips.
  test.setTimeout(240_000)
  const fixture = createGoldenWorktree(testRepoPath, 'file-blame-colors')
  registerPostElectronShutdownCleanup(async () => cleanupGoldenWorktree(testRepoPath, fixture))

  const relativePath = 'src/blame-sample.ts'
  const filePath = path.join(fixture.worktreePath, relativePath)
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, 'export const alpha = 1\nexport const beta = 2\n')
  git(fixture.worktreePath, 'add', relativePath)
  git(fixture.worktreePath, 'commit', '-m', 'Add whole file blame sample')

  await orcaPage.setViewportSize({ width: 1280, height: 820 })
  await waitForSessionReady(orcaPage)
  await openGoldenSourceControl(orcaPage, testRepoPath, fixture)
  await openWorkingFile(orcaPage, fixture.worktreePath, relativePath, 'typescript')

  const editor = orcaPage.locator('.monaco-editor:visible').first()
  await expect(editor.locator('.view-lines')).toContainText('export const alpha = 1', {
    timeout: 30_000
  })
  await setAppTheme(orcaPage, 'light')
  const toggleFileBlame = orcaPage.getByRole('button', { name: 'Toggle File Blame' })
  await expect(toggleFileBlame).toBeVisible({ timeout: 30_000 })
  await expect(toggleFileBlame).toBeEnabled({ timeout: 30_000 })
  await toggleFileBlame.click()
  await expect
    .poll(async () => (await readWholeFileBlameAppearance(orcaPage))?.color ?? null, {
      timeout: 30_000
    })
    .toBe(BLAME_APPEARANCE.light.color)

  const lightBlame = await readWholeFileBlameAppearance(orcaPage)
  if (!lightBlame) {
    throw new Error('Whole-file blame annotation is missing')
  }
  expect(lightBlame.visibleTextCount).toBeGreaterThan(0)
  expect(lightBlame.width).toBeGreaterThan(0)
  expect(lightBlame.height).toBeGreaterThan(0)
  expect(lightBlame.color).toBe(BLAME_APPEARANCE.light.color)
  expect(
    backgroundImageHasColor(lightBlame.backgroundImage, BLAME_APPEARANCE.light.background)
  ).toBe(true)
  expect(lightBlame.editorTextColor).not.toBeNull()
  expect(lightBlame.editorTextColor).not.toBe(lightBlame.color)
  expect(lightBlame.backgroundImage).not.toBe('none')

  await setAppTheme(orcaPage, 'dark')
  await expect
    .poll(async () => (await readWholeFileBlameAppearance(orcaPage))?.color ?? null, {
      timeout: 15_000
    })
    .toBe(BLAME_APPEARANCE.dark.color)
  const darkBlame = await readWholeFileBlameAppearance(orcaPage)
  if (!darkBlame) {
    throw new Error('Whole-file blame annotation disappeared in the dark theme')
  }
  expect(darkBlame.visibleTextCount).toBeGreaterThan(0)
  expect(darkBlame.color).toBe(BLAME_APPEARANCE.dark.color)
  expect(backgroundImageHasColor(darkBlame.backgroundImage, BLAME_APPEARANCE.dark.background)).toBe(
    true
  )
  expect(darkBlame.backgroundImage).not.toBe(lightBlame.backgroundImage)
  expect(darkBlame.color).not.toBe(lightBlame.color)
  expect(darkBlame.editorTextColor).not.toBeNull()
  expect(darkBlame.editorTextColor).not.toBe(darkBlame.color)
})

test('hidden editor copy toast takes no space and a crowded title bar still shows the path before and after copying', async ({
  orcaPage,
  explorerWorkspace: { root, open }
}) => {
  // Why: creating a crowded explorer workspace and copying the path needs multiple Electron round-trips.
  test.setTimeout(240_000)
  const relativePath =
    'packages/very-long-directory-nested/src/editor/components/deep/editor-title-copy-target.tsx'
  const filePath = path.join(root, relativePath)
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, 'export const titleCopyTarget = true\n')

  await open()
  await orcaPage.setViewportSize({ width: 460, height: 760 })
  await orcaPage.evaluate(() => {
    const state = window.__store!.getState()
    state.setSidebarOpen(false)
    state.setRightSidebarOpen(false)
  })
  await openWorkingFile(orcaPage, root, relativePath, 'typescriptreact')
  await expect(orcaPage.locator('.editor-header .editor-header-path')).toBeVisible({
    timeout: 30_000
  })
  await expect
    .poll(
      async () => {
        const layout = await readHeaderCopyLayout(orcaPage)
        return Boolean(
          layout.toast.display === 'none' &&
          layout.path.width > 60 &&
          layout.file &&
          layout.file.width > 0 &&
          visibleFileWidth(layout) > 10
        )
      },
      { timeout: 20_000 }
    )
    .toBe(true)

  const hidden = await readHeaderCopyLayout(orcaPage)
  expect(hidden.toast.className).not.toContain('is-visible')
  expect(hidden.toast.display).toBe('none')
  expect(hidden.toast.width).toBe(0)
  expect(hidden.row).not.toBeNull()
  expect(hidden.path.display).not.toBe('none')
  expect(hidden.path.visibility).toBe('visible')
  expect(hidden.path.width).toBeGreaterThan(80)
  // The hidden toast is not a flex item, so the path fills the whole row itself.
  expect(Math.abs(hidden.path.width - hidden.row!.width)).toBeLessThanOrEqual(1)
  // The long path is crowded: its content overflows the path viewport, while the file name stays in view.
  expect(hidden.path.scrollWidth).toBeGreaterThan(hidden.path.clientWidth)
  expect(hidden.file).not.toBeNull()
  expect(hidden.file!.text).toBe('editor-title-copy-target.tsx')
  expect(hidden.file!.width).toBeGreaterThan(0)
  expect(visibleFileWidth(hidden)).toBeGreaterThan(10)

  await orcaPage.getByRole('button', { name: 'File actions' }).click()
  await orcaPage.getByRole('menuitem', { name: 'Copy Path', exact: true }).click()
  await expect
    .poll(async () => (await readHeaderCopyLayout(orcaPage)).toast.className)
    .toContain('is-visible')

  const visible = await readHeaderCopyLayout(orcaPage)
  expect(visible.toast.display).not.toBe('none')
  expect(visible.toast.width).toBeGreaterThan(20)
  expect(visible.toast.height).toBeGreaterThan(0)
  expect(visible.toast.x).toBeGreaterThanOrEqual(visible.path.x + visible.path.width - 1)
  // Showing the toast shrinks the path without moving the row; the path and file name stay rendered.
  expect(visible.path.width).toBeGreaterThan(0)
  expect(visible.path.width).toBeLessThan(hidden.path.width)
  expect(
    Math.abs(visible.path.width + visible.row!.gap + visible.toast.width - visible.row!.width)
  ).toBeLessThanOrEqual(1)
  expect(Math.abs(visible.row!.width - hidden.row!.width)).toBeLessThanOrEqual(1)
  expect(visible.file).not.toBeNull()
  expect(visible.file!.width).toBeGreaterThan(0)
  expect(visible.file!.text).toBe('editor-title-copy-target.tsx')
  expect(visibleFileWidth(visible)).toBeGreaterThan(10)

  await expect
    .poll(async () => (await readHeaderCopyLayout(orcaPage)).toast.className, { timeout: 5_000 })
    .not.toContain('is-visible')
  const hiddenAgain = await readHeaderCopyLayout(orcaPage)
  expect(hiddenAgain.toast.display).toBe('none')
  expect(hiddenAgain.toast.width).toBe(0)
  expect(Math.abs(hiddenAgain.path.width - hidden.path.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(hiddenAgain.row!.width - hidden.row!.width)).toBeLessThanOrEqual(1)
  expect(hiddenAgain.file).not.toBeNull()
  expect(hiddenAgain.file!.width).toBeGreaterThan(0)
  expect(hiddenAgain.file!.text).toBe('editor-title-copy-target.tsx')
  expect(visibleFileWidth(hiddenAgain)).toBeGreaterThan(10)
})
