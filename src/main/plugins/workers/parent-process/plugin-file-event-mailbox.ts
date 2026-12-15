import type { PluginEventName } from '../../../../shared/plugins/manifest/plugin-manifest'
import type { PluginWorkspaceFilesChanged } from '../../../../shared/plugins/events/plugin-events'

export type PluginFileWatchDelivery = {
  watchId: string
  prefix: string
  isCurrent: () => boolean
}

type Notification = {
  payload: PluginWorkspaceFilesChanged
  delivery: PluginFileWatchDelivery
}

/** Only one file event can await an ACK; queued paths for a slow worker become one refresh. */
export class PluginFileEventMailbox {
  private readonly pending = new Map<string, Notification>()
  private inFlight: number | undefined

  offer(payload: PluginWorkspaceFilesChanged, delivery: PluginFileWatchDelivery): void {
    if (!delivery.isCurrent()) {
      return
    }
    const previous = this.pending.get(payload.workspaceId)
    const queued = previous?.delivery.watchId === delivery.watchId ? previous.payload : undefined
    if (queued && isPathEvent(payload)) {
      if (!isPathEvent(queued)) {
        return
      }
      payload = {
        workspaceId: payload.workspaceId,
        relativePath: delivery.prefix,
        kind: 'overflow'
      }
    }
    this.pending.set(payload.workspaceId, { payload, delivery })
  }

  acknowledge(id: number): void {
    if (this.inFlight === id) {
      this.inFlight = undefined
    }
  }

  drain(send: (payload: PluginWorkspaceFilesChanged) => number, hasCapacity: boolean): void {
    if (this.inFlight !== undefined || !hasCapacity) {
      return
    }
    for (const [workspaceId, { delivery, payload }] of this.pending) {
      this.pending.delete(workspaceId)
      if (delivery.isCurrent()) {
        this.inFlight = send(payload)
        return
      }
    }
  }

  clear(): void {
    this.pending.clear()
    this.inFlight = undefined
  }
}

function isPathEvent({ kind }: PluginWorkspaceFilesChanged): boolean {
  return kind === 'update' || kind === 'create' || kind === 'delete'
}

export class PluginWorkerEventDelivery {
  private readonly pending = new Map<number, ReturnType<typeof setTimeout>>()
  private readonly fileEvents = new PluginFileEventMailbox()

  constructor(
    private readonly options: {
      limit: number
      timeoutMs: number
      nextId(): number
      send(id: number, event: PluginEventName, payload: unknown): void
      onBlocked(event?: PluginEventName): void
      isRunning(): boolean
    }
  ) {}

  get size(): number {
    return this.pending.size
  }

  deliver(event: PluginEventName, payload: unknown): void {
    if (!this.options.isRunning()) {
      return
    }
    if (this.size >= this.options.limit) {
      this.options.onBlocked()
      return
    }
    this.send(event, payload)
  }

  deliverFile(payload: PluginWorkspaceFilesChanged, delivery: PluginFileWatchDelivery): void {
    if (this.options.isRunning()) {
      this.fileEvents.offer(payload, delivery)
      this.drainFiles()
    }
  }

  acknowledge(id: number): boolean {
    const timer = this.pending.get(id)
    if (!timer) {
      return false
    }
    clearTimeout(timer)
    this.pending.delete(id)
    this.fileEvents.acknowledge(id)
    this.drainFiles()
    return true
  }

  clear(): void {
    for (const timer of this.pending.values()) {
      clearTimeout(timer)
    }
    this.pending.clear()
    this.fileEvents.clear()
  }

  private drainFiles(): void {
    if (this.options.isRunning()) {
      this.fileEvents.drain(
        (payload) => this.send('workspace.files.changed', payload),
        this.size < this.options.limit
      )
    }
  }

  private send(event: PluginEventName, payload: unknown): number {
    const id = this.options.nextId()
    this.pending.set(
      id,
      setTimeout(() => {
        this.pending.delete(id)
        this.options.onBlocked(event)
      }, this.options.timeoutMs)
    )
    this.options.send(id, event, payload)
    return id
  }
}
