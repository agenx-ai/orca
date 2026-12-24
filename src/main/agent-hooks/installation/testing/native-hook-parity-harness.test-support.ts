import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expectParity, parseRecordedBody } from './native-hook-parity-assertions'
import {
  buildServerEnv,
  type EndpointOptions,
  type EnvMap,
  parityBinaryPath,
  type RecordedRequest,
  type Responder,
  type ResponderInput,
  runLegacyScript,
  type RunResult,
  spawnAndCollect,
  type SpawnRunOptions
} from './native-hook-parity-env.test-support'

export type PairRunResult = {
  legacy: RunResult
  binary: RunResult
  legacyRequests: RecordedRequest[]
  binaryRequests: RecordedRequest[]
  legacyWork: string
  binaryWork: string
}

export type PairCase = {
  label: string
  script: string | ((workDir: string) => string)
  binArgs: readonly string[]
  legacyEnv: (workDir: string) => Record<string, string> | Promise<Record<string, string>>
  binaryEnv?: (workDir: string) => Record<string, string> | Promise<Record<string, string>>
  stdin?: string | Buffer
  keepStdinOpen?: boolean
  timeoutMs?: number
  responder?: Responder
  expectedRequests?: number
  waitForRequests?: boolean
  assertResults?: (context: PairRunResult) => void | Promise<void>
}

async function obtainClosedPort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done))
  const address = probe.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise<void>((done) => probe.close(() => done()))
  return port
}

export type ParityHarness = {
  start: () => Promise<void>
  reset: () => void
  stop: () => Promise<void>
  makeWorkDir: (label: string) => string
  serverEnv: (
    workDir: string,
    transport?: string,
    overrides?: EnvMap,
    endpoint?: Omit<EndpointOptions, 'transport'>
  ) => Record<string, string>
  runLegacy: (
    script: string,
    workDir: string,
    env: Record<string, string>,
    options?: SpawnRunOptions
  ) => Promise<RunResult>
  runBinary: (
    args: readonly string[],
    env: Record<string, string>,
    options?: SpawnRunOptions
  ) => Promise<RunResult>
  waitForRequests: (expected: number, timeoutMs?: number) => Promise<void>
  runPair: (testCase: PairCase) => Promise<PairRunResult>
  getServerPort: () => number
  getClosedPort: () => number
  getRequests: () => RecordedRequest[]
  clearRequests: () => void
  setResponder: (next: Responder) => void
}

export function createParityHarness(): ParityHarness {
  let tempRoot = ''
  let server: Server | undefined
  let serverPort = 0
  let closedPort = 0
  let responder: Responder = () => ({ status: 204 })
  let recordedRequests: RecordedRequest[] = []
  let binaryPath = ''

  const makeWorkDir = (label: string): string =>
    mkdtempSync(join(tempRoot, `${label.replace(/[^A-Za-z0-9_-]/g, '-')}-`))

  const serverEnv = (
    workDir: string,
    transport?: string,
    overrides: EnvMap = {},
    endpoint: Omit<EndpointOptions, 'transport'> = {}
  ): Record<string, string> => buildServerEnv(workDir, serverPort, transport, overrides, endpoint)

  const runLegacy = (
    script: string,
    workDir: string,
    env: Record<string, string>,
    options: SpawnRunOptions = {}
  ): Promise<RunResult> => runLegacyScript(script, workDir, env, options)

  const runBinary = (
    args: readonly string[],
    env: Record<string, string>,
    options: SpawnRunOptions = {}
  ): Promise<RunResult> => spawnAndCollect(binaryPath, args, { env, ...options })

  const waitForRequests = async (expected: number, timeoutMs = 4000): Promise<void> => {
    const deadline = Date.now() + timeoutMs
    while (recordedRequests.length < expected && Date.now() < deadline) {
      await new Promise((done) => setTimeout(done, 20))
    }
  }

  const runPair = async (testCase: PairCase): Promise<PairRunResult> => {
    recordedRequests = []
    responder = testCase.responder ?? (() => ({ status: 204 }))
    const legacyWork = makeWorkDir(`${testCase.label}-legacy`)
    const binaryWork = makeWorkDir(`${testCase.label}-binary`)
    const legacyScript =
      typeof testCase.script === 'function' ? testCase.script(legacyWork) : testCase.script
    const legacyEnv = await testCase.legacyEnv(legacyWork)
    const binaryEnv = await (testCase.binaryEnv ?? testCase.legacyEnv)(binaryWork)

    const legacy = await runLegacy(legacyScript, legacyWork, legacyEnv, {
      stdin: testCase.stdin,
      keepStdinOpen: testCase.keepStdinOpen,
      timeoutMs: testCase.timeoutMs
    })
    const expected = testCase.expectedRequests
    if (expected !== undefined) {
      await waitForRequests(expected)
    } else if (testCase.waitForRequests) {
      await waitForRequests(recordedRequests.length + 1)
    }
    const legacyRequests = recordedRequests.slice()

    const binaryStart = recordedRequests.length
    const binary = await runBinary(testCase.binArgs, binaryEnv, {
      stdin: testCase.stdin,
      keepStdinOpen: testCase.keepStdinOpen,
      timeoutMs: testCase.timeoutMs
    })
    if (expected !== undefined) {
      await waitForRequests(binaryStart + expected)
    }
    const binaryRequests = recordedRequests.slice(binaryStart)

    expectParity(legacy, binary, legacyRequests, binaryRequests, {
      context: testCase.label,
      ...(expected !== undefined ? { expectedRequests: expected } : {})
    })
    const pairResult: PairRunResult = {
      legacy,
      binary,
      legacyRequests,
      binaryRequests,
      legacyWork,
      binaryWork
    }
    await testCase.assertResults?.(pairResult)
    return pairResult
  }

  return {
    start: async () => {
      if (!parityBinaryPath) {
        throw new Error('orca-agent-hook binary is missing')
      }
      binaryPath = parityBinaryPath
      tempRoot = mkdtempSync(join(tmpdir(), 'orca-hook-parity-'))
      server = createServer((req, res) => {
        const chunks: Buffer[] = []
        req.on('data', (chunk: Buffer) => chunks.push(chunk))
        req.on('end', () => {
          const rawBuffer = Buffer.concat(chunks)
          const rawBody = rawBuffer.toString('utf8')
          let parsedBody: unknown
          try {
            parsedBody = parseRecordedBody({ headers: req.headers, rawBody: rawBuffer })
          } catch {
            parsedBody = rawBody
          }
          const record: RecordedRequest = {
            method: req.method ?? '',
            url: req.url ?? '',
            headers: req.headers,
            rawBody,
            parsedBody
          }
          recordedRequests.push(record)
          let response: ResponderInput
          try {
            response = responder(record)
          } catch {
            response = { status: 500 }
          }
          const headers: Record<string, string> = {}
          if (response.contentType) {
            headers['content-type'] = response.contentType
          }
          res.writeHead(response.status, headers)
          res.end(response.body ?? '')
        })
      })
      await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done))
      const address = server.address()
      if (!address || typeof address === 'string') {
        throw new Error('Expected loopback port for parity server')
      }
      serverPort = address.port
      closedPort = await obtainClosedPort()
    },
    reset: () => {
      responder = () => ({ status: 204 })
      recordedRequests = []
    },
    stop: async () => {
      if (server) {
        await new Promise<void>((done) => server!.close(() => done()))
      }
      if (tempRoot) {
        rmSync(tempRoot, { recursive: true, force: true })
      }
    },
    makeWorkDir,
    serverEnv,
    runLegacy,
    runBinary,
    waitForRequests,
    runPair,
    getServerPort: () => serverPort,
    getClosedPort: () => closedPort,
    getRequests: () => recordedRequests,
    clearRequests: () => {
      recordedRequests = []
    },
    setResponder: (next: Responder) => {
      responder = next
    }
  }
}
