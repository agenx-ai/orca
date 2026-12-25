import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const WORKFLOW_PATH = join(REPO_ROOT, '.github/workflows/folder-git-release.yml')
const ROOT_PACKAGE_JSON_PATH = join(REPO_ROOT, 'package.json')
const WORKFLOW = parseYaml(readFileSync(WORKFLOW_PATH, 'utf8'))
const REQUIRED_WINDOWS_ASSETS = [
  'orca-windows-setup.exe',
  'orca-windows-setup.exe.blockmap',
  'latest.yml',
  'stable.yml'
]
const tempDirs = []
const activeServers = []

function makeTempDir(prefix) {
  const base = process.env.TMPDIR ?? join(process.cwd(), '.tmp')
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const server of activeServers.splice(0)) {
    server.closeAllConnections()
    await new Promise((resolveClose) => server.close(resolveClose))
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function normalizeNeeds(needs) {
  return needs ? (Array.isArray(needs) ? needs : [needs]) : []
}

function findStep(jobName, stepName) {
  const job = WORKFLOW.jobs?.[jobName]
  const index = (job?.steps ?? []).findIndex((step) => step.name === stepName)
  if (index === -1) {
    throw new Error(`Missing step "${stepName}" in job ${jobName}`)
  }
  return { index, step: job.steps[index] }
}

function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')
  return new RegExp(`^${escaped}$`)
}

function readRequestBody(req) {
  const chunks = []
  return new Promise((resolveBody, rejectBody) => {
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolveBody(Buffer.concat(chunks)))
    req.on('error', rejectBody)
  })
}

async function startFakeGitHubServer({ initialReleases = [], pageSize = 2 } = {}) {
  let nextReleaseId = 100
  const releases = initialReleases.map((entry) => ({
    id: entry.id ?? (nextReleaseId += 1),
    tag_name: entry.tag_name,
    draft: entry.draft ?? true,
    name: entry.name ?? entry.tag_name.replace(/^v/, ''),
    body: entry.body ?? '',
    assets: new Map(Object.entries(entry.assets ?? {}))
  }))
  const events = []
  const send = (res, status, payload, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers })
    res.end(JSON.stringify(payload))
  }
  const releaseResponse = ({ id, tag_name, draft, name, body }) => ({
    id,
    tag_name,
    draft,
    name,
    body
  })
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const body = (await readRequestBody(req)).toString('utf8')
    const method = req.method ?? 'GET'
    const list = /^\/repos\/([^/]+)\/([^/]+)\/releases$/.exec(url.pathname)
    if (method === 'GET' && list) {
      const page = Number.parseInt(url.searchParams.get('page') ?? '1', 10)
      const start = (page - 1) * pageSize
      const slice = releases.slice(start, start + pageSize)
      const headers = {}
      if (start + pageSize < releases.length) {
        const next = new URL(url.toString())
        next.searchParams.set('page', String(page + 1))
        headers.link = `<${next.pathname}${next.search}>; rel="next"`
      }
      return send(
        res,
        200,
        slice.map((entry) => releaseResponse(entry)),
        headers
      )
    }
    if (method === 'POST' && list) {
      const payload = JSON.parse(body)
      const created = {
        id: (nextReleaseId += 1),
        tag_name: payload.tag_name,
        draft: Boolean(payload.draft),
        name: payload.name ?? '',
        body: payload.body ?? '',
        assets: new Map()
      }
      releases.push(created)
      events.push({
        type: 'create-release',
        id: created.id,
        tag: created.tag_name,
        draft: created.draft,
        name: created.name,
        body: created.body
      })
      return send(res, 201, releaseResponse(created))
    }
    const upload = /^\/uploads\/repos\/([^/]+)\/([^/]+)\/releases\/(\d+)\/assets$/.exec(
      url.pathname
    )
    if (method === 'POST' && upload) {
      const release = releases.find((item) => item.id === Number.parseInt(upload[3], 10))
      const name = url.searchParams.get('name')
      const clobber = url.searchParams.get('clobber') === '1'
      if (!release || !name) {
        return send(res, 404, { message: 'Release not found' })
      }
      if (!clobber && release.assets.has(name)) {
        return send(res, 422, { message: `Asset ${name} already exists` })
      }
      release.assets.set(name, body)
      events.push({
        type: 'upload-asset',
        id: release.id,
        tag: release.tag_name,
        name,
        draftAtUpload: release.draft
      })
      return send(res, 201, { name })
    }
    const patch = /^\/repos\/([^/]+)\/([^/]+)\/releases\/(\d+)$/.exec(url.pathname)
    if (method === 'PATCH' && patch) {
      const release = releases.find((item) => item.id === Number.parseInt(patch[3], 10))
      if (!release) {
        return send(res, 404, { message: 'Release not found' })
      }
      const payload = JSON.parse(body)
      if (typeof payload.draft === 'boolean') {
        release.draft = payload.draft
      }
      events.push({
        type: 'edit-release',
        id: release.id,
        tag: release.tag_name,
        draft: release.draft,
        uploadedAssets: [...release.assets.keys()].sort()
      })
      return send(res, 200, { id: release.id, tag_name: release.tag_name, draft: release.draft })
    }
    send(res, 404, { message: `Unhandled route ${method} ${url.pathname}` })
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  activeServers.push(server)
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Fake GitHub server did not bind to an IPv4 port')
  }
  return { baseUrl: `http://127.0.0.1:${address.port}`, releases, events }
}

function createFakeGhCli(binDir) {
  const script = `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const baseUrl = process.env.FAKE_GH_API_URL
if (!baseUrl) { console.error('FAKE_GH_API_URL is required'); process.exit(2) }
function failUsage(message) { console.error(message); process.exit(2) }
async function request(urlPath, init) {
  const url = urlPath.startsWith('http') ? urlPath : baseUrl + (urlPath.startsWith('/') ? urlPath : '/' + urlPath)
  const res = await fetch(url, init)
  const text = await res.text()
  if (!res.ok) { console.error(\`HTTP \${res.status} for \${url}: \${text}\`); process.exit(1) }
  return { json: text ? JSON.parse(text) : null, link: res.headers.get('link') ?? '' }
}
function nextLink(link) {
  const match = /<([^>]+)>;\\s*rel="next"/.exec(link)
  return match ? match[1] : null
}
async function allReleases(repo) {
  const all = []
  let next = \`/repos/\${repo}/releases?per_page=100\`
  while (next) {
    const { json, link } = await request(next)
    all.push(...json)
    next = nextLink(link)
  }
  return all
}
function parseArgs(tokens, { valueFlags = new Set(), boolFlags = new Set(), inlineBoolFlags = new Set(), allowPositionals = false } = {}) {
  const values = new Map()
  const bools = new Set()
  const inlineBools = new Map()
  const positionals = []
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (valueFlags.has(token)) {
      const next = tokens[i + 1]
      if (next === undefined || next.startsWith('-')) failUsage(\`Missing value for flag \${token}\`)
      values.set(token, next)
      i += 1
      continue
    }
    if (boolFlags.has(token)) { bools.add(token); continue }
    const eqIndex = token.indexOf('=')
    if (eqIndex > 0) {
      const flagName = token.slice(0, eqIndex)
      const flagVal = token.slice(eqIndex + 1)
      if (inlineBoolFlags.has(flagName)) {
        if (flagVal !== 'true' && flagVal !== 'false') failUsage(\`Invalid boolean value for \${flagName}: \${flagVal}\`)
        inlineBools.set(flagName, flagVal === 'true')
        continue
      }
    }
    if (token.startsWith('-')) failUsage(\`Unknown gh flag: \${token}\`)
    if (!allowPositionals) failUsage(\`Unexpected positional argument: \${token}\`)
    positionals.push(token)
  }
  return { values, bools, inlineBools, positionals }
}
function requireTag(args) {
  const tag = args[2]
  if (!tag || tag.startsWith('-')) failUsage(\`Missing release tag in: gh \${args.join(' ')}\`)
  return tag
}
async function main() {
  const args = process.argv.slice(2)
  if (args[0] === 'api') {
    const parsed = parseArgs(args.slice(1), { valueFlags: new Set(['--jq']), boolFlags: new Set(['--paginate']), allowPositionals: true })
    if (parsed.positionals.length !== 1) failUsage(\`Expected exactly one api endpoint, received \${parsed.positionals.length}\`)
    const endpoint = parsed.positionals[0]
    const paginate = parsed.bools.has('--paginate')
    const jq = parsed.values.get('--jq')
    if (jq !== undefined && jq !== '.[].tag_name') failUsage(\`Unsupported --jq expression: \${jq}\`)
    const items = []
    let next = endpoint
    while (next) {
      const { json, link } = await request(next)
      if (Array.isArray(json)) items.push(...json)
      if (!paginate) break
      next = nextLink(link)
    }
    if (jq === '.[].tag_name') {
      for (const item of items) if (item.tag_name) process.stdout.write(\`\${item.tag_name}\\n\`)
      return
    }
    process.stdout.write(\`\${JSON.stringify(items)}\\n\`)
    return
  }
  if (args[0] === 'release' && args[1] === 'create') {
    const tag = requireTag(args)
    const parsed = parseArgs(args.slice(3), { valueFlags: new Set(['--repo', '--title', '--notes']), boolFlags: new Set(['--draft']) })
    const repo = parsed.values.get('--repo') ?? process.env.GITHUB_REPOSITORY
    const payload = { tag_name: tag, draft: parsed.bools.has('--draft'), name: parsed.values.get('--title') ?? '', body: parsed.values.get('--notes') ?? '' }
    await request(\`/repos/\${repo}/releases\`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
    return
  }
  if (args[0] === 'release' && args[1] === 'upload') {
    const tag = requireTag(args)
    const parsed = parseArgs(args.slice(3), { valueFlags: new Set(['--repo']), boolFlags: new Set(['--clobber']), allowPositionals: true })
    const repo = parsed.values.get('--repo') ?? process.env.GITHUB_REPOSITORY
    const files = parsed.positionals
    if (files.length === 0) failUsage('gh release upload requires at least one asset file')
    for (const file of files) if (!fs.existsSync(file)) { console.error(\`missing asset file: \${file}\`); process.exit(1) }
    const release = (await allReleases(repo)).find((item) => item.tag_name === tag)
    if (!release) { console.error(\`release not found for tag \${tag}\`); process.exit(1) }
    const clobber = parsed.bools.has('--clobber') ? '1' : '0'
    for (const file of files) {
      const name = path.basename(file)
      await request(\`/uploads/repos/\${repo}/releases/\${release.id}/assets?name=\${encodeURIComponent(name)}&clobber=\${clobber}\`, { method: 'POST', body: fs.readFileSync(file) })
    }
    return
  }
  if (args[0] === 'release' && args[1] === 'edit') {
    const tag = requireTag(args)
    const parsed = parseArgs(args.slice(3), { valueFlags: new Set(['--repo']), inlineBoolFlags: new Set(['--draft']) })
    const repo = parsed.values.get('--repo') ?? process.env.GITHUB_REPOSITORY
    const draft = parsed.inlineBools.get('--draft')
    const release = (await allReleases(repo)).find((item) => item.tag_name === tag)
    if (!release) { console.error(\`release not found for tag \${tag}\`); process.exit(1) }
    await request(\`/repos/\${repo}/releases/\${release.id}\`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ draft }) })
    return
  }
  failUsage(\`Unsupported fake gh invocation: \${args.join(' ')}\`)
}
main().catch((error) => { console.error(error); process.exit(1) })
`
  writeFileSync(join(binDir, 'gh'), script, 'utf8')
  chmodSync(join(binDir, 'gh'), 0o755)
}

function runWorkflowBashStep(script, { cwd, env }) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn('bash', ['-euo', 'pipefail', '-c', script], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const stdout = []
    const stderr = []
    child.stdout.on('data', (chunk) => stdout.push(chunk))
    child.stderr.on('data', (chunk) => stderr.push(chunk))
    child.on('error', rejectRun)
    child.on('close', (status) => {
      resolveRun({
        status,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8')
      })
    })
  })
}

function buildBaseEnv(binDir, apiBaseUrl, tag, repository = 'agenx-ai/orca') {
  return {
    ...process.env,
    PATH: `${binDir}:${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
    FAKE_GH_API_URL: apiBaseUrl,
    GH_TOKEN: 'test-token',
    GITHUB_REF_NAME: tag,
    GITHUB_REPOSITORY: repository
  }
}

async function runFolderGitReleasePipeline({
  workspaceDir,
  binDir,
  apiBaseUrl,
  tag,
  repository = 'agenx-ai/orca',
  orcadTemplateSucceeds = true,
  packageWindowsSucceeds = true,
  producedAssets = REQUIRED_WINDOWS_ASSETS
}) {
  const env = buildBaseEnv(binDir, apiBaseUrl, tag, repository)
  const jobResults = { 'orcad-template': orcadTemplateSucceeds ? 'success' : 'failure' }
  const stepOutcomes = {}
  const canRun = (jobName) =>
    normalizeNeeds(WORKFLOW.jobs[jobName].needs).every((dep) => jobResults[dep] === 'success')

  if (canRun('release-draft')) {
    const { step } = findStep('release-draft', 'Create the draft release unless it exists')
    const draftRun = await runWorkflowBashStep(step.run, { cwd: workspaceDir, env })
    stepOutcomes.draft = draftRun
    jobResults['release-draft'] = draftRun.status === 0 ? 'success' : 'failure'
  } else {
    jobResults['release-draft'] = 'skipped'
  }

  if (canRun('windows')) {
    const { step: tagCheckStep } = findStep('windows', 'Check the release tag matches package.json')
    const tagCheckRun = await runWorkflowBashStep(tagCheckStep.run, { cwd: workspaceDir, env })
    stepOutcomes.tagCheck = tagCheckRun
    if (tagCheckRun.status !== 0) {
      jobResults.windows = 'failure'
    } else if (!packageWindowsSucceeds) {
      stepOutcomes.packageWindows = { status: 1, stdout: '', stderr: 'simulated packaging failure' }
      jobResults.windows = 'failure'
    } else {
      mkdirSync(join(workspaceDir, 'dist'), { recursive: true })
      for (const asset of producedAssets) {
        writeFileSync(join(workspaceDir, 'dist', asset), `payload:${asset}\n`, 'utf8')
      }
      stepOutcomes.packageWindows = { status: 0, stdout: '', stderr: '' }
      const { step: uploadStep } = findStep(
        'windows',
        'Upload the Windows installer and update manifests to the draft'
      )
      const uploadRun = await runWorkflowBashStep(uploadStep.run, { cwd: workspaceDir, env })
      stepOutcomes.upload = uploadRun
      jobResults.windows = uploadRun.status === 0 ? 'success' : 'failure'
    }
  } else {
    jobResults.windows = 'skipped'
  }

  if (canRun('release-publish')) {
    const { step: publishStep } = findStep('release-publish', 'Publish the draft release')
    const publishRun = await runWorkflowBashStep(publishStep.run, { cwd: workspaceDir, env })
    stepOutcomes.publish = publishRun
    jobResults['release-publish'] = publishRun.status === 0 ? 'success' : 'failure'
  } else {
    jobResults['release-publish'] = 'skipped'
  }
  return { jobResults, stepOutcomes }
}

function setupFixtureWorkspace(packageVersion) {
  const rootDir = makeTempDir('folder-git-release-workflow-')
  const workspaceDir = join(rootDir, 'workspace')
  const binDir = join(rootDir, 'bin')
  mkdirSync(workspaceDir, { recursive: true })
  mkdirSync(binDir, { recursive: true })
  const packageJson = { name: 'orca', version: packageVersion }
  writeFileSync(join(workspaceDir, 'package.json'), JSON.stringify(packageJson, null, 2), 'utf8')
  createFakeGhCli(binDir)
  return { workspaceDir, binDir }
}

describe('folder-git-release.yml workflow', () => {
  it('triggers on v*-folder.* tags and enforces draft -> windows -> publish job dependencies', () => {
    const tagPatterns = WORKFLOW.on?.push?.tags ?? []
    expect(tagPatterns).toEqual(['v*-folder.*'])
    const matcher = globToRegExp(tagPatterns[0])
    expect(matcher.test('v1.4.310-folder.1')).toBe(true)
    expect(matcher.test('v2.0.0-folder.42')).toBe(true)
    expect(matcher.test('v1.4.310')).toBe(false)
    expect(matcher.test('1.4.310-folder.1')).toBe(false)
    expect(matcher.test('v1.4.310-rc.1')).toBe(false)
    expect(normalizeNeeds(WORKFLOW.jobs['release-draft'].needs)).toEqual(['orcad-template'])
    expect(normalizeNeeds(WORKFLOW.jobs.windows.needs)).toEqual(['orcad-template', 'release-draft'])
    expect(normalizeNeeds(WORKFLOW.jobs['release-publish'].needs)).toEqual(['windows'])
  })

  it('creates a single draft, uploads all four required assets, and publishes only after uploads succeed', async () => {
    const { workspaceDir, binDir } = setupFixtureWorkspace('1.4.310-folder.1')
    const fakeApi = await startFakeGitHubServer()
    const { jobResults } = await runFolderGitReleasePipeline({
      workspaceDir,
      binDir,
      apiBaseUrl: fakeApi.baseUrl,
      tag: 'v1.4.310-folder.1'
    })
    expect(jobResults).toEqual({
      'orcad-template': 'success',
      'release-draft': 'success',
      windows: 'success',
      'release-publish': 'success'
    })
    const createEvents = fakeApi.events.filter((event) => event.type === 'create-release')
    const uploadEvents = fakeApi.events.filter((event) => event.type === 'upload-asset')
    const editEvents = fakeApi.events.filter((event) => event.type === 'edit-release')
    expect(createEvents).toHaveLength(1)
    expect(createEvents[0]).toMatchObject({
      tag: 'v1.4.310-folder.1',
      draft: true,
      name: '1.4.310-folder.1',
      body: 'Folder Git build for v1.4.310-folder.1'
    })
    expect(uploadEvents.map((event) => event.name)).toEqual(REQUIRED_WINDOWS_ASSETS)
    expect(uploadEvents.every((event) => event.draftAtUpload === true)).toBe(true)
    expect(editEvents).toHaveLength(1)
    expect(editEvents[0]).toMatchObject({
      tag: 'v1.4.310-folder.1',
      draft: false,
      uploadedAssets: [...REQUIRED_WINDOWS_ASSETS].sort()
    })
    const expectedEvents = ['create-release', ...Array(4).fill('upload-asset'), 'edit-release']
    expect(fakeApi.events.map((event) => event.type)).toEqual(expectedEvents)
    expect(fakeApi.releases).toHaveLength(1)
    expect(fakeApi.releases[0].draft).toBe(false)
  })

  it('reuses an existing draft idempotently across paginated API results without recreating it, while exact-matching tags', async () => {
    const { workspaceDir, binDir } = setupFixtureWorkspace('1.4.310-folder.1')
    const fakeApi = await startFakeGitHubServer({
      pageSize: 1,
      initialReleases: [
        { id: 10, tag_name: 'v1.4.310-folder.10', draft: false },
        { id: 11, tag_name: 'v1.4.310-folder.1', draft: true, name: '1.4.310-folder.1' }
      ]
    })
    const rerun = await runFolderGitReleasePipeline({
      workspaceDir,
      binDir,
      apiBaseUrl: fakeApi.baseUrl,
      tag: 'v1.4.310-folder.1'
    })
    expect(rerun.jobResults['release-draft']).toBe('success')
    expect(rerun.jobResults['release-publish']).toBe('success')
    expect(fakeApi.events.filter((event) => event.type === 'create-release')).toHaveLength(0)
    expect(fakeApi.releases).toHaveLength(2)
    expect(fakeApi.releases.find((release) => release.id === 11)?.draft).toBe(false)
    const uploadEvents = fakeApi.events.filter((event) => event.type === 'upload-asset')
    expect(uploadEvents.every((e) => e.id === 11)).toBe(true)

    const prefixOnlyApi = await startFakeGitHubServer({
      pageSize: 1,
      initialReleases: [{ id: 20, tag_name: 'v1.4.310-folder.10', draft: true }]
    })
    const { step: draftStep } = findStep(
      'release-draft',
      'Create the draft release unless it exists'
    )
    const draftRun = await runWorkflowBashStep(draftStep.run, {
      cwd: workspaceDir,
      env: buildBaseEnv(binDir, prefixOnlyApi.baseUrl, 'v1.4.310-folder.1')
    })
    expect(draftRun.status).toBe(0)
    expect(prefixOnlyApi.events.filter((event) => event.type === 'create-release')).toHaveLength(1)
    const prefixTags = prefixOnlyApi.releases.map((release) => release.tag_name)
    expect(prefixTags).toEqual(['v1.4.310-folder.10', 'v1.4.310-folder.1'])
  })

  it.each(REQUIRED_WINDOWS_ASSETS)(
    'keeps the release as draft and never publishes when required asset %s is missing',
    async (missingAsset) => {
      const { workspaceDir, binDir } = setupFixtureWorkspace('1.4.310-folder.1')
      const fakeApi = await startFakeGitHubServer()
      const { jobResults, stepOutcomes } = await runFolderGitReleasePipeline({
        workspaceDir,
        binDir,
        apiBaseUrl: fakeApi.baseUrl,
        tag: 'v1.4.310-folder.1',
        producedAssets: REQUIRED_WINDOWS_ASSETS.filter((asset) => asset !== missingAsset)
      })
      expect(jobResults['release-draft']).toBe('success')
      expect(stepOutcomes.upload?.status).not.toBe(0)
      expect(jobResults.windows).toBe('failure')
      expect(jobResults['release-publish']).toBe('skipped')
      expect(fakeApi.events.filter((event) => event.type === 'edit-release')).toHaveLength(0)
      expect(fakeApi.releases).toHaveLength(1)
      expect(fakeApi.releases[0].draft).toBe(true)
    }
  )

  it('keeps the release as draft with zero uploaded assets when Windows packaging fails', async () => {
    const { workspaceDir, binDir } = setupFixtureWorkspace('1.4.310-folder.1')
    const fakeApi = await startFakeGitHubServer()
    const { jobResults, stepOutcomes } = await runFolderGitReleasePipeline({
      workspaceDir,
      binDir,
      apiBaseUrl: fakeApi.baseUrl,
      tag: 'v1.4.310-folder.1',
      packageWindowsSucceeds: false
    })
    expect(jobResults['release-draft']).toBe('success')
    expect(jobResults.windows).toBe('failure')
    expect(stepOutcomes.upload).toBeUndefined()
    expect(jobResults['release-publish']).toBe('skipped')
    expect(fakeApi.events.filter((event) => event.type === 'upload-asset')).toHaveLength(0)
    expect(fakeApi.events.filter((event) => event.type === 'edit-release')).toHaveLength(0)
    expect(fakeApi.releases[0].draft).toBe(true)
  })

  it('rejects unknown flags in the fake gh CLI instead of silently ignoring them', async () => {
    const { workspaceDir, binDir } = setupFixtureWorkspace('1.4.310-folder.1')
    const fakeApi = await startFakeGitHubServer()
    const env = buildBaseEnv(binDir, fakeApi.baseUrl, 'v1.4.310-folder.1')
    const commands = [
      'gh api "repos/$GITHUB_REPOSITORY/releases?per_page=100" --paginate --unknown-flag',
      'gh release create "$GITHUB_REF_NAME" --repo "$GITHUB_REPOSITORY" --draft --prerelease',
      'gh release upload "$GITHUB_REF_NAME" --repo "$GITHUB_REPOSITORY" --clobber --unknown-flag package.json',
      'gh release edit "$GITHUB_REF_NAME" --repo "$GITHUB_REPOSITORY" --draft=false --latest'
    ]
    for (const command of commands) {
      const run = await runWorkflowBashStep(command, { cwd: workspaceDir, env })
      expect(run.status).toBe(2)
      expect(run.stderr).toContain('Unknown gh flag:')
    }
  })

  it('runs the tag check before build/package/upload and passes for the real repo package.json version', async () => {
    const tagCheck = findStep('windows', 'Check the release tag matches package.json')
    const buildApp = findStep('windows', 'Build app')
    const packageWindows = findStep('windows', 'Package Windows x64')
    const upload = findStep(
      'windows',
      'Upload the Windows installer and update manifests to the draft'
    )
    expect(tagCheck.index).toBeLessThan(buildApp.index)
    expect(buildApp.index).toBeLessThan(packageWindows.index)
    expect(packageWindows.index).toBeLessThan(upload.index)

    const rootPackage = JSON.parse(readFileSync(ROOT_PACKAGE_JSON_PATH, 'utf8'))
    const result = await runWorkflowBashStep(tagCheck.step.run, {
      cwd: REPO_ROOT,
      env: { ...process.env, GITHUB_REF_NAME: `v${rootPackage.version}` }
    })
    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
  })

  it.each([
    ['version mismatch', '1.4.310-folder.1', 'v1.4.310-folder.2'],
    ['missing v prefix', '1.4.310-folder.1', '1.4.310-folder.1'],
    ['base version without folder suffix', '1.4.310-folder.1', 'v1.4.310']
  ])(
    'fails before build with zero asset uploads and no publish when tag mismatches package.json (%s)',
    async (_label, packageVersion, releaseTag) => {
      const { workspaceDir, binDir } = setupFixtureWorkspace(packageVersion)
      const fakeApi = await startFakeGitHubServer()
      const { jobResults, stepOutcomes } = await runFolderGitReleasePipeline({
        workspaceDir,
        binDir,
        apiBaseUrl: fakeApi.baseUrl,
        tag: releaseTag
      })
      expect(stepOutcomes.tagCheck?.status).toBe(1)
      expect(stepOutcomes.tagCheck?.stderr).toContain(
        `Release tag ${releaseTag} does not match package.json version ${packageVersion} (expected v${packageVersion})`
      )
      expect(stepOutcomes.packageWindows).toBeUndefined()
      expect(stepOutcomes.upload).toBeUndefined()
      expect(jobResults.windows).toBe('failure')
      expect(jobResults['release-publish']).toBe('skipped')
      expect(fakeApi.events.filter((event) => event.type === 'upload-asset')).toHaveLength(0)
      expect(fakeApi.events.filter((event) => event.type === 'edit-release')).toHaveLength(0)
      expect(fakeApi.releases).toHaveLength(1)
      expect(fakeApi.releases[0].draft).toBe(true)
    }
  )
})
