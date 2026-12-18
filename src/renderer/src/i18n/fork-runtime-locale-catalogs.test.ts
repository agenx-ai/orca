import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import { isCatalogObject } from '../../../shared/i18n/i18n-catalog-object'
import { createOrcaI18n } from '../../../shared/i18n/orca-i18n-instance'
import enRuntimeRequired from './en-runtime-required.json'
import { i18n as rendererI18n, setRendererUiLanguage, translate } from './i18n'

const LOCALES_DIR = new URL('./locales/', import.meta.url)

function readLocaleCatalog(language: string): Record<string, unknown> | undefined {
  if (language === 'en') {
    return undefined
  }
  const parsed: unknown = JSON.parse(readFileSync(new URL(`${language}.json`, LOCALES_DIR), 'utf8'))
  if (!isCatalogObject(parsed)) {
    throw new Error(`Expected object catalog for locale ${language}`)
  }
  return parsed
}

function createForkI18n(loadBuiltInLocales: boolean) {
  return createOrcaI18n({
    loadCatalog: (language) => {
      if (!loadBuiltInLocales) {
        return undefined
      }
      const catalog = readLocaleCatalog(language)
      return catalog ? Promise.resolve(catalog) : undefined
    },
    englishResources: enRuntimeRequired
  })
}

const SCM_CONFLICT_CARD_PREFIX =
  'auto.components.right.sidebar.source.control.conflict.status.cards'
const SCM_DROPDOWN_ITEMS_PREFIX = 'auto.components.right.sidebar.source.control.dropdown.items'
const SCM_CHANGES_PREFIX = 'sourceControl.changes'

const FORK_RUNTIME_PLURAL_CASES = [
  {
    key: 'sourceControl.views.commits.incomingDescription',
    extra: { remote: 'origin' },
    pluralCount: 3,
    expectedOne: '1 commit to pull from origin',
    expectedOther: '3 commits to pull from origin'
  },
  {
    key: 'sourceControl.views.contributors.commitCount',
    extra: {},
    pluralCount: 5,
    expectedOne: '1 commit',
    expectedOther: '5 commits'
  },
  {
    key: 'sourceControl.views.stashes.dropAllDescription',
    extra: {},
    pluralCount: 4,
    expectedOne: '1 stash will be deleted. This cannot be undone.',
    expectedOther: 'All 4 stashes will be deleted. This cannot be undone.'
  },
  {
    key: 'sourceControl.views.stashes.droppedAll',
    extra: {},
    pluralCount: 2,
    expectedOne: 'Dropped 1 stash.',
    expectedOther: 'Dropped 2 stashes.'
  },
  {
    key: 'sourceControl.commitHover.filesAdded',
    extra: {},
    pluralCount: 2,
    expectedOne: '1 file added',
    expectedOther: '2 files added'
  },
  {
    key: 'sourceControl.commitHover.filesModified',
    extra: {},
    pluralCount: 3,
    expectedOne: '1 file changed',
    expectedOther: '3 files changed'
  },
  {
    key: 'sourceControl.commitHover.filesDeleted',
    extra: {},
    pluralCount: 2,
    expectedOne: '1 file deleted',
    expectedOther: '2 files deleted'
  },
  {
    key: 'sourceControl.commitHover.insertions',
    extra: {},
    pluralCount: 4,
    expectedOne: '1 addition',
    expectedOther: '4 additions'
  },
  {
    key: 'sourceControl.commitHover.deletions',
    extra: {},
    pluralCount: 6,
    expectedOne: '1 deletion',
    expectedOther: '6 deletions'
  },
  {
    key: 'fileExplorer.clipboard.skippedSymlinks',
    extra: {},
    pluralCount: 3,
    expectedOne: 'Skipped 1 symlink.',
    expectedOther: 'Skipped 3 symlinks.'
  },
  {
    key: 'fileExplorer.clipboard.undoPasteMany',
    extra: {},
    pluralCount: 2,
    expectedOne: 'Undo pasting 1 item? The pasted copy will be deleted.',
    expectedOther: 'Undo pasting 2 items? The pasted copies will be deleted.'
  }
] as const

const FORK_RUNTIME_DYNAMIC_CASES = [
  {
    key: `${SCM_CONFLICT_CARD_PREFIX}.${'completeMerge'}`,
    expected: 'Complete merge'
  },
  {
    key: `${SCM_DROPDOWN_ITEMS_PREFIX}.${'titleOperationInProgress'}`,
    expected: 'Operation in progress…'
  },
  {
    key: `${SCM_CHANGES_PREFIX}.${'mergeChanges'}`,
    expected: 'Merge Changes'
  },
  {
    key: 'editor.hunkStaging.filtered',
    expected: 'This file has a Git filter or textconv, so selected ranges cannot be staged.'
  }
] as const

const ORDINARY_FORK_FALLBACK_CASES = [
  {
    key: 'sourceControl.views.commits.incoming',
    fallback: 'Incoming',
    options: undefined,
    expected: 'Incoming'
  },
  {
    key: 'sourceControl.views.stashes.dropAllTitle',
    fallback: 'Drop all stashes?',
    options: undefined,
    expected: 'Drop all stashes?'
  },
  {
    key: 'sourceControl.changes.commitAmend',
    fallback: 'Commit (Amend)',
    options: undefined,
    expected: 'Commit (Amend)'
  },
  {
    key: 'editor.fileComparison.saveAll',
    fallback: 'Save All',
    options: undefined,
    expected: 'Save All'
  },
  {
    key: 'sourceControl.changes.syncChanges',
    fallback: 'Sync Changes {{behind}}↓ {{ahead}}↑',
    options: { behind: 2, ahead: 5 },
    expected: 'Sync Changes 2↓ 5↑'
  }
] as const

const PARTIAL_LOCALE_CASES = [
  {
    locale: 'de',
    titleOperationInProgress: 'Vorgang läuft…',
    completeMerge: 'Merge abschließen',
    fileExplorerRename: 'Datei oder Ordner umbenennen'
  },
  {
    locale: 'es',
    titleOperationInProgress: 'Operación en curso…',
    completeMerge: 'Completar fusión',
    fileExplorerRename: 'Cambiar el nombre de un archivo o una carpeta'
  },
  {
    locale: 'fr',
    titleOperationInProgress: 'Opération en cours…',
    completeMerge: 'Terminer la fusion',
    fileExplorerRename: 'Renommer un fichier ou un dossier'
  },
  {
    locale: 'ja',
    titleOperationInProgress: '操作が進行中です…',
    completeMerge: 'マージを完了',
    fileExplorerRename: 'ファイルまたはフォルダーの名前を変更'
  },
  {
    locale: 'ko',
    titleOperationInProgress: '작업 진행 중…',
    completeMerge: '병합 완료',
    fileExplorerRename: '파일 또는 폴더 이름 바꾸기'
  },
  {
    locale: 'pt',
    titleOperationInProgress: 'Operação em andamento…',
    completeMerge: 'Concluir mesclagem',
    fileExplorerRename: 'Renomear arquivo ou pasta'
  },
  {
    locale: 'ru',
    titleOperationInProgress: 'Выполняется операция…',
    completeMerge: 'Завершить слияние',
    fileExplorerRename: 'Переименовать файл или папку'
  },
  {
    locale: 'tr',
    titleOperationInProgress: 'İşlem devam ediyor…',
    completeMerge: 'Birleştirmeyi tamamla',
    fileExplorerRename: 'Dosyayı veya klasörü yeniden adlandır'
  },
  {
    locale: 'zh-Hant',
    titleOperationInProgress: '操作進行中…',
    completeMerge: '完成合併',
    fileExplorerRename: '重新命名檔案或資料夾'
  }
] as const

describe('English startup runtime-required catalog', () => {
  beforeEach(async () => {
    await setRendererUiLanguage('en')
  })

  afterAll(async () => {
    await setRendererUiLanguage('en')
  })

  it('renders fork SCM and file explorer plural keys from en-runtime-required.json without loading full en.json', () => {
    const orcaI18n = createForkI18n(false)

    for (const item of FORK_RUNTIME_PLURAL_CASES) {
      const singularOptions = { count: 1, ...item.extra }
      const pluralOptions = { count: item.pluralCount, ...item.extra }

      // Sentinel fallback proves plural resolution comes from en-runtime-required.json, not caller defaults.
      expect(orcaI18n.translate(item.key, '__missing__', singularOptions)).toBe(item.expectedOne)
      expect(orcaI18n.translate(item.key, '__missing__', pluralOptions)).toBe(item.expectedOther)
      expect(translate(item.key, '__missing__', singularOptions)).toBe(item.expectedOne)
      expect(translate(item.key, '__missing__', pluralOptions)).toBe(item.expectedOther)
    }
  })

  it('renders fork dynamic and non-literal-fallback keys from en-runtime-required.json without loading full en.json', () => {
    const orcaI18n = createForkI18n(false)

    for (const item of FORK_RUNTIME_DYNAMIC_CASES) {
      expect(orcaI18n.translate(item.key, '__missing__')).toBe(item.expected)
      expect(translate(item.key, '__missing__')).toBe(item.expected)
    }
  })

  it('falls back to caller source defaults for ordinary fork keys omitted from en-runtime-required.json', () => {
    const orcaI18n = createForkI18n(false)

    for (const item of ORDINARY_FORK_FALLBACK_CASES) {
      expect(orcaI18n.i18n.getResource('en', 'translation', item.key)).toBeUndefined()
      expect(rendererI18n.getResource('en', 'translation', item.key)).toBeUndefined()

      expect(orcaI18n.translate(item.key, item.fallback, item.options)).toBe(item.expected)
      expect(translate(item.key, item.fallback, item.options)).toBe(item.expected)
      expect(englishTranslate(item.key, item.fallback, item.options)).toBe(item.expected)
    }
  })
})

describe('partial fork localizations across 9 locales with English fallback', () => {
  afterEach(async () => {
    await setRendererUiLanguage('en')
  })

  it.each(PARTIAL_LOCALE_CASES)(
    'renders shipped fork translations and falls back to English for untranslated fork keys in $locale',
    async ({ locale, titleOperationInProgress, completeMerge, fileExplorerRename }) => {
      const orcaI18n = createForkI18n(true)
      await orcaI18n.i18n.changeLanguage(locale)

      expect(orcaI18n.i18n.language).toBe(locale)

      expect(
        orcaI18n.translate(
          'auto.components.right.sidebar.source.control.dropdown.items.titleOperationInProgress',
          'Operation in progress…'
        )
      ).toBe(titleOperationInProgress)
      expect(
        orcaI18n.translate(
          'auto.components.right.sidebar.source.control.conflict.status.cards.completeMerge',
          'Complete merge'
        )
      ).toBe(completeMerge)
      expect(
        orcaI18n.translate('keybindings.title.fileExplorerRename', 'Rename file or folder')
      ).toBe(fileExplorerRename)

      // Untranslated ordinary fork key falls back to caller English default, never bare key or empty string.
      expect(orcaI18n.translate('sourceControl.views.commits.incoming', 'Incoming')).toBe(
        'Incoming'
      )
      // Untranslated runtime-required fork key falls back to English from en-runtime-required.json.
      expect(orcaI18n.translate('sourceControl.changes.mergeChanges', '__missing__')).toBe(
        'Merge Changes'
      )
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
      ).toBe('1 commit to pull from origin')
      expect(
        orcaI18n.translate(
          'sourceControl.views.commits.incomingDescription',
          '{{count}} commits to pull from {{remote}}',
          {
            count: 3,
            remote: 'origin',
            defaultValue_one: '{{count}} commit to pull from {{remote}}'
          }
        )
      ).toBe('3 commits to pull from origin')
    }
  )

  it('uses zh-Hant fork project-group localizations and falls back to English rather than Simplified Chinese', async () => {
    const orcaI18n = createForkI18n(true)

    // Preload Simplified Chinese into the same instance to verify zh-Hant does not inherit zh.json.
    await orcaI18n.i18n.changeLanguage('zh')
    expect(orcaI18n.translate('sourceControl.changes.mergeChanges', '__missing__')).toBe('合并更改')

    await orcaI18n.i18n.changeLanguage('zh-Hant')

    expect(
      orcaI18n.translate(
        'auto.store.slices.repos.nestedImportGroupingFailed',
        'Some repositories could not be added to the selected group'
      )
    ).toBe('部分存放庫無法加入所選群組')
    expect(
      orcaI18n.translate(
        'auto.components.sidebar.AddRepoNestedImportStep.existingGroup',
        'Project group: {{name}}',
        { name: 'Core' }
      )
    ).toBe('專案群組：Core')
    expect(
      orcaI18n.translate(
        'auto.components.sidebar.AddRepoNestedImportStep.importIntoGroup',
        'Import into group'
      )
    ).toBe('匯入至群組')
    expect(
      orcaI18n.translate(
        'auto.components.sidebar.AddRepoServerStartStep.addProjectFromFolder',
        'Add Project from Folder'
      )
    ).toBe('從目錄新增專案')
    expect(
      orcaI18n.translate(
        'auto.components.sidebar.AddRepoServerStartStep.projectGroup',
        'Project Group'
      )
    ).toBe('專案群組')
    expect(
      orcaI18n.translate(
        'auto.components.sidebar.AddRepoServerStartStep.noProjectGroup',
        'No group'
      )
    ).toBe('不分組')
    expect(
      orcaI18n.translate(
        'auto.components.sidebar.AddRepoServerStartStep.loadingProjectGroups',
        'Loading groups…'
      )
    ).toBe('正在載入群組…')

    // Keys translated in zh.json but untranslated in zh-Hant.json must fall back to English.
    expect(orcaI18n.translate('sourceControl.views.commits.incoming', 'Incoming')).toBe('Incoming')
    expect(orcaI18n.translate('sourceControl.changes.mergeChanges', '__missing__')).toBe(
      'Merge Changes'
    )
    expect(orcaI18n.translate('editor.hunkStaging.filtered', '__missing__')).toBe(
      'This file has a Git filter or textconv, so selected ranges cannot be staged.'
    )
  })

  it('loads shipped catalogs and falls back untranslated fork keys to English via setRendererUiLanguage', async () => {
    await setRendererUiLanguage('de')
    expect(rendererI18n.language).toBe('de')
    expect(
      translate(
        'auto.components.right.sidebar.source.control.dropdown.items.titleOperationInProgress',
        'Operation in progress…'
      )
    ).toBe('Vorgang läuft…')
    expect(
      translate(
        'auto.components.right.sidebar.source.control.conflict.status.cards.completeMerge',
        'Complete merge'
      )
    ).toBe('Merge abschließen')
    expect(translate('keybindings.title.fileExplorerRename', 'Rename file or folder')).toBe(
      'Datei oder Ordner umbenennen'
    )
    expect(translate('sourceControl.views.commits.incoming', 'Incoming')).toBe('Incoming')
    expect(translate('sourceControl.changes.mergeChanges', '__missing__')).toBe('Merge Changes')
    expect(
      translate('sourceControl.views.commits.incomingDescription', '__missing__', {
        count: 1,
        remote: 'origin'
      })
    ).toBe('1 commit to pull from origin')
    expect(
      translate('sourceControl.views.commits.incomingDescription', '__missing__', {
        count: 3,
        remote: 'origin'
      })
    ).toBe('3 commits to pull from origin')

    await setRendererUiLanguage('zh')
    expect(translate('sourceControl.changes.mergeChanges', '__missing__')).toBe('合并更改')

    await setRendererUiLanguage('zh-Hant')
    expect(rendererI18n.language).toBe('zh-Hant')
    expect(
      translate(
        'auto.components.right.sidebar.source.control.dropdown.items.titleOperationInProgress',
        'Operation in progress…'
      )
    ).toBe('操作進行中…')
    expect(
      translate(
        'auto.components.sidebar.AddRepoNestedImportStep.existingGroup',
        'Project group: {{name}}',
        { name: 'Core' }
      )
    ).toBe('專案群組：Core')
    expect(
      translate(
        'auto.components.sidebar.AddRepoServerStartStep.addProjectFromFolder',
        'Add Project from Folder'
      )
    ).toBe('從目錄新增專案')
    expect(translate('sourceControl.views.commits.incoming', 'Incoming')).toBe('Incoming')
    expect(translate('sourceControl.changes.mergeChanges', '__missing__')).toBe('Merge Changes')
    expect(translate('editor.hunkStaging.filtered', '__missing__')).toBe(
      'This file has a Git filter or textconv, so selected ranges cannot be staged.'
    )
  })
})
