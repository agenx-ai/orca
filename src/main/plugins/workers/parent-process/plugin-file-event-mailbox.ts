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
