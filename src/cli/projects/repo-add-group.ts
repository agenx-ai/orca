import type { ProjectGroup } from '../../shared/project/groups/project-group-types'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError, RuntimeRpcFailureError } from '../runtime/connection/types'
import {
  getRepoRoutingConnectionId,
  parseExecutionHostId
} from '../../shared/execution-host/execution-host'

type RepoRow = Record<string, unknown>

function repoHost(row: RepoRow): Parameters<typeof getRepoRoutingConnectionId>[0] {
  const { connectionId, executionHostId } = row
  const host = typeof executionHostId === 'string' ? parseExecutionHostId(executionHostId) : null
  return {
    connectionId: typeof connectionId === 'string' ? connectionId : null,
    ...(host ? { executionHostId: host.id } : {})
  }
}

export type RepoAddGroupPlacement = { id: string; name: string; created: boolean }

type GroupCandidate = {
  id: string
  name: string
  parentGroupId: string | null
  parentGroupName: string | null
  connectionId: string | null
}

const RERUN_WITH_GROUP_ID =
  'Rerun this command with --group <group id>; adding a project that is already in Orca only moves it.'
const NOT_MOVED = 'Project was added to Orca but not moved into a group'

class GroupStepError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly candidates?: GroupCandidate[]
  ) {
    super(message)
  }
}

function groupCandidate(group: ProjectGroup, groups: readonly ProjectGroup[]): GroupCandidate {
  const parent = group.parentGroupId
    ? groups.find((entry) => entry.id === group.parentGroupId)
    : undefined
  return {
    id: group.id,
    name: group.name,
    parentGroupId: group.parentGroupId ?? null,
    parentGroupName: parent?.name ?? null,
    connectionId: group.connectionId ?? null
  }
}

function formatCandidate(candidate: GroupCandidate): string {
  const parent = candidate.parentGroupId
    ? `parent: ${candidate.parentGroupName ?? 'unknown'} (${candidate.parentGroupId})`
    : 'top level'
  const connection = candidate.connectionId ? `  connection: ${candidate.connectionId}` : ''
  return `  ${candidate.id}  ${candidate.name}  ${parent}${connection}`
}

/** --group matches a group id, then an exact name; no match creates a top-level group of that name. */
async function resolveTargetGroup(
  client: RuntimeClient,
  groupFlag: string
): Promise<{ group: ProjectGroup; created: boolean }> {
  const { groups } = (await client.call<{ groups: ProjectGroup[] }>('projectGroup.list')).result
  const byId = groups.find((group) => group.id === groupFlag)
  if (byId) {
    return { group: byId, created: false }
  }
  const name = groupFlag.trim()
  const named = groups.filter((group) => group.name === name)
  if (named.length > 1) {
    const candidates = named.map((group) => groupCandidate(group, groups))
    throw new GroupStepError(
      `more than one group is named "${name}":\n${candidates.map(formatCandidate).join('\n')}`,
      'project_group_ambiguous',
      candidates
    )
  }
  if (named.length === 1) {
    return { group: named[0], created: false }
  }
  // Same params as the sidebar's "new group from project": a manual top-level group.
  const { group } = (
    await client.call<{ group: ProjectGroup }>('projectGroup.create', {
      name,
      createdFrom: 'manual'
    })
  ).result
  return { group, created: true }
}

function groupStepFailure(error: unknown, repo: RepoRow): RuntimeClientError {
  const reason = error instanceof Error ? error.message : String(error)
  if (error instanceof GroupStepError) {
    return new RuntimeClientError(error.code, `${NOT_MOVED}: ${reason}`, {
      repo,
      ...(error.candidates
        ? { candidates: error.candidates, nextSteps: [RERUN_WITH_GROUP_ID] }
        : {})
    })
  }
  return new RuntimeClientError(
    error instanceof RuntimeClientError ? error.code : 'runtime_error',
    `${NOT_MOVED}: ${reason}`,
    { repo }
  )
}

/** Moves a just-added project into --group; any failure reports that the project itself was added. */
export async function moveAddedRepoToGroup(
  client: RuntimeClient,
  repo: RepoRow,
  groupFlag: string
): Promise<{ repo: RepoRow; group: RepoAddGroupPlacement }> {
  let target: { group: ProjectGroup; created: boolean }
  try {
    target = await resolveTargetGroup(client, groupFlag)
  } catch (error) {
    throw groupStepFailure(error, repo)
  }
  const { group, created } = target
  const placement = { id: group.id, name: group.name, created }
  // A repeat move would send the project to the end of its group.
  if ((repo.projectGroupId ?? null) === group.id) {
    return { repo, group: placement }
  }
  let moved: RepoRow
  try {
    moved = (
      await client.call<{ repo: RepoRow }>('projectGroup.moveProject', {
        repo: `id:${String(repo.id)}`,
        groupId: group.id,
        // Why connectionId: the server's own twins differ only by their SSH target there.
        connectionId: getRepoRoutingConnectionId(repoHost(repo))
      })
    ).result.repo
  } catch (error) {
    // No host answer (timeout, dropped connection): the move may or may not have landed.
    if (error instanceof RuntimeClientError && !(error instanceof RuntimeRpcFailureError)) {
      throw new RuntimeClientError(
        error.code,
        `Project was added to Orca, but Orca could not confirm whether it moved into group ${group.name} (${group.id}): ${error.message}`,
        {
          repo,
          group: placement,
          nextSteps: [
            `Run \`orca repo show --repo id:${String(repo.id)} --json\` (with the same --environment, if any) and check projectGroupId.`
          ]
        }
      )
    }
    throw groupStepFailure(error, repo)
  }
  // Hosts store an unknown group id as "no group" and still return the row.
  if ((moved.projectGroupId ?? null) !== group.id) {
    throw groupStepFailure(
      new GroupStepError(
        `the Orca host did not keep the project in group ${group.name} (${group.id}).`,
        'project_group_not_applied'
      ),
      repo
    )
  }
  return { repo: moved, group: placement }
}

export function formatRepoAddGroup(group: RepoAddGroupPlacement): string {
  return `group: ${group.name} (${group.id}${group.created ? ', created' : ''})`
}
