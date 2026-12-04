import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { RuntimeWorkspaceFileRoute } from '@/lib/files/access/runtime-workspace-file-route'
import type { FileContent } from './editor-panel-content-types'
import {
  migrateRestoredEditorFileOwner,
  restoredOwnerMigrationErrorMessage
} from '../file-ownership/migrate-restored-editor-file-owner'

type CreateRestoredFileReownerParams = {
  fileId: string
  generation: number
  fileReadGenerationRef: MutableRefObject<Record<string, number>>
  fileReadGenerationCounterRef: MutableRefObject<number>
  setFileContents: Dispatch<SetStateAction<Record<string, FileContent>>>
}

export function createRestoredFileReowner({
  fileId,
  generation,
  fileReadGenerationRef,
  fileReadGenerationCounterRef,
  setFileContents
}: CreateRestoredFileReownerParams): (
  route: RuntimeWorkspaceFileRoute,
  runtimeEnvironmentId: string | null
) => Promise<void> {
  return async (route, runtimeEnvironmentId) => {
    const migration = await migrateRestoredEditorFileOwner(fileId, route, runtimeEnvironmentId)
    if (!migration.ok) {
      throw new Error(restoredOwnerMigrationErrorMessage(migration.reason))
    }
    if (fileReadGenerationRef.current[fileId] !== generation) {
      return
    }
    fileReadGenerationRef.current[fileId] = ++fileReadGenerationCounterRef.current
    setFileContents((prev) => {
      const next = { ...prev }
      delete next[fileId]
      return next
    })
  }
}
