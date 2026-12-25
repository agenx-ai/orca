export const GIT_RESET_MODES = ['soft', 'mixed', 'hard'] as const
export type GitResetMode = (typeof GIT_RESET_MODES)[number]

export type GitPushRefTarget = { kind: 'branch' | 'tag'; name: string }
