import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@stablyai/playwright-test'
import { expect } from '@stablyai/playwright-test'
import { test } from './file-explorer-workspace-fixture'

type GuideGeometry = {
  left: number
  width: number
  height: number
  x: number
  opacity: number
  backgroundColor: string
  activeClasses: boolean
  hoverClasses: boolean
}

type RowGuides = {
  row: { x: number; y: number; width: number; height: number }
  guides: GuideGeometry[]
}

function readRowGuides(row: Locator): Promise<RowGuides> {
  return row.evaluate((button) => {
    const rowRect = button.getBoundingClientRect()
    const guides = Array.from(button.children).filter(
      (element): element is HTMLSpanElement =>
        element instanceof HTMLSpanElement && element.classList.contains('w-px')
    )
    return {
      row: {
        x: rowRect.x,
        y: rowRect.y,
        width: rowRect.width,
        height: rowRect.height
      },
      guides: guides.map((guide) => {
        const style = getComputedStyle(guide)
        const rect = guide.getBoundingClientRect()
        return {
          left: Number.parseFloat(style.left),
          width: rect.width,
          height: rect.height,
          x: rect.x,
          opacity: Number.parseFloat(style.opacity),
          backgroundColor: style.backgroundColor,
          activeClasses:
            guide.classList.contains('bg-muted-foreground/60') &&
            guide.classList.contains('opacity-100'),
          hoverClasses:
            guide.classList.contains('bg-border') &&
            guide.classList.contains('opacity-0') &&
            guide.classList.contains('group-hover/file-explorer-rows:opacity-100')
        }
      })
    }
  })
}

async function hoverAndRead(row: Locator): Promise<RowGuides> {
  await row.hover()
  await expect
    .poll(async () => {
      const guides = await readRowGuides(row)
      return guides.guides.every((guide) => guide.opacity === 1)
    })
    .toBe(true)
  return readRowGuides(row)
}

async function moveOutsideTree(page: Page): Promise<void> {
  await page.mouse.move(0, 0)
}

test('hovering file tree rows reveals ancestor indent guides at each depth and leaves them when the pointer exits', async ({
  orcaPage,
  explorerWorkspace: { root, open, row }
}) => {
  // Why: creating an explorer workspace and hovering tree rows needs Electron round-trips.
  test.setTimeout(180_000)
  mkdirSync(path.join(root, 'src', 'components', 'ui'), { recursive: true })
  writeFileSync(path.join(root, 'README.md'), '# Root readme\n')
  writeFileSync(path.join(root, 'src', 'index.ts'), 'export const srcIndex = true\n')
  writeFileSync(
    path.join(root, 'src', 'components', 'Button.tsx'),
    'export const Button = () => null\n'
  )
  writeFileSync(
    path.join(root, 'src', 'components', 'ui', 'Modal.tsx'),
    'export const Modal = () => null\n'
  )
  await open()

  const srcRow = row('src')
  await expect(srcRow).toBeVisible({ timeout: 20_000 })
  await srcRow.click()
  const componentsRow = row('components')
  await expect(componentsRow).toBeVisible({ timeout: 20_000 })
  await componentsRow.click()
  const uiRow = row('ui')
  await expect(uiRow).toBeVisible({ timeout: 20_000 })
  await uiRow.click()
  // Toggle the last selected folder off so no active guide is highlighted while checking hover-only guides.
  await uiRow.click({ modifiers: ['Control'] })
  const modalRow = row('Modal.tsx')
  await expect(modalRow).toBeVisible({ timeout: 20_000 })
  const buttonRow = row('Button.tsx')
  await expect(buttonRow).toBeVisible()
  const indexRow = row('index.ts')
  await expect(indexRow).toBeVisible()

  // Pointer outside the tree: every guide is hover-only and fully transparent.
  await moveOutsideTree(orcaPage)
  await expect
    .poll(async () => {
      const guides = await Promise.all(
        [componentsRow, uiRow, modalRow, buttonRow, indexRow].map((entry) => readRowGuides(entry))
      )
      return guides.every((entry) => entry.guides.every((guide) => guide.opacity === 0))
    })
    .toBe(true)

  const depthOne = await hoverAndRead(componentsRow)
  expect(depthOne.guides).toHaveLength(1)
  expect(depthOne.guides.map((guide) => guide.left)).toEqual([14])
  expect(depthOne.guides[0].width).toBeCloseTo(1, 0)
  expect(depthOne.guides[0].height).toBeGreaterThan(depthOne.row.height - 2)
  expect(depthOne.guides[0].x - depthOne.row.x).toBeCloseTo(14, 0)
  expect(depthOne.guides[0].hoverClasses).toBe(true)
  expect(depthOne.guides[0].activeClasses).toBe(false)

  const depthTwo = await hoverAndRead(uiRow)
  expect(depthTwo.guides).toHaveLength(2)
  expect(depthTwo.guides.map((guide) => guide.left)).toEqual([14, 30])
  expect(depthTwo.guides.map((guide) => guide.x - depthTwo.row.x)).toEqual([14, 30])
  for (const guide of depthTwo.guides) {
    expect(guide.opacity).toBe(1)
    expect(guide.hoverClasses).toBe(true)
    expect(guide.activeClasses).toBe(false)
    expect(guide.backgroundColor).toBe(depthOne.guides[0].backgroundColor)
  }

  const depthThree = await hoverAndRead(modalRow)
  expect(depthThree.guides).toHaveLength(3)
  expect(depthThree.guides.map((guide) => guide.left)).toEqual([14, 30, 46])
  expect(depthThree.guides.map((guide) => guide.x - depthThree.row.x)).toEqual([14, 30, 46])
  for (const guide of depthThree.guides) {
    expect(guide.opacity).toBe(1)
    expect(guide.width).toBeCloseTo(1, 0)
    expect(guide.height).toBeGreaterThan(depthThree.row.height - 2)
    expect(guide.hoverClasses).toBe(true)
    expect(guide.activeClasses).toBe(false)
  }
  // The hovered group reveals hover-only guides on other rows at their own depths too.
  const siblingDuringHover = await readRowGuides(indexRow)
  expect(siblingDuringHover.guides).toHaveLength(1)
  expect(siblingDuringHover.guides[0].opacity).toBe(1)

  await moveOutsideTree(orcaPage)
  await expect
    .poll(async () => {
      const guides = await Promise.all(
        [componentsRow, uiRow, modalRow, indexRow].map((entry) => readRowGuides(entry))
      )
      return guides.every((entry) => entry.guides.every((guide) => guide.opacity === 0))
    })
    .toBe(true)
})

test('selecting rows at different depths switches the active indent guide and leaving the tree hides hover-only guides', async ({
  orcaPage,
  explorerWorkspace: { root, open, row }
}) => {
  // Why: creating an explorer workspace and hovering tree rows needs Electron round-trips.
  test.setTimeout(180_000)
  mkdirSync(path.join(root, 'src', 'components', 'ui'), { recursive: true })
  writeFileSync(path.join(root, 'README.md'), '# Root readme\n')
  writeFileSync(path.join(root, 'src', 'index.ts'), 'export const srcIndex = true\n')
  writeFileSync(
    path.join(root, 'src', 'components', 'Button.tsx'),
    'export const Button = () => null\n'
  )
  writeFileSync(
    path.join(root, 'src', 'components', 'ui', 'Modal.tsx'),
    'export const Modal = () => null\n'
  )
  await open()

  const srcRow = row('src')
  await expect(srcRow).toBeVisible({ timeout: 20_000 })
  await srcRow.click()
  const componentsRow = row('components')
  await expect(componentsRow).toBeVisible({ timeout: 20_000 })
  await componentsRow.click()
  const uiRow = row('ui')
  await expect(uiRow).toBeVisible({ timeout: 20_000 })
  await uiRow.click()
  // Toggle the last selected folder off so selecting a row below starts from no active guide.
  await uiRow.click({ modifiers: ['Control'] })
  const modalRow = row('Modal.tsx')
  await expect(modalRow).toBeVisible({ timeout: 20_000 })
  const indexRow = row('index.ts')
  await expect(indexRow).toBeVisible()

  await moveOutsideTree(orcaPage)
  await expect
    .poll(async () => (await readRowGuides(modalRow)).guides.map((guide) => guide.opacity))
    .toEqual([0, 0, 0])
  const inactiveDepthThree = await readRowGuides(modalRow)
  expect(inactiveDepthThree.guides).toHaveLength(3)
  for (const guide of inactiveDepthThree.guides) {
    expect(guide.opacity).toBe(0)
    expect(guide.hoverClasses).toBe(true)
  }

  // Selecting Modal.tsx (depth 3) activates the guide at its parent folder level 2.
  await modalRow.click()
  await moveOutsideTree(orcaPage)
  await expect
    .poll(async () => {
      const guides = (await readRowGuides(modalRow)).guides
      return guides.map((guide) => guide.opacity)
    })
    .toEqual([0, 0, 1])
  const deepSelection = await readRowGuides(modalRow)
  expect(deepSelection.guides.map((guide) => guide.opacity)).toEqual([0, 0, 1])
  expect(deepSelection.guides[2].activeClasses).toBe(true)
  expect(deepSelection.guides[2].hoverClasses).toBe(false)
  expect(deepSelection.guides[2].backgroundColor).not.toBe(deepSelection.guides[0].backgroundColor)
  // The owning folder row (ui, depth 2) does not highlight its own guide.
  const uiOwnerRow = await readRowGuides(uiRow)
  expect(uiOwnerRow.guides.map((guide) => guide.opacity)).toEqual([0, 0])

  // Selecting src/index.ts (depth 1) moves the active guide to level 0 across its subtree.
  await indexRow.click()
  await moveOutsideTree(orcaPage)
  await expect
    .poll(async () => {
      const guides = (await readRowGuides(modalRow)).guides
      return guides.map((guide) => guide.opacity)
    })
    .toEqual([1, 0, 0])
  const shallowSelection = await readRowGuides(modalRow)
  expect(shallowSelection.guides[0].activeClasses).toBe(true)
  expect(shallowSelection.guides[0].hoverClasses).toBe(false)
  expect(shallowSelection.guides[0].backgroundColor).toBe(deepSelection.guides[2].backgroundColor)
  expect(shallowSelection.guides[1].hoverClasses).toBe(true)
  expect(shallowSelection.guides[2].hoverClasses).toBe(true)
  const indexRowGuides = await readRowGuides(indexRow)
  expect(indexRowGuides.guides).toHaveLength(1)
  expect(indexRowGuides.guides[0].opacity).toBe(1)
  expect(indexRowGuides.guides[0].activeClasses).toBe(true)

  // Hovering Modal.tsx now reveals its hover-only guides, leaving the active guide distinct.
  const hoveredWithActive = await hoverAndRead(modalRow)
  expect(hoveredWithActive.guides.map((guide) => guide.opacity)).toEqual([1, 1, 1])
  expect(hoveredWithActive.guides[0].activeClasses).toBe(true)
  expect(hoveredWithActive.guides[1].hoverClasses).toBe(true)
  expect(hoveredWithActive.guides[1].backgroundColor).not.toBe(
    hoveredWithActive.guides[0].backgroundColor
  )

  // Leaving the tree turns hover-only guides transparent again while the active guide stays visible.
  await moveOutsideTree(orcaPage)
  await expect
    .poll(async () => (await readRowGuides(modalRow)).guides.map((guide) => guide.opacity))
    .toEqual([1, 0, 0])

  // Selecting a depth-0 root file clears the active guide; all guides become hover-only.
  await row('README.md').click()
  await moveOutsideTree(orcaPage)
  await expect
    .poll(async () => {
      const guides = await readRowGuides(modalRow)
      return {
        opacities: guides.guides.map((guide) => guide.opacity),
        active: guides.guides.some((guide) => guide.activeClasses)
      }
    })
    .toEqual({ opacities: [0, 0, 0], active: false })
  for (const entry of [componentsRow, uiRow, modalRow, indexRow]) {
    const guides = await readRowGuides(entry)
    expect(guides.guides.every((guide) => guide.hoverClasses)).toBe(true)
    expect(guides.guides.some((guide) => guide.activeClasses)).toBe(false)
  }
})
