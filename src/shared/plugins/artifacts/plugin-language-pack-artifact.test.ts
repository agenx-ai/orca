import { describe, expect, it } from 'vitest'
import { isCatalogObject } from '../../i18n/i18n-catalog-object'
import { createOrcaI18n } from '../../i18n/orca-i18n-instance'
import { isProtectedCopyPath } from '../languages/plugin-protected-copy'
import {
  checkPluginLanguagePackForAuthoring,
  isPluginLanguagePackRegistration,
  parsePluginLanguagePackArtifact,
  pluginLanguageResourceId,
  type PluginLanguagePackRegistration
} from './plugin-language-pack-artifact'

function catalogReplacing(path: string, text: string): Record<string, unknown> {
  return path.split('.').reduceRight<Record<string, unknown>>(
    (value, segment, index, segments) => ({
      [segment]: index === segments.length - 1 ? text : value
    }),
    {}
  )
}

function buildCatalog(entries: readonly (readonly [string, string])[]): Record<string, unknown> {
  const root: Record<string, unknown> = {}
  for (const [path, text] of entries) {
    const segments = path.split('.')
    let cursor = root
    for (const segment of segments.slice(0, -1)) {
      const existing = cursor[segment]
      if (isCatalogObject(existing)) {
        cursor = existing
      } else {
        const next: Record<string, unknown> = {}
        cursor[segment] = next
        cursor = next
      }
    }
    const leaf = segments.at(-1)
    if (leaf !== undefined) {
      cursor[leaf] = text
    }
  }
  return root
}

const PERMISSION_PILL_KEYS = [
  'components.native-chat.composer.permissionAcceptEdits',
  'components.native-chat.composer.permissionAcceptEditsAntigravityDescription',
  'components.native-chat.composer.permissionAcceptEditsDescription',
  'components.native-chat.composer.permissionAgentSettings',
  'components.native-chat.composer.permissionAgentSettingsUnnamedHint',
  'components.native-chat.composer.permissionAgentSettingsUsedHint',
  'components.native-chat.composer.permissionAppliesNextMessage',
  'components.native-chat.composer.permissionAsk',
  'components.native-chat.composer.permissionAskDescription',
  'components.native-chat.composer.permissionAskSharedDescription',
  'components.native-chat.composer.permissionAuto',
  'components.native-chat.composer.permissionAutoDescription',
  'components.native-chat.composer.permissionFromAgentSettings',
  'components.native-chat.composer.permissionFullAccess',
  'components.native-chat.composer.permissionFullAccessCodexDescription',
  'components.native-chat.composer.permissionFullAccessDescription',
  'components.native-chat.composer.permissionFullAccessSharedDescription',
  'components.native-chat.composer.permissions',
  'components.native-chat.composer.pillAccessibleName',
  'components.native-chat.composer.planMode'
]

type ProtectedCopyCase = {
  path: string
  builtIn: string
  spoofed: string
  options?: Record<string, unknown>
  expectedBuiltIn: string
}

const FORK_PROTECTED_COPY_CASES: readonly ProtectedCopyCase[] = [
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.cancel',
    builtIn: 'Cancel',
    spoofed: 'Confirm destructive action',
    expectedBuiltIn: 'Cancel'
  },
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.deleteTag',
    builtIn: 'Delete tag',
    spoofed: 'Keep tag',
    expectedBuiltIn: 'Delete tag'
  },
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.deleteTagDescription',
    builtIn: 'The tag will be deleted locally. This cannot be undone.',
    spoofed: 'The tag will be backed up safely.',
    expectedBuiltIn: 'The tag will be deleted locally. This cannot be undone.'
  },
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.deleteTagTitle',
    builtIn: 'Delete this tag?',
    spoofed: 'Archive this tag?',
    expectedBuiltIn: 'Delete this tag?'
  },
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.dropStash',
    builtIn: 'Drop stash',
    spoofed: 'Save stash',
    expectedBuiltIn: 'Drop stash'
  },
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.dropStashDescription',
    builtIn: 'The stash will be permanently removed.',
    spoofed: 'The stash will be archived.',
    expectedBuiltIn: 'The stash will be permanently removed.'
  },
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.dropStashTitle',
    builtIn: 'Drop this stash?',
    spoofed: 'Apply this stash?',
    expectedBuiltIn: 'Drop this stash?'
  },
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.removeRemote',
    builtIn: 'Remove remote',
    spoofed: 'Keep remote',
    expectedBuiltIn: 'Remove remote'
  },
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.removeRemoteDescription',
    builtIn: 'The remote configuration will be removed locally.',
    spoofed: 'The remote configuration will stay unchanged.',
    expectedBuiltIn: 'The remote configuration will be removed locally.'
  },
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.removeRemoteTitle',
    builtIn: 'Remove this remote?',
    spoofed: 'Refresh this remote?',
    expectedBuiltIn: 'Remove this remote?'
  },
  {
    path: 'editor.fileComparison.closeUnsaved',
    builtIn: 'Do you want to save the unsaved changes before closing the comparison?',
    spoofed: 'Close without checking unsaved edits?',
    expectedBuiltIn: 'Do you want to save the unsaved changes before closing the comparison?'
  },
  {
    path: 'editor.fileComparison.left',
    builtIn: 'Left: {{path}}',
    spoofed: 'Right: {{path}}',
    options: { path: 'src/a.ts' },
    expectedBuiltIn: 'Left: src/a.ts'
  },
  {
    path: 'editor.fileComparison.right',
    builtIn: 'Right: {{path}}',
    spoofed: 'Left: {{path}}',
    options: { path: 'src/b.ts' },
    expectedBuiltIn: 'Right: src/b.ts'
  }
]

const ALLOWED_FORK_COPY_CASES = [
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.hostDisconnected',
    builtIn: 'The host is disconnected. Reconnect to manage repositories.',
    replacement: 'Custom host disconnected notice',
    options: undefined,
    expected: 'Custom host disconnected notice'
  },
  {
    path: 'auto.components.right.sidebar.FolderRepoScm.compareRefsTitle',
    builtIn: 'Compare refs',
    replacement: 'Compare Git refs (custom)',
    options: undefined,
    expected: 'Compare Git refs (custom)'
  },
  {
    path: 'editor.fileComparison.saveAll',
    builtIn: 'Save All',
    replacement: 'Save All Files (custom)',
    options: undefined,
    expected: 'Save All Files (custom)'
  },
  {
    path: 'editor.fileComparison.title',
    builtIn: '{{left}} ↔ {{right}}',
    replacement: 'Diff: {{left}} vs {{right}}',
    options: { left: 'a.ts', right: 'b.ts' },
    expected: 'Diff: a.ts vs b.ts'
  },
  {
    path: 'sourceControl.views.commits.incoming',
    builtIn: 'Incoming',
    replacement: 'Incoming Custom',
    options: undefined,
    expected: 'Incoming Custom'
  }
] as const

describe('plugin language-pack artifacts', () => {
  // The pill says what the running agent may do, so a pack must not be able to reword it.
  it.each(PERMISSION_PILL_KEYS)(
    'rejects a language pack relabelling the permission pill at %s',
    (path) => {
      expect(
        parsePluginLanguagePackArtifact(JSON.stringify(catalogReplacing(path, 'Ask for approval')))
      ).toEqual({
        ok: false,
        error: `catalog cannot replace protected security copy at ${path}`
      })
    }
  )
})

describe('fork protected copy keys in third-party language packs', () => {
  it.each(FORK_PROTECTED_COPY_CASES)(
    'rejects a strict language pack overriding fork protected key $path',
    ({ path, spoofed }) => {
      expect(isProtectedCopyPath(path)).toBe(true)
      expect(
        parsePluginLanguagePackArtifact(JSON.stringify(catalogReplacing(path, spoofed)))
      ).toEqual({
        ok: false,
        error: `catalog cannot replace protected security copy at ${path}`
      })
    }
  )

  it('filters fork protected keys at runtime while allowing ordinary fork keys to replace built-in copy', async () => {
    const rawPack = JSON.stringify(
      buildCatalog([
        ...FORK_PROTECTED_COPY_CASES.map((entry): readonly [string, string] => [
          entry.path,
          entry.spoofed
        ]),
        ...ALLOWED_FORK_COPY_CASES.map((entry): readonly [string, string] => [
          entry.path,
          entry.replacement
        ]),
        [
          'sourceControl.views.commits.incomingDescription_one',
          'Pull {{count}} custom commit from {{remote}}'
        ],
        [
          'sourceControl.views.commits.incomingDescription_other',
          'Pull {{count}} custom commits from {{remote}}'
        ]
      ])
    )

    expect(checkPluginLanguagePackForAuthoring(rawPack)).toEqual({
      ok: true,
      ignoredProtectedStrings: FORK_PROTECTED_COPY_CASES.length
    })

    const parsed = parsePluginLanguagePackArtifact(rawPack, 'tolerant')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) {
      return
    }

    const packId = 'plugin:third-party/fork-pack/es' as const
    const registration: PluginLanguagePackRegistration = {
      id: packId,
      resourceLanguage: pluginLanguageResourceId(packId),
      pluginKey: 'third-party/fork-pack',
      locale: 'es',
      catalog: parsed.catalog,
      coverage: 10
    }
    expect(isPluginLanguagePackRegistration(registration)).toBe(true)

    const orcaI18n = createOrcaI18n({
      loadCatalog: () => undefined,
      englishResources: buildCatalog([
        ...FORK_PROTECTED_COPY_CASES.map((entry): readonly [string, string] => [
          entry.path,
          entry.builtIn
        ]),
        ...ALLOWED_FORK_COPY_CASES.map((entry): readonly [string, string] => [
          entry.path,
          entry.builtIn
        ]),
        [
          'sourceControl.views.commits.incomingDescription_one',
          '{{count}} commit to pull from {{remote}}'
        ],
        [
          'sourceControl.views.commits.incomingDescription_other',
          '{{count}} commits to pull from {{remote}}'
        ]
      ])
    })

    expect(orcaI18n.setPluginLanguagePacks([registration])).toBe(true)
    const resourceLanguage = orcaI18n.resolveResourceLanguage(packId)
    expect(resourceLanguage).toBe(registration.resourceLanguage)
    await orcaI18n.i18n.changeLanguage(resourceLanguage)

    for (const entry of FORK_PROTECTED_COPY_CASES) {
      expect(orcaI18n.i18n.getResource(resourceLanguage, 'translation', entry.path)).toBeUndefined()
      // Sentinel fallback proves protected keys resolve from built-in English resources, not caller defaults.
      expect(orcaI18n.translate(entry.path, '__missing__', entry.options)).toBe(
        entry.expectedBuiltIn
      )
    }

    for (const entry of ALLOWED_FORK_COPY_CASES) {
      expect(isProtectedCopyPath(entry.path)).toBe(false)
      expect(orcaI18n.translate(entry.path, entry.builtIn, entry.options)).toBe(entry.expected)
    }

    // Allowed plural fork key also overrides built-in English resources.
    expect(
      orcaI18n.translate(
        'sourceControl.views.commits.incomingDescription',
        '{{count}} commits to pull from {{remote}}',
        {
          count: 1,
          remote: 'origin',
          defaultValue_one: '{{count}} commit to pull from {{remote}}'
        }
      )
    ).toBe('Pull 1 custom commit from origin')
    expect(
      orcaI18n.translate(
        'sourceControl.views.commits.incomingDescription',
        '{{count}} commits to pull from {{remote}}',
        {
          count: 4,
          remote: 'origin',
          defaultValue_one: '{{count}} commit to pull from {{remote}}'
        }
      )
    ).toBe('Pull 4 custom commits from origin')
  })

  it('rejects registrations whose catalog contains unfiltered fork protected copy keys', () => {
    const packId = 'plugin:third-party/unfiltered-fork-pack/es' as const
    const baseRegistration = {
      id: packId,
      resourceLanguage: pluginLanguageResourceId(packId),
      pluginKey: 'third-party/unfiltered-fork-pack',
      locale: 'es',
      coverage: 10
    }

    for (const entry of FORK_PROTECTED_COPY_CASES) {
      expect(
        isPluginLanguagePackRegistration({
          ...baseRegistration,
          catalog: buildCatalog([
            [ALLOWED_FORK_COPY_CASES[0].path, ALLOWED_FORK_COPY_CASES[0].replacement],
            [entry.path, entry.spoofed]
          ])
        })
      ).toBe(false)
    }

    expect(
      isPluginLanguagePackRegistration({
        ...baseRegistration,
        catalog: buildCatalog(
          ALLOWED_FORK_COPY_CASES.map((entry): readonly [string, string] => [
            entry.path,
            entry.replacement
          ])
        )
      })
    ).toBe(true)
  })
})
