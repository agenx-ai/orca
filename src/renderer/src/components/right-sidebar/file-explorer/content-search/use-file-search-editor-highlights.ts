import { useEffect } from 'react'
import type { editor } from 'monaco-editor'
import { useAppStore } from '@/store/index'
import type { SearchResult } from '../../../../../../shared/file-search/code-search-types'
import type { FileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import { editorTabModelUri } from '@/components/editor/save/queue/editor-save-disk-precondition'
import { findTextSearchMatches, type TextSearchOptions } from './search-replace-text'
import { resolveSearchOwnedTab, searchResultBufferKeys } from './search-replace-target'

const REDECORATE_DELAY_MS = 150

type Registry = NonNullable<ReturnType<typeof editorModelRegistry.get>>

// Mirrors VS Code's FileMatch find-match decoration, including the overview ruler and minimap marks.
function matchDecoration(registry: Registry): editor.IModelDecorationOptions {
  return {
    stickiness: registry.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
    zIndex: 13,
    className: 'findMatch',
    overviewRuler: {
      color: { id: 'editorOverviewRuler.findMatchForeground' },
      position: registry.editor.OverviewRulerLane.Center
    },
    minimap: {
      color: { id: 'minimap.findMatchHighlight' },
      position: registry.editor.MinimapPosition.Inline
    }
  }
}

type Decorated = { ids: string[]; listener: { dispose(): void }; timer: number | null }

/** Highlights every match in open editors of result files while the search view shows them (VS Code's updateHighlights). */
export function useFileSearchEditorHighlights({
  enabled,
  results,
  owner,
  options
}: {
  enabled: boolean
  results: SearchResult | null
  owner: FileSearchResultOwner | null
  options: TextSearchOptions
}): void {
  const { query, caseSensitive, wholeWord, useRegex } = options
  useEffect(() => {
    if (!enabled || !results || !owner || !query.trim()) {
      return
    }
    const searchOptions = { query, caseSensitive, wholeWord, useRegex }
    const decorated = new Map<editor.ITextModel, Decorated>()

    const decorate = (registry: Registry, model: editor.ITextModel, entry: Decorated): void => {
      const decoration = matchDecoration(registry)
      entry.ids = model.deltaDecorations(
        entry.ids,
        findTextSearchMatches(model.getValue(), searchOptions).map((match) => ({
          range: {
            startLineNumber: match.line,
            startColumn: match.column,
            endLineNumber: match.line,
            endColumn: match.column + match.length
          },
          options: decoration
        }))
      )
    }

    const release = (model: editor.ITextModel, entry: Decorated): void => {
      entry.listener.dispose()
      if (entry.timer !== null) {
        window.clearTimeout(entry.timer)
      }
      if (!model.isDisposed()) {
        model.deltaDecorations(entry.ids, [])
      }
      decorated.delete(model)
    }

    const sync = (): void => {
      const registry = editorModelRegistry.get()
      if (!registry) {
        return
      }
      const state = useAppStore.getState()
      const ownedTabs: { tab: (typeof state.openFiles)[number]; bufferKey: string }[] = []
      for (const tab of state.openFiles) {
        const owned = resolveSearchOwnedTab(state, owner, tab)
        if (owned) {
          ownedTabs.push({ tab, bufferKey: owned.bufferKey })
        }
      }
      const resultBufferKeys =
        ownedTabs.length > 0 ? searchResultBufferKeys(state, owner, results.files) : null
      const wanted = new Set<editor.ITextModel>()
      if (resultBufferKeys) {
        for (const { tab, bufferKey } of ownedTabs) {
          if (!resultBufferKeys.has(bufferKey)) {
            continue
          }
          const model = registry.editor.getModel(
            registry.Uri.parse(editorTabModelUri(state, tab, registry.Uri))
          )
          if (model && !model.isDisposed()) {
            wanted.add(model)
          }
        }
      }
      for (const [model, entry] of decorated) {
        if (!wanted.has(model)) {
          release(model, entry)
        }
      }
      for (const model of wanted) {
        if (decorated.has(model)) {
          continue
        }
        const entry: Decorated = { ids: [], listener: { dispose: () => {} }, timer: null }
        entry.listener = model.onDidChangeContent(() => {
          if (entry.timer !== null) {
            window.clearTimeout(entry.timer)
          }
          entry.timer = window.setTimeout(() => {
            entry.timer = null
            decorate(registry, model, entry)
          }, REDECORATE_DELAY_MS)
        })
        decorated.set(model, entry)
        decorate(registry, model, entry)
      }
    }

    // Monaco loads with the first editor, so the model listener attaches once the registry exists.
    let createdModel: { dispose(): void } | undefined
    const attach = (): void => {
      if (createdModel == null) {
        createdModel = editorModelRegistry.get()?.editor.onDidCreateModel(() => sync())
      }
      sync()
    }
    attach()
    const unsubscribeStore = useAppStore.subscribe((state, previous) => {
      if (state.openFiles !== previous.openFiles) {
        sync()
      }
    })
    const unsubscribeRegistry = editorModelRegistry.subscribe(attach)
    return () => {
      unsubscribeStore()
      unsubscribeRegistry()
      createdModel?.dispose()
      for (const [model, entry] of decorated) {
        release(model, entry)
      }
    }
  }, [enabled, results, owner, query, caseSensitive, wholeWord, useRegex])
}
