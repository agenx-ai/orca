// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { computeTabLabelDescriptions } from '../model/tab-label-descriptions'
import { EditorFileTabLabel } from './EditorFileTabLabel'
import {
  DESCRIBED_TAB_LABEL_WIDTH_CLASSES,
  TAB_CONTAINER_WIDTH_CLASSES,
  TAB_LABEL_WIDTH_CLASSES,
  TAB_PILL_MIN_WIDTH_PX
} from '../strip/tab-width-rules'

afterEach(cleanup)

describe('editor tab label width classes', () => {
  it('defines the content-sized described label and growing plain label class contracts', () => {
    expect(DESCRIBED_TAB_LABEL_WIDTH_CLASSES).toBe('tab-label min-w-0 truncate')
    expect(DESCRIBED_TAB_LABEL_WIDTH_CLASSES).not.toContain('flex-1')
    expect(TAB_LABEL_WIDTH_CLASSES).toBe('tab-label min-w-0 flex-1 truncate')
    expect(TAB_LABEL_WIDTH_CLASSES).toContain('flex-1')
    expect(TAB_PILL_MIN_WIDTH_PX).toBe(88)
    expect(TAB_CONTAINER_WIDTH_CLASSES).toContain('flex-1')
    expect(TAB_CONTAINER_WIDTH_CLASSES).toContain('max-w-max')
    expect(TAB_CONTAINER_WIDTH_CLASSES).toContain('min-w-[88px]')
    expect(TAB_CONTAINER_WIDTH_CLASSES).toContain('[&>*]:max-w-[220px]')
  })

  it('renders a described tab as a non-growing label span followed by the right-to-left suffix bdi', () => {
    const { container } = render(
      <EditorFileTabLabel
        description="…/components/widgets"
        className="italic"
        onDoubleClick={() => {}}
      >
        index.ts
      </EditorFileTabLabel>
    )
    const [label, description] = Array.from(container.children)
    if (!(label instanceof HTMLSpanElement) || !(description instanceof HTMLSpanElement)) {
      throw new Error('Expected the tab label and description spans')
    }

    expect(label.className).toContain(DESCRIBED_TAB_LABEL_WIDTH_CLASSES)
    expect(label.className).toContain('italic')
    expect(label.classList.contains('flex-1')).toBe(false)
    expect(label.textContent).toBe('index.ts')

    expect(description.getAttribute('dir')).toBe('rtl')
    for (const className of [
      'min-w-8',
      'grow',
      'shrink-[1000]',
      'truncate',
      'text-left',
      'text-[11px]',
      'text-muted-foreground'
    ]) {
      expect(description.classList.contains(className), className).toBe(true)
    }
    const bdi = description.querySelector('bdi')
    expect(bdi?.textContent).toBe('…/components/widgets')
  })

  it('renders distinguishable left-truncated suffixes for same-named tabs in narrow rows', () => {
    const descriptions = computeTabLabelDescriptions([
      { id: 'api', name: 'index.ts', description: 'src/api', longDescription: '/repo/src/api' },
      { id: 'web', name: 'index.ts', description: 'src/web', longDescription: '/repo/src/web' }
    ])
    const apiDescription = descriptions.get('api')
    const webDescription = descriptions.get('web')
    expect(apiDescription).toBe('…/api')
    expect(webDescription).toBe('…/web')
    expect(apiDescription).not.toBe(webDescription)

    const { container } = render(
      <>
        <EditorFileTabLabel description={apiDescription} className="" onDoubleClick={() => {}}>
          index.ts
        </EditorFileTabLabel>
        <EditorFileTabLabel description={webDescription} className="" onDoubleClick={() => {}}>
          index.ts
        </EditorFileTabLabel>
      </>
    )
    const suffixSpans = Array.from(container.querySelectorAll<HTMLSpanElement>('span[dir="rtl"]'))
    expect(suffixSpans).toHaveLength(2)
    for (const span of suffixSpans) {
      expect(span.classList.contains('truncate')).toBe(true)
      expect(span.classList.contains('min-w-8')).toBe(true)
      expect(span.classList.contains('shrink-[1000]')).toBe(true)
      expect(span.classList.contains('text-left')).toBe(true)
    }
    expect(suffixSpans[0].querySelector('bdi')?.textContent).toBe('…/api')
    expect(suffixSpans[1].querySelector('bdi')?.textContent).toBe('…/web')
    const labelSpans = Array.from(container.querySelectorAll<HTMLSpanElement>('span.tab-label'))
    expect(labelSpans).toHaveLength(2)
    for (const label of labelSpans) {
      expect(label.classList.contains('truncate')).toBe(true)
      expect(label.classList.contains('flex-1')).toBe(false)
    }
  })

  it('renders a plain tab label with the growing label classes and no suffix span', () => {
    const { container } = render(
      <EditorFileTabLabel className="line-through" onDoubleClick={() => {}}>
        README.md
      </EditorFileTabLabel>
    )
    const spans = container.querySelectorAll('span')
    expect(spans).toHaveLength(1)
    const [label] = Array.from(spans)
    expect(label.className).toContain(TAB_LABEL_WIDTH_CLASSES)
    expect(label.className).toContain('line-through')
    expect(label.classList.contains('flex-1')).toBe(true)
    expect(label.textContent).toBe('README.md')
    expect(container.querySelector('bdi')).toBeNull()
  })
})
