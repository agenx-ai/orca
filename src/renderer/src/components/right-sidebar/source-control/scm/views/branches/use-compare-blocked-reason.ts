import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import type { ScmRepo } from '../../repos/scm-repo-types'

/** Why the repository's host cannot compare two refs by name; null when it can or is unknown. */
export function useCompareBlockedReason(repo: ScmRepo): string | null {
  const t = useTranslate()
  const supported = useRuntimeTargetCapability(
    repo.target,
    FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY
  )
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    environmentId
      ? (runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name ?? null)
      : null
  )
  return supported === false
    ? t(
        'sourceControl.views.branches.compareUpgrade',
        'Update Orca on {{host}} to compare branches.',
        {
          host: hostName ?? environmentId ?? ''
        }
      )
    : null
}
