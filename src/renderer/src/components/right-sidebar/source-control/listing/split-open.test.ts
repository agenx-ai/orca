import { describe, expect, it } from 'vitest'
import {
  isSourceControlAltSplitOpenModifier,
  isSourceControlSplitOpenModifier,
  type SourceControlRowOpenEvent
} from './split-open'

function event(modifiers: Partial<SourceControlRowOpenEvent>): SourceControlRowOpenEvent {
  return { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...modifiers }
}

describe('isSourceControlAltSplitOpenModifier', () => {
  it('splits only on Alt, so Ctrl/Cmd and Shift stay with multi-select', () => {
    expect(isSourceControlAltSplitOpenModifier(event({ altKey: true }))).toBe(true)
    expect(isSourceControlAltSplitOpenModifier(event({ ctrlKey: true }))).toBe(false)
    expect(isSourceControlAltSplitOpenModifier(event({ metaKey: true }))).toBe(false)
    expect(isSourceControlAltSplitOpenModifier(event({ shiftKey: true }))).toBe(false)
    expect(isSourceControlAltSplitOpenModifier(event({}))).toBe(false)
  })
})

describe('isSourceControlSplitOpenModifier', () => {
  it('splits on the platform primary, Shift or Alt outside multi-select lists', () => {
    expect(isSourceControlSplitOpenModifier(event({ ctrlKey: true }), false)).toBe(true)
    expect(isSourceControlSplitOpenModifier(event({ metaKey: true }), true)).toBe(true)
    expect(isSourceControlSplitOpenModifier(event({ shiftKey: true }), false)).toBe(true)
    expect(isSourceControlSplitOpenModifier(event({ altKey: true }), true)).toBe(true)
    expect(isSourceControlSplitOpenModifier(event({}), false)).toBe(false)
  })

  it('ignores the other platform key and a Ctrl+Meta chord', () => {
    expect(isSourceControlSplitOpenModifier(event({ ctrlKey: true }), true)).toBe(false)
    expect(isSourceControlSplitOpenModifier(event({ metaKey: true }), false)).toBe(false)
    expect(isSourceControlSplitOpenModifier(event({ ctrlKey: true, metaKey: true }), true)).toBe(
      false
    )
    expect(isSourceControlSplitOpenModifier(event({ ctrlKey: true, metaKey: true }), false)).toBe(
      false
    )
  })
})
