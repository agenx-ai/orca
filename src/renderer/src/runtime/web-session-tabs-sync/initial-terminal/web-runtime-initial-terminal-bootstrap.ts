import {
  onRuntimeEnvironmentRevisionsChanged,
  onRuntimeEnvironmentsRetired
} from '../../rpc/environment-revisions/runtime-environment-revision'

/** Share bootstrap latches across subscription closures to prevent duplicate creates on workspace switches (STA-6173). Key by environment AND worktree: repoId::path collides across hosts, and teardown must not release sibling claims (STA-4343). creating blocks all closures; success without a mirrored row enters awaiting-mirror. The next accepted frame releases only awaiting-mirror so missing publication cannot suppress retries until teardown. */
type InitialTerminalBootstrapPhase = 'creating' | 'awaiting-mirror'

const phaseByWorktreeByEnvironment = new Map<string, Map<string, InitialTerminalBootstrapPhase>>()

// A temporarily absent tab subscription does not retire its pairing or its first launch.
type InitialCwd = { cwd: string; creating: boolean }
const initialCwds = new Map<string, Map<string, InitialCwd>>()

export type WebRuntimeInitialTerminalCwdClaim = {
  readonly cwd: string | undefined
}

const claimedInitialCwds = new WeakMap<WebRuntimeInitialTerminalCwdClaim, InitialCwd>()

function forgetInitialCwds(environmentIds: readonly string[]): void {
  for (const environmentId of environmentIds) {
    initialCwds.delete(environmentId)
  }
}

onRuntimeEnvironmentsRetired(forgetInitialCwds)
onRuntimeEnvironmentRevisionsChanged(forgetInitialCwds)

export function setWebRuntimeInitialTerminalCwd(
  environmentId: string | null,
  worktreeId: string,
  cwd: string | undefined
): void {
  if (!environmentId || !cwd) {
    return
  }
  const entries = initialCwds.get(environmentId) ?? new Map<string, InitialCwd>()
  const pending = entries.get(worktreeId)
  if (pending) {
    pending.cwd = cwd
  } else {
    entries.set(worktreeId, { cwd, creating: false })
  }
  initialCwds.set(environmentId, entries)
}

export function clearWebRuntimeInitialTerminalCwd(environmentId: string, worktreeId: string): void {
  const entries = initialCwds.get(environmentId)
  entries?.delete(worktreeId)
  if (entries?.size === 0) {
    initialCwds.delete(environmentId)
  }
}

export function claimWebRuntimeInitialTerminalCwd(
  environmentId: string,
  worktreeId: string
): WebRuntimeInitialTerminalCwdClaim | null {
  const pending = initialCwds.get(environmentId)?.get(worktreeId)
  if (!pending) {
    return { cwd: undefined }
  }
  // Both automatic entry points may run before either can see the new terminal.
  if (pending.creating) {
    return null
  }
  pending.creating = true
  const claim: WebRuntimeInitialTerminalCwdClaim = { cwd: pending.cwd }
  claimedInitialCwds.set(claim, pending)
  return claim
}

export function finishWebRuntimeInitialTerminalCwd(
  environmentId: string,
  worktreeId: string,
  claim: WebRuntimeInitialTerminalCwdClaim,
  created: boolean
): void {
  const pending = claimedInitialCwds.get(claim)
  if (!pending) {
    return
  }
  claimedInitialCwds.delete(claim)
  if (created && initialCwds.get(environmentId)?.get(worktreeId) === pending) {
    clearWebRuntimeInitialTerminalCwd(environmentId, worktreeId)
  }
  pending.creating = false
}

export function isWebRuntimeInitialTerminalBootstrapInFlight(
  environmentId: string,
  worktreeId: string
): boolean {
  return phaseByWorktreeByEnvironment.get(environmentId)?.has(worktreeId) ?? false
}

export function beginWebRuntimeInitialTerminalBootstrap(
  environmentId: string,
  worktreeId: string
): boolean {
  const phases = phaseByWorktreeByEnvironment.get(environmentId)
  if (phases?.has(worktreeId)) {
    return false
  }
  if (phases) {
    phases.set(worktreeId, 'creating')
  } else {
    phaseByWorktreeByEnvironment.set(environmentId, new Map([[worktreeId, 'creating']]))
  }
  return true
}

/** The create resolved but no mirrored row exists yet; hold until the mirror answers. */
export function markWebRuntimeInitialTerminalBootstrapAwaitingMirror(
  environmentId: string,
  worktreeId: string
): void {
  const phases = phaseByWorktreeByEnvironment.get(environmentId)
  if (phases?.has(worktreeId)) {
    phases.set(worktreeId, 'awaiting-mirror')
  }
}

export function endWebRuntimeInitialTerminalBootstrap(
  environmentId: string,
  worktreeId: string
): void {
  const phases = phaseByWorktreeByEnvironment.get(environmentId)
  if (!phases) {
    return
  }
  phases.delete(worktreeId)
  if (phases.size === 0) {
    phaseByWorktreeByEnvironment.delete(environmentId)
  }
}

/** Release only awaiting-mirror; releasing an in-flight create on a frame lets reinstalled closures create duplicates. */
export function releaseWebRuntimeInitialTerminalBootstrapOnMirrorFrame(
  environmentId: string,
  worktreeId: string
): void {
  if (phaseByWorktreeByEnvironment.get(environmentId)?.get(worktreeId) === 'awaiting-mirror') {
    endWebRuntimeInitialTerminalBootstrap(environmentId, worktreeId)
  }
}

export function clearWebRuntimeInitialTerminalBootstrapsForEnvironment(
  environmentId: string
): void {
  phaseByWorktreeByEnvironment.delete(environmentId)
}

export function clearAllWebRuntimeInitialTerminalBootstraps(): void {
  phaseByWorktreeByEnvironment.clear()
  initialCwds.clear()
}

export function resetWebRuntimeInitialTerminalBootstrapForTests(): void {
  clearAllWebRuntimeInitialTerminalBootstraps()
}
