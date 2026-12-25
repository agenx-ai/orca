import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { GIT_COMMIT_ACTIONS_CAPABILITY } from '../../../../../../../shared/source-control/runtime/git-graph-capabilities'
import {
  GIT_REF_ACTIONS_RUNTIME_CAPABILITY,
  GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY
} from '../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { useRuntimeTargetCapability } from '../../folder/use-runtime-target-capability'
import { useScmRepoHeadMoveBlocker } from '../repos/scm-repo-head-move-blocker'
import type { ScmRepo } from '../repos/scm-repo-types'
import { useScmWriteGate } from '../repos/scm-write-gate'
import type { ScmViewWriteSupport } from './scm-view-write-rules'

/**
 * What a views-pane write menu needs to know about `repo`. Menus mount while open, so the host
 * capability probes run on demand; writes read the gate and the switch rules again when they run.
 */
export function useScmViewWriteSupport(repo: ScmRepo): ScmViewWriteSupport {
  const t = useTranslate()
  const gate = useScmWriteGate()
  const refActions = useRuntimeTargetCapability(repo.target, GIT_REF_ACTIONS_RUNTIME_CAPABILITY)
  const commitActions = useRuntimeTargetCapability(repo.target, GIT_COMMIT_ACTIONS_CAPABILITY)
  const refActionsV2 = useRuntimeTargetCapability(
    repo.target,
    GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY
  )
  const headMove = useScmRepoHeadMoveBlocker(t, repo)
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    environmentId
      ? (runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name ?? null)
      : null
  )
  return {
    gateReason: gate.reason,
    refActions,
    commitActions,
    refActionsV2,
    headMove,
    upgrade: t('sourceControl.views.writeUpgrade', 'Update Orca on {{host}} to use this action.', {
      host: hostName ?? environmentId ?? ''
    })
  }
}
