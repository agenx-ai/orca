import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { Evaluator, Lexer, Parser, data, wellKnownFunctions } from '@actions/expressions'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse as parseYaml } from 'yaml'
import {
  ORCAD_TEMPLATE_TARGETS,
  pinnedNodeRuntimeAsset
} from '../../../../src/shared/node-runtime/node-runtime-pin.ts'
import {
  ORCAD_MOBILE_WEB_MANIFEST,
  ORCAD_NODE_RUNTIME_MARKER_FILENAME,
  ORCAD_PROVIDER_EXEC_SLOT_FILE,
  ORCAD_SERVER_TARGET_FILENAME,
  ORCAD_TEMPLATE_MANIFEST_FILENAME,
  ORCAD_TEMPLATE_TARGETS_DIR,
  ORCAD_TERMINAL_HOST_SLOT_FILE,
  orcadAgentHookSlotFile,
  orcadTemplateCommonFilenames,
  orcadTemplateTargetFilenames
} from '../../../../src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts'
import { isOrcadNativeBinaryArtifact } from '../../../../src/shared/remote-runtime/orcad-distribution/orcad-standalone-artifacts.ts'
import { requestedSlots } from '../prebuilds/build-orcad-prebuilds.mjs'
import { mergeOrcadPrebuildTrees } from '../prebuilds/merge-orcad-prebuilds.mjs'
import {
  LINUX_PROVIDER_EXEC_MODE,
  MANIFEST_SCHEMA_VERSION,
  SLOT_NAPI_VERSION,
  findSlotProblems,
  slotNeedsProviderExec,
  slotNeedsTerminalHost
} from '../prebuilds/orcad-prebuild-slot-contents.mjs'
import { requestedTemplateTargets } from './build-orcad-template.mjs'

const require = createRequire(import.meta.url)
const { verifyPackagedOrcadTemplate } = require('./verify-packaged-orcad-template.cjs')

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const QUALIFIED_WORKFLOW = parseYaml(
  readFileSync(join(REPO_ROOT, '.github/workflows/qualified-orcad-template.yml'), 'utf8')
)
const NODE_SERVER_WORKFLOW = parseYaml(
  readFileSync(join(REPO_ROOT, '.github/workflows/node-server-tests.yml'), 'utf8')
)
const FOLDER_RELEASE_WORKFLOW = parseYaml(
  readFileSync(join(REPO_ROOT, '.github/workflows/folder-git-release.yml'), 'utf8')
)

const SEVEN_TARGETS = ORCAD_TEMPLATE_TARGETS.filter((target) => target !== 'darwin-arm64')
const EXPRESSION_FUNCTIONS = Object.values(wellKnownFunctions)

const tempDirs = []

function makeTempDir(prefix) {
  const base = process.env.TMPDIR ?? join(process.cwd(), '.tmp')
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function toExpressionData(value) {
  if (value === null || value === undefined) {
    return new data.Null()
  }
  if (typeof value === 'boolean') {
    return new data.BooleanData(value)
  }
  if (typeof value === 'number') {
    return new data.NumberData(value)
  }
  if (typeof value === 'string') {
    return new data.StringData(value)
  }
  if (Array.isArray(value)) {
    const arr = new data.Array()
    for (const item of value) {
      arr.add(toExpressionData(item))
    }
    return arr
  }
  const dict = new data.Dictionary()
  for (const [key, entry] of Object.entries(value)) {
    dict.add(key, toExpressionData(entry))
  }
  return dict
}

function fromExpressionData(exprValue) {
  if (!exprValue || exprValue.kind === data.Kind.Null) {
    return null
  }
  if (exprValue.kind === data.Kind.Array) {
    return [...exprValue.values()].map(fromExpressionData)
  }
  if (exprValue.kind === data.Kind.Dictionary) {
    return Object.fromEntries(
      [...exprValue.pairs()].map(([key, entry]) => [key, fromExpressionData(entry)])
    )
  }
  return exprValue.value
}

function evaluateExpression(expr, context) {
  const { tokens } = new Lexer(expr).lex()
  const ast = new Parser(tokens, Object.keys(context), EXPRESSION_FUNCTIONS).parse()
  return fromExpressionData(new Evaluator(ast, toExpressionData(context)).evaluate())
}

function resolveWorkflowValue(raw, context) {
  if (typeof raw !== 'string') {
    return raw
  }
  const exactMatch = /^\$\{\{\s*([\s\S]+?)\s*\}\}$/.exec(raw.trim())
  if (exactMatch && !raw.slice(3, -2).includes('${{')) {
    return evaluateExpression(exactMatch[1], context)
  }
  return raw.replace(/\$\{\{\s*([\s\S]+?)\s*\}\}/g, (_match, expr) => {
    const value = evaluateExpression(expr, context)
    return value === null || value === undefined ? '' : String(value)
  })
}

function findStep(workflow, jobName, predicate) {
  const step = (workflow.jobs?.[jobName]?.steps ?? []).find(predicate)
  if (!step) {
    throw new Error(`Step not found in job ${jobName}`)
  }
  return step
}

function writeFileWithHash(filePath, contents) {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, contents)
  return createHash('sha256').update(contents).digest('hex')
}

function buildSlotFixtureTree(parentDir, slot) {
  const laneDir = join(parentDir, `lane-${slot}`)
  const [platform, arch, libc = 'none'] = slot.split('-')
  const files = {}
  const requiredFiles = [
    platform === 'win32' ? 'conpty.node' : 'pty.node',
    ...(slotNeedsProviderExec(slot) ? [ORCAD_PROVIDER_EXEC_SLOT_FILE] : []),
    ...(slotNeedsTerminalHost(slot) ? [ORCAD_TERMINAL_HOST_SLOT_FILE] : []),
    orcadAgentHookSlotFile(slot)
  ]
  for (const rel of requiredFiles) {
    files[rel] = writeFileWithHash(join(laneDir, slot, ...rel.split('/')), `slot:${slot}:${rel}\n`)
  }
  const manifest = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    module: 'node-pty',
    version: '1.1.0',
    napi: SLOT_NAPI_VERSION,
    nodeHeaders: '24.22.1',
    slots: {
      [slot]: {
        platform,
        arch,
        libc,
        glibc: libc === 'glibc' ? '2.28' : null,
        napi: SLOT_NAPI_VERSION,
        ...(platform === 'linux' ? { providerExecMode: LINUX_PROVIDER_EXEC_MODE } : {}),
        files
      }
    }
  }
  writeFileSync(join(laneDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return laneDir
}

function binaryHeaderForTarget(target) {
  const [platform, arch] = target.split('-')
  if (platform === 'linux') {
    const header = Buffer.alloc(64)
    header.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1])
    header.writeUInt16LE(2, 16)
    header.writeUInt16LE(arch === 'arm64' ? 183 : 62, 18)
    header.writeUInt32LE(1, 20)
    header.writeUInt16LE(header.length, 52)
    return header
  }
  if (platform === 'darwin') {
    const header = Buffer.alloc(32)
    header.writeUInt32LE(0xfeedfacf, 0)
    header.writeUInt32LE(arch === 'arm64' ? 0x0100000c : 0x01000007, 4)
    header.writeUInt32LE(2, 12)
    return header
  }
  if (platform === 'win32') {
    const header = Buffer.alloc(0x60)
    header[0] = 0x4d
    header[1] = 0x5a
    header.writeUInt32LE(0x40, 0x3c)
    header.write('PE\0\0', 0x40, 'latin1')
    header.writeUInt16LE(arch === 'arm64' ? 0xaa64 : 0x8664, 0x44)
    header.writeUInt16LE(0x0002, 0x56)
    return header
  }
  throw new Error(`Unsupported target ${target}`)
}

function buildOrcadTemplateFixture(resourcesDir, targets) {
  const templateDir = join(resourcesDir, 'orcad-template')
  const commonSha256 = Object.fromEntries(
    orcadTemplateCommonFilenames(['out/mobile-web/index.html']).map((filename) => [
      filename,
      writeFileWithHash(
        join(templateDir, filename),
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
    const nativeHeader = binaryHeaderForTarget(target)
    const files = Object.fromEntries(
      orcadTemplateTargetFilenames(target).map((filename) => [
        filename,
        writeFileWithHash(
          join(templateDir, ORCAD_TEMPLATE_TARGETS_DIR, target, filename),
          markers[filename] ?? (isOrcadNativeBinaryArtifact(filename) ? nativeHeader : filename)
        )
      ])
    )
    manifestTargets[target] = { files }
  }
  writeFileSync(
    join(templateDir, ORCAD_TEMPLATE_MANIFEST_FILENAME),
    JSON.stringify({ schemaVersion: 3, commonSha256, targets: manifestTargets })
  )
}

function runIdentityCacheKeyStep({ skipDarwinArm64, standaloneBun }) {
  const scratchDir = makeTempDir('qualified-template-key-')
  const binDir = join(scratchDir, 'bin')
  const outputFile = join(scratchDir, 'github-output.txt')
  mkdirSync(binDir, { recursive: true })
  writeFileSync(outputFile, '', 'utf8')

  const fakeGit = `#!/usr/bin/env node
const args = process.argv.slice(2)
if (args.includes('HEAD:.github')) {
  process.stdout.write('1111111111111111111111111111111111111111\\n')
} else if (args.includes('HEAD')) {
  process.stdout.write('2222222222222222222222222222222222222222\\n')
} else {
  process.exit(1)
}
`
  const fakeDate = '#!/bin/sh\nprintf "20260401\\n"\n'
  writeFileSync(join(binDir, 'git'), fakeGit, 'utf8')
  writeFileSync(join(binDir, 'date'), fakeDate, 'utf8')
  chmodSync(join(binDir, 'git'), 0o755)
  chmodSync(join(binDir, 'date'), 0o755)

  const identityStep = findStep(QUALIFIED_WORKFLOW, 'cache', (step) => step.id === 'identity')
  const exprContext = {
    inputs: {
      skip_darwin_arm64: skipDarwinArm64,
      standalone_bun: standaloneBun,
      disable_cache: false
    }
  }
  const resolvedEnv = Object.fromEntries(
    Object.entries(identityStep.env ?? {}).map(([key, value]) => [
      key,
      String(resolveWorkflowValue(value, exprContext))
    ])
  )

  const result = spawnSync('bash', ['-euo', 'pipefail', '-c', identityStep.run], {
    cwd: scratchDir,
    env: {
      ...process.env,
      ...resolvedEnv,
      PATH: `${binDir}:${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
      GITHUB_OUTPUT: outputFile
    },
    encoding: 'utf8'
  })
  if (result.error) {
    throw result.error
  }
  expect(result.status).toBe(0)
  const keyLine = readFileSync(outputFile, 'utf8')
    .trim()
    .split(/\r?\n/)
    .find((line) => line.startsWith('key='))
  if (!keyLine) {
    throw new Error('Identity step did not emit key= in GITHUB_OUTPUT')
  }
  return keyLine.slice('key='.length)
}

describe('qualified-orcad-template.yml & node-server-tests.yml skip_darwin_arm64', () => {
  it('forwards skip_darwin_arm64 and excludes macos-15 from the persistence matrix only when true', () => {
    expect(QUALIFIED_WORKFLOW.on.workflow_call.inputs.skip_darwin_arm64).toMatchObject({
      type: 'boolean',
      default: false
    })
    expect(NODE_SERVER_WORKFLOW.on.workflow_call.inputs.skip_darwin_arm64).toMatchObject({
      type: 'boolean',
      default: false
    })
    expect(FOLDER_RELEASE_WORKFLOW.jobs['orcad-template'].with.skip_darwin_arm64).toBe(true)

    const qualifyForwardExpr = QUALIFIED_WORKFLOW.jobs.qualify.with.skip_darwin_arm64
    expect(resolveWorkflowValue(qualifyForwardExpr, { inputs: { skip_darwin_arm64: true } })).toBe(
      true
    )
    expect(resolveWorkflowValue(qualifyForwardExpr, { inputs: { skip_darwin_arm64: false } })).toBe(
      false
    )

    const matrix = NODE_SERVER_WORKFLOW.jobs.persistence.strategy.matrix
    const evaluateRunners = (skipDarwinArm64) => {
      const ctx = {
        inputs: { skip_darwin_arm64: skipDarwinArm64 },
        needs: { changes: { outputs: {} } }
      }
      const osList = resolveWorkflowValue(matrix.os, ctx)
      const excluded = new Set(
        (matrix.exclude ?? []).map((entry) => resolveWorkflowValue(entry.os, ctx)).filter(Boolean)
      )
      return osList.filter((runner) => !excluded.has(runner))
    }

    const fullRunners = evaluateRunners(false)
    expect(fullRunners).toEqual([
      'ubuntu-22.04',
      'ubuntu-24.04-arm',
      'macos-15',
      'macos-15-intel',
      'windows-2022',
      'windows-11-arm'
    ])
    expect(fullRunners).toContain('macos-15')

    const skippedRunners = evaluateRunners(true)
    expect(skippedRunners).toEqual([
      'ubuntu-22.04',
      'ubuntu-24.04-arm',
      'macos-15-intel',
      'windows-2022',
      'windows-11-arm'
    ])
    expect(skippedRunners).not.toContain('macos-15')
  })

  it('merges slots and enforces required slots excluding darwin-arm64 when skip_darwin_arm64=true, and all 8 targets when false', () => {
    const mergeStep = findStep(
      NODE_SERVER_WORKFLOW,
      'desktop_template',
      (step) => step.name === 'Merge the lanes and gate the full slot matrix'
    )

    const parsePrimaryRequireSlots = (skipDarwinArm64) => {
      const rendered = resolveWorkflowValue(mergeStep.run, {
        inputs: { skip_darwin_arm64: skipDarwinArm64 }
      })
      const commandLine = rendered
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.startsWith('pnpm build:orcad-prebuilds --require-slots'))
      if (!commandLine) {
        throw new Error(`Missing primary --require-slots line in rendered step:\n${rendered}`)
      }
      const tokens = commandLine.split(/\s+/).slice(2)
      return requestedSlots(['node', 'build-orcad-prebuilds.mjs', ...tokens])
    }

    const requiredWhenSkipped = parsePrimaryRequireSlots(true)
    const requiredWhenFull = parsePrimaryRequireSlots(false)

    expect([...requiredWhenSkipped].sort()).toEqual([...SEVEN_TARGETS].sort())
    expect(requiredWhenSkipped).toHaveLength(7)
    expect(requiredWhenSkipped).not.toContain('darwin-arm64')

    expect([...requiredWhenFull].sort()).toEqual([...ORCAD_TEMPLATE_TARGETS].sort())
    expect(requiredWhenFull).toHaveLength(8)
    expect(requiredWhenFull).toContain('darwin-arm64')

    const scratchDir = makeTempDir('qualified-template-merge-')
    const lanesDir = join(scratchDir, 'lanes')
    const sevenLaneDirs = SEVEN_TARGETS.map((slot) => buildSlotFixtureTree(lanesDir, slot))
    const mergedSevenDir = join(scratchDir, 'merged-seven')
    const mergedSeven = mergeOrcadPrebuildTrees(sevenLaneDirs, mergedSevenDir)

    expect(Object.keys(mergedSeven.slots).sort()).toEqual([...SEVEN_TARGETS].sort())
    expect(findSlotProblems(mergedSeven, mergedSevenDir, requiredWhenSkipped)).toEqual([])
    expect(findSlotProblems(mergedSeven, mergedSevenDir, requiredWhenFull)).toEqual([
      'darwin-arm64: not built'
    ])

    const darwinArm64LaneDir = buildSlotFixtureTree(lanesDir, 'darwin-arm64')
    const mergedFullDir = join(scratchDir, 'merged-full')
    const mergedFull = mergeOrcadPrebuildTrees(
      [...sevenLaneDirs, darwinArm64LaneDir],
      mergedFullDir
    )

    expect(Object.keys(mergedFull.slots).sort()).toEqual([...ORCAD_TEMPLATE_TARGETS].sort())
    expect(findSlotProblems(mergedFull, mergedFullDir, requiredWhenFull)).toEqual([])
  })

  it('selects and validates 7-target template without darwin-arm64 when skip_darwin_arm64=true and full 8 targets when false', () => {
    const buildStep = findStep(
      NODE_SERVER_WORKFLOW,
      'desktop_template',
      (step) => step.name === 'Build desktop orcad template'
    )
    const parseTemplateTargets = (skipDarwinArm64) => {
      const rendered = resolveWorkflowValue(buildStep.run, {
        inputs: { skip_darwin_arm64: skipDarwinArm64 }
      }).trim()
      const tokens = rendered.split(/\s+/).slice(2)
      return requestedTemplateTargets(['node', 'build-orcad-template.mjs', ...tokens])
    }

    expect([...parseTemplateTargets(true)].sort()).toEqual([...SEVEN_TARGETS].sort())
    expect(parseTemplateTargets(true)).not.toContain('darwin-arm64')
    expect([...parseTemplateTargets(false)].sort()).toEqual([...ORCAD_TEMPLATE_TARGETS].sort())
    expect(parseTemplateTargets(false)).toContain('darwin-arm64')

    const validateStep = findStep(QUALIFIED_WORKFLOW, 'cache', (step) => step.id === 'validate')
    const targetsEnvWhenSkipped = String(
      resolveWorkflowValue(validateStep.env.ORCA_ORCAD_TEMPLATE_TARGETS, {
        inputs: { skip_darwin_arm64: true }
      })
    )
    const targetsEnvWhenFull = String(
      resolveWorkflowValue(validateStep.env.ORCA_ORCAD_TEMPLATE_TARGETS, {
        inputs: { skip_darwin_arm64: false }
      })
    )

    expect(targetsEnvWhenSkipped.split(',').sort()).toEqual([...SEVEN_TARGETS].sort())
    expect(targetsEnvWhenFull).toBe('')

    const sevenOutDir = makeTempDir('qualified-template-seven-')
    buildOrcadTemplateFixture(sevenOutDir, SEVEN_TARGETS)

    vi.stubEnv('ORCA_REQUIRE_ORCAD_TEMPLATE', undefined)
    vi.stubEnv('ORCA_ORCAD_TEMPLATE_TARGETS', targetsEnvWhenSkipped)
    expect(() => verifyPackagedOrcadTemplate(sevenOutDir)).not.toThrow()

    vi.stubEnv('ORCA_ORCAD_TEMPLATE_TARGETS', targetsEnvWhenFull)
    expect(() => verifyPackagedOrcadTemplate(sevenOutDir)).toThrow(
      /target manifest inventory mismatch/
    )

    const fullOutDir = makeTempDir('qualified-template-full-')
    buildOrcadTemplateFixture(fullOutDir, ORCAD_TEMPLATE_TARGETS)

    vi.stubEnv('ORCA_ORCAD_TEMPLATE_TARGETS', targetsEnvWhenFull)
    expect(() => verifyPackagedOrcadTemplate(fullOutDir)).not.toThrow()

    vi.stubEnv('ORCA_ORCAD_TEMPLATE_TARGETS', targetsEnvWhenSkipped)
    expect(() => verifyPackagedOrcadTemplate(fullOutDir)).toThrow(
      /target manifest inventory mismatch/
    )
  })

  // The identity step is a bash script that only runs on the workflow's Linux runner.
  it.skipIf(process.platform === 'win32')(
    'isolates 7-target and full-target cache keys in the real cache identity, restore, and save steps',
    () => {
      const nodeFullKey = runIdentityCacheKeyStep({ skipDarwinArm64: false, standaloneBun: false })
      const nodeSevenKey = runIdentityCacheKeyStep({ skipDarwinArm64: true, standaloneBun: false })
      const bunFullKey = runIdentityCacheKeyStep({ skipDarwinArm64: false, standaloneBun: true })
      const bunSevenKey = runIdentityCacheKeyStep({ skipDarwinArm64: true, standaloneBun: true })

      expect(nodeSevenKey).not.toBe(nodeFullKey)
      expect(nodeFullKey).toContain('-node-github-hosted-111111')
      expect(nodeFullKey).not.toContain('no-darwin-arm64')
      expect(nodeSevenKey).toContain('-node-github-hosted-no-darwin-arm64-111111')

      expect(bunSevenKey).not.toBe(bunFullKey)
      expect(bunFullKey).toContain('-bun-github-hosted-111111')
      expect(bunSevenKey).toContain('-bun-github-hosted-no-darwin-arm64-111111')
      expect(new Set([nodeFullKey, nodeSevenKey, bunFullKey, bunSevenKey]).size).toBe(4)

      const restoreStep = findStep(QUALIFIED_WORKFLOW, 'cache', (step) => step.id === 'restore')
      const saveStep = findStep(QUALIFIED_WORKFLOW, 'save', (step) =>
        String(step.uses ?? '').startsWith('actions/cache/save')
      )
      expect(restoreStep.with.key).toBe('${{ steps.identity.outputs.key }}')
      expect(QUALIFIED_WORKFLOW.jobs.cache.outputs.key).toBe('${{ steps.identity.outputs.key }}')
      expect(saveStep.with.key).toBe('${{ needs.cache.outputs.key }}')
    }
  )
})
