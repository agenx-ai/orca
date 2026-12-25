import { isDeepStrictEqual } from 'node:util'

export const IS_WIN = process.platform === 'win32'
export const EOL = IS_WIN ? '\r\n' : '\n'

export const PANE_KEY = 'tab-1:11111111-2222-3333-4444-555555555555'
export const SECRET_TOKEN = 'hook-parity-token-7f3a91'
export const SECRET_LAUNCH = 'launch-parity-token-4c2d88'
export const WORKTREE_ID = 'wt-parity-1'
export const PROTOCOL_VERSION = '1'
export const TUI_CONVERSATION_ID = '123E4567-E89B-12D3-A456-426614174000'
export const TUI_CONVERSATION_ID_2 = '223E4567-E89B-12D3-A456-426614174000'
export const TMUX_PANE = '%3'
export const TMUX = '/tmp/tmux-0/default,123,0'
export const EXPECTED_TMUX_PANE = '%3 /tmp/tmux-0/default'
export const STAMP_PANE_ID = '11111111-2222-3333-4444-555555555555'

export const stopLine = `{}${EOL}`
export const decisionStopLine = `{"decision":""}${EOL}`
export const cursorContinueLine = `{"continue":true}${EOL}`
export const jobDir = IS_WIN ? 'C:\\orca-job' : '/tmp/orca-job'
export const grokHome = IS_WIN ? 'C:\\grok-home' : '/opt/grok-home'
export const configDir = IS_WIN ? 'C:\\Users\\test\\.claude' : '/home/test/.claude'

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export function assertTruthy(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

export function assertDeepEqual(actual, expected, label) {
  if (isDeepStrictEqual(actual, expected)) {
    return
  }
  throw new Error(
    `${label}\n  expected: ${stableStringify(expected)}\n  actual:   ${stableStringify(actual)}`
  )
}

export function assertMatch(value, pattern, label) {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new Error(`${label}\n  expected pattern: ${pattern}\n  actual: ${JSON.stringify(value)}`)
  }
}

export function headerValue(request, name) {
  const value = request.headers[name.toLowerCase()]
  if (Array.isArray(value)) {
    return value[0]
  }
  return value === undefined || value === '' ? undefined : value
}

export function parseRequestBody(headers, buffer) {
  const text = buffer.toString('utf8')
  const contentType = String(headers['content-type'] ?? '')
  if (contentType.includes('application/json')) {
    if (!text) {
      return {}
    }
    let content = text
    while (content.startsWith('\uFEFF')) {
      content = content.slice(1)
    }
    return JSON.parse(content)
  }
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(text)
    const parsed = {}
    for (const [key, value] of params.entries()) {
      parsed[key] = value
    }
    return parsed
  }
  if (!text) {
    return {}
  }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function decodePackedMeta(request) {
  const encoding = (headerValue(request, 'x-orca-agent-hook-meta-encoding') ?? '').toLowerCase()
  if (encoding !== 'base64') {
    return null
  }
  const encoded = headerValue(request, 'x-orca-agent-hook-meta')
  if (!encoded) {
    return null
  }
  const decoded = Buffer.from(encoded, 'base64').toString('utf8')
  const fields = decoded.split('\x1f')
  if (fields.length !== 6 || !fields[0]) {
    return null
  }
  const [paneKey, tabId, launchToken, worktreeId, env, version] = fields
  return { paneKey, tabId, launchToken, worktreeId, env, version }
}

export function normalizeEnvelope(request) {
  const contentType = headerValue(request, 'content-type') ?? ''
  let record = {}
  if (contentType.includes('application/json')) {
    const meta = decodePackedMeta(request)
    if (meta) {
      record = {
        ...meta,
        agentProcess: headerValue(request, 'x-orca-agent-process'),
        tmuxPane: headerValue(request, 'x-orca-tmux-pane'),
        payload: request.parsedBody
      }
    } else if (isObject(request.parsedBody)) {
      record = { ...request.parsedBody, payload: request.parsedBody }
    }
  } else if (isObject(request.parsedBody)) {
    record = { ...request.parsedBody }
  }

  let payload = record.payload
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload)
    } catch {
      // Keep malformed payload text as-is.
    }
  }

  const envelope = {}
  for (const key of [
    'paneKey',
    'tabId',
    'launchToken',
    'worktreeId',
    'env',
    'version',
    'agentProcess',
    'tmuxPane'
  ]) {
    const value = record[key]
    if (typeof value === 'string' && value.length > 0) {
      envelope[key] = value
    }
  }
  const payloadRecord = isObject(payload) ? payload : {}
  for (const key of [
    'hook_event_name',
    'hookEventName',
    'grokHome',
    'configDir',
    'session_id',
    'cwd'
  ]) {
    let value = record[key]
    if ((value === undefined || value === '') && payloadRecord[key] !== undefined) {
      value = payloadRecord[key]
    }
    if (typeof value === 'string' && value.length > 0) {
      envelope[key] = value
    }
  }
  if (payload !== undefined) {
    envelope.payload = payload
  }
  return envelope
}

export function assertResult(result, expectedStdout, options = {}) {
  const { code = 0, label = 'result', maxElapsedMs } = options
  if (result.timedOut) {
    throw new Error(
      `${label} timed out after ${result.elapsedMs}ms (stdout=${JSON.stringify(result.stdout)} stderr=${JSON.stringify(result.stderr)})`
    )
  }
  assertDeepEqual(
    result.code,
    code,
    `${label} exit code (stdout=${JSON.stringify(result.stdout)} stderr=${JSON.stringify(result.stderr)})`
  )
  assertDeepEqual(
    result.stdout,
    expectedStdout,
    `${label} stdout (stderr=${JSON.stringify(result.stderr)})`
  )
  if (maxElapsedMs !== undefined) {
    assertTruthy(
      result.elapsedMs <= maxElapsedMs,
      `${label} took ${result.elapsedMs}ms, expected <= ${maxElapsedMs}ms`
    )
  }
}

export function assertCommonRequest(request, url, token = SECRET_TOKEN) {
  assertDeepEqual(request.method, 'POST', `method for ${url}`)
  assertDeepEqual(request.url, url, 'request URL')
  assertDeepEqual(headerValue(request, 'x-orca-agent-hook-token'), token, 'token header')
}

export function assertEnvelope(request, payload, options = {}) {
  const {
    fields = {},
    launch = true,
    tab = true,
    worktree = true,
    process: expectProcess = false,
    tmux: expectTmux = false
  } = options
  const envelope = normalizeEnvelope(request)

  if (expectProcess) {
    if (IS_WIN) {
      assertDeepEqual(envelope.agentProcess, undefined, 'agentProcess should be absent on Windows')
    } else {
      assertMatch(
        envelope.agentProcess,
        new RegExp(`^\\{"pid":${process.pid},"platform":"(linux|darwin)","startTime":"[^"]+"\\}$`),
        'agentProcess'
      )
    }
  } else {
    assertDeepEqual(envelope.agentProcess, undefined, 'agentProcess')
  }
  delete envelope.agentProcess

  if (expectTmux) {
    if (IS_WIN) {
      assertDeepEqual(envelope.tmuxPane, undefined, 'tmuxPane should be absent on Windows')
    } else {
      assertDeepEqual(envelope.tmuxPane, EXPECTED_TMUX_PANE, 'tmuxPane')
    }
  } else {
    assertDeepEqual(envelope.tmuxPane, undefined, 'tmuxPane')
  }
  delete envelope.tmuxPane

  const expected = {
    paneKey: PANE_KEY,
    ...(tab ? { tabId: 'tab-1' } : {}),
    ...(launch ? { launchToken: SECRET_LAUNCH } : {}),
    ...(worktree ? { worktreeId: WORKTREE_ID } : {}),
    env: 'production',
    version: PROTOCOL_VERSION,
    ...fields,
    payload
  }
  assertDeepEqual(envelope, expected, `envelope for ${request.url}`)
  return envelope
}
