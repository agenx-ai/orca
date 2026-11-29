/** While Orca updates a managed host from here, this desktop's panes must not start terminals there: a reopened pane blocks the update again. */
import type { RuntimeRpcFailure } from '../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { isHostSpawnMethod } from '../../persistence/moving-wsl-projects/cutover-recovery/wsl-move-undo-spawn-fence'

// Why a cap: a release lost to a crash must not leave the host unusable from here.
const FENCE_MAX_MS = 15 * 60_000
// Leave the caller's own deadline room to read the refusal.
const CALLER_DEADLINE_MARGIN_MS = 2_000
const DEFAULT_CALLER_TIMEOUT_MS = 15_000

type Fence = { tokens: Set<symbol>; released: Promise<void>; release: () => void }

const fences = new Map<string, Fence>()

function isFencedMethod(method: string): boolean {
  return isHostSpawnMethod(method) || method === 'terminal.recoverPane'
}

/** Holds this desktop's terminal starts on the host until the returned release runs, or the cap passes. */
export function fenceHostSpawnsForManagedUpdate(environmentId: string): () => void {
  let fence = fences.get(environmentId)
  if (!fence) {
    let release = (): void => {}
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    fence = { tokens: new Set(), released, release }
    fences.set(environmentId, fence)
  }
  const current = fence
  const token = Symbol(environmentId)
  current.tokens.add(token)
  const release = (): void => {
    clearTimeout(timer)
    current.tokens.delete(token)
    if (current.tokens.size === 0 && fences.get(environmentId) === current) {
      fences.delete(environmentId)
      current.release()
    }
  }
  const timer = setTimeout(release, FENCE_MAX_MS)
  timer.unref?.()
  return release
}

/** Waits out an update for a start call, within the caller's deadline; false when the update outlasted it. */
export async function waitForManagedUpdateSpawnFence(
  environmentId: string,
  method: string,
  callerTimeoutMs: number | undefined
): Promise<boolean> {
  const fence = fences.get(environmentId)
  if (!fence || !isFencedMethod(method)) {
    return true
  }
  const budget = Math.max(
    0,
    (callerTimeoutMs ?? DEFAULT_CALLER_TIMEOUT_MS) - CALLER_DEADLINE_MARGIN_MS
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), budget)
  })
  try {
    return await Promise.race([fence.released.then(() => true as const), expired])
  } finally {
    clearTimeout(timer)
  }
}

export function managedUpdateSpawnFencedResponse(
  environment: { runtimeId?: string | null },
  method: string
): RuntimeRpcFailure {
  return {
    id: method,
    ok: false,
    error: {
      code: 'managed_server_update_in_progress',
      message: 'Orca is updating its server on this host. Open the terminal again once it finishes.'
    },
    _meta: { runtimeId: environment.runtimeId ?? null }
  }
}

export function resetManagedUpdateSpawnFencesForTests(): void {
  for (const fence of fences.values()) {
    fence.release()
  }
  fences.clear()
}
