import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pinnedNodeRuntimeAsset } from '../../../../src/shared/node-runtime/node-runtime-pin.ts'
import {
  ORCAD_MOBILE_WEB_MANIFEST,
  ORCAD_NODE_RUNTIME_MARKER_FILENAME,
  ORCAD_SERVER_TARGET_FILENAME,
  ORCAD_TEMPLATE_MANIFEST_FILENAME,
  ORCAD_TEMPLATE_TARGETS_DIR,
  orcadTemplateCommonFilenames,
  orcadTemplateTargetFilenames
} from '../../../../src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts'
import { isOrcadNativeBinaryArtifact } from '../../../../src/shared/remote-runtime/orcad-distribution/orcad-standalone-artifacts.ts'

const require = createRequire(import.meta.url)
const { verifyPackagedOrcadTemplate } = require('./verify-packaged-orcad-template.cjs')
const TARGET = 'linux-x64-glibc'

function writeFile(path, contents) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
  return createHash('sha256').update(contents).digest('hex')
}

function linuxX64ElfHeader() {
  const header = Buffer.alloc(64)
  header.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1])
  header.writeUInt16LE(2, 16) // ET_EXEC
  header.writeUInt16LE(0x3e, 18) // EM_X86_64
  header.writeUInt32LE(1, 20) // ELF version
  header.writeUInt16LE(header.length, 52) // ELF header size
  return header
}

function writeLinuxTemplate(resourcesDir) {
  const template = join(resourcesDir, 'orcad-template')
  const commonSha256 = Object.fromEntries(
    orcadTemplateCommonFilenames(['out/mobile-web/index.html']).map((filename) => [
      filename,
      writeFile(
        join(template, filename),
        filename === ORCAD_MOBILE_WEB_MANIFEST
          ? JSON.stringify({ assets: [{ path: 'index.html' }] })
          : filename
      )
    ])
  )
  const markers = {
    [ORCAD_SERVER_TARGET_FILENAME]: TARGET,
    [ORCAD_NODE_RUNTIME_MARKER_FILENAME]: pinnedNodeRuntimeAsset(TARGET).executableSha256
  }
  const elfHeader = linuxX64ElfHeader()
  const files = Object.fromEntries(
    orcadTemplateTargetFilenames(TARGET).map((filename) => [
      filename,
      writeFile(
        join(template, ORCAD_TEMPLATE_TARGETS_DIR, TARGET, filename),
        markers[filename] ?? (isOrcadNativeBinaryArtifact(filename) ? elfHeader : filename)
      )
    ])
  )
  writeFileSync(
    join(template, ORCAD_TEMPLATE_MANIFEST_FILENAME),
    JSON.stringify({ schemaVersion: 3, commonSha256, targets: { [TARGET]: { files } } })
  )
}

describe('packaged orcad template target selection', () => {
  let resourcesDir

  beforeEach(() => {
    vi.stubEnv('ORCA_ORCAD_TEMPLATE_TARGETS', undefined)
    vi.stubEnv('ORCA_REQUIRE_ORCAD_TEMPLATE', undefined)
    resourcesDir = mkdtempSync(join(tmpdir(), 'packaged-orcad-template-'))
    writeLinuxTemplate(resourcesDir)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(resourcesDir, { recursive: true, force: true })
  })

  it('accepts a template matching the configured target subset', () => {
    vi.stubEnv('ORCA_ORCAD_TEMPLATE_TARGETS', 'linux-x64-glibc')
    expect(() => verifyPackagedOrcadTemplate(resourcesDir)).not.toThrow()
  })

  it('requires all eight standard targets without a subset', () => {
    expect(() => verifyPackagedOrcadTemplate(resourcesDir)).toThrow(
      'expected=darwin-arm64,darwin-x64,linux-arm64-glibc,linux-arm64-musl,linux-x64-glibc,linux-x64-musl,win32-arm64,win32-x64 actual=linux-x64-glibc'
    )
  })

  it('requires the full template for release packaging despite a configured subset', () => {
    vi.stubEnv('ORCA_REQUIRE_ORCAD_TEMPLATE', '1')
    vi.stubEnv('ORCA_ORCAD_TEMPLATE_TARGETS', 'linux-x64-glibc')
    expect(() => verifyPackagedOrcadTemplate(resourcesDir)).toThrow(
      'target manifest inventory mismatch'
    )
  })
})
