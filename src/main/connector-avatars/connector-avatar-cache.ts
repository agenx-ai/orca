import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isConnectorAvatarUrl } from '../../shared/connector-message-asker'
import {
  fetchRemoteRepoIcon,
  type RepoIconFetch
} from '../runtime/sidebar-inputs/repo-icons/repo-icon-remote-fetch'

export type ConnectorAvatarImage = { data: Buffer; mimeType: string }

// The image types an avatar may be, told by their bytes rather than the server's header.
function imageMimeType(data: Buffer): string | null {
  if (data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
    return 'image/png'
  }
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
    return 'image/jpeg'
  }
  if (data.subarray(0, 4).toString('latin1') === 'GIF8') {
    return 'image/gif'
  }
  if (
    data.subarray(0, 4).toString('latin1') === 'RIFF' &&
    data.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp'
  }
  return null
}

const FRESH_MS = 7 * 24 * 60 * 60_000
const FETCH_TIMEOUT_MS = 10_000
const MEMORY_LIMIT = 128
// A shown avatar is refetched weekly; one untouched this long is a URL no message uses now.
const UNUSED_MS = 30 * 24 * 60 * 60_000

type CachedAvatar = { image: ConnectorAvatarImage; writtenAt: number }

/** Avatars fetched once per week per URL and kept on disk, so a chat never loads one remotely. */
export class ConnectorAvatarCache {
  private readonly memory = new Map<string, CachedAvatar>()
  private diskEntries: Promise<Set<string>> | undefined
  private readonly inFlight = new Map<string, Promise<ConnectorAvatarImage | null>>()

  constructor(
    private readonly deps: {
      directory: () => string
      fetch: RepoIconFetch
      now: () => number
      keepInMemory?: boolean
      diskEntryLimit?: number
      allowsUrl?: (url: URL) => boolean
      canFetch?: () => boolean
      onFetchSettled?: (error: unknown) => void
    }
  ) {}

  /** `url` must already be an allowed avatar URL. A failed refresh serves the stale copy. */
  read(url: string, identity = url): Promise<ConnectorAvatarImage | null> {
    let pending = this.inFlight.get(identity)
    if (!pending) {
      pending = this.load(url, identity).finally(() => this.inFlight.delete(identity))
      this.inFlight.set(identity, pending)
    }
    return pending
  }

  private async load(url: string, identity: string): Promise<ConnectorAvatarImage | null> {
    const key = createHash('sha256').update(identity).digest('hex')
    if (this.deps.diskEntryLimit !== undefined) {
      await this.getDiskEntries(this.deps.directory(), this.deps.diskEntryLimit)
    }
    const cached = this.memory.get(key) ?? (await this.readCached(key))
    if (cached && this.deps.now() - cached.writtenAt < FRESH_MS) {
      this.remember(key, cached)
      return cached.image
    }
    if (this.deps.canFetch?.() === false) {
      return null
    }
    const fetched = await this.fetchImage(url)
    if (!fetched) {
      return cached?.image ?? null
    }
    this.remember(key, { image: fetched, writtenAt: this.deps.now() })
    await this.write(key, fetched).catch(() => undefined)
    return fetched
  }

  private remember(key: string, entry: CachedAvatar): void {
    if (!this.deps.keepInMemory) {
      return
    }
    this.memory.delete(key)
    this.memory.set(key, entry)
    if (this.memory.size > MEMORY_LIMIT) {
      this.memory.delete(this.memory.keys().next().value!)
    }
  }

  private async readCached(key: string): Promise<CachedAvatar | null> {
    const path = join(this.deps.directory(), key)
    try {
      const [data, info] = await Promise.all([readFile(path), stat(path)])
      const mimeType = imageMimeType(data)
      return mimeType ? { image: { data, mimeType }, writtenAt: info.mtimeMs } : null
    } catch {
      return null
    }
  }

  private async fetchImage(url: string): Promise<ConnectorAvatarImage | null> {
    // A redirect is followed only to another host an avatar may come from.
    let error: unknown
    const fetched = await fetchRemoteRepoIcon(
      url,
      this.deps.fetch,
      FETCH_TIMEOUT_MS,
      this.deps.allowsUrl ?? ((hop) => isConnectorAvatarUrl(hop.href)),
      (failure) => {
        error = failure
      }
    )
    this.deps.onFetchSettled?.(error)
    const data = fetched ? Buffer.from(fetched.bytes) : null
    const mimeType = data ? imageMimeType(data) : null
    return data && mimeType ? { data, mimeType } : null
  }

  private async write(key: string, image: ConnectorAvatarImage): Promise<void> {
    const directory = this.deps.directory()
    await mkdir(directory, { recursive: true })
    const path = join(directory, key)
    const temporary = `${path}.${process.pid}.tmp`
    await writeFile(temporary, image.data)
    await rename(temporary, path)
    await (this.deps.diskEntryLimit === undefined
      ? this.pruneUnused(directory)
      : this.enforceDiskLimit(directory, key, this.deps.diskEntryLimit))
  }

  private async enforceDiskLimit(directory: string, key: string, limit: number): Promise<void> {
    // Index the directory once; subsequent writes only replace or remove known entries.
    const entries = await this.getDiskEntries(directory, limit)
    entries.delete(key)
    entries.add(key)
    const evictions: Promise<void>[] = []
    for (const candidate of entries) {
      if (entries.size <= limit) {
        break
      }
      entries.delete(candidate)
      evictions.push(rm(join(directory, candidate), { force: true }))
    }
    await Promise.all(evictions)
  }

  private getDiskEntries(directory: string, limit: number): Promise<Set<string>> {
    return (this.diskEntries ??= this.indexDiskEntries(directory, limit))
  }

  private async indexDiskEntries(directory: string, limit: number): Promise<Set<string>> {
    const entries: { name: string; writtenAt: number }[] = []
    const oldest = this.deps.now() - UNUSED_MS
    const names = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return []
      }
      throw error
    })
    for (const name of names) {
      if (!/^[a-f0-9]{64}$/.test(name)) {
        continue
      }
      const path = join(directory, name)
      const info = await stat(path).catch(() => null)
      if (info?.isFile()) {
        if (info.mtimeMs < oldest) {
          await rm(path, { force: true })
        } else {
          entries.push({ name, writtenAt: info.mtimeMs })
        }
      }
    }
    entries.sort((a, b) => a.writtenAt - b.writtenAt)
    const excess = Math.max(0, entries.length - limit)
    for (const { name } of entries.slice(0, excess)) {
      await rm(join(directory, name), { force: true })
    }
    return new Set(entries.slice(excess).map(({ name }) => name))
  }

  private async pruneUnused(directory: string): Promise<void> {
    const oldest = this.deps.now() - UNUSED_MS
    for (const name of await readdir(directory)) {
      const path = join(directory, name)
      const info = await stat(path).catch(() => null)
      if (info && info.mtimeMs < oldest) {
        await rm(path, { force: true })
      }
    }
  }
}
