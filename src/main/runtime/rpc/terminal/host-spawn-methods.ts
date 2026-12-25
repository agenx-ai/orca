const HOST_SPAWN_METHODS: ReadonlySet<string> = new Set([
  'terminal.create',
  'terminal.createAgentSession',
  'terminal.ensureAgentSession',
  'terminal.split',
  'agentSession.create',
  'agentSession.ensure',
  'agentSession.restartResume',
  'agentSession.restartContinue'
])

/** Renderer RPCs that start a terminal on the host. */
export function isHostSpawnMethod(method: string): boolean {
  return HOST_SPAWN_METHODS.has(method)
}
