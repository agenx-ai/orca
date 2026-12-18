// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ScmViewRowSelection } from './scm-view-row-selection'
import { ScmViewTreeRow } from './scm-view-tree-row'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

afterEach(cleanup)

function TreeRowHarness(): React.JSX.Element {
  return (
    <ScmViewRowSelection>
      <ScmViewTreeRow
        data-testid="tree-row"
        nodeId="commit:one"
        depth={1}
        expanded={false}
        label="A very long commit subject that needs truncation"
        description="Ada, 2 minutes ago"
        actions={
          <button type="button" data-testid="commit-inline-action">
            Undo
          </button>
        }
      />
    </ScmViewRowSelection>
  )
}

function action(): HTMLElement | null {
  return screen.queryByTestId('commit-inline-action')
}

describe('ScmViewTreeRow inline actions and layout', () => {
  it('keeps inline actions visible while focused or selected and after pointer leave', () => {
    render(<TreeRowHarness />)
    const row = screen.getByTestId('tree-row')
    const rowButton = row.querySelector('button')!

    expect(action()).toBeNull()

    fireEvent.focus(rowButton)
    expect(action()).not.toBeNull()
    fireEvent.blur(rowButton, { relatedTarget: document.body })
    expect(action()).toBeNull()

    fireEvent.pointerEnter(row, { pointerType: 'mouse' })
    expect(action()).not.toBeNull()
    fireEvent.pointerLeave(row, { pointerType: 'mouse' })
    expect(action()).toBeNull()

    fireEvent.click(rowButton)
    expect(row.getAttribute('data-current')).toBe('true')
    expect(action()).not.toBeNull()

    // Selection persists after the pointer leaves and focus moves away.
    fireEvent.pointerEnter(row, { pointerType: 'mouse' })
    fireEvent.pointerLeave(row, { pointerType: 'mouse' })
    fireEvent.focus(rowButton)
    fireEvent.blur(rowButton, { relatedTarget: document.body })
    expect(action()).not.toBeNull()
  })

  it('reserves shrink-proof space for actions while the button and labels truncate without overlap', () => {
    render(<TreeRowHarness />)
    fireEvent.click(screen.getByTestId('tree-row').querySelector('button')!)

    const row = screen.getByTestId('tree-row')
    const mainButton = row.querySelector('button')
    const actionWrapper = screen.getByTestId('commit-inline-action').parentElement
    if (!mainButton || !actionWrapper) {
      throw new Error('Missing tree row button or action wrapper')
    }
    expect(row.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['flex', 'min-w-0', 'items-center'])
    )
    expect(mainButton.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['flex', 'min-w-0', 'flex-1', 'items-center'])
    )
    expect(actionWrapper.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['flex', 'shrink-0', 'items-center'])
    )
    expect(mainButton.contains(actionWrapper)).toBe(false)

    const label = [...mainButton.querySelectorAll('span')].find(
      (element) => element.textContent === 'A very long commit subject that needs truncation'
    )
    const description = [...mainButton.querySelectorAll('span')].find(
      (element) => element.textContent === 'Ada, 2 minutes ago'
    )
    expect(label?.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['min-w-0', 'shrink', 'truncate'])
    )
    expect(description?.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['min-w-0', 'flex-1', 'truncate'])
    )
  })
})
