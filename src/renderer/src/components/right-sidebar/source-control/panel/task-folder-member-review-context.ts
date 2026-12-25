import { createContext, useContext } from 'react'
import type { pushTaskFolderMember } from '@/runtime/source-control/git/runtime-task-folder-client'

type MemberPushOptions = Parameters<typeof pushTaskFolderMember>[3]

export type TaskFolderMemberReviewValue = {
  memberRootPath: string
  onStatusChange?: () => void
  /** The panel just changed this repository, so its reviewed status is expected to have moved. */
  onPanelMutation?: () => void
  commit: (
    message: string,
    /** `afterStaging`: the caller just staged, so the reviewed status is expected to have moved. */
    options?: { amend?: boolean; afterStaging?: boolean }
  ) => Promise<{ success: true }>
  push: (options: MemberPushOptions) => Promise<void>
  refreshAndPush: (options: MemberPushOptions) => Promise<void>
}

export const TaskFolderMemberReviewContext = createContext<TaskFolderMemberReviewValue | null>(null)

export const useTaskFolderMemberReview = () => useContext(TaskFolderMemberReviewContext)

/** The reviewed member actions when `worktreePath` is the picked Task Folder member; null elsewhere. */
export function useTaskFolderMemberReviewFor(
  worktreePath: string | null
): TaskFolderMemberReviewValue | null {
  const review = useTaskFolderMemberReview()
  return review?.memberRootPath === worktreePath ? review : null
}
