import { access } from 'node:fs/promises'

/** Async existsSync: any access error means absent. */
export async function hookPathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

export async function anyHookPathExists(paths: readonly string[]): Promise<boolean> {
  for (const path of paths) {
    if (await hookPathExists(path)) {
      return true
    }
  }
  return false
}
