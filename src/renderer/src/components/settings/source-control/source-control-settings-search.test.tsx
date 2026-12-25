// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import zhHantLocale from '@/i18n/locales/zh-Hant.json'
import { i18n } from '@/i18n/i18n'
import { I18nProvider } from '@/i18n/I18nProvider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { useAppStore } from '@/store/index'
import { createGlobalSettingsFixture } from '../../../../../shared/settings/global-settings-test-fixture'
import { normalizeSourceControlAiSettings } from '../../../../../shared/source-control/ai/settings/source-control-ai-settings'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { RepositoryHookCommandSourceSetting } from '../repository/hooks/RepositoryHookPolicySettings'
import { AutoUpgradeFolderToGitSetting } from './AutoUpgradeFolderToGitSetting'
import { CommitMessageAiPane } from './CommitMessageAiPane'
import { compareAgainstUpstreamMatchesSearch } from './CompareAgainstUpstreamSetting'
import { matchesSettingsSearch } from '../search/settings-search'
import { GitPane } from './GitPane'
import {
  getAutoUpgradeFolderToGitSearchEntry,
  getJiraIssueKeyCasingSearchEntry,
  getKeepLocalMainUpToDateSearchEntry,
  getSourceControlGroupOrderSearchEntry
} from './git-search'
import { GitProviderApiBudgetPane } from './GitProviderApiBudgetPane'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: vi.fn() }))

vi.mock('../../github/github-rate-limit-display', () => ({
  GitHubRateLimitPanel: () => <div data-testid="github-rate-limit-panel" />
}))

vi.mock('../../gitlab/gitlab-rate-limit-display', () => ({
  GitLabRateLimitPanel: () => <div data-testid="gitlab-rate-limit-panel" />
}))

vi.mock('./SourceControlAiActionRecipeDefaults', () => ({
  SourceControlAiActionRecipeDefaults: () => <div data-testid="action-recipe-defaults" />
}))

vi.mock('../repository/hooks/RepositoryHooksYamlStatus', () => ({
  RepositoryHooksYamlStatus: () => <div data-testid="yaml-status" />
}))

const rpc = vi.mocked(callRuntimeRpc)
const noopUpdateSettings = vi.fn()
const noopWriteSourceControlAi = vi.fn(async () => {})

function createSettings() {
  return createGlobalSettingsFixture({
    sourceControlAi: {
      ...normalizeSourceControlAiSettings(undefined),
      enabled: true,
      agentId: 'claude',
      customAgentCommand: ''
    }
  })
}

async function setLanguage(locale: 'en' | 'zh-Hant'): Promise<void> {
  if (locale === 'zh-Hant' && !i18n.hasResourceBundle('zh-Hant', 'translation')) {
    i18n.addResourceBundle('zh-Hant', 'translation', zhHantLocale, true, true)
  }
  await i18n.changeLanguage(locale)
}

function renderWithI18n(ui: React.ReactElement) {
  return render(
    <I18nProvider>
      <TooltipProvider>{ui}</TooltipProvider>
    </I18nProvider>
  )
}

function renderHookCommandSource(searchQuery: string) {
  return renderWithI18n(
    <RepositoryHookCommandSourceSetting
      searchQuery={searchQuery}
      selectedPolicy="run-both"
      yamlState="missing"
      yamlHooks={null}
      copiedTemplate={false}
      isAdvancedOpen={false}
      onSelectPolicy={vi.fn()}
      onCopyTemplate={vi.fn()}
      onAdvancedOpenChange={vi.fn()}
    />
  )
}

describe('settings search section gates', () => {
  beforeAll(async () => {
    await setLanguage('en')
  })

  afterEach(async () => {
    cleanup()
    rpc.mockReset()
    useAppStore.setState({ settingsSearchQuery: '', runtimeEnvironments: [] })
    await setLanguage('en')
  })

  afterAll(async () => {
    await setLanguage('en')
  })

  describe('CommitMessageAiPane', () => {
    it.each(['en', 'zh-Hant'] as const)(
      'matches English aliases in %s UI for AI actions, hosted-review defaults, and custom command',
      async (locale) => {
        await setLanguage(locale)
        const settings = createSettings()

        for (const query of ['claude', 'codex', 'source control']) {
          useAppStore.setState({ settingsSearchQuery: query })
          const { container, unmount } = renderWithI18n(
            <CommitMessageAiPane settings={settings} updateSettings={noopUpdateSettings} />
          )
          expect(container.querySelector('[role="switch"]'), `query="${query}"`).not.toBeNull()
          unmount()
        }

        for (const query of ['pull request', 'pr', 'draft', 'template', 'merge request']) {
          useAppStore.setState({ settingsSearchQuery: query })
          const { container, unmount } = renderWithI18n(
            <CommitMessageAiPane settings={settings} updateSettings={noopUpdateSettings} />
          )
          expect(
            container.querySelector('#source-control-pr-creation-defaults'),
            `query="${query}"`
          ).not.toBeNull()
          unmount()
        }

        for (const query of ['placeholder', 'binary']) {
          useAppStore.setState({ settingsSearchQuery: query })
          const { container, unmount } = renderWithI18n(
            <CommitMessageAiPane settings={settings} updateSettings={noopUpdateSettings} />
          )
          expect(
            container.querySelector('#source-control-ai-custom-command'),
            `query="${query}"`
          ).not.toBeNull()
          unmount()
        }
      }
    )

    it('matches localized zh-Hant keywords and hides non-matching sections on negative queries', async () => {
      await setLanguage('zh-Hant')
      const settings = createSettings()

      useAppStore.setState({ settingsSearchQuery: '原始碼控制' })
      const aiView = renderWithI18n(
        <CommitMessageAiPane settings={settings} updateSettings={noopUpdateSettings} />
      )
      expect(aiView.container.querySelector('[role="switch"]')).not.toBeNull()
      aiView.unmount()

      useAppStore.setState({ settingsSearchQuery: '' })
      for (const query of ['草稿', '範本', '合併請求', '託管審查建立預設值']) {
        const prView = renderWithI18n(
          <CommitMessageAiPane
            settings={settings}
            updateSettings={noopUpdateSettings}
            settingsSearchQuery={query}
          />
        )
        expect(
          prView.container.querySelector('#source-control-pr-creation-defaults'),
          `query="${query}"`
        ).not.toBeNull()
        prView.unmount()
      }

      useAppStore.setState({ settingsSearchQuery: 'zzzz-no-match-999' })
      const emptyView = renderWithI18n(
        <CommitMessageAiPane settings={settings} updateSettings={noopUpdateSettings} />
      )
      expect(emptyView.container.querySelector('[role="switch"]')).toBeNull()
      expect(emptyView.container.querySelector('#source-control-ai-custom-command')).toBeNull()
      expect(emptyView.container.querySelector('#source-control-pr-creation-defaults')).toBeNull()
      emptyView.unmount()
    })
  })

  describe('GitPane and CompareAgainstUpstreamSetting', () => {
    it.each(['en', 'zh-Hant'] as const)(
      'matches Branch prefix English aliases in %s UI',
      async (locale) => {
        await setLanguage(locale)
        const settings = createSettings()

        const branchPrefixTitle = locale === 'zh-Hant' ? '分支前綴' : 'Branch prefix'
        for (const query of ['branch naming', 'git username', 'custom']) {
          const { container, unmount } = renderWithI18n(
            <GitPane
              settings={settings}
              updateSettings={noopUpdateSettings}
              writeSourceControlAiSettings={noopWriteSourceControlAi}
              displayedGitUsername="dev"
              hostScope={LOCAL_SETTINGS_HOST_SCOPE}
              settingsSearchQuery={query}
            />
          )
          expect(
            container.querySelector(`[data-settings-search-title="${branchPrefixTitle}"]`),
            `query="${query}"`
          ).not.toBeNull()
          unmount()
        }
      }
    )

    it('matches localized zh-Hant keywords for Jira casing, Keep local main, Group order, and Compare base', async () => {
      await setLanguage('zh-Hant')
      expect(matchesSettingsSearch('議題鍵', getJiraIssueKeyCasingSearchEntry())).toBe(true)
      expect(matchesSettingsSearch('過期的 main', getKeepLocalMainUpToDateSearchEntry())).toBe(true)
      expect(matchesSettingsSearch('分組順序', getSourceControlGroupOrderSearchEntry())).toBe(true)
      expect(compareAgainstUpstreamMatchesSearch('差異基礎')).toBe(true)
      expect(compareAgainstUpstreamMatchesSearch('compare base')).toBe(true)
      expect(compareAgainstUpstreamMatchesSearch('zzzz-no-match-999')).toBe(false)
    })

    it('matches Auto-upgrade folder projects to Git by English and Chinese keywords and toggles setting', async () => {
      await setLanguage('en')
      const settings = createSettings()
      const updateSettings = vi.fn()

      for (const query of ['folder', 'upgrade', 'multi-repo', '文件夹', '自动升级', '转换']) {
        expect(matchesSettingsSearch(query, getAutoUpgradeFolderToGitSearchEntry()), query).toBe(
          true
        )
        const { container, unmount } = renderWithI18n(
          <GitPane
            settings={settings}
            updateSettings={updateSettings}
            writeSourceControlAiSettings={noopWriteSourceControlAi}
            displayedGitUsername="dev"
            hostScope={LOCAL_SETTINGS_HOST_SCOPE}
            settingsSearchQuery={query}
          />
        )
        const row = container.querySelector('#git-auto-upgrade-folder-to-git')
        expect(row, `query="${query}"`).not.toBeNull()
        const toggle = row?.querySelector('[role="switch"]')
        expect(toggle?.getAttribute('aria-checked')).toBe('false')
        if (query === 'folder' && toggle) {
          fireEvent.click(toggle)
          expect(updateSettings).toHaveBeenCalledWith({ autoUpgradeFolderToGit: true })
        }
        unmount()
      }
    })

    it('disables Auto-upgrade folder projects to Git and shows upgrade note when an older remote host omits it', async () => {
      await setLanguage('en')
      useAppStore.setState({
        runtimeEnvironments: [publicRuntimeEnvironment({ id: 'ssh-berlin', name: 'Berlin SSH' })]
      })
      rpc.mockResolvedValue({ settings: {} })

      renderWithI18n(
        <AutoUpgradeFolderToGitSetting
          settings={createSettings()}
          updateSettings={noopUpdateSettings}
          hostScope={{
            target: { kind: 'environment', environmentId: 'ssh-berlin' },
            available: true
          }}
        />
      )

      await waitFor(() => {
        expect(
          screen.getByText('Update Orca on Berlin SSH to change this setting there.')
        ).toBeDefined()
      })
      const toggle = screen.getByRole('switch', { name: 'Auto-upgrade folder projects to Git' })
      expect(toggle.hasAttribute('disabled')).toBe(true)
      expect(toggle.getAttribute('aria-checked')).toBe('false')
      expect(rpc).toHaveBeenCalledWith(
        { kind: 'environment', environmentId: 'ssh-berlin' },
        'settings.get',
        undefined,
        expect.any(Object)
      )
    })

    it('keeps Auto-upgrade folder projects to Git read-only when a remote host reports it without write support', async () => {
      await setLanguage('en')
      useAppStore.setState({
        runtimeEnvironments: [publicRuntimeEnvironment({ id: 'ssh-berlin', name: 'Berlin SSH' })]
      })
      rpc.mockResolvedValue({
        settings: { autoUpgradeFolderToGit: true, hostSettingWrites: [] }
      })

      renderWithI18n(
        <AutoUpgradeFolderToGitSetting
          settings={createSettings()}
          updateSettings={noopUpdateSettings}
          hostScope={{
            target: { kind: 'environment', environmentId: 'ssh-berlin' },
            available: true
          }}
        />
      )

      await waitFor(() => {
        expect(
          screen.getByText('Update Orca on Berlin SSH to change this setting there.')
        ).toBeDefined()
      })
      const toggle = screen.getByRole('switch', { name: 'Auto-upgrade folder projects to Git' })
      expect(toggle.hasAttribute('disabled')).toBe(true)
      expect(toggle.getAttribute('aria-checked')).toBe('true')
    })

    it('disables Auto-upgrade folder projects to Git, renders load-failed message, and skips settings.get when hostScope.available is false', async () => {
      await setLanguage('en')
      useAppStore.setState({
        runtimeEnvironments: [publicRuntimeEnvironment({ id: 'ssh-berlin', name: 'Berlin SSH' })]
      })

      renderWithI18n(
        <AutoUpgradeFolderToGitSetting
          settings={createSettings()}
          updateSettings={noopUpdateSettings}
          hostScope={{
            target: { kind: 'environment', environmentId: 'ssh-berlin' },
            available: false
          }}
        />
      )

      expect(screen.getByText('Could not load settings for this host.')).toBeDefined()
      const toggle = screen.getByRole('switch', { name: 'Auto-upgrade folder projects to Git' })
      expect(toggle.hasAttribute('disabled')).toBe(true)
      expect(toggle.getAttribute('aria-checked')).toBe('false')
      expect(rpc).not.toHaveBeenCalled()
    })
  })

  describe('GitProviderApiBudgetPane', () => {
    it.each(['en', 'zh-Hant'] as const)(
      'matches GitHub and GitLab API budget English aliases in %s UI',
      async (locale) => {
        await setLanguage(locale)
        const settings = createSettings()

        for (const query of ['rate limit', 'api budget']) {
          useAppStore.setState({ settingsSearchQuery: query })
          const { getByTestId, unmount } = renderWithI18n(
            <GitProviderApiBudgetPane
              hostScope={LOCAL_SETTINGS_HOST_SCOPE}
              settings={settings}
              updateSettings={noopUpdateSettings}
            />
          )
          expect(getByTestId('github-rate-limit-panel')).toBeTruthy()
          expect(getByTestId('gitlab-rate-limit-panel')).toBeTruthy()
          unmount()
        }

        for (const query of ['github', 'gh', 'graphql']) {
          useAppStore.setState({ settingsSearchQuery: query })
          const { queryByTestId, unmount } = renderWithI18n(
            <GitProviderApiBudgetPane
              hostScope={LOCAL_SETTINGS_HOST_SCOPE}
              settings={settings}
              updateSettings={noopUpdateSettings}
            />
          )
          expect(queryByTestId('github-rate-limit-panel'), `query="${query}"`).not.toBeNull()
          expect(queryByTestId('gitlab-rate-limit-panel'), `query="${query}"`).toBeNull()
          unmount()
        }

        for (const query of ['gitlab', 'glab']) {
          useAppStore.setState({ settingsSearchQuery: query })
          const { queryByTestId, unmount } = renderWithI18n(
            <GitProviderApiBudgetPane
              hostScope={LOCAL_SETTINGS_HOST_SCOPE}
              settings={settings}
              updateSettings={noopUpdateSettings}
            />
          )
          expect(queryByTestId('gitlab-rate-limit-panel'), `query="${query}"`).not.toBeNull()
          expect(queryByTestId('github-rate-limit-panel'), `query="${query}"`).toBeNull()
          unmount()
        }
      }
    )

    it('matches localized zh-Hant keywords and returns null for negative queries', async () => {
      await setLanguage('zh-Hant')
      const settings = createSettings()

      useAppStore.setState({ settingsSearchQuery: '速率限制' })
      const matchView = renderWithI18n(
        <GitProviderApiBudgetPane
          hostScope={LOCAL_SETTINGS_HOST_SCOPE}
          settings={settings}
          updateSettings={noopUpdateSettings}
        />
      )
      expect(matchView.getByTestId('github-rate-limit-panel')).toBeTruthy()
      expect(matchView.getByTestId('gitlab-rate-limit-panel')).toBeTruthy()
      matchView.unmount()

      useAppStore.setState({ settingsSearchQuery: 'zzzz-no-match-999' })
      const emptyView = renderWithI18n(
        <GitProviderApiBudgetPane
          hostScope={LOCAL_SETTINGS_HOST_SCOPE}
          settings={settings}
          updateSettings={noopUpdateSettings}
        />
      )
      expect(emptyView.container.innerHTML).toBe('')
      emptyView.unmount()
    })
  })

  describe('RepositoryHookCommandSourceSetting', () => {
    it.each(['en', 'zh-Hant'] as const)(
      'opens advanced details for English aliases in %s UI and stays closed on negative queries',
      async (locale) => {
        await setLanguage(locale)

        for (const query of ['command source', 'orca.yaml', 'authoritative']) {
          const { container, unmount } = renderHookCommandSource(query)
          expect(container.querySelector('details')?.open, `query="${query}"`).toBe(true)
          unmount()
        }

        const { container } = renderHookCommandSource('zzzz-no-match-999')
        expect(container.querySelector('details')?.open).toBe(false)
      }
    )

    it('opens advanced details for localized zh-Hant keywords', async () => {
      await setLanguage('zh-Hant')

      for (const query of ['命令來源', '權威性']) {
        const { container, unmount } = renderHookCommandSource(query)
        expect(container.querySelector('details')?.open, `query="${query}"`).toBe(true)
        unmount()
      }
    })
  })
})
