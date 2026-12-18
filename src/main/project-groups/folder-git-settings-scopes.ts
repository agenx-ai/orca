import { randomUUID } from 'node:crypto'
import { mapWithConcurrency } from '../../shared/concurrency/map-with-concurrency'
import {
  FOLDER_ROOT_REPO_PATH,
  type FolderNestedRepo
} from '../../shared/folder-workspaces/folder-nested-git'
import {
  DEFAULT_FOLDER_GIT_SCAN_SETTINGS,
  folderGitSettingsFingerprint,
  readFolderGitSettingsDeclaration,
  resolveFolderGitIgnoredRepositories,
  type FolderGitScanSettings,
  type FolderGitSettingsDeclaration
} from './folder-git-settings'
import { nestedRepoPathKey } from './nested-repo-scan-rules'

type FolderGitSettingsScope = {
  settings: FolderGitScanSettings
  depthOrigin: number
  declaredScanRepositories: readonly string[]
  scanRepositoriesOrigin: number
  ignoredRepositoriesOrigin: number
  ignoredFolders: ReadonlySet<string>
  ignoredRepositories: () => Promise<ReadonlySet<string>>
}

type SettingsDependency = {
  segments: readonly string[]
  declaration: FolderGitSettingsDeclaration
  signature: string
}

type SettingsSnapshot = {
  fingerprint: string
  dependencies: Map<string, SettingsDependency>
}

function settingsDependency(
  segments: readonly string[],
  declaration: FolderGitSettingsDeclaration
): SettingsDependency {
  const { values, invalid } = declaration
  return { segments, declaration, signature: folderGitSettingsFingerprint({ ...values, invalid }) }
}

function updateDependency(
  snapshot: SettingsSnapshot,
  key: string,
  next: SettingsDependency
): boolean {
  const previous = snapshot.dependencies.get(key)
  const changed = previous?.signature !== next.signature
  if (changed || previous?.declaration.stamp !== next.declaration.stamp) {
    snapshot.dependencies.set(key, next)
  }
  return previous !== undefined && changed
}

// Different scan options share one identity. New dependencies don't invalidate the scans that
// didn't consult them; only edits to known declarations do. An evicted identity cannot validate an old scan.
const MAX_SNAPSHOTS = 32
const scanSnapshots = new Map<string, SettingsSnapshot>()

export async function readFolderGitSettingsIdentity(folderPath: string, signal?: AbortSignal) {
  const snapshot = scanSnapshots.get(folderPath)
  if (!snapshot) {
    const declaration = await readFolderGitSettingsDeclaration(folderPath, [], signal)
    return {
      fingerprint: `unscanned:${settingsDependency([], declaration).signature}`,
      error: declaration.invalid
    }
  }
  const checked = await mapWithConcurrency(
    [...snapshot.dependencies],
    16,
    async ([key, before]) => {
      const declaration = await readFolderGitSettingsDeclaration(
        folderPath,
        before.segments,
        signal,
        before.declaration
      )
      const after =
        declaration === before.declaration
          ? before
          : settingsDependency(before.segments, declaration)
      return { key, before, after }
    }
  )
  let changed = false
  for (const { key, before, after } of checked) {
    if (before !== after && snapshot.dependencies.get(key) === before) {
      changed = updateDependency(snapshot, key, after) || changed
    }
  }
  if (changed) {
    snapshot.fingerprint = randomUUID()
  }
  return {
    fingerprint: snapshot.fingerprint,
    error: [...snapshot.dependencies.values()].some(({ declaration }) => declaration.invalid)
  }
}

export class FolderGitSettingsScopes {
  private readonly scopes = new Map<string, Promise<FolderGitSettingsScope>>()
  private readonly dependencies = new Map<string, SettingsDependency>()

  constructor(
    private readonly folderPath: string,
    private readonly signal?: AbortSignal
  ) {}

  get(segments: readonly string[]): Promise<FolderGitSettingsScope> {
    const key = segments.join('/')
    let scope = this.scopes.get(key)
    if (!scope) {
      scope = this.read(segments, key)
      this.scopes.set(key, scope)
    }
    return scope
  }

  private async read(segments: readonly string[], key: string): Promise<FolderGitSettingsScope> {
    const parent = segments.length ? await this.get(segments.slice(0, -1)) : undefined
    const declaration = await readFolderGitSettingsDeclaration(
      this.folderPath,
      segments,
      this.signal
    )
    this.dependencies.set(key, settingsDependency(segments, declaration))
    const { values, invalid } = declaration
    const settings = {
      ...(parent?.settings ?? DEFAULT_FOLDER_GIT_SCAN_SETTINGS),
      ...values,
      invalid
    }
    const declaresIgnoredRepositories = values.ignoredRelativeRepositories !== undefined
    let resolvedIgnored: Promise<ReadonlySet<string>> | undefined
    return {
      settings,
      depthOrigin: values.maxDepth === undefined ? (parent?.depthOrigin ?? 0) : segments.length,
      declaredScanRepositories: values.scanRepositories ?? [],
      scanRepositoriesOrigin:
        values.scanRepositories === undefined
          ? (parent?.scanRepositoriesOrigin ?? 0)
          : segments.length,
      ignoredRepositoriesOrigin: declaresIgnoredRepositories
        ? segments.length
        : (parent?.ignoredRepositoriesOrigin ?? 0),
      ignoredFolders:
        values.ignoredFolders === undefined && parent
          ? parent.ignoredFolders
          : new Set(settings.ignoredFolders),
      ignoredRepositories:
        !declaresIgnoredRepositories && parent
          ? parent.ignoredRepositories
          : () =>
              (resolvedIgnored ??= resolveFolderGitIgnoredRepositories(
                this.folderPath,
                segments,
                settings.ignoredAbsoluteRepositories,
                this.signal
              ).then((relative) => new Set([...settings.ignoredRelativeRepositories, ...relative])))
    }
  }

  async includesRepo(segments: readonly string[]): Promise<boolean> {
    const scope = await this.get(segments)
    return (
      scope.settings.scanEnabled &&
      !(await scope.ignoredRepositories()).has(
        nestedRepoPathKey(segments.join('/') || FOLDER_ROOT_REPO_PATH)
      )
    )
  }

  async refreshSettings(
    segments: readonly string[]
  ): Promise<NonNullable<FolderNestedRepo['refreshSettings']>> {
    const { autorefresh, autofetch, autofetchPeriod } = (await this.get(segments)).settings
    return { autorefresh, autofetch, autofetchPeriod }
  }

  finishScan() {
    const snapshot = scanSnapshots.get(this.folderPath) ?? {
      fingerprint: randomUUID(),
      dependencies: new Map<string, SettingsDependency>()
    }
    let changed = false
    let error = false
    for (const [key, dependency] of this.dependencies) {
      changed = updateDependency(snapshot, key, dependency) || changed
      error ||= dependency.declaration.invalid
    }
    if (changed) {
      snapshot.fingerprint = randomUUID()
    }
    scanSnapshots.delete(this.folderPath)
    scanSnapshots.set(this.folderPath, snapshot)
    if (scanSnapshots.size > MAX_SNAPSHOTS) {
      const oldest = scanSnapshots.keys().next().value
      if (oldest !== undefined) {
        scanSnapshots.delete(oldest)
      }
    }
    return { fingerprint: snapshot.fingerprint, error }
  }
}
