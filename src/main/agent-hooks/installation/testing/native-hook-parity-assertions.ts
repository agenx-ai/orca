import type { IncomingHttpHeaders } from 'node:http'
import { expect } from 'vitest'

import { mergeAgentHookRequestHeaders } from '../../../../shared/agent-hook-listener/hook-envelope'
import {
  parseAgentHookJson,
  parseFormEncodedBody
} from '../../../../shared/agent-hook-listener/request-body'
import { getManagedScript as getClaudeScript } from '../../../claude/hooks/hook-script'
import type { RecordedRequest, RunResult } from './native-hook-parity-env.test-support'

export function parseRecordedBody(req: { headers: IncomingHttpHeaders; rawBody: Buffer }): unknown {
  const text = req.rawBody.toString('utf8')
  const contentType = String(req.headers['content-type'] ?? '')
  if (contentType.includes('application/json')) {
    return text ? parseAgentHookJson(text) : {}
  }
  if (contentType.includes('application/x-www-form-urlencoded')) {
    return parseFormEncodedBody(text)
  }
  return text ? parseAgentHookJson(text) : {}
}

export function normalizeStdout(value: string): string {
  return value.replaceAll('\r\n', '\n')
}

export function headerValue(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name]
  const single = Array.isArray(value) ? value[0] : value
  return single === undefined || single === '' ? undefined : single
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/**
 * Mirrors Orca's request-body + mergeAgentHookRequestHeaders + parseHookEnvelope view.
 * Optional empty fields are treated as absent (readEnvelopeString trims to undefined).
 */
export function normalizeEnvelope(request: RecordedRequest): Record<string, unknown> {
  const contentType = headerValue(request.headers, 'content-type') ?? ''
  const isRawJson = contentType.includes('application/json')
  const record = asRecord(
    isRawJson
      ? mergeAgentHookRequestHeaders(request.parsedBody, request.headers)
      : request.parsedBody
  )
  let payload: unknown = record.payload
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload)
    } catch {
      // Keep malformed payload text as-is.
    }
  }
  const envelope: Record<string, unknown> = {}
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
  const payloadRecord = asRecord(payload)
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

export function requestSnapshot(request: RecordedRequest): Record<string, unknown> {
  return {
    method: request.method,
    url: request.url,
    token: headerValue(request.headers, 'x-orca-agent-hook-token'),
    contentType: headerValue(request.headers, 'content-type'),
    decision: headerValue(request.headers, 'x-orca-hook-decision'),
    metaEncoding: headerValue(request.headers, 'x-orca-agent-hook-meta-encoding'),
    meta: headerValue(request.headers, 'x-orca-agent-hook-meta'),
    envelope: normalizeEnvelope(request)
  }
}

export function expectParity(
  legacy: RunResult,
  binary: RunResult,
  legacyRequests: RecordedRequest[],
  binaryRequests: RecordedRequest[],
  options: { expectedRequests?: number; context?: string } = {}
): void {
  const context = options.context ?? 'parity'
  expect(binary.timedOut, `${context}: binary timed out; stderr=${binary.stderr}`).toBe(false)
  expect(legacy.timedOut, `${context}: legacy script timed out; stderr=${legacy.stderr}`).toBe(
    false
  )
  expect(
    binary.code,
    `${context}: exit code mismatch (legacy stdout=${JSON.stringify(legacy.stdout)} binary stdout=${JSON.stringify(binary.stdout)} binary stderr=${JSON.stringify(binary.stderr)})`
  ).toBe(legacy.code)
  expect(
    normalizeStdout(binary.stdout),
    `${context}: stdout mismatch (legacy stderr=${JSON.stringify(legacy.stderr)})`
  ).toBe(normalizeStdout(legacy.stdout))
  if (options.expectedRequests !== undefined) {
    expect(legacyRequests.length, `${context}: legacy request count`).toBe(options.expectedRequests)
    expect(binaryRequests.length, `${context}: binary request count`).toBe(options.expectedRequests)
  }
  expect(
    binaryRequests.length,
    `${context}: request count mismatch; legacy=${JSON.stringify(legacyRequests.map(requestSnapshot))} binary=${JSON.stringify(binaryRequests.map(requestSnapshot))}`
  ).toBe(legacyRequests.length)
  for (let index = 0; index < legacyRequests.length; index += 1) {
    expect(
      requestSnapshot(binaryRequests[index]!),
      `${context}: request #${index} mismatch`
    ).toEqual(requestSnapshot(legacyRequests[index]!))
  }
}

export type ClaudeScriptSource = NonNullable<Parameters<typeof getClaudeScript>[1]>['source']

export function claudeScript(
  options: { spoolToolEvents?: boolean; source?: ClaudeScriptSource; decides?: boolean } = {}
): string {
  return getClaudeScript('posix', {
    source: options.source ?? 'claude',
    skipWhenDevinImportsClaude: true,
    skipWhenGrokImportsClaude: true,
    skipWhenCursorImportsClaude: true,
    decidesPreToolUse: options.decides ?? true,
    spoolToolEvents: options.spoolToolEvents === true
  })
}

export function compatScript(source?: ClaudeScriptSource): string {
  return getClaudeScript('posix', source ? { source } : {})
}
