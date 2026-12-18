// @vitest-environment happy-dom

import type React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { GitContributor } from '../../../../../shared/git/contributors/git-contributor'
import type { GitHistoryItem } from '../../../../../shared/git/history/git-history-types'
import { gitAuthorAvatarSrc } from '../../../../../shared/connector-avatar-scheme'
import { TooltipProvider } from '@/components/ui/tooltip'
import { I18nProvider } from '@/i18n/I18nProvider'
import { i18n } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import type { CommitNodeActions } from '@/components/right-sidebar/source-control/scm/views/commits/commit-node-menu'
import { buildSettingsNavigationMetadata } from '../navigation/useSettingsNavigationMetadata'
import { buildSettingsPageNavGroups, buildSettingsPageRows } from '../navigation/settings-pages'
import {
  buildSettingsSearchResults,
  rankSettingsSearchResults
} from '../navigation/settings-search-results'
import { SettingsSidebar } from '../navigation/SettingsSidebar'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { GitPane } from './GitPane'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn()
  }
}))

vi.mock('@/components/comment-markdown/CommentMarkdown', () => ({
  default: ({ content }: { content: string }) => <div>{content}</div>
}))

vi.mock('@/components/editor/git-graph/git-graph-tab-controllers', () => ({
  openGitGraphCommit: vi.fn()
}))

vi.mock('@/components/right-sidebar/source-control/sync/git-graph-open-button', () => ({
  useGitGraphSupport: () => ({ support: true })
}))

vi.mock('@/components/right-sidebar/source-control/scm/views/scm-inline-action-context', () => ({
  useScmInlineActionContext: () => ({
    current: 'main',
    head: 'head-oid',
    upstream: null,
    remotes: [],
    remotesPending: false,
    hosted: false,
    compareWorkingBlocked: null,
    branchCompareBlocked: null,
    pushToBlocked: null,
    compareHead: async () => {},
    compareWorktree: async () => {}
  })
}))

import { CommitNode } from '@/components/right-sidebar/source-control/scm/views/commits/commit-node'
import { ContributorNode } from '@/components/right-sidebar/source-control/scm/views/contributors/contributor-node'

const REPO: ScmRepo = {
  key: 'local::wt-avatars-setting',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-avatars-setting',
  worktreePath: '/repo',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'repo',
  pathLabel: '/repo',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}

const COMMIT_ITEM: GitHistoryItem = {
  id: '4d22a22df4201c412ca995743c06d284ee14a347',
  parentIds: ['1111111222222233333334444444555555566666'],
  subject: 'Toggle avatar setting',
  message: 'Toggle avatar setting',
  author: 'Ada Lovelace',
  authorEmail: 'ada@example.com',
  timestamp: Date.UTC(2026, 11, 16, 10, 0, 0),
  references: []
}

const CONTRIBUTOR: GitContributor = {
  name: 'Grace Hopper',
  email: 'grace@example.com',
  commitCount: 12,
  current: false
}

const COMMIT_ACTIONS: CommitNodeActions = {
  loadCommitFiles: async () => [],
  openHistoryCommitDiff: async () => {},
  openCommitFile: () => {},
  handleCommitAction: () => {}
}

const ORIGINAL_SETTINGS = useAppStore.getState().settings
const ORIGINAL_UPDATE_SETTINGS = useAppStore.getState().updateSettings
const ORIGINAL_SEARCH_QUERY = useAppStore.getState().settingsSearchQuery
const ORIGINAL_INPUT_QUERY = useAppStore.getState().settingsSearchInputQuery
const ORIGINAL_CATALOG_HYDRATED = useAppStore.getState().runtimeEnvironmentCatalogHydrated
const ORIGINAL_API_DESCRIPTOR = Object.getOwnPropertyDescriptor(window, 'api')

let persistedSettings: GlobalSettings
let settingsSetCalls: Partial<GlobalSettings>[] = []

function makeSettings(): GlobalSettings {
  return { ...getDefaultSettings('/home/test'), sourceControlShowAvatars: true }
}

function installSettingsApi(): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    writable: true,
    value: {
      settings: {
        get: async () => ({ ...persistedSettings }),
        set: async (updates: Partial<GlobalSettings>) => {
          settingsSetCalls.push(updates)
          persistedSettings = { ...persistedSettings, ...updates }
          return { ...persistedSettings }
        }
      },
      git: {
        onAvatarNetworkUnavailable: () => () => {}
      }
    }
  })
}

function restoreWindowApi(): void {
  if (ORIGINAL_API_DESCRIPTOR) {
    Object.defineProperty(window, 'api', ORIGINAL_API_DESCRIPTOR)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
}

function renderWithI18n(ui: React.ReactElement) {
  return render(
    <I18nProvider>
      <TooltipProvider>{ui}</TooltipProvider>
    </I18nProvider>
  )
}

function App(): React.JSX.Element | null {
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const searchQuery = useAppStore((state) => state.settingsSearchQuery)
  if (!settings) {
    return null
  }
  return (
    <>
      <GitPane
        settings={settings}
        updateSettings={updateSettings}
        writeSourceControlAiSettings={async () => {}}
        displayedGitUsername="dev"
        hostScope={LOCAL_SETTINGS_HOST_SCOPE}
        settingsSearchQuery={searchQuery}
      />
      <CommitNode
        item={COMMIT_ITEM}
        loadCommitFiles={() => {}}
        listId="commits"
        depth={0}
        firstGraphRow
        unpushed={false}
        menuUnpushed={false}
        expanded={false}
        files={undefined}
        loadedAt={Date.UTC(2026, 11, 16, 12, 0, 0)}
        repo={REPO}
        actions={COMMIT_ACTIONS}
        onToggle={() => {}}
      />
      <ContributorNode
        contributor={CONTRIBUTOR}
        scope="head"
        repo={REPO}
        depth={0}
        expanded={false}
        refreshRevision={0}
        commitsBlocked={null}
        commitActions={COMMIT_ACTIONS}
        onToggle={() => {}}
      />
    </>
  )
}

function avatarSwitch(): HTMLElement {
  const element = screen.getByRole('switch', { name: 'Show avatars' })
  if (!(element instanceof HTMLElement)) {
    throw new Error('Show avatars switch is not an element')
  }
  return element
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})

afterEach(() => {
  cleanup()
  useAppStore.setState({
    settings: ORIGINAL_SETTINGS,
    settingsSearchQuery: ORIGINAL_SEARCH_QUERY,
    settingsSearchInputQuery: ORIGINAL_INPUT_QUERY,
    updateSettings: ORIGINAL_UPDATE_SETTINGS,
    runtimeEnvironmentCatalogHydrated: ORIGINAL_CATALOG_HYDRATED
  })
  restoreWindowApi()
})

describe('Git setting sourceControlShowAvatars', () => {
  it('finds Show avatars through the Settings search box for avatar keywords', async () => {
    persistedSettings = makeSettings()
    settingsSetCalls = []
    installSettingsApi()
    useAppStore.setState({
      settings: persistedSettings,
      settingsSearchInputQuery: ''
    })
    const sections = buildSettingsNavigationMetadata({
      isMac: false,
      isWindows: false,
      isWebClient: false,
      repos: []
    })
    const pageRows = buildSettingsPageRows(sections)
    const searchCandidates = buildSettingsSearchResults(sections, () => undefined)
    renderWithI18n(
      <SettingsSidebar
        activeSectionId="git"
        settings={persistedSettings}
        pageGroups={buildSettingsPageNavGroups(pageRows)}
        pageRows={pageRows}
        repoSections={[]}
        projectTree={[]}
        searchCandidates={searchCandidates}
        onBack={() => {}}
        onSelectSection={() => {}}
        onOpenSearchResult={() => {}}
      />
    )

    const searchBox = screen.getByRole('combobox', { name: 'Search settings' })
    fireEvent.change(searchBox, { target: { value: 'avatar' } })

    await vi.waitFor(() => {
      expect(
        screen.getAllByRole('option').some((option) => option.textContent?.includes('Show avatars'))
      ).toBe(true)
    })
    expect(useAppStore.getState().settingsSearchInputQuery).toBe('avatar')
    expect(
      rankSettingsSearchResults('Show avatars', searchCandidates).some(
        (result) => result.entry.title === 'Show avatars' && result.section.id === 'git'
      )
    ).toBe(true)
  })

  it('hides avatars on commit and contributor rows immediately when toggled off from the searched Git setting, and keeps it off after reload', async () => {
    persistedSettings = makeSettings()
    settingsSetCalls = []
    installSettingsApi()
    useAppStore.setState({
      settings: { ...persistedSettings },
      settingsSearchQuery: 'avatar',
      settingsSearchInputQuery: '',
      runtimeEnvironmentCatalogHydrated: true
    })

    const view = renderWithI18n(<App />)

    expect(avatarSwitch().getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('scm-commit-row').querySelector('img')?.getAttribute('src')).toBe(
      gitAuthorAvatarSrc('ada@example.com', 16)
    )
    expect(
      screen.getByTestId('scm-contributor-row').querySelector('img')?.getAttribute('src')
    ).toBe(gitAuthorAvatarSrc('grace@example.com', 16))

    fireEvent.click(avatarSwitch())

    await vi.waitFor(() => {
      expect(settingsSetCalls).toContainEqual({ sourceControlShowAvatars: false })
      expect(useAppStore.getState().settings?.sourceControlShowAvatars).toBe(false)
      expect(avatarSwitch().getAttribute('aria-checked')).toBe('false')
      expect(screen.getByTestId('scm-commit-row').querySelector('img')).toBeNull()
      expect(screen.getByTestId('scm-commit-row').textContent).toContain('AL')
      expect(screen.getByTestId('scm-contributor-row').querySelector('img')).toBeNull()
      expect(screen.getByTestId('scm-contributor-row').textContent).toContain('GH')
    })
    expect(persistedSettings.sourceControlShowAvatars).toBe(false)
    view.unmount()

    // Reload: settings are read back from the persisted store, not the in-memory draft.
    useAppStore.setState({ settings: null })
    await act(async () => {
      await useAppStore.getState().fetchSettings()
    })
    expect(useAppStore.getState().settings?.sourceControlShowAvatars).toBe(false)

    renderWithI18n(<App />)
    expect(avatarSwitch().getAttribute('aria-checked')).toBe('false')
    expect(screen.getByTestId('scm-commit-row').querySelector('img')).toBeNull()
    expect(screen.getByTestId('scm-commit-row').textContent).toContain('AL')
    expect(screen.getByTestId('scm-contributor-row').querySelector('img')).toBeNull()
    expect(screen.getByTestId('scm-contributor-row').textContent).toContain('GH')
  })
})
