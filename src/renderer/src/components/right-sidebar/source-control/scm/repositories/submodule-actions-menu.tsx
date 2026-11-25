import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, CircleStop, GitFork, Link2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type {
  GitSubmoduleAction,
  GitSubmoduleTaskProgress
} from '../../../../../../../shared/git/submodules/git-submodule-action'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { GIT_SUBMODULE_TASK_RUNTIME_CAPABILITY } from '../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { runtimeEnvironmentSupportsCapability } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import {
  cancelRuntimeGitSubmoduleTask,
  readRuntimeGitSubmoduleTask,
  runRuntimeGitSubmoduleAction,
  startRuntimeGitSubmoduleTask
} from '@/runtime/source-control/git/runtime-git-submodule-client'

const TASK_POLL_MS = 1_000

type RunningTask = {
  taskId: string
  action: GitSubmoduleAction
  progress: GitSubmoduleTaskProgress
}

type Job = { target: RuntimeClientTarget; worktreeId: string }

type Entry = Job & { running: boolean; cancelling: boolean; task: RunningTask | null }

/** Which catalog the copy comes from: the folder panel keeps its original keys. */
export type SubmoduleCopyKeys = 'repositories' | 'folder'

type SubmoduleCopy = {
  action: (action: GitSubmoduleAction) => string
  failed: string
  done: string
  cancelled: string
  stop: string
  actions: string
}

function pick(action: GitSubmoduleAction, init: string, update: string, sync: string): string {
  return action === 'init' ? init : action === 'update' ? update : sync
}

// Literal keys per catalog so extraction sees every call.
function submoduleCopy(t: Translate, keys: SubmoduleCopyKeys): SubmoduleCopy {
  if (keys === 'folder') {
    return {
      action: (action) =>
        pick(
          action,
          t('auto.components.right.sidebar.FolderRepoScm.submoduleInit', 'Initialize submodules'),
          t('auto.components.right.sidebar.FolderRepoScm.submoduleUpdate', 'Update submodules'),
          t('auto.components.right.sidebar.FolderRepoScm.submoduleSync', 'Sync submodule URLs')
        ),
      failed: t(
        'auto.components.right.sidebar.FolderRepoScm.submoduleActionFailed',
        'Submodule action failed.'
      ),
      done: t(
        'auto.components.right.sidebar.FolderRepoScm.submoduleActionDone',
        'Submodule action completed.'
      ),
      cancelled: t(
        'auto.components.right.sidebar.FolderRepoScm.submoduleActionCancelled',
        'Submodule action cancelled.'
      ),
      stop: t(
        'auto.components.right.sidebar.FolderRepoScm.stopSubmoduleAction',
        'Stop submodule action'
      ),
      actions: t(
        'auto.components.right.sidebar.FolderRepoScm.submoduleActions',
        'Submodule actions'
      )
    }
  }
  return {
    action: (action) =>
      pick(
        action,
        t('sourceControl.repositories.submoduleInit', 'Initialize submodules'),
        t('sourceControl.repositories.submoduleUpdate', 'Update submodules'),
        t('sourceControl.repositories.submoduleSync', 'Sync submodule URLs')
      ),
    failed: t('sourceControl.repositories.submoduleActionFailed', 'Submodule action failed.'),
    done: t('sourceControl.repositories.submoduleActionDone', 'Submodule action completed.'),
    cancelled: t(
      'sourceControl.repositories.submoduleActionCancelled',
      'Submodule action cancelled.'
    ),
    stop: t('sourceControl.repositories.stopSubmoduleAction', 'Stop submodule action'),
    actions: t('sourceControl.repositories.submoduleActions', 'Submodule actions')
  }
}

async function supportsTasks(target: RuntimeClientTarget): Promise<boolean> {
  return target.kind !== 'environment'
    ? true
    : runtimeEnvironmentSupportsCapability(
        target.environmentId,
        GIT_SUBMODULE_TASK_RUNTIME_CAPABILITY
      ).catch(() => false)
}

export type SubmoduleTasks = {
  entries: Readonly<Record<string, Entry>>
  copy: SubmoduleCopy
  run: (key: string, job: Job, action: GitSubmoduleAction) => void
  cancel: (key: string) => void
}

/**
 * Init/update/sync tasks keyed by repository, polled until they finish. Kept by the pane rather
 * than a row, so collapsing a parent does not drop a running task. `onFinished` runs after success.
 */
export function useSubmoduleTasks(
  onFinished: (key: string) => void,
  keys: SubmoduleCopyKeys = 'repositories'
): SubmoduleTasks {
  const t = useTranslate()
  const copy = submoduleCopy(t, keys)
  const [entries, setEntries] = useState<Readonly<Record<string, Entry>>>({})
  const entriesRef = useRef(entries)
  const latest = useRef({ copy, onFinished })
  useEffect(() => {
    entriesRef.current = entries
    latest.current = { copy, onFinished }
  })

  const patch = useCallback((key: string, next: Partial<Entry> | null): void => {
    setEntries((previous) => {
      const current = previous[key]
      if (!current) {
        return previous
      }
      if (next === null) {
        const rest = { ...previous }
        delete rest[key]
        return rest
      }
      return { ...previous, [key]: { ...current, ...next } }
    })
  }, [])

  const fail = useCallback(
    (key: string, error: unknown): void => {
      patch(key, null)
      toast.error(error instanceof Error ? error.message : latest.current.copy.failed)
    },
    [patch]
  )

  const succeed = useCallback(
    (key: string): void => {
      patch(key, null)
      toast.success(latest.current.copy.done)
      latest.current.onFinished(key)
    },
    [patch]
  )

  const run = (key: string, job: Job, action: GitSubmoduleAction): void => {
    if (entriesRef.current[key]) {
      return
    }
    setEntries((previous) => ({
      ...previous,
      [key]: { ...job, running: true, cancelling: false, task: null }
    }))
    void supportsTasks(job.target).then((tasks) => {
      if (!tasks) {
        void runRuntimeGitSubmoduleAction(job, action).then(
          () => succeed(key),
          (error: unknown) => fail(key, error)
        )
        return
      }
      void startRuntimeGitSubmoduleTask(job, action).then(
        ({ taskId }) =>
          patch(key, {
            running: false,
            task: {
              taskId,
              action,
              progress: { active: true, cancelled: false, steps: 0, lastLine: null, error: null }
            }
          }),
        (error: unknown) => fail(key, error)
      )
    })
  }

  const cancel = (key: string): void => {
    const entry = entriesRef.current[key]
    if (!entry?.task) {
      return
    }
    patch(key, { cancelling: true })
    void cancelRuntimeGitSubmoduleTask(entry, entry.task.taskId).catch((error: unknown) => {
      patch(key, { cancelling: false })
      toast.error(error instanceof Error ? error.message : latest.current.copy.failed)
    })
  }

  // One poller for every running task; restarts only when the set of tasks changes.
  const polled = Object.entries(entries)
    .flatMap(([key, entry]) => (entry.task ? [`${key}\0${entry.task.taskId}`] : []))
    .join('\n')
  useEffect(() => {
    if (!polled) {
      return
    }
    let stopped = false
    const poll = (): void => {
      for (const [key, entry] of Object.entries(entriesRef.current)) {
        const taskId = entry.task?.taskId
        if (!taskId) {
          continue
        }
        void readRuntimeGitSubmoduleTask(entry, taskId).then(
          (progress) => {
            if (stopped || entriesRef.current[key]?.task?.taskId !== taskId) {
              return
            }
            if (!progress) {
              // The host restarted or pruned the finished task before this poll.
              fail(key, undefined)
            } else if (progress.active) {
              patch(key, { task: { ...entry.task!, progress } })
            } else if (progress.error) {
              fail(key, new Error(progress.error))
            } else if (progress.cancelled) {
              patch(key, null)
              toast.info(latest.current.copy.cancelled)
            } else {
              succeed(key)
            }
          },
          (error: unknown) => {
            if (!stopped) {
              fail(key, error)
            }
          }
        )
      }
    }
    const stop = installWindowVisibilityInterval({ run: poll, intervalMs: TASK_POLL_MS })
    return () => {
      stopped = true
      stop()
    }
  }, [fail, patch, polled, succeed])

  return { entries, copy, run, cancel }
}

/** One repository's view of the registry. */
export type SubmoduleActions = {
  task: RunningTask | null
  running: boolean
  cancelling: boolean
  run: (action: GitSubmoduleAction) => void
  cancel: () => void
  copy: SubmoduleCopy
}

/** `writable` is read when an action runs: menus and toasts settle after the row rendered. */
export function submoduleActionsFor(
  tasks: SubmoduleTasks,
  key: string,
  job: Job | null,
  writable: () => boolean
): SubmoduleActions {
  const entry = tasks.entries[key]
  return {
    task: entry?.task ?? null,
    running: entry?.running ?? false,
    cancelling: entry?.cancelling ?? false,
    run: (action) => {
      if (job && writable()) {
        tasks.run(key, job, action)
      }
    },
    cancel: () => {
      if (writable()) {
        tasks.cancel(key)
      }
    },
    copy: tasks.copy
  }
}

/** Progress and Stop while a task runs, otherwise the three actions. */
export function SubmoduleActionsMenuItems({
  actions,
  disabled
}: {
  actions: SubmoduleActions
  disabled?: boolean
}): React.JSX.Element {
  const { task, running, cancelling, run, cancel, copy } = actions
  if (task) {
    return (
      <>
        <div className="px-2 py-1.5 text-xs" data-testid="folder-submodule-progress">
          <div className="flex items-center gap-1.5">
            <RefreshCw className="size-3 animate-spin text-muted-foreground" />
            <span className="truncate">{copy.action(task.action)}…</span>
            {task.progress.steps > 0 ? (
              <span className="ml-auto tabular-nums text-muted-foreground">
                {task.progress.steps}
              </span>
            ) : null}
          </div>
          {task.progress.lastLine ? (
            <div className="mt-0.5 max-w-[220px] truncate text-3xs text-muted-foreground">
              {task.progress.lastLine}
            </div>
          ) : null}
        </div>
        <DropdownMenuItem disabled={cancelling || disabled} onSelect={cancel}>
          <CircleStop className="size-3.5" />
          {copy.stop}
        </DropdownMenuItem>
      </>
    )
  }
  const itemDisabled = running || disabled
  return (
    <>
      <DropdownMenuItem disabled={itemDisabled} onSelect={() => run('init')}>
        <ArrowDownToLine className="size-3.5" />
        {copy.action('init')}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={itemDisabled} onSelect={() => run('update')}>
        <RefreshCw className="size-3.5" />
        {copy.action('update')}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={itemDisabled} onSelect={() => run('sync')}>
        <Link2 className="size-3.5" />
        {copy.action('sync')}
      </DropdownMenuItem>
    </>
  )
}

/** The folder panel's standalone submodule menu for its selected repository. */
export function FolderSubmoduleActionsMenu({
  target,
  worktreeId,
  disabled,
  onChanged
}: {
  target: RuntimeClientTarget
  worktreeId: string
  /** The host is disconnected; actions check it again when they run. */
  disabled: boolean
  onChanged: () => void
}): React.JSX.Element {
  const tasks = useSubmoduleTasks(onChanged, 'folder')
  // Re-read when an item is chosen: the menu renders with the panel, so this is the live state.
  const actions = submoduleActionsFor(tasks, worktreeId, { target, worktreeId }, () => !disabled)
  const { task } = actions
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-busy={task !== null}
              aria-label={tasks.copy.actions}
              disabled={actions.running}
            >
              {task ? (
                <RefreshCw className="size-3.5 animate-spin text-muted-foreground" />
              ) : (
                <GitFork className="size-3.5 text-muted-foreground" />
              )}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {task
            ? `${tasks.copy.action(task.action)}…${
                task.progress.steps > 0 ? ` ${task.progress.steps}` : ''
              }`
            : tasks.copy.actions}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-[180px]">
        <SubmoduleActionsMenuItems actions={actions} disabled={disabled} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
