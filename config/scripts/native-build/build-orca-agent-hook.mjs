#!/usr/bin/env node

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildRustBinary, parseGlibcFloorArg, rustBinaryFingerprint } from './rust-binary-build.mjs'
import { compileWindowsRustExecutable } from './windows/windows-rust-executable-build.mjs'

function readPackageVersion(root) {
  return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
}

const AGENT_HOOK_SPEC = {
  crateName: 'orca-agent-hook',
  crateDir: 'windows-agent-hook',
  binName: 'orca-agent-hook',
  wrapperScript: 'config/scripts/native-build/build-orca-agent-hook.mjs',
  fallbackLabel: 'shell hook',
  buildEnv: (root) => ({
    ORCA_HOOK_BUILD_VERSION: readPackageVersion(root)
  })
}

function readArg(name) {
  const index = process.argv.indexOf(name)
  return index !== -1 ? process.argv[index + 1] : undefined
}

export function orcaAgentHookFingerprint(
  root,
  platform,
  arch,
  targetTriple = 'host',
  glibcFloor = 'desktop'
) {
  return rustBinaryFingerprint(AGENT_HOOK_SPEC, root, platform, arch, targetTriple, glibcFloor)
}

export function buildOrcaAgentHook(
  output,
  arch = process.arch,
  { platform = process.platform, optional = false, glibcFloor = 'desktop' } = {}
) {
  if (platform === 'win32') {
    const repoRoot = resolve(import.meta.dirname, '../../..')
    const crateRoot = join(repoRoot, 'native', 'windows-agent-hook')
    const iconPath = join(repoRoot, 'resources', 'build', 'icon.ico')
    compileWindowsRustExecutable({
      repoRoot,
      crateRoot,
      binName: 'orca-agent-hook',
      label: 'Windows agent hook',
      fingerprintInputs: [
        iconPath,
        join(repoRoot, 'config/scripts/native-build/build-orca-agent-hook.mjs'),
        join(repoRoot, 'config/scripts/native-build/windows/build-windows-agent-hook.mjs')
      ],
      arch,
      outputPath: output,
      buildEnv: (version) => ({
        ORCA_HOOK_BUILD_VERSION: version,
        ORCA_HOOK_BUILD_ICON: iconPath
      })
    })
    return output
  }
  return buildRustBinary(AGENT_HOOK_SPEC, output, arch, { platform, optional, glibcFloor })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arch = readArg('--arch') ?? process.arch
  const binName = process.platform === 'win32' ? 'orca-agent-hook.exe' : 'orca-agent-hook'
  buildOrcaAgentHook(
    readArg('--output') ??
      resolve('native/windows-agent-hook/.build', `${process.platform}-${arch}`, binName),
    arch,
    { glibcFloor: parseGlibcFloorArg() }
  )
}
