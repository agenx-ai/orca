import { isImageOrPdfPreviewPath } from './diff-result'
import {
  type GitRuntimeOptions,
  gitReadOptionsForWorktree
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { gitReportedPath } from '../git-pathspec'
import { readStampedGitConfig } from '../input-stamps/stamped-git-config'

export function isNamedGitAttr(value: string | undefined): value is string {
  return Boolean(value) && value !== 'set' && value !== 'unset' && value !== 'unspecified'
}

async function driverHasTextconv(
  driver: string,
  readOptions: ReturnType<typeof gitReadOptionsForWorktree>
): Promise<boolean> {
  // `git config --get` exits 1 when the driver has no textconv.
  const { stdout: textconv } = await gitExecFileAsync(
    ['config', '--get', `diff.${driver}.textconv`],
    readOptions
  )
  return textconv.trim() !== ''
}

/** Whether the path's `diff=<driver>` sets `textconv`; never rejects. */
export async function hasTextconvDriver(
  worktreePath: string,
  filePath: string,
  options: GitRuntimeOptions = {}
): Promise<boolean> {
  if (options.signal?.aborted || isImageOrPdfPreviewPath(filePath)) {
    return false
  }
  const gitPath = gitReportedPath(filePath, worktreePath, options)
  const readOptions = gitReadOptionsForWorktree(worktreePath, options)
  try {
    // If effective Git config defines no `diff.<driver>.textconv`, no path can match a textconv driver.
    const stampedConfig = await readStampedGitConfig(worktreePath, options)
    if (stampedConfig && stampedConfig.diffTextconvDrivers.size === 0) {
      return false
    }
    const { stdout } = await gitExecFileAsync(
      ['check-attr', '-z', 'diff', '--', gitPath],
      readOptions
    )
    // -z output is `<path>\0diff\0<value>\0`; set/unset/unspecified name no driver.
    const driver = stdout.split('\0')[2]
    if (!isNamedGitAttr(driver)) {
      return false
    }
    return stampedConfig
      ? stampedConfig.diffTextconvDrivers.has(driver)
      : await driverHasTextconv(driver, readOptions)
  } catch {
    return false
  }
}

export type CheckoutFilterInfo = {
  hasDriver: boolean
  /** Named `filter=<driver>` attribute, if any; enforced via `-c filter.<driver>.required=true`. */
  filterDriver?: string
}

/**
 * Whether `cat-file --filters` must run for a checkout-side read: either a clean/smudge `filter`
 * attribute (e.g. LFS, including images/PDFs) or a `diff.<driver>.textconv`; never rejects.
 */
export async function resolveCheckoutFilter(
  worktreePath: string,
  filePath: string,
  options: GitRuntimeOptions = {}
): Promise<CheckoutFilterInfo> {
  const gitPath = gitReportedPath(filePath, worktreePath, options)
  const readOptions = gitReadOptionsForWorktree(worktreePath, options)
  try {
    const { stdout } = await gitExecFileAsync(
      ['check-attr', '-z', 'diff', 'filter', '--', gitPath],
      readOptions
    )
    // -z output is `<path>\0diff\0<diffVal>\0<path>\0filter\0<filterVal>\0`.
    const fields = stdout.split('\0')
    if (isNamedGitAttr(fields[5])) {
      return { hasDriver: true, filterDriver: fields[5] }
    }
    if (isImageOrPdfPreviewPath(filePath)) {
      return { hasDriver: false }
    }
    return {
      hasDriver: isNamedGitAttr(fields[2]) ? await driverHasTextconv(fields[2], readOptions) : false
    }
  } catch {
    return { hasDriver: false }
  }
}

export async function hasCheckoutFilter(
  worktreePath: string,
  filePath: string,
  options: GitRuntimeOptions = {}
): Promise<boolean> {
  return (await resolveCheckoutFilter(worktreePath, filePath, options)).hasDriver
}
