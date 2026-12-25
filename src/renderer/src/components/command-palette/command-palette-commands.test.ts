import { afterEach, describe, expect, it } from 'vitest'
import zhCatalog from '@/i18n/locales/zh.json'
import { i18n } from '@/i18n/i18n'
import { listCommandPaletteCommands, type CommandPaletteContext } from './command-palette-commands'
import { pushCommandHistory } from './command-palette-history'

const base: CommandPaletteContext = {
  platform: 'linux',
  overrides: {},
  webClient: false,
  floating: false,
  editor: false,
  terminal: false
}

function ids(context: CommandPaletteContext): string[] {
  return listCommandPaletteCommands(context).map((command) => command.id)
}

describe('listCommandPaletteCommands', () => {
  it('runs app handlers, window chords and bound actions, and skips the rest', () => {
    const listed = listCommandPaletteCommands(base)
    const byId = new Map(listed.map((command) => [command.id, command.runner.kind]))
    expect(byId.get('sidebar.left.toggle')).toBe('app')
    expect(byId.get('app.settings')).toBe('window')
    expect(byId.get('tab.newTerminal')).toBe('key')
    // Unbound with no handler: nothing could run it.
    expect(byId.has('tab.newAgent.claude')).toBe(false)
    expect(byId.has('app.commandPalette')).toBe(false)
    expect(byId.has('tab.selectByIndex')).toBe(false)
  })

  it('lists editor and terminal actions only for their focused surface', () => {
    expect(ids(base)).not.toContain('editor.goToSymbol')
    expect(ids(base)).not.toContain('terminal.splitRight')
    expect(ids({ ...base, editor: true })).toContain('editor.goToSymbol')
    expect(ids({ ...base, terminal: true })).toContain('terminal.splitRight')
  })

  it('runs editor and terminal actions directly, and never presses a chord into their input', () => {
    const byId = new Map(
      listCommandPaletteCommands({ ...base, editor: true, terminal: true }).map((command) => [
        command.id,
        command.runner.kind
      ])
    )
    expect(byId.get('editor.find')).toBe('editor')
    expect(byId.get('terminal.search')).toBe('terminal')
    // Owned by the editor element or xterm itself: no safe chord and no direct entry.
    expect(byId.has('editor.copyContext')).toBe(false)
    expect(byId.has('terminal.paste')).toBe(false)
  })

  it('keeps directly run commands when their chord is unbound', () => {
    const unbound = { 'editor.goToSymbol': [], 'terminal.search': [], 'zoom.in': [] }
    const listed = ids({ ...base, editor: true, terminal: true, overrides: unbound })
    expect(listed).toEqual(
      expect.arrayContaining(['editor.goToSymbol', 'terminal.search', 'zoom.in'])
    )
  })

  it('lists tab chords only where the surface has an owner for them', () => {
    expect(ids(base)).toContain('tab.closeAll')
    expect(ids(base)).not.toContain('tab.openMarkdown')
    const floating = ids({ ...base, floating: true })
    expect(floating).toContain('tab.openMarkdown')
    expect(floating).toContain('tab.close')
    expect(floating).not.toContain('tab.closeAll')
    expect(floating).not.toContain('tab.reopenClosed')
  })

  it('leaves window chords out of the web client', () => {
    expect(ids({ ...base, webClient: true })).not.toContain('app.settings')
  })

  it('lists an unbound action once the user binds it', () => {
    expect(ids({ ...base, overrides: { 'tab.newAgent.claude': ['Mod+Alt+K'] } })).toContain(
      'tab.newAgent.claude'
    )
  })

  it('omits actions whose focus owner is absent', () => {
    const withoutFocusOwner = listCommandPaletteCommands(base)
    const listed = new Set(withoutFocusOwner.map((command) => command.id))
    expect(listed.has('editor.find')).toBe(false)
    expect(listed.has('terminal.search')).toBe(false)
    expect(listed.has('tab.openMarkdown')).toBe(false)
    expect(listed.has('editor.goToSymbol')).toBe(false)
  })

  it('renders localized titles and groups for English and Chinese', async () => {
    const english = listCommandPaletteCommands(base).find(
      (command) => command.id === 'app.settings'
    )
    expect(english?.title).toBe('Open settings')
    expect(english?.group).toBe('Global')

    i18n.addResourceBundle('zh', 'translation', zhCatalog, true, true)
    await i18n.changeLanguage('zh')
    const chinese = listCommandPaletteCommands(base)
    const settings = chinese.find((command) => command.id === 'app.settings')
    expect(settings?.title).toBe('打开设置')
    expect(settings?.group).toBe('全局')
    const editorFind = listCommandPaletteCommands({ ...base, editor: true }).find(
      (command) => command.id === 'editor.find'
    )
    expect(editorFind?.title).toBe('在编辑器中查找')
  })
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('pushCommandHistory', () => {
  it('moves the run command to the front without duplicates', () => {
    expect(pushCommandHistory(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
  })

  it('keeps at most 50 entries', () => {
    const entries = Array.from({ length: 50 }, (_, index) => `cmd-${index}`)
    const next = pushCommandHistory(entries, 'new')
    expect(next).toHaveLength(50)
    expect(next[0]).toBe('new')
    expect(next).not.toContain('cmd-49')
  })
})
