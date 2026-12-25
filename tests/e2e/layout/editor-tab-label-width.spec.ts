import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@stablyai/playwright-test'
import { expect } from '@stablyai/playwright-test'
import { test } from '../editor/file-explorer/file-explorer-workspace-fixture'

const FILES = [
  'a/a.ts',
  'b/a.ts',
  'c/bb.ts',
  'd/bb.ts',
  'e/medium-name.ts',
  'f/medium-name.ts'
] as const

type DescribedTabMeasure = {
  label: string
  description: string
  slotWidth: number
  slotLeft: number
  slotRight: number
  slotMinWidth: string
  slotMaxWidth: string
  labelWidth: number
  labelTextWidth: number
  labelFlexGrow: string
  descriptionWidth: number
  descriptionFlexGrow: string
  descriptionFlexShrink: string
  descriptionMinWidth: string
}

type TabStripMeasure = {
  surfaceWidth: number
  surfaceLeft: number
  surfaceRight: number
  scrollerClientWidth: number
  scrollerScrollWidth: number
  remainingAfterPlus: number | null
  occupiedSpan: number
  maxSlotWidth: number
  slotCount: number
  tabs: DescribedTabMeasure[]
}

function readTabStrip(page: Page): Promise<TabStripMeasure | null> {
  return page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('[data-tab-strip-scroller]')
    if (!scroller) {
      return null
    }
    const slots = [...scroller.querySelectorAll<HTMLElement>('[data-tab-strip-slot]')]
    const tabs: DescribedTabMeasure[] = []
    for (const slot of slots) {
      const label = slot.querySelector<HTMLElement>('.tab-label')
      const next = label?.nextElementSibling
      const description =
        next instanceof HTMLSpanElement && next.getAttribute('dir') === 'rtl' ? next : null
      if (!label || !description) {
        continue
      }
      const labelRange = document.createRange()
      labelRange.selectNodeContents(label)
      const labelTextRect = labelRange.getBoundingClientRect()
      const slotRect = slot.getBoundingClientRect()
      const labelRect = label.getBoundingClientRect()
      const descriptionRect = description.getBoundingClientRect()
      const slotStyle = getComputedStyle(slot)
      const labelStyle = getComputedStyle(label)
      const descriptionStyle = getComputedStyle(description)
      tabs.push({
        label: (label.textContent ?? '').trim(),
        description: (
          description.querySelector('bdi')?.textContent ??
          description.textContent ??
          ''
        ).trim(),
        slotWidth: slotRect.width,
        slotLeft: slotRect.left,
        slotRight: slotRect.right,
        slotMinWidth: slotStyle.minWidth,
        slotMaxWidth: slotStyle.maxWidth,
        labelWidth: labelRect.width,
        labelTextWidth: labelTextRect.width,
        labelFlexGrow: labelStyle.flexGrow,
        descriptionWidth: descriptionRect.width,
        descriptionFlexGrow: descriptionStyle.flexGrow,
        descriptionFlexShrink: descriptionStyle.flexShrink,
        descriptionMinWidth: descriptionStyle.minWidth
      })
    }
    let surface = scroller.parentElement
    while (
      surface &&
      !(
        surface.classList.contains('flex') &&
        surface.classList.contains('flex-1') &&
        surface.classList.contains('min-w-0') &&
        surface.classList.contains('overflow-hidden')
      )
    ) {
      surface = surface.parentElement
    }
    const surfaceRect = (surface ?? scroller).getBoundingClientRect()
    const plus = document.querySelector<HTMLElement>('button[aria-label="New tab"]')
    const plusRect = plus?.getBoundingClientRect() ?? null
    const slotRects = slots.map((slot) => slot.getBoundingClientRect())
    return {
      surfaceWidth: surfaceRect.width,
      surfaceLeft: surfaceRect.left,
      surfaceRight: surfaceRect.right,
      scrollerClientWidth: scroller.clientWidth,
      scrollerScrollWidth: scroller.scrollWidth,
      remainingAfterPlus: plusRect ? surfaceRect.right - plusRect.right : null,
      occupiedSpan:
        slotRects.length > 0
          ? Math.max(...slotRects.map((rect) => rect.right)) -
            Math.min(...slotRects.map((rect) => rect.left))
          : 0,
      maxSlotWidth: slotRects.length > 0 ? Math.max(...slotRects.map((rect) => rect.width)) : 0,
      slotCount: slots.length,
      tabs
    }
  })
}

function tabBy(measure: TabStripMeasure, label: string, description: string): DescribedTabMeasure {
  const tab = measure.tabs.find(
    (entry) => entry.label === label && entry.description === description
  )
  if (!tab) {
    throw new Error(
      `Missing described tab ${label} ${description}; found ${JSON.stringify(
        measure.tabs.map((entry) => [entry.label, entry.description])
      )}`
    )
  }
  return tab
}

function seedFiles(root: string, files: readonly string[]): void {
  for (const relativePath of files) {
    mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true })
    writeFileSync(path.join(root, relativePath), `export const file = '${relativePath}'\n`)
  }
}

async function openDescribedTabs(
  page: Page,
  root: string,
  worktreeId: string,
  files: readonly string[]
): Promise<void> {
  await page.evaluate(
    ({ rootPath, worktreeId, relativePaths }) => {
      const state = window.__store!.getState()
      for (const relativePath of relativePaths) {
        state.openFile(
          {
            filePath: `${rootPath}/${relativePath}`,
            relativePath,
            worktreeId,
            language: 'typescript',
            mode: 'edit'
          },
          { preview: false }
        )
      }
    },
    { rootPath: root.replaceAll('\\', '/'), worktreeId, relativePaths: files }
  )
}

async function waitForDescribedTabs(page: Page, expectedCount: number): Promise<TabStripMeasure> {
  await expect
    .poll(
      async () => {
        const measure = await readTabStrip(page)
        return measure ? measure.tabs.length : 0
      },
      { timeout: 20_000 }
    )
    .toBe(expectedCount)
  const measure = await readTabStrip(page)
  if (!measure) {
    throw new Error('Tab strip measurement is unavailable')
  }
  return measure
}

async function waitForExistingTabs(orcaPage: Page): Promise<void> {
  // Why: the workspace boots with a default terminal tab asynchronously; wait for it before
  // opening files so its sync with the tab strip cannot race the test tabs.
  const terminalClose = orcaPage.getByRole('button', { name: 'Close tab Terminal 1', exact: true })
  await expect(terminalClose).toBeVisible({ timeout: 20_000 })
}

async function closeExistingTabs(orcaPage: Page): Promise<void> {
  // Why: close the default terminal through the real close button so the row measures only
  // the opened files. This runs after opening them because closing the last tab lands on welcome.
  const terminalClose = orcaPage.getByRole('button', { name: 'Close tab Terminal 1', exact: true })
  await orcaPage.locator('[data-tab-strip-slot]').filter({ has: terminalClose }).hover()
  await terminalClose.click()
  await expect(terminalClose).toHaveCount(0)
}

async function prepareWorkspace(
  orcaPage: Page,
  root: string,
  open: () => Promise<void>,
  files: readonly string[] = FILES
): Promise<TabStripMeasure> {
  seedFiles(root, files)
  await open()
  await waitForExistingTabs(orcaPage)
  const worktreeId = await orcaPage.evaluate(() => window.__store!.getState().activeWorktreeId)
  if (!worktreeId) {
    throw new Error('Folder workspace is not active')
  }
  await orcaPage.evaluate(() => {
    const state = window.__store!.getState()
    state.setRightSidebarOpen(false)
    state.setSidebarOpen(false)
  })
  await openDescribedTabs(orcaPage, root, worktreeId, files)
  await waitForDescribedTabs(orcaPage, files.length)
  await closeExistingTabs(orcaPage)
  await expect(orcaPage.locator('[data-tab-strip-slot]')).toHaveCount(files.length)
  return waitForDescribedTabs(orcaPage, files.length)
}

test('sizes tabs with directory suffixes to their text in a fixed wide viewport and leaves remaining row space', async ({
  orcaPage,
  explorerWorkspace: { root, open }
}) => {
  // Why: creating six tabs and measuring their widths needs Electron round-trips.
  test.setTimeout(180_000)
  await orcaPage.setViewportSize({ width: 1400, height: 820 })
  const measure = await prepareWorkspace(orcaPage, root, open)

  expect(measure.surfaceWidth).toBeGreaterThan(900)
  expect(measure.scrollerScrollWidth).toBeLessThanOrEqual(measure.scrollerClientWidth + 1)
  expect(measure.remainingAfterPlus).not.toBeNull()
  // The described tabs size to their text and leave free row space instead of filling the strip.
  expect(measure.remainingAfterPlus!).toBeGreaterThan(150)
  expect(measure.occupiedSpan).toBeLessThan(measure.surfaceWidth - 200)
  expect(measure.maxSlotWidth).toBeLessThan(measure.surfaceWidth / 3)

  for (const tab of measure.tabs) {
    expect(tab.labelFlexGrow, `${tab.label} label flex-grow`).toBe('0')
    expect(tab.descriptionFlexGrow, `${tab.label} suffix flex-grow`).toBe('1')
    expect(tab.descriptionFlexShrink, `${tab.label} suffix flex-shrink`).toBe('1000')
    expect(tab.descriptionMinWidth, `${tab.label} suffix min-width`).toBe('32px')
    expect(tab.slotMinWidth, `${tab.label} slot min-width`).toBe('88px')
    expect(tab.slotWidth).toBeGreaterThanOrEqual(87.5)
    expect(tab.labelWidth).toBeLessThan(tab.slotWidth)
    expect(tab.descriptionWidth).toBeGreaterThan(0)
    // A short label is rendered at its text width, not stretched across the slot or row.
    expect(
      Math.abs(tab.labelWidth - tab.labelTextWidth),
      `${tab.label} text width`
    ).toBeLessThanOrEqual(1.5)
  }

  const shortA1 = tabBy(measure, 'a.ts', 'a')
  const shortA2 = tabBy(measure, 'a.ts', 'b')
  const shortBb1 = tabBy(measure, 'bb.ts', 'c')
  const shortBb2 = tabBy(measure, 'bb.ts', 'd')
  const medium1 = tabBy(measure, 'medium-name.ts', 'e')
  const medium2 = tabBy(measure, 'medium-name.ts', 'f')

  for (const shortTab of [shortA1, shortA2, shortBb1, shortBb2]) {
    // Short content-sized tabs are wider than the 88px floor but far narrower than the row.
    expect(shortTab.slotWidth, shortTab.label).toBeGreaterThan(88)
    expect(shortTab.slotWidth, shortTab.label).toBeLessThan(160)
    expect(shortTab.labelWidth).toBeLessThan(shortTab.slotWidth - 20)
    expect(shortTab.slotMaxWidth, shortTab.label).toBe('max-content')
  }
  expect(Math.abs(shortA1.slotWidth - shortA2.slotWidth)).toBeLessThanOrEqual(1)
  expect(Math.abs(shortBb1.slotWidth - shortBb2.slotWidth)).toBeLessThanOrEqual(1)
  expect(medium1.slotWidth).toBeGreaterThan(shortA1.slotWidth + 10)
  expect(medium1.labelWidth).toBeGreaterThan(shortA1.labelWidth + 20)
  expect(medium1.slotWidth).toBeLessThanOrEqual(220)
  expect(medium2.slotWidth).toBeLessThanOrEqual(220)
  expect(Math.abs(medium1.slotWidth - medium2.slotWidth)).toBeLessThanOrEqual(1)
  expect(Math.abs(medium1.labelWidth - medium2.labelWidth)).toBeLessThanOrEqual(1)
})

const NARROW_FILES = ['a/a.ts', 'b/a.ts', 'c/bb.ts', 'd/bb.ts'] as const

test('keeps short described tabs content-sized and leaves less remaining space in a narrow viewport', async ({
  orcaPage,
  explorerWorkspace: { root, open }
}) => {
  // Why: creating six tabs and measuring their widths needs Electron round-trips.
  test.setTimeout(180_000)
  await orcaPage.setViewportSize({ width: 1400, height: 820 })
  const wide = await prepareWorkspace(orcaPage, root, open, NARROW_FILES)
  expect(wide.remainingAfterPlus).not.toBeNull()
  const wideRemaining = wide.remainingAfterPlus!
  expect(wideRemaining).toBeGreaterThan(150)

  // Narrow the viewport so the tabs still fit with only a small part of the row left free.
  const narrowViewportWidth = Math.max(600, Math.round(1400 - (wideRemaining - 60)))
  await orcaPage.setViewportSize({ width: narrowViewportWidth, height: 820 })
  await expect
    .poll(async () => {
      const measure = await readTabStrip(orcaPage)
      if (!measure || measure.remainingAfterPlus === null) {
        return false
      }
      return (
        measure.surfaceWidth < wide.surfaceWidth - 80 &&
        measure.remainingAfterPlus > 20 &&
        measure.remainingAfterPlus < wideRemaining - 80 &&
        measure.scrollerScrollWidth <= measure.scrollerClientWidth + 1
      )
    })
    .toBe(true)
  const narrow = await waitForDescribedTabs(orcaPage, NARROW_FILES.length)
  expect(narrow.remainingAfterPlus).not.toBeNull()
  const narrowRemaining = narrow.remainingAfterPlus!
  expect(narrow.surfaceWidth).toBeLessThan(wide.surfaceWidth - 80)
  // The narrower row has less free space, but the tabs still leave room instead of filling the strip.
  expect(narrowRemaining).toBeGreaterThan(20)
  expect(narrowRemaining).toBeLessThan(wideRemaining - 80)
  expect(narrow.scrollerScrollWidth).toBeLessThanOrEqual(narrow.scrollerClientWidth + 1)
  expect(narrow.occupiedSpan).toBeLessThan(narrow.surfaceWidth - 20)
  expect(Math.abs(narrow.occupiedSpan - wide.occupiedSpan)).toBeLessThanOrEqual(1)

  // Each short tab keeps the exact content-sized width it had at the wider viewport.
  for (const [label, description] of [
    ['a.ts', 'a'],
    ['a.ts', 'b'],
    ['bb.ts', 'c'],
    ['bb.ts', 'd']
  ] as const) {
    const wideTab = tabBy(wide, label, description)
    const narrowTab = tabBy(narrow, label, description)
    expect(narrowTab.slotWidth, `${label} ${description} slot width`).toBeCloseTo(
      wideTab.slotWidth,
      0
    )
    expect(narrowTab.labelWidth, `${label} ${description} label width`).toBeCloseTo(
      wideTab.labelWidth,
      0
    )
    expect(narrowTab.labelTextWidth, `${label} ${description} text width`).toBeCloseTo(
      wideTab.labelTextWidth,
      0
    )
    expect(narrowTab.slotWidth, `${label} ${description} slot width`).toBeGreaterThan(88)
    expect(narrowTab.slotWidth, `${label} ${description} slot width`).toBeLessThan(160)
    expect(
      Math.abs(narrowTab.labelWidth - narrowTab.labelTextWidth),
      `${label} ${description} text width`
    ).toBeLessThanOrEqual(1.5)
  }
  expect(Math.abs(narrow.maxSlotWidth - wide.maxSlotWidth)).toBeLessThanOrEqual(1)
})
