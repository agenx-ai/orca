import { lstat, realpath, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { awaitWindowsHostGitEnvironmentReady } from '../git/command-runner/host-routing/windows-host-git-environment'
import { isWslBackedPath } from '../wsl/filesystem/wsl-mapped-drive-last-known'

async function probeGitMarkers(
  dirPath: string,
  checkoutOnly = false
): Promise<{
  hasGitMarker: boolean
  possibleGitMarker: boolean
}> {
  let possibleGitMarker = false
  const readMarker = async (name: string) => {
    const path = join(dirPath, name)
    try {
      const entry = await lstat(path)
      // Entry presence includes broken links and incomplete metadata; Git remains authoritative.
      possibleGitMarker = true
      return entry.isSymbolicLink() ? await stat(path).catch(() => null) : entry
    } catch (error) {
      if (
        !error ||
        typeof error !== 'object' ||
        !('code' in error) ||
        (error.code !== 'ENOENT' && error.code !== 'ENOTDIR')
      ) {
        possibleGitMarker = true
      }
      return null
    }
  }
  const marker = await readMarker('.git')
  if (marker?.isDirectory() === true || marker?.isFile() === true) {
    return { hasGitMarker: true, possibleGitMarker: true }
  }
  if (checkoutOnly) {
    return { hasGitMarker: false, possibleGitMarker }
  }
  const [head, objects, refs] = await Promise.all(['HEAD', 'objects', 'refs'].map(readMarker))
  return {
    hasGitMarker:
      head?.isFile() === true && objects?.isDirectory() === true && refs?.isDirectory() === true,
    possibleGitMarker
  }
}

export async function hasGitMarker(dirPath: string, checkoutOnly?: boolean): Promise<boolean> {
  return (await probeGitMarkers(dirPath, checkoutOnly)).hasGitMarker
}

export async function mayNeedGitDiscovery(path: string, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) {
    return false
  }
  try {
    if (process.platform === 'win32') {
      // WSL can discover Git through its shell environment rather than this process's environment.
      if (isWslBackedPath(path)) {
        return true
      }
      await awaitWindowsHostGitEnvironmentReady({ cwd: path })
    }
    if (
      process.env.GIT_DIR !== undefined ||
      process.env.GIT_WORK_TREE !== undefined ||
      process.env.GIT_COMMON_DIR !== undefined ||
      Object.keys(process.env).some((key) =>
        (process.platform === 'win32' ? key.toUpperCase() : key).startsWith('GIT_CONFIG')
      )
    ) {
      return true
    }
    const roots = new Set([resolve(path), await realpath(path)])
    for (const root of roots) {
      let current = root
      while (true) {
        if (signal?.aborted) {
          return false
        }
        const markers = await probeGitMarkers(current)
        if (markers.possibleGitMarker) {
          return true
        }
        const parent = dirname(current)
        if (parent === current) {
          break
        }
        current = parent
      }
    }
    return false
  } catch {
    return true
  }
}
