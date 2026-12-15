import { isAbsolute, posix, relative, sep } from 'node:path'
import { parseWslUncPath } from '../../shared/file-access/wsl-paths'

/** Raw real-path containment: comparison-level NFC/case folding must not admit a distinct Linux directory. */
export function rawRelativePathInsideRoot(rootPath: string, candidatePath: string): string | null {
  const wslRoot = parseWslUncPath(rootPath)
  const wslCandidate = parseWslUncPath(candidatePath)
  if (wslRoot || wslCandidate) {
    if (
      !wslRoot ||
      !wslCandidate ||
      wslRoot.distro.toLowerCase() !== wslCandidate.distro.toLowerCase()
    ) {
      return null
    }
    const relativePath = posix.relative(wslRoot.linuxPath, wslCandidate.linuxPath)
    return relativePath === '..' || relativePath.startsWith('../') ? null : relativePath
  }
  const relativePath = relative(rootPath, candidatePath)
  return relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)
    ? null
    : relativePath
}
