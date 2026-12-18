import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'

const require = createRequire(import.meta.url)
const electronBuilderNativeRebuild = require('./electron-builder-native-rebuild.cjs')
const { buildNativeRebuildArgs, runElectronBuilderNativeRebuild } = electronBuilderNativeRebuild
const electronBuilderConfig = require('../../../electron-builder.config.cjs')
const {
  nativeBuildEntryName,
  nativeRuntimeModules,
  nodePtyBuildArtifactPaths
} = require('../../native-build/node-addons/native-build-entry.cjs')
const {
  CYGWIN_BREAKAWAY_MARKER,
  NATIVE_HOST_JOB_MARKER
} = require('../../native-build/node-addons/node-pty-job-ownership.cjs')
const {
  CONTRACT_VERSION_EXPORT_MARKER,
  FAIL_CLOSED_ERROR_MARKER
} = require('../../native-build/windows/windows-registry-contract.cjs')

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const REBUILD_NATIVE_DEPS_SCRIPT = resolve(
  REPO_ROOT,
  'config/scripts/native-build/node-addons/rebuild-native-deps.mjs'
)
const WORKFLOW = parseYaml(
  readFileSync(join(REPO_ROOT, '.github/workflows/folder-git-release.yml'), 'utf8')
)
const ELECTRON_VERSION = JSON.parse(
  readFileSync(join(REPO_ROOT, 'node_modules/electron/package.json'), 'utf8')
).version
const tempDirs = []

function newline(lines) {
  return `${lines.join('\n')}\n`
}

function conptyAddonBinary() {
  return Buffer.concat([CYGWIN_BREAKAWAY_MARKER, Buffer.from('\0'), NATIVE_HOST_JOB_MARKER])
}

function makeTempDir(prefix) {
  const base = process.env.TMPDIR ?? join(process.cwd(), '.tmp')
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function getPackageWindowsStep() {
  const step = (WORKFLOW.jobs?.windows?.steps ?? []).find(
    (entry) => entry.name === 'Package Windows x64'
  )
  if (!step) {
    throw new Error('Missing "Package Windows x64" step in folder-git-release.yml')
  }
  return step
}

function reusePreparedRuntimeEnv() {
  const step = getPackageWindowsStep()
  return { ORCA_REUSE_PREPARED_NATIVE_RUNTIME: String(step.env.ORCA_REUSE_PREPARED_NATIVE_RUNTIME) }
}

function electronPlatformPathFor(targetPlatform) {
  if (targetPlatform === 'darwin') {
    return 'Electron.app/Contents/MacOS/Electron'
  }
  return targetPlatform === 'win32' ? 'electron.exe' : 'electron'
}

function writeJson(filePath, value) {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify(value), 'utf8')
}

function writeFile(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, content, 'utf8')
}

function posixElectronScript(probeLogPath) {
  return newline([
    '#!/bin/sh',
    `printf 'run_as_node=%s\\n' "$ELECTRON_RUN_AS_NODE" >> "${probeLogPath}"`,
    `exec "${process.execPath}" "$@"`
  ])
}

function writeFakeElectronBinary(fakeElectronPath, probeLogPath, targetPlatform) {
  mkdirSync(dirname(fakeElectronPath), { recursive: true })
  if (targetPlatform === 'win32') {
    if (process.platform !== 'win32') {
      writeFileSync(fakeElectronPath, 'win32-electron-placeholder', 'utf8')
      return
    }
    try {
      linkSync(process.execPath, fakeElectronPath)
    } catch {
      copyFileSync(process.execPath, fakeElectronPath)
    }
    return
  }
  writeFileSync(fakeElectronPath, posixElectronScript(probeLogPath), 'utf8')
  chmodSync(fakeElectronPath, 0o755)
}

function writeFixtureElectronInstaller({
  fixtureDir,
  behavior,
  targetPlatform,
  probeLogPath,
  installerLogPath
}) {
  const installerPath = join(
    fixtureDir,
    'config/scripts/electron-installation/platform-layout/install-electron-package-binary.mjs'
  )
  if (behavior === 'fail') {
    writeFile(
      installerPath,
      newline([
        "import { appendFileSync } from 'node:fs'",
        `appendFileSync(${JSON.stringify(installerLogPath)}, 'install-failed\\n')`,
        "console.error('[fixture-installer] simulated offline Electron binary install failure')",
        'process.exit(1)'
      ])
    )
    return
  }
  const platformPath = electronPlatformPathFor(targetPlatform)
  const installBinary =
    targetPlatform === 'win32'
      ? process.platform === 'win32'
        ? 'copyFileSync(process.execPath, executablePath)'
        : "writeFileSync(executablePath, 'win32-electron-placeholder', 'utf8')"
      : newline([
          `writeFileSync(executablePath, ${JSON.stringify(posixElectronScript(probeLogPath))}, 'utf8')`,
          'chmodSync(executablePath, 0o755)'
        ]).trimEnd()
  writeFile(
    installerPath,
    newline([
      "import { appendFileSync, chmodSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs'",
      "import { dirname, join } from 'node:path'",
      'const electronDir = join(process.cwd(), "node_modules", "electron")',
      'const distDir = join(electronDir, "dist")',
      `const platformPath = ${JSON.stringify(platformPath)}`,
      'const executablePath = join(distDir, platformPath)',
      'mkdirSync(dirname(executablePath), { recursive: true })',
      `writeFileSync(join(distDir, 'version'), ${JSON.stringify(`v${ELECTRON_VERSION}\n`)}, 'utf8')`,
      "writeFileSync(join(electronDir, 'path.txt'), platformPath, 'utf8')",
      installBinary,
      `appendFileSync(${JSON.stringify(installerLogPath)}, \`installed=\${process.env.ELECTRON_INSTALL_PLATFORM ?? ''}-\${process.env.ELECTRON_INSTALL_ARCH ?? ''}\\n\`)`
    ])
  )
}

function writeWindowsNativeModuleFixtures(fixtureDir) {
  const processTreeIndex = newline([
    'exports.supportedProcessDataFlags = 4',
    'exports.getProcessCreationTime = () => 1',
    'exports.getSnapshotProcessCreationTime = () => 1'
  ])
  const indexes = {
    '@orca/windows-notifications': "exports.getFocusAssistState = () => 'off'\n",
    '@orca/windows-registry': "exports.HK = { CU: 'HKCU' }\nexports.getRegistryKey = () => ({})\n",
    '@orca/windows-security': newline([
      "exports.currentUserSid = () => 'S-1-5-21-test'",
      "exports.hasNativeExport = (name) => ['tcpClientOwnerAsync', 'compareAndWriteGenericCredential', 'dpapiUnprotectData'].includes(name)"
    ]),
    '@vscode/windows-process-tree': processTreeIndex
  }
  for (const [name, index] of Object.entries(indexes)) {
    const dir = join(fixtureDir, 'node_modules', name)
    writeJson(join(dir, 'package.json'), { name, version: '1.0.0', main: 'index.js' })
    writeFile(join(dir, 'index.js'), index)
  }
  writeFile(
    join(
      fixtureDir,
      'node_modules/@orca/windows-registry/build/Release/orca_windows_registry.node'
    ),
    Buffer.concat([FAIL_CLOSED_ERROR_MARKER, Buffer.from('\0'), CONTRACT_VERSION_EXPORT_MARKER])
  )
}

function createPreparedRuntimeFixture({
  targetPlatform = process.platform,
  targetArch = process.arch,
  includeElectronBinary = true,
  electronInstallerBehavior = null,
  nodePtyBuildLayout = 'release',
  missingNodePtyArtifacts = [],
  includeConptyThirdParty = targetPlatform === 'win32',
  missingConptyThirdPartyFiles = [],
  nodePtyUtilsSource = null
} = {}) {
  const fixtureDir = makeTempDir('electron-builder-native-rebuild-')
  const probeLogPath = join(fixtureDir, 'electron-probe.log')
  const installerLogPath = join(fixtureDir, 'electron-installer.log')
  const missingArtifacts = new Set(missingNodePtyArtifacts)
  const missingThirdParty = new Set(missingConptyThirdPartyFiles)

  const rootPkg = { name: 'fixture', version: '1.0.0', dependencies: { 'node-pty': '1.1.0' } }
  writeJson(join(fixtureDir, 'package.json'), rootPkg)

  const electronDir = join(fixtureDir, 'node_modules/electron')
  const electronDistDir = join(electronDir, 'dist')
  mkdirSync(electronDistDir, { recursive: true })
  writeJson(join(electronDir, 'package.json'), { name: 'electron', version: ELECTRON_VERSION })
  writeFile(join(electronDistDir, 'version'), `v${ELECTRON_VERSION}\n`)
  const platformPath = electronPlatformPathFor(targetPlatform)
  writeFile(join(electronDir, 'path.txt'), platformPath)
  if (includeElectronBinary) {
    writeFakeElectronBinary(join(electronDistDir, platformPath), probeLogPath, targetPlatform)
  }

  writeFile(join(fixtureDir, 'config/patches/node-pty@1.1.0.patch'), 'patch\n')
  mkdirSync(join(fixtureDir, 'config/scripts'), { recursive: true })
  symlinkSync(
    join(REPO_ROOT, 'config/scripts/native-build'),
    join(fixtureDir, 'config/scripts/native-build'),
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  if (electronInstallerBehavior) {
    writeFixtureElectronInstaller({
      fixtureDir,
      behavior: electronInstallerBehavior,
      targetPlatform,
      probeLogPath,
      installerLogPath
    })
  }

  const nodePtyDir = join(fixtureDir, 'node_modules/node-pty')
  const nodePtyPkg = { name: 'node-pty', version: '1.1.0', main: 'index.js', gypfile: true }
  writeJson(join(nodePtyDir, 'package.json'), nodePtyPkg)
  writeFile(join(nodePtyDir, 'index.js'), 'module.exports = {}\n')
  // Malformed binding.gyp guarantees an immediate offline failure if @electron/rebuild runs.
  writeFile(join(nodePtyDir, 'binding.gyp'), '{ invalid gyp fixture')

  const buildSubdir =
    nodePtyBuildLayout === 'shared-entry'
      ? nativeBuildEntryName('node-pty', { platform: targetPlatform, arch: targetArch })
      : 'Release'
  const buildDir = join(nodePtyDir, 'build', buildSubdir)

  const defaultUtilsSource = newline([
    "const { appendFileSync } = require('node:fs')",
    'exports.loadNativeModule = () => {',
    `  appendFileSync(${JSON.stringify(probeLogPath)}, \`run_as_node=\${process.env.ELECTRON_RUN_AS_NODE ?? ''}\\n\`)`,
    '  return {',
    `    dir: ${JSON.stringify(`../build/${buildSubdir}/`)},`,
    '    module: {',
    '      listJobProcessIds() { return [] },',
    '      terminateJob() {},',
    '      assignCurrentProcessToJob() {},',
    '      assignCurrentProcessToStrictJob() {}',
    '    }',
    '  }',
    '}'
  ])
  writeFile(join(nodePtyDir, 'lib/utils.js'), nodePtyUtilsSource ?? defaultUtilsSource)

  const requiredArtifacts =
    targetPlatform === 'win32'
      ? [
          ['conpty.node', conptyAddonBinary()],
          ['conpty/conpty.dll', Buffer.from('prepared-conpty-dll')],
          ['conpty/OpenConsole.exe', Buffer.from('prepared-openconsole-exe')]
        ]
      : targetPlatform === 'darwin'
        ? [
            ['pty.node', Buffer.from('prepared-electron-pty-addon')],
            ['spawn-helper', Buffer.from('prepared-spawn-helper')]
          ]
        : [['pty.node', Buffer.from('prepared-electron-pty-addon')]]

  for (const [relPath, content] of requiredArtifacts) {
    if (missingArtifacts.has(relPath)) {
      continue
    }
    const targetPath = join(buildDir, relPath)
    mkdirSync(dirname(targetPath), { recursive: true })
    writeFileSync(targetPath, content)
  }

  if (includeConptyThirdParty) {
    const conptyPayloadDir = join(nodePtyDir, 'third_party/conpty/1.22.0', `win10-${targetArch}`)
    mkdirSync(conptyPayloadDir, { recursive: true })
    for (const filename of ['conpty.dll', 'OpenConsole.exe']) {
      if (!missingThirdParty.has(filename)) {
        writeFileSync(join(conptyPayloadDir, filename), `third-party-${filename}`, 'utf8')
      }
    }
  }
  if (targetPlatform === 'win32') {
    writeWindowsNativeModuleFixtures(fixtureDir)
  }
  return { fixtureDir, nodePtyDir, probeLogPath, installerLogPath }
}

function buildOfflineRebuildEnv(fixtureDir, envOverrides = {}) {
  const environment = {
    ...process.env,
    CI: 'true',
    npm_config_nodedir: join(fixtureDir, 'offline-missing-nodedir'),
    ...envOverrides
  }
  delete environment.ORCA_FORCE_NATIVE_REBUILD
  if (envOverrides.ORCA_REUSE_PREPARED_NATIVE_RUNTIME === undefined) {
    delete environment.ORCA_REUSE_PREPARED_NATIVE_RUNTIME
  }
  return environment
}

function runBeforeBuild(
  fixtureDir,
  envOverrides,
  { targetPlatform = process.platform, targetArch = process.arch } = {}
) {
  const invocations = []
  let rebuildInvocation = null
  let rebuildResult = null
  const environment = buildOfflineRebuildEnv(fixtureDir, envOverrides)
  const returnValue = runElectronBuilderNativeRebuild(
    { platform: { nodeName: targetPlatform }, arch: targetArch },
    (executable, args) => {
      invocations.push({ executable, args })
      if (args[0] !== 'config/scripts/native-build/node-addons/rebuild-native-deps.mjs') {
        return ''
      }
      rebuildInvocation = { executable, args }
      const scriptPath = resolve(REPO_ROOT, args[0])
      rebuildResult = spawnSync(executable, [scriptPath, ...args.slice(1)], {
        cwd: fixtureDir,
        env: environment,
        encoding: 'utf8'
      })
      if (rebuildResult.error) {
        throw rebuildResult.error
      }
      return rebuildResult.stdout
    },
    { environment, hostPlatform: process.platform, hostArch: process.arch }
  )
  return { returnValue, invocations, rebuildInvocation, rebuildResult }
}

function runWin32Rebuild(fixtureDir, envOverrides) {
  const args = [REBUILD_NATIVE_DEPS_SCRIPT, '--platform=win32', '--arch=x64']
  return spawnSync(process.execPath, args, {
    cwd: fixtureDir,
    env: buildOfflineRebuildEnv(fixtureDir, envOverrides),
    encoding: 'utf8'
  })
}

const HOST_MISSING_ARTIFACT_CASES =
  process.platform === 'win32'
    ? [
        ['conpty.node', 'release'],
        ['conpty/conpty.dll', 'shared-entry'],
        ['conpty/OpenConsole.exe', 'shared-entry']
      ]
    : process.platform === 'darwin'
      ? [
          ['pty.node', 'release'],
          ['spawn-helper', 'release']
        ]
      : [['pty.node', 'release']]

describe('electron-builder-native-rebuild.cjs & folder-git-release.yml', () => {
  it('wires folder-git-release.yml to prepare Electron native runtime and reuse it in electron-builder beforeBuild', () => {
    const packageStep = getPackageWindowsStep()
    expect(packageStep.env?.ORCA_REUSE_PREPARED_NATIVE_RUNTIME).toBe('1')
    const runScript = String(packageStep.run ?? '')
    const ensureIndex = runScript.indexOf(
      'node config/scripts/native-build/node-addons/ensure-native-runtime.mjs --runtime=electron'
    )
    const builderIndex = runScript.indexOf(
      'pnpm exec electron-builder --config config/electron-builder.config.cjs --win --x64 --publish never'
    )
    expect(ensureIndex).toBeGreaterThanOrEqual(0)
    expect(builderIndex).toBeGreaterThan(ensureIndex)
    expect(electronBuilderConfig.beforeBuild).toBe(electronBuilderNativeRebuild)
    expect(electronBuilderConfig.npmRebuild).toBe(true)
  })

  it('invokes Windows beforeBuild hooks and omits --force when ORCA_REUSE_PREPARED_NATIVE_RUNTIME=1 matches a win32-x64 host', () => {
    const calls = []
    const result = runElectronBuilderNativeRebuild(
      { platform: { nodeName: 'win32' }, arch: 'x64' },
      (executable, args) => calls.push({ executable, args }),
      { environment: reusePreparedRuntimeEnv(), hostPlatform: 'win32', hostArch: 'x64' }
    )
    expect(result).toBe(false)
    expect(calls).toEqual([
      {
        executable: process.execPath,
        args: ['config/scripts/native-build/windows/build-windows-cli-launcher.mjs']
      },
      {
        executable: process.execPath,
        args: ['config/scripts/native-build/windows/build-windows-agent-hook.mjs', '--arch', 'x64']
      },
      {
        executable: process.execPath,
        args: [
          'config/scripts/native-build/node-addons/rebuild-native-deps.mjs',
          '--platform=win32',
          '--arch=x64'
        ]
      }
    ])
  })

  it('appends --force when reuse env is unset or target platform/arch differs from host', () => {
    const reuseEnv = { ORCA_REUSE_PREPARED_NATIVE_RUNTIME: '1' }
    expect(
      buildNativeRebuildArgs(
        { platform: { nodeName: 'win32' }, arch: 'x64' },
        { environment: {}, hostPlatform: 'win32', hostArch: 'x64' }
      )
    ).toContain('--force')
    expect(
      buildNativeRebuildArgs(
        { platform: { nodeName: 'win32' }, arch: 'arm64' },
        {
          environment: { ...reuseEnv, ORCA_WINDOWS_ARM64_BUILD: '1' },
          hostPlatform: 'win32',
          hostArch: 'x64'
        }
      )
    ).toContain('--force')
    expect(
      buildNativeRebuildArgs(
        { platform: { nodeName: 'win32' }, arch: 'x64' },
        { environment: reuseEnv, hostPlatform: 'linux', hostArch: 'x64' }
      )
    ).toContain('--force')
  })

  it('requires win32 ConPTY artifacts and exercises --platform=win32 ConPTY restoration and cross-host guard', () => {
    expect(nativeRuntimeModules('win32')).toEqual([
      'node-pty',
      '@orca/windows-notifications',
      '@orca/windows-power',
      '@orca/windows-registry',
      '@orca/windows-security',
      '@vscode/windows-process-tree'
    ])
    const completeWin32 = createPreparedRuntimeFixture({
      targetPlatform: 'win32',
      targetArch: 'x64',
      missingNodePtyArtifacts: ['conpty/conpty.dll', 'conpty/OpenConsole.exe']
    })
    const expectedWin32Paths = nodePtyBuildArtifactPaths(completeWin32.nodePtyDir, 'win32')
    expect(expectedWin32Paths).toEqual([
      join(completeWin32.nodePtyDir, 'build/Release/conpty.node'),
      join(completeWin32.nodePtyDir, 'build/Release/conpty/conpty.dll'),
      join(completeWin32.nodePtyDir, 'build/Release/conpty/OpenConsole.exe')
    ])
    expect(expectedWin32Paths.filter((artifactPath) => !existsSync(artifactPath))).toEqual([
      join(completeWin32.nodePtyDir, 'build/Release/conpty/conpty.dll'),
      join(completeWin32.nodePtyDir, 'build/Release/conpty/OpenConsole.exe')
    ])

    const win32Run = runWin32Rebuild(completeWin32.fixtureDir, reusePreparedRuntimeEnv())
    expect(win32Run.stdout).toContain(
      '[rebuild] Restored node-pty ConPTY runtime files for win10-x64.'
    )
    expect(expectedWin32Paths.every((artifactPath) => existsSync(artifactPath))).toBe(true)
    if (process.platform === 'win32' && process.arch === 'x64') {
      expect(win32Run.status).toBe(0)
      expect(win32Run.stdout).toContain(
        '[rebuild] Native modules already load in Electron; skipping rebuild.'
      )
      expect(readFileSync(completeWin32.probeLogPath, 'utf8')).toContain('run_as_node=1')
    } else {
      expect(win32Run.status).not.toBe(0)
      expect(win32Run.stdout).not.toContain('skipping rebuild')
      expect(win32Run.stdout).toContain('[rebuild] Forcing native rebuild for win32-x64.')
    }
  })

  it.each(['conpty.dll', 'OpenConsole.exe'])(
    'fails --platform=win32 before skipping rebuild when ConPTY runtime file %s is missing from third_party',
    (missingFile) => {
      const { fixtureDir } = createPreparedRuntimeFixture({
        targetPlatform: 'win32',
        targetArch: 'x64',
        missingNodePtyArtifacts: ['conpty/conpty.dll', 'conpty/OpenConsole.exe'],
        missingConptyThirdPartyFiles: [missingFile]
      })
      const result = runWin32Rebuild(fixtureDir, reusePreparedRuntimeEnv())
      expect(result.status).not.toBe(0)
      expect(result.stdout).not.toContain('skipping rebuild')
      expect(result.stderr).toContain('node-pty is missing')
      expect(result.stderr).toContain(missingFile)
    }
  )

  it(`records prepared runtime hit and skips secondary rebuild on current host (${process.platform}-${process.arch}) when prepared artifacts are complete`, () => {
    const { fixtureDir, probeLogPath } = createPreparedRuntimeFixture()
    const run = runBeforeBuild(fixtureDir, reusePreparedRuntimeEnv())
    expect(run.returnValue).toBe(false)
    expect(run.invocations).toHaveLength(process.platform === 'win32' ? 3 : 1)
    expect(run.rebuildInvocation?.args).not.toContain('--force')
    expect(run.rebuildResult?.status).toBe(0)
    expect(run.rebuildResult?.stdout).toContain(
      '[rebuild] Native modules already load in Electron; skipping rebuild.'
    )
    expect(existsSync(probeLogPath)).toBe(true)
    expect(readFileSync(probeLogPath, 'utf8')).toContain('run_as_node=1')
  })

  it.each(HOST_MISSING_ARTIFACT_CASES)(
    `enters rebuild path on current host (${process.platform}-${process.arch}) when required node-pty artifact %s is missing`,
    (missingArtifact, nodePtyBuildLayout) => {
      const { fixtureDir } = createPreparedRuntimeFixture({
        nodePtyBuildLayout,
        missingNodePtyArtifacts: [missingArtifact]
      })
      const { rebuildInvocation, rebuildResult } = runBeforeBuild(
        fixtureDir,
        reusePreparedRuntimeEnv()
      )
      expect(rebuildInvocation?.args).not.toContain('--force')
      expect(rebuildResult?.status).not.toBe(0)
      expect(rebuildResult?.stdout).not.toContain('skipping rebuild')
      expect(rebuildResult?.stdout).toContain(
        '[rebuild] Patched node-pty build artifacts are missing; rebuilding from source.'
      )
    }
  )

  it.each([
    [
      'ABI load failure',
      'exports.loadNativeModule = () => { throw new Error("NODE_MODULE_VERSION mismatch") }\n',
      'NODE_MODULE_VERSION mismatch',
      false
    ],
    [
      'unpatched upstream prebuild path',
      `exports.loadNativeModule = () => ({ dir: "../prebuilds/${process.platform}-${process.arch}/", module: { listJobProcessIds() { return [] }, terminateJob() {}, assignCurrentProcessToJob() {}, assignCurrentProcessToStrictJob() {} } })\n`,
      'expected build/Release',
      true
    ]
  ])(
    `does not treat an unusable prepared runtime (%s) on current host (${process.platform}-${process.arch}) as a hit`,
    (_scenario, nodePtyUtilsSource, expectedDiagnostic, createPrebuildAddon) => {
      const { fixtureDir, nodePtyDir } = createPreparedRuntimeFixture({ nodePtyUtilsSource })
      if (createPrebuildAddon && process.platform === 'win32') {
        writeFile(
          join(nodePtyDir, 'prebuilds', `${process.platform}-${process.arch}/conpty.node`),
          conptyAddonBinary()
        )
      }
      const { rebuildResult } = runBeforeBuild(fixtureDir, reusePreparedRuntimeEnv())
      expect(rebuildResult?.status).not.toBe(0)
      expect(rebuildResult?.stdout).not.toContain('skipping rebuild')
      expect(rebuildResult?.stdout).toContain(
        '[rebuild] Rebuilding failed native modules: node-pty'
      )
      expect(rebuildResult?.stdout).toContain(expectedDiagnostic)
    }
  )

  it(`retries Electron binary installation and reaches prepared runtime hit on current host (${process.platform}-${process.arch}) when installer restores Electron`, () => {
    const { fixtureDir, probeLogPath, installerLogPath } = createPreparedRuntimeFixture({
      includeElectronBinary: false,
      electronInstallerBehavior: 'install'
    })
    const { rebuildResult } = runBeforeBuild(fixtureDir, reusePreparedRuntimeEnv())
    expect(rebuildResult?.status).toBe(0)
    expect(rebuildResult?.stdout).toContain(
      '[rebuild] Electron package binary is missing; installing Electron package binary.'
    )
    expect(rebuildResult?.stdout).toContain(
      '[rebuild] Native modules already load in Electron; skipping rebuild.'
    )
    expect(readFileSync(installerLogPath, 'utf8')).toContain(
      `installed=${process.platform}-${process.arch}`
    )
    expect(readFileSync(probeLogPath, 'utf8')).toContain('run_as_node=1')
  })

  it(`fails with Electron install diagnostics without skipping rebuild on current host (${process.platform}-${process.arch}) when Electron binary is missing and install retry fails`, () => {
    const { fixtureDir, installerLogPath } = createPreparedRuntimeFixture({
      includeElectronBinary: false,
      electronInstallerBehavior: 'fail'
    })
    const { rebuildResult } = runBeforeBuild(fixtureDir, reusePreparedRuntimeEnv())
    expect(rebuildResult?.status).toBe(1)
    expect(rebuildResult?.stdout).not.toContain('skipping rebuild')
    expect(rebuildResult?.stdout).toContain(
      '[rebuild] Electron package binary is missing; installing Electron package binary.'
    )
    expect(rebuildResult?.stderr).toContain('[rebuild] Electron install retry failed:')
    expect(rebuildResult?.stderr).toContain('[rebuild] Electron install diagnostics:')
    expect(readFileSync(installerLogPath, 'utf8')).toContain('install-failed')
  })

  it(`forces rebuild on current host (${process.platform}-${process.arch}) even with complete prepared artifacts when ORCA_REUSE_PREPARED_NATIVE_RUNTIME is unset`, () => {
    const { fixtureDir } = createPreparedRuntimeFixture()
    const { rebuildInvocation, rebuildResult } = runBeforeBuild(fixtureDir, {
      ORCA_REUSE_PREPARED_NATIVE_RUNTIME: undefined
    })
    expect(rebuildInvocation?.args).toContain('--force')
    expect(rebuildResult?.status).not.toBe(0)
    expect(rebuildResult?.stdout).not.toContain('skipping rebuild')
    expect(rebuildResult?.stdout).toContain(
      `[rebuild] Forcing native rebuild for ${process.platform}-${process.arch}.`
    )
  })
})
