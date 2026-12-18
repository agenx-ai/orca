import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  COMPAT_SERVER_TARGETS,
  ORCAD_TEMPLATE_TARGETS,
  pinnedNodeRuntimeAsset
} from '../../../../src/shared/node-runtime/node-runtime-pin.ts'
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

function nativeHeaderForTarget(target) {
  const [platform, arch] = target.split('-')
  if (platform === 'linux') {
    const header = Buffer.alloc(64)
    header.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1])
    header.writeUInt16LE(2, 16) // ET_EXEC
    header.writeUInt16LE(arch === 'arm64' ? 183 : 62, 18)
    header.writeUInt32LE(1, 20) // ELF version
    header.writeUInt16LE(header.length, 52) // ELF header size
    return header
  }
  if (platform === 'darwin') {
    const header = Buffer.alloc(32)
    header.writeUInt32LE(0xfeedfacf, 0)
    header.writeUInt32LE(arch === 'arm64' ? 0x0100000c : 0x01000007, 4)
    header.writeUInt32LE(2, 12)
    return header
  }
  const header = Buffer.alloc(0x60)
  header[0] = 0x4d
  header[1] = 0x5a
  header.writeUInt32LE(0x40, 0x3c)
  header.write('PE\0\0', 0x40, 'latin1')
  header.writeUInt16LE(arch === 'arm64' ? 0xaa64 : 0x8664, 0x44)
  header.writeUInt16LE(0x0002, 0x56)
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
  const elfHeader = nativeHeaderForTarget(TARGET)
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

describe('packaged orcad template release target inventory', () => {
  const RELEASE_TARGETS = ORCAD_TEMPLATE_TARGETS.filter((target) => target !== 'darwin-arm64')
  const COMPAT_TARGET = COMPAT_SERVER_TARGETS[0]
  let resourcesDir

  function writeTemplate(targets) {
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
    const manifestTargets = {}
    for (const target of targets) {
      const markers = {
        [ORCAD_SERVER_TARGET_FILENAME]: target,
        [ORCAD_NODE_RUNTIME_MARKER_FILENAME]: pinnedNodeRuntimeAsset(target).executableSha256
      }
      const nativeHeader = nativeHeaderForTarget(target)
      const files = Object.fromEntries(
        orcadTemplateTargetFilenames(target).map((filename) => [
          filename,
          writeFile(
            join(template, ORCAD_TEMPLATE_TARGETS_DIR, target, filename),
            markers[filename] ?? (isOrcadNativeBinaryArtifact(filename) ? nativeHeader : filename)
          )
        ])
      )
      manifestTargets[target] = { files }
    }
    writeFileSync(
      join(template, ORCAD_TEMPLATE_MANIFEST_FILENAME),
      JSON.stringify({ schemaVersion: 3, commonSha256, targets: manifestTargets })
    )
  }

  beforeEach(() => {
    resourcesDir = mkdtempSync(join(tmpdir(), 'packaged-orcad-template-release-'))
    writeTemplate([...RELEASE_TARGETS, COMPAT_TARGET])
  })

  afterEach(() => {
    rmSync(resourcesDir, { recursive: true, force: true })
  })

  it('verifies the seven release targets and an optional compat target with real files and checksums', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect(() => verifyPackagedOrcadTemplate(resourcesDir, RELEASE_TARGETS)).not.toThrow()
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining(`verified ${RELEASE_TARGETS.length + 1} Node targets`)
      )
    } finally {
      log.mockRestore()
    }
  })

  it('blocks packaging when a required release target is missing', () => {
    const template = join(resourcesDir, 'orcad-template')
    const manifestPath = join(template, ORCAD_TEMPLATE_MANIFEST_FILENAME)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    delete manifest.targets['win32-arm64']
    writeFileSync(manifestPath, JSON.stringify(manifest))
    rmSync(join(template, ORCAD_TEMPLATE_TARGETS_DIR, 'win32-arm64'), {
      recursive: true,
      force: true
    })
    expect(() => verifyPackagedOrcadTemplate(resourcesDir, RELEASE_TARGETS)).toThrow(
      'target manifest inventory mismatch'
    )
  })

  it('blocks packaging when a bundled compat target checksum disagrees with its file', () => {
    const compatDir = join(
      resourcesDir,
      'orcad-template',
      ORCAD_TEMPLATE_TARGETS_DIR,
      COMPAT_TARGET
    )
    const targetFile = join(compatDir, 'ripgrep', 'linux-x64', 'rg')
    writeFileSync(
      targetFile,
      Buffer.concat([nativeHeaderForTarget(COMPAT_TARGET), Buffer.from([1])])
    )
    expect(() => verifyPackagedOrcadTemplate(resourcesDir, RELEASE_TARGETS)).toThrow(
      `${COMPAT_TARGET}`
    )
  })
})
