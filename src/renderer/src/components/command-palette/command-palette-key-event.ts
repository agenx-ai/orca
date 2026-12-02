import { parseKeybinding } from '../../../../shared/keybindings/parser'
import { platformModifiers } from '../../../../shared/keybindings/matching-key'
import { markSyntheticCommandKeyEvent } from '@/lib/keyboard/synthetic-command-key-event'

export type SyntheticKeyInit = KeyboardEventInit & { keyCode: number }

const PUNCTUATION_KEYS: Record<string, [key: string, code: string, keyCode: number]> = {
  BracketLeft: ['[', 'BracketLeft', 219],
  BracketRight: [']', 'BracketRight', 221],
  Minus: ['-', 'Minus', 189],
  Underscore: ['_', 'Minus', 189],
  Equal: ['=', 'Equal', 187],
  Plus: ['+', 'Equal', 187],
  Comma: [',', 'Comma', 188],
  Period: ['.', 'Period', 190],
  Slash: ['/', 'Slash', 191],
  Backslash: ['\\', 'Backslash', 220],
  Semicolon: [';', 'Semicolon', 186],
  Quote: ["'", 'Quote', 222],
  Backquote: ['`', 'Backquote', 192],
  NumpadAdd: ['+', 'NumpadAdd', 107],
  NumpadSubtract: ['-', 'NumpadSubtract', 109]
}

const NAMED_KEY_CODES: Record<string, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Escape: 27,
  Space: 32,
  PageUp: 33,
  PageDown: 34,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Insert: 45,
  Delete: 46
}

function keyIdentity(token: string, shift: boolean): [string, string, number] | null {
  if (/^[A-Z]$/.test(token)) {
    return [shift ? token : token.toLowerCase(), `Key${token}`, token.charCodeAt(0)]
  }
  if (/^[0-9]$/.test(token)) {
    return [token, `Digit${token}`, token.charCodeAt(0)]
  }
  const functionKey = /^F([1-9]|1[0-9]|2[0-4])$/.exec(token)
  if (functionKey) {
    return [token, token, 111 + Number(functionKey[1])]
  }
  const punctuation = PUNCTUATION_KEYS[token]
  if (punctuation) {
    return punctuation
  }
  const keyCode = NAMED_KEY_CODES[token]
  return keyCode === undefined ? null : [token === 'Space' ? ' ' : token, token, keyCode]
}

/**
 * A keydown that the binding's own matchers accept, so a command runs through the same owner its
 * chord reaches. `keyCode` is set too because Monaco's keybinding service reads it. Double taps
 * have no single key and return null.
 */
export function syntheticKeyInitForBinding(
  binding: string,
  platform: NodeJS.Platform
): SyntheticKeyInit | null {
  const parsed = parseKeybinding(binding)
  if (!parsed || parsed.doubleTapModifier || !parsed.key) {
    return null
  }
  const modifiers = platformModifiers(parsed, platform)
  const identity = keyIdentity(parsed.key, modifiers.shift)
  if (!identity) {
    return null
  }
  const [key, code, keyCode] = identity
  return {
    key,
    code,
    keyCode,
    metaKey: modifiers.meta,
    ctrlKey: modifiers.control,
    altKey: modifiers.alt,
    shiftKey: modifiers.shift,
    bubbles: true,
    cancelable: true
  }
}

/** Presses the chord on `target`; true when an owner claimed it (prevented the default). */
export function dispatchSyntheticKeyDown(target: EventTarget, init: SyntheticKeyInit): boolean {
  const event = new KeyboardEvent('keydown', init)
  // KeyboardEvent's constructor ignores the legacy keyCode field.
  Object.defineProperty(event, 'keyCode', { get: () => init.keyCode })
  Object.defineProperty(event, 'which', { get: () => init.keyCode })
  markSyntheticCommandKeyEvent(event)
  return !target.dispatchEvent(event)
}
