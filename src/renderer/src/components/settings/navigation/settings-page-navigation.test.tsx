// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type * as SetupGuideProgress from '../setup-guide/settings-setup-guide-progress'

const setupGuide = vi.hoisted(() => ({ doneCount: 2 }))
vi.mock('../setup-guide/settings-setup-guide-progress', async (importOriginal) => ({
  ...(await importOriginal<typeof SetupGuideProgress>()),
  useSettingsSetupGuideProgress: () => ({
    ready: true,
    doneCount: setupGuide.doneCount,
    total: 5,
    firstIncompleteStepId: null
  })
}))

import { renderSettingsPage } from '../page/settings-page-renderer'
import type { SettingsRenderContext } from '../page/settings-render-context'
import { buildSettingsNavigationMetadata } from './build-settings-navigation-metadata'
import type { SettingsNavSection } from './settings-navigation-types'
import {
  buildSettingsPageNavGroups,
  buildSettingsPageRows,
  findSettingsPageRow
} from './settings-pages'
import { buildSettingsSearchResults, type SettingsSearchResult } from './settings-search-results'
import { useActivePageSectionIds } from './use-active-page-section-ids'

const BUILT_IN = buildSettingsNavigationMetadata({
  repos: [],
  isMac: true,
  isWindows: false,
  isWebClient: false,
  mcpServersAvailable: true
})
const BOT: SettingsNavSection = {
  ...BUILT_IN[0],
  id: 'bot-release',
  title: 'Release bot',
  group: 'setup',
  searchEntries: [{ title: 'Release bot' }]
}
const SECTIONS = [...BUILT_IN, BOT]
const PAGE_ROWS = buildSettingsPageRows(
  SECTIONS.filter((section) => section.group !== 'repositories')
)

const opened: string[] = []
const openResult = vi.fn((_result: SettingsSearchResult) => {})

function SettingsPage({ start, subPage = null }: { start: string; subPage?: string | null }) {
  const [activeSectionId, setActiveSectionId] = useState(start)
  const [generalSubPage, setGeneralSubPage] = useState(subPage)
  const context = {
    model: {
      settings: null,
      activeSectionId,
      generalSubPage,
      mcpServerSubPage: null,
      settingsSearchQuery: '',
      isWebClient: true
    },
    interactions: {
      compact: false,
      searchInputRef: { current: null },
      browseButtonRef: { current: null },
      contentScrollElement: null
    },
    actions: {
      scrollToSection: (id: string) => {
        opened.push(id)
        setGeneralSubPage(null)
        setActiveSectionId(id)
      },
      openSettingsSearchResult: openResult
    },
    navigation: {
      searchCandidates: buildSettingsSearchResults(SECTIONS, () => undefined),
      navSections: SECTIONS,
      visibleNavSections: [],
      activePageSectionIds: [activeSectionId]
    },
    view: {
      pageRows: PAGE_ROWS,
      pageNavGroups: buildSettingsPageNavGroups(PAGE_ROWS),
      activePageRow: findSettingsPageRow(PAGE_ROWS, activeSectionId),
      repoNavSections: [],
      projectTree: []
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: without visible sections the page renders only the header and sidebar from these fields.
  return renderSettingsPage(context as unknown as SettingsRenderContext)
}

function openSettings(start = 'appearance', subPage?: string): void {
  render(
    <TooltipProvider>
      <SettingsPage start={start} subPage={subPage} />
    </TooltipProvider>
  )
}

const sidebar = () => within(screen.getByRole('complementary'))
const row = (name: string | RegExp) => sidebar().getByRole('button', { name })
const highlighted = () =>
  sidebar()
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-current') === 'page')
    .map((button) => button.textContent)
const breadcrumb = () => within(screen.getByRole('navigation', { name: 'Settings breadcrumb' }))

beforeEach(() => {
  opened.length = 0
  openResult.mockClear()
  setupGuide.doneCount = 2
  useAppStore.setState(useAppStore.getInitialState(), true)
})
afterEach(cleanup)

describe('settings pages in the sidebar', () => {
  it('places every built-in section on exactly one page', () => {
    const placed = PAGE_ROWS.flatMap((page) => [...page.members, ...page.children])
    // The footer opens these two on their own.
    const expected = SECTIONS.filter(({ id }) => id !== 'setup-guide' && id !== 'project-settings')
    expect(placed.map(({ id }) => id).sort()).toEqual(expected.map(({ id }) => id).sort())
  })

  it('opens the first section of a page that groups several', () => {
    openSettings()
    fireEvent.click(row('Privacy & security'))
    expect(opened).toEqual(['privacy'])
    expect(highlighted()).toEqual(['Privacy & security'])
  })

  it.each([
    ['a later section of a page', 'quick-commands', 'Terminal'],
    ['one bot', 'bot-release', 'Bots'],
    ['the pinned account page', 'stats', 'Usage & accounts'],
    ['Project Settings', 'project-settings', 'Project Settings0'],
    ['the onboarding checklist', 'setup-guide', 'Onboarding checklist2/5']
  ])('highlights only the row that holds %s', (_label, sectionId, expected) => {
    openSettings(sectionId)
    expect(highlighted()).toEqual([expected])
  })

  it('lists no separate rows for grouped sections or single bots', () => {
    openSettings('bot-release')
    const names = sidebar()
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(names).not.toContain('Release bot')
    expect(names).not.toContain('Quick Commands')
  })

  it('opens account, project and onboarding pages from the footer', () => {
    openSettings()
    fireEvent.click(row('Usage & accounts'))
    fireEvent.click(row(/^Project Settings/))
    fireEvent.click(row(/^Onboarding checklist/))
    expect(opened).toEqual(['orca-account', 'project-settings', 'setup-guide'])
  })

  it('removes the onboarding entry once every step is done', () => {
    setupGuide.doneCount = 5
    openSettings()
    expect(sidebar().queryByRole('button', { name: /^Onboarding checklist/ })).toBeNull()
  })
})

describe('sections shown on the open page', () => {
  const shown = (
    activeSectionId: string,
    model: Partial<Parameters<typeof useActivePageSectionIds>[0]> = {}
  ) =>
    renderHook(() =>
      useActivePageSectionIds(
        {
          activeSectionId,
          generalSubPage: null,
          mcpServerSubPage: null,
          settingsSearchQuery: '',
          ...model
        },
        PAGE_ROWS
      )
    ).result.current

  it('stacks all sections of the page, whichever was opened', () => {
    expect(shown('terminal')).toEqual(['terminal', 'quick-commands'])
    expect(shown('quick-commands')).toEqual(['terminal', 'quick-commands'])
  })

  it('shows one section alone for a bot, a sub-page and a search', () => {
    expect(shown('bot-release')).toEqual(['bot-release'])
    expect(shown('general', { generalSubPage: 'editor' })).toEqual(['general'])
    expect(shown('quick-commands', { settingsSearchQuery: 'quick' })).toEqual(['quick-commands'])
  })
})

describe('settings search', () => {
  const field = () => screen.getByRole('combobox', { name: 'Search settings' })
  const search = (query: string) => fireEvent.change(field(), { target: { value: query } })
  const pick = () => {
    const [result] = openResult.mock.calls[0]
    return [result.section.id, result.entry.title]
  }

  it('replaces the page list with results that name their page and section', () => {
    openSettings()
    search('custom shortcut nobody has')
    expect(sidebar().queryByRole('button', { name: 'Terminal' })).toBeNull()

    search('share anonymous usage')
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      expect.stringContaining('Share anonymous usage dataPrivacy & security › Privacy & Telemetry')
    ])
  })

  it('opens the best match with Enter', () => {
    openSettings()
    search('share anonymous usage')
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(pick()).toEqual(['privacy', 'Share anonymous usage data'])
  })

  it('opens the result reached with the arrow keys', () => {
    openSettings()
    search('emulator')
    const second = screen.getAllByRole('option')[1]
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    expect(second.getAttribute('aria-selected')).toBe('true')
    expect(field().getAttribute('aria-activedescendant')).toBe(second.id)

    fireEvent.click(second)
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(openResult.mock.calls[1]).toEqual(openResult.mock.calls[0])
  })

  it('returns to the page list on Escape', () => {
    openSettings()
    search('emulator')
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(row('Terminal')).toBeTruthy()
  })
})

describe('settings breadcrumb', () => {
  it('names the page of the open section and leads back to General', () => {
    openSettings('quick-commands')
    expect(breadcrumb().getByText('Terminal').getAttribute('aria-current')).toBe('page')

    fireEvent.click(breadcrumb().getByRole('button', { name: 'Settings' }))
    expect(opened).toEqual(['general'])
    expect(breadcrumb().getByText('General').getAttribute('aria-current')).toBe('page')
    expect(breadcrumb().queryByRole('button')).toBeNull()
  })

  it('names Bots for a single bot', () => {
    openSettings('bot-release')
    expect(breadcrumb().getByText('Bots').getAttribute('aria-current')).toBe('page')
  })

  it('leads from a sub-page back to its page', () => {
    openSettings('general', 'editor')
    expect(breadcrumb().getByText('Editor and diffs').getAttribute('aria-current')).toBe('page')
    fireEvent.click(breadcrumb().getByRole('button', { name: 'General' }))
    expect(breadcrumb().getByText('General').getAttribute('aria-current')).toBe('page')
  })
})
