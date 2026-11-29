import type { Page } from '@stablyai/playwright-test'

export const INLINE_BLAME_SELECTOR = '.monaco-editor .orca-git-blame-inline'

/** The annotation text on the view line containing `text`, or null while it has none. */
export async function inlineBlameOnLine(page: Page, text: string): Promise<string | null> {
  const lines = await page.evaluate(() =>
    [...document.querySelectorAll('.monaco-editor .view-line')].map(
      (line) => line.textContent?.replaceAll('\u00a0', ' ') ?? ''
    )
  )
  return lines.some((line) => line.includes(text))
    ? (await inlineBlameLineGeometry(page, text)).annotationText
    : null
}

/**
 * Moves the mouse onto the annotation text of the view line containing `text`. Monaco draws
 * pending line updates when a mouse hit test reads the line, and a hidden test window draws
 * nothing else, so the first move can swap the node under the mouse, which Monaco takes for
 * leaving the editor; the second move, still on the text, lands on the drawn line.
 */
export async function hoverInlineBlame(page: Page, text: string): Promise<void> {
  const { annotationLeft, centerY } = await inlineBlameLineGeometry(page, text)
  if (annotationLeft === null) {
    throw new Error(`no inline blame on ${text}`)
  }
  await page.mouse.move(annotationLeft + 8, centerY)
  await page.mouse.move(annotationLeft + 16, centerY)
}

export type InlineBlameLineGeometry = {
  textRight: number
  annotationLeft: number | null
  annotationRight: number | null
  annotationText: string | null
  centerY: number
}

/** Where the code on the view line containing `text` ends and its blame annotation starts. */
export function inlineBlameLineGeometry(
  page: Page,
  text: string
): Promise<InlineBlameLineGeometry> {
  return page.evaluate(
    ({ text, selector }) => {
      // Monaco draws spaces in code as no-break spaces.
      const line = [...document.querySelectorAll<HTMLElement>('.monaco-editor .view-line')].find(
        (candidate) => candidate.textContent?.replaceAll('\u00a0', ' ').includes(text)
      )
      if (!line) {
        throw new Error(`no view line contains ${text}`)
      }
      let textRight = line.getBoundingClientRect().left
      for (const part of line.querySelectorAll<HTMLElement>(':scope > span > span')) {
        if (part.textContent) {
          textRight = Math.max(textRight, part.getBoundingClientRect().right)
        }
      }
      const lineBox = line.getBoundingClientRect()
      const centerY = lineBox.top + lineBox.height / 2
      const annotation = line.querySelector<HTMLElement>(selector.split(' ').at(-1)!)
      if (!annotation) {
        return {
          textRight,
          annotationLeft: null,
          annotationRight: null,
          annotationText: null,
          centerY
        }
      }
      const after = getComputedStyle(annotation, '::after')
      const box = annotation.getBoundingClientRect()
      const parsedText: unknown = after.content.startsWith('"') ? JSON.parse(after.content) : ''
      return {
        textRight,
        // The annotation's text starts after its pseudo-element's margin and padding.
        annotationLeft:
          box.left + Number.parseFloat(after.marginLeft) + Number.parseFloat(after.paddingLeft),
        annotationRight: box.right,
        annotationText: typeof parsedText === 'string' ? parsedText : '',
        centerY
      }
    },
    { text, selector: INLINE_BLAME_SELECTOR }
  )
}

/** Left edges of the drawn cursors whose vertical center falls on `centerY`. */
export function cursorLeftsOnLine(page: Page, centerY: number): Promise<number[]> {
  return page.evaluate((centerY) => {
    return [...document.querySelectorAll<HTMLElement>('.monaco-editor .cursors-layer .cursor')]
      .map((cursor) => cursor.getBoundingClientRect())
      .filter((box) => box.height > 0 && box.top <= centerY && centerY <= box.bottom)
      .map((box) => box.left)
  }, centerY)
}
