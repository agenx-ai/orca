import type { FilesystemPathFlavor } from '../../../../../../shared/file-access/filesystem-path-flavor'
import type { BreadcrumbSegment } from './editor-path-breadcrumbs'

/** An outside-project path gets breadcrumbs through a resolved owner host: local user access or a server directory browser. */
export function canBrowseOutsideProjectPath(args: {
  isOutsideProjectPath: boolean
  targetKind: 'local' | 'environment' | null
  externalSshTargetId?: string
}): boolean {
  return (
    args.isOutsideProjectPath && args.externalSshTargetId === undefined && args.targetKind !== null
  )
}

/** Outside-project folders on a server use its directory browser; every other folder uses the project listing. */
export function breadcrumbOutsideProjectListingSource(args: {
  outsideProject: boolean
  environmentId?: string
}): 'server-browse' | 'workspace-listing' {
  return args.outsideProject && args.environmentId !== undefined
    ? 'server-browse'
    : 'workspace-listing'
}

/** Outside-project files use the direct-path open; project links keep the explorer open even when the link escapes. */
export function shouldOpenBreadcrumbNodeDirectly(outsideProject: boolean): boolean {
  return outsideProject
}

type OutsideProjectRoot = {
  /** Absolute root with its trailing separator, e.g. `/`, `C:\`, `C:/`, `\\server\share\`. */
  root: string
  /** Path after the root, without a leading separator. */
  rest: string
  /** The separator the path itself uses, so joins keep its spelling. */
  separator: '/' | '\\'
  /** Drive or UNC share shown as the first breadcrumb segment. */
  rootSegmentName?: string
}

function parseOutsideProjectRoot(
  filePath: string,
  pathFlavor: FilesystemPathFlavor
): OutsideProjectRoot | null {
  if (pathFlavor === 'posix') {
    return filePath.startsWith('/') ? { root: '/', rest: filePath.slice(1), separator: '/' } : null
  }
  const drive = /^([A-Za-z]:)([\\/]|$)/.exec(filePath)
  if (drive) {
    const separator: '/' | '\\' = drive[2] === '\\' ? '\\' : '/'
    return {
      root: `${drive[1]}${separator}`,
      rest: drive[2] ? filePath.slice(3) : '',
      separator,
      rootSegmentName: drive[1]
    }
  }
  const unc = /^([\\/]{2})([^\\/]+)[\\/]+([^\\/]+)(?:[\\/]+([\s\S]*))?$/.exec(filePath)
  if (unc) {
    const separator: '/' | '\\' = unc[1].includes('\\') ? '\\' : '/'
    return {
      root: `${unc[1]}${unc[2]}${separator}${unc[3]}${separator}`,
      rest: unc[4] ?? '',
      separator,
      rootSegmentName: unc[3]
    }
  }
  if (filePath.startsWith('/') || filePath.startsWith('\\')) {
    const separator: '/' | '\\' = filePath[0] === '\\' ? '\\' : '/'
    return { root: separator, rest: filePath.slice(1), separator }
  }
  return null
}

/** Lexical `.`/`..`/repeated-separator normalization in the host's own style; never resolves links. */
export function normalizeOutsideProjectPath(
  filePath: string,
  pathFlavor: FilesystemPathFlavor
): string {
  const rootInfo = parseOutsideProjectRoot(filePath, pathFlavor)
  if (!rootInfo) {
    return filePath
  }
  const segments: string[] = []
  for (const segment of splitOutsideProjectSegments(rootInfo.rest, pathFlavor)) {
    if (segment === '.') {
      continue
    }
    if (segment === '..') {
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  return `${rootInfo.root}${segments.join(rootInfo.separator)}`
}

/**
 * Server directory reads trim their path, which drops folder names ending in spaces. A trailing
 * separator keeps the last segment intact; roots already end in one.
 */
export function outsideProjectDirectoryBrowsePath(
  dirPath: string,
  pathFlavor: FilesystemPathFlavor
): string {
  if (dirPath === '' || dirPath.endsWith('/') || dirPath.endsWith('\\')) {
    return dirPath
  }
  const separator: '/' | '\\' = pathFlavor === 'win32' && dirPath.includes('\\') ? '\\' : '/'
  return `${dirPath}${separator}`
}

function splitOutsideProjectSegments(rest: string, pathFlavor: FilesystemPathFlavor): string[] {
  return pathFlavor === 'posix'
    ? rest.split('/').filter(Boolean)
    : rest.split(/[\\/]+/).filter(Boolean)
}

function joinOutsideProjectSegment(
  currentDir: string,
  name: string,
  separator: '/' | '\\'
): string {
  return currentDir.endsWith(separator)
    ? `${currentDir}${name}`
    : `${currentDir}${separator}${name}`
}

/** Builds breadcrumb segments starting at the filesystem root, with a drive or share shown first. */
export function buildOutsideProjectBreadcrumbSegments(
  filePath: string,
  pathFlavor: FilesystemPathFlavor
): BreadcrumbSegment[] | null {
  const rootInfo = parseOutsideProjectRoot(filePath, pathFlavor)
  if (!rootInfo) {
    return null
  }
  const parts: string[] = []
  for (const part of splitOutsideProjectSegments(rootInfo.rest, pathFlavor)) {
    if (part === '.') {
      continue
    }
    if (part === '..') {
      parts.pop()
      continue
    }
    parts.push(part)
  }
  if (parts.length === 0) {
    return null
  }
  const segments: BreadcrumbSegment[] = []
  let currentDir = rootInfo.root
  if (rootInfo.rootSegmentName !== undefined) {
    segments.push({
      name: rootInfo.rootSegmentName,
      path: currentDir,
      parentDirPath: currentDir,
      isFile: false
    })
  }
  for (let index = 0; index < parts.length; index++) {
    const name = parts[index]
    const nextPath = joinOutsideProjectSegment(currentDir, name, rootInfo.separator)
    segments.push({
      name,
      path: nextPath,
      parentDirPath: currentDir,
      isFile: index === parts.length - 1
    })
    currentDir = nextPath
  }
  return segments
}
