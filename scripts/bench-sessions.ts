#!/usr/bin/env node
// bench-sessions.ts — proves the Sessions endpoints stay within budget on a ~16 MB transcript with
// subagents, beside 299 smaller sessions for the list.
//
// A prompt puts a multibyte character across the first 8 MB read chunk, so a miscounted turn in
// /session is the only sign of a mishandled partial line; a 650 KB tool result stands in for the
// largest real lines. The 300 sessions are split across a symlinked workspace and a --source.

import { appendFileSync, closeSync, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, utimesSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ObserverStatus, SessionList, SessionView } from '../shared/api.ts'
import { createObserver, targetFile } from './observer.ts'
import { absorb, createSessionData } from './session-view.ts'
import { createStore } from './sessions.ts'
import { createTargetReader } from './target.ts'
import { startServer } from './test-server.ts'

const dir = mkdtempSync(join(tmpdir(), 'walsessbench.'))
// A workspace whose `projects/` is a symlink to a real directory, plus a second dir for --source.
const wsRoot = join(dir, 'ws-real', 'projects')
const srcRoot = join(dir, 'extra-src', 'projects')
const PROJECT = '/tmp/benchproj'
const SLUG = '-tmp-benchproj'
const CHUNK = 8 * 1024 * 1024
const MAIN_BYTES = 16 * 1024 * 1024
const AGENTS = 8
const FILES = 300
// The sessions the /usage lines pick carry many tool calls through their WAL, as real ones do: those lines are the
// target's `ev` and `call` records, which the stats store skips.
const HEAVY = 16
const TOOL_PAIRS = 600
// The CPU of the store's cold read of the 8 /usage targets against a read that parses every line: measured on this
// data at 45-49 ms against 113-124 ms, so a ratio holds on a loaded host where a wall budget does not.
const USAGE_CPU_RATIO = 0.6
// The 16 MB session has tool calls in proportion, so its cold /session skips as many lines as a real 35 MB one does.
const MAIN_TOOL_PAIRS = 6000
const APPEND_MAX_MS = 20_000
const BUILD_MAX_MS = 60_000
const T0 = Date.parse('2026-09-01T00:00:00Z')
let fail = 0

const sid = (n: number): string => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`
const MAIN = sid(0)
// Odd files go to the workspace, even ones to --source; every 30th is in a worktree folder.
const folderOf = (i: number): string => join(i % 2 ? srcRoot : wsRoot, i % 30 === 0 ? `${SLUG}--ai-worktrees-demo` : SLUG)
const filler = 'lorem ipsum dolor sit amet zażółć gęślą jaźń — '
const text = (n: number): string => filler.repeat(Math.ceil(n / filler.length)).slice(0, n)

// Writes one transcript: turns of prompt → thinking/text/tool call → result → closing text.
const transcript = (path: string, session: string, bytes: number, opts: { agent?: string; spawns?: number[]; big?: number } = {}) => {
  let offset = 0
  let n = 0
  let parent: string | null = null
  let boundaryHit = false
  let requests = 0
  let prompts = 0
  const spawns: string[] = []
  const fd = openSync(path, 'w')
  const put = (e: Record<string, unknown>): string => {
    const uuid = `${(opts.agent ?? 'm000').slice(-4)}0000-0000-4000-8000-${String(n++).padStart(12, '0')}`
    const buf = Buffer.from(
      `${JSON.stringify({
        parentUuid: parent,
        isSidechain: !!opts.agent,
        uuid,
        timestamp: new Date(T0 + n * 1000).toISOString(),
        sessionId: session,
        cwd: PROJECT,
        ...e,
      })}\n`,
    )
    writeSync(fd, buf)
    offset += buf.length
    parent = uuid
    return uuid
  }
  const model = opts.agent ? 'claude-sonnet-5' : 'claude-opus-5-5'
  const reply = (id: string, content: unknown[]) => {
    const usage = {
      input_tokens: 3,
      cache_creation_input_tokens: 900,
      cache_read_input_tokens: 40_000 + n * 10,
      output_tokens: 350,
      output_tokens_details: { thinking_tokens: 120 },
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 900 },
    }
    requests++
    for (const b of content) put({ type: 'assistant', message: { model, id, type: 'message', role: 'assistant', content: [b], usage } })
  }
  for (let turn = 0; offset < bytes; turn++) {
    if (opts.agent && turn === 0) put({ type: 'user', message: { role: 'user', content: `task for ${opts.agent}` } })
    else if (!opts.agent) {
      let prompt = `prompt ${turn} ${text(200)}`
      // The window is wider than any turn below the boundary, so the line always starts short of it.
      prompts++
      if (!boundaryHit && offset >= CHUNK - 64 * 1024) {
        // 'ż' is two bytes: start it on the last byte before the chunk boundary.
        const probe = JSON.stringify({
          parentUuid: parent,
          isSidechain: false,
          uuid: 'm0000000-0000-4000-8000-000000000000',
          timestamp: new Date(T0 + (n + 1) * 1000).toISOString(),
          sessionId: session,
          cwd: PROJECT,
          type: 'user',
          message: { role: 'user', content: 'MARK' },
        })
        const pad = CHUNK - 1 - offset - probe.indexOf('MARK')
        if (pad < 0) throw new Error(`boundary prompt starts past the chunk (${-pad} bytes)`)
        prompt = `${'x'.repeat(pad)}żboundary`
        boundaryHit = true
        put({ type: 'user', message: { role: 'user', content: prompt } })
      } else put({ type: 'user', message: { role: 'user', content: prompt } })
    }
    const tool = `toolu_${opts.agent ?? 'm'}_${turn}`
    reply(`msg_${opts.agent ?? 'm'}_${turn}a`, [
      { type: 'thinking', thinking: text(600), signature: 'sig' },
      { type: 'text', text: text(400) },
      { type: 'tool_use', id: tool, name: 'Bash', input: { command: `echo ${turn}` } },
    ])
    const size = turn === opts.big ? 650 * 1024 : 2000 + (turn % 7) * 700
    put({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content: text(size) }] } })
    if (opts.spawns?.includes(turn)) {
      const id = `a${String(spawns.length).padStart(16, '0')}`
      const call = `toolu_agent_${turn}`
      reply(`msg_m_${turn}s`, [{ type: 'tool_use', id: call, name: 'Agent', input: { subagent_type: 'general-purpose', description: `agent ${id}` } }])
      put({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content: 'done' }] }, toolUseResult: { agentId: id } })
      spawns.push(`${id}\t${call}`)
    }
    reply(`msg_${opts.agent ?? 'm'}_${turn}b`, [{ type: 'text', text: text(300) }])
  }
  if (!opts.agent) put({ type: 'ai-title', aiTitle: `bench ${session.slice(0, 8)}` })
  closeSync(fd)
  return { bytes: offset, boundaryHit, requests, prompts, spawns }
}

try {
  mkdirSync(join(dir, '.claude', 'workspaces', 'ws1'), { recursive: true })
  mkdirSync(wsRoot, { recursive: true })
  symlinkSync(wsRoot, join(dir, '.claude', 'workspaces', 'ws1', 'projects'))
  const mainDir = join(wsRoot, SLUG)
  mkdirSync(join(mainDir, MAIN, 'subagents'), { recursive: true })
  const big = transcript(join(mainDir, `${MAIN}.jsonl`), MAIN, MAIN_BYTES, { spawns: Array.from({ length: AGENTS }, (_, i) => 50 + i * 150), big: 40 })
  if (!big.boundaryHit) throw new Error('generator never reached the chunk boundary')
  let agentBytes = 0
  let agentRequests = 0
  for (const s of big.spawns) {
    const [id, call] = s.split('\t') as [string, string]
    const base = join(mainDir, MAIN, 'subagents', `agent-${id}`)
    const a = transcript(`${base}.jsonl`, MAIN, 512 * 1024, { agent: id })
    agentBytes += a.bytes
    agentRequests += a.requests
    writeFileSync(`${base}.meta.json`, JSON.stringify({ agentType: 'general-purpose', description: `agent ${id}`, toolUseId: call, model: 'sonnet' }))
  }
  const walLine = (session: string, event = 'SessionStart'): string =>
    `${JSON.stringify({ ts: new Date(T0).toISOString(), workspace: PROJECT, event, session_id: session })}\n`
  const toolLines = (session: string, pairs = TOOL_PAIRS): string => {
    const out: string[] = []
    for (let i = 0; i < pairs; i++) {
      const line = (event: string, payload: Record<string, unknown>): string =>
        `${JSON.stringify({ ts: new Date(T0 + 1000 + i).toISOString(), workspace: PROJECT, event, session_id: session, tool_name: 'Bash', tool_use_id: `toolu_wal_${i}`, payload })}\n`
      out.push(
        line('PreToolUse', { tool_input: { command: `echo ${i}` } }),
        line('PostToolUse', { tool_input: { command: `echo ${i}` }, tool_response: text(500) }),
      )
    }
    return out.join('')
  }
  // Only the picked sessions (the 16 MB one, the /usage ones, the probe) stay live; a SessionEnd makes every other
  // session idle whatever its mtime, so the hot set holds what a real user's does, not all 300.
  const picked = (i: number): boolean => i <= 16 || i === FILES - 1
  writeFileSync(join(mainDir, `${MAIN}.wal.jsonl`), walLine(MAIN) + toolLines(MAIN, MAIN_TOOL_PAIRS))
  const listed = [join(mainDir, `${MAIN}.jsonl`)]
  // Sizes cycle 10 KB – 600 KB, so some tails are the list's full 256 KB window.
  for (let i = 1; i < FILES; i++) {
    const folder = folderOf(i)
    mkdirSync(folder, { recursive: true })
    const file = join(folder, `${sid(i)}.jsonl`)
    listed.push(file)
    transcript(file, sid(i), 10 * 1024 + ((i * 37) % 60) * 10 * 1024)
    writeFileSync(
      join(folder, `${sid(i)}.wal.jsonl`),
      walLine(sid(i)) + (i <= HEAVY ? toolLines(sid(i)) : '') + (picked(i) ? '' : walLine(sid(i), 'SessionEnd')),
    )
  }

  const check = (label: string, ok: boolean, detail = ''): void => {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : ` — ${detail}`}`)
    if (!ok) fail = 1
  }
  const timed = async <T>(path: string): Promise<{ ms: number; body: T }> => {
    const t = performance.now()
    const r = await fetch(`${BASE}${path}`)
    const body = (await r.json()) as T
    return { ms: Math.round(performance.now() - t), body }
  }

  console.log(
    `bench-sessions: main ${(big.bytes / 1048576).toFixed(1)} MB + ${AGENTS} subagents ${(agentBytes / 1048576).toFixed(1)} MB, ${FILES} session files`,
  )
  // No cold pass after the first, which builds every session: a later one could fall in the idle probes, which time
  // the hot tick.
  const { server, base: BASE } = await startServer([`--source=${join(dir, 'extra-src')}`], { HOME: dir, WAL_COLD_MS: '3600000' })
  try {
    // A request syncs a session for at most 150 ms, so the first /session of the 16 MB transcript would show a part of
    // it. The stats check below needs the whole transcript, so the build ends first.
    const started = performance.now()
    let status: ObserverStatus | undefined
    while (performance.now() - started < BUILD_MAX_MS) {
      status = (await (await fetch(`${BASE}/observer`)).json()) as ObserverStatus
      if (status.built === status.total || status.stale.length) break
      await new Promise((r) => setTimeout(r, 250))
    }
    console.log(`build             ${Math.round(performance.now() - started)} ms`)
    check('every session built', status?.built === FILES && status.total === FILES && status.stale.length === 0, JSON.stringify(status))

    // Latency of a cheap warm /session seen from outside: a blocked event loop delays each probe by the stall.
    const PROBE = sid(FILES - 1)
    const probeOnce = async (): Promise<number> => {
      const t = performance.now()
      await (await fetch(`${BASE}/session?id=${PROBE}`)).text()
      return performance.now() - t
    }
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const quantiles = (xs: number[]): string => {
      const sorted = [...xs].sort((a, b) => a - b)
      const p99 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.99) - 1)] ?? 0
      return `${Math.round(p99)}/${Math.round(sorted.at(-1) ?? 0)} ms (${xs.length} probes)`
    }
    await probeOnce()
    const idle: number[] = []
    for (let i = 0; i < 50; i++) {
      idle.push(await probeOnce())
      await pause(100)
    }
    console.log(`idle loop p99/max ${quantiles(idle)}`)
    const idleMax = Math.max(...idle)
    check('idle loop max < 50 ms', idleMax < 50, `${Math.round(idleMax)} ms`)

    // Before any other request opens these sessions in the store.
    const usageIds = (from: number): string => Array.from({ length: 8 }, (_, i) => sid(from + i)).join(',')
    const usage = await timed<unknown>(`/usage?ids=${usageIds(1)}`)
    console.log(`/usage cold 8     ${usage.ms} ms`)

    // Best of three cold listings: a single one is at the mercy of whatever else loads the host.
    // A new mtime on every file misses the list's size+mtime cache, so each run rereads all tails.
    let list: { ms: number; body: SessionList } | undefined
    for (let run = 1; run <= 3; run++) {
      const at = Date.now() / 1000 + run
      for (const f of listed) utimesSync(f, at, at)
      const r = await timed<SessionList>('/sessions')
      if (!list || r.ms < list.ms) list = r
    }
    if (!list) throw new Error('no /sessions run')
    console.log(`/sessions cold    ${list.ms} ms (best of 3)`)
    check('/sessions ≤ 500 ms', list.ms <= 500)
    check(
      'lists every session incl. the worktree',
      list.body.sessions.length === FILES && list.body.sessions.some((m) => m.worktree === 'demo'),
      `got ${list.body.sessions.length}`,
    )

    // The cold pick runs while probes continue, so the delay it causes shows in the probe latencies.
    let picking = true
    const under: number[] = []
    const probing = (async () => {
      do {
        under.push(await probeOnce())
        await pause(10)
      } while (picking || under.length < 10)
    })()
    const [cold] = await Promise.all([timed<SessionView>(`/session?id=${MAIN}`), timed<unknown>(`/usage?ids=${usageIds(9)}`)]).finally(() => {
      picking = false
    })
    await probing
    console.log(`loop under pick p99/max ${quantiles(under)}`)
    console.log(`/session cold     ${cold.ms} ms`)
    check('/session cold ≤ 1.5 s', cold.ms <= 1500)
    // A dropped or doubled boundary prompt would shift the count.
    check(
      '/session stats match the 16 MB transcript',
      cold.body.stats.totals.requests === big.requests + agentRequests && cold.body.stats.turns === big.prompts,
      `requests ${cold.body.stats.totals.requests}/${big.requests + agentRequests}, turns ${cold.body.stats.turns}/${big.prompts}`,
    )
    check('all subagents listed', cold.body.agents.length === AGENTS, String(cold.body.agents.length))

    // The /usage pick above held 8 sessions beside this one, so the store's LRU (8 open) dropped it: the first request
    // after the cold one reads the whole target again, the cost the kind filter cuts. Only the one after it is cached.
    const reopened = await timed<SessionView>(`/session?id=${MAIN}`)
    console.log(`/session reopened ${reopened.ms} ms (new gen: ${reopened.body.gen !== cold.body.gen})`)
    check('/session reopened ≤ 1.5 s', reopened.ms <= 1500)
    const cached = await timed<SessionView>(`/session?id=${MAIN}`)
    console.log(`/session cached   ${cached.ms} ms`)
    check('/session cached ≤ 100 ms', cached.ms <= 100)
  } catch (err) {
    console.log(`  FAIL ${(err as Error).message}`)
    fail = 1
  } finally {
    server.kill()
  }

  try {
    // The targets the server built, read in-process: CPU time, not wall time, so a busy host does not decide it.
    const discovery = { locate: (id: string): string => folderOf(Number.parseInt(id.slice(0, 8), 16)) }
    const ids = Array.from({ length: 8 }, (_, i) => sid(1 + i))
    const cpuMs = (run: () => void): number => {
      const c = process.cpuUsage()
      run()
      const d = process.cpuUsage(c)
      return Math.round((d.user + d.system) / 1000)
    }
    const store = createStore({ target: (id) => targetFile(discovery, id), observer: createObserver({ discovery, write: false }) }, () => false)
    const storeMs = cpuMs(() => {
      const got = store.acquire(ids)
      if (!got || got.unknown.length || got.sessions.length !== ids.length)
        throw new Error(`the store did not open all ${ids.length} targets: ${got?.unknown.join(',')}`)
      store.usage(got.sessions, got.unknown)
    })
    const fullMs = cpuMs(() => {
      for (const id of ids)
        absorb(
          createSessionData(),
          createTargetReader(targetFile(discovery, id) ?? '')
            .read()
            .items.map((i) => i.rec),
        )
    })
    if (fullMs === 0) throw new Error('the full parse read no data')
    console.log(`/usage cold 8 CPU ${storeMs} ms in the store, ${fullMs} ms parsing every line`)
    check(`/usage cold 8 CPU ≤ ${USAGE_CPU_RATIO} × a full parse`, storeMs <= USAGE_CPU_RATIO * fullMs, `${storeMs} vs ${fullMs} ms`)
  } catch (err) {
    console.log(`  FAIL ${(err as Error).message}`)
    fail = 1
  }

  try {
    // In-process, so the numbers are the store's own work without HTTP or JSON on top.
    const discovery = { locate: () => join(wsRoot, SLUG) }
    const observer = createObserver({ discovery, write: true })
    const store = createStore({ target: (id) => targetFile(discovery, id), observer }, () => false)
    observer.sync(MAIN, Number.POSITIVE_INFINITY)
    const s = store.get(MAIN)
    const before = s && store.view(s, 'all')
    if (!s || !before) throw new Error(`no session ${MAIN}`)
    const requests = before.stats.totals.requests
    const lines: string[] = []
    let bytes = 0
    for (let i = 0; bytes < 1024 * 1024; i++) {
      const l = `${JSON.stringify({
        parentUuid: null,
        isSidechain: false,
        uuid: `f0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        timestamp: new Date(T0 + 9e8 + i).toISOString(),
        sessionId: MAIN,
        type: 'assistant',
        message: {
          model: 'claude-opus-5-5',
          id: `msg_append_${i}`,
          role: 'assistant',
          content: [{ type: 'text', text: text(2000) }],
          usage: { input_tokens: 1, output_tokens: 10 },
        },
      })}\n`
      lines.push(l)
      bytes += Buffer.byteLength(l)
    }
    appendFileSync(join(wsRoot, SLUG, `${MAIN}.jsonl`), lines.join(''))
    const t = performance.now()
    let tickMs = 0
    let ticks = 0
    let v: SessionView | null = null
    // One sync gets at most 150 ms, so a loaded host can need several; the first tick is what is printed as the time.
    while (ticks === 0 || (v && v.stats.totals.requests < requests + lines.length && performance.now() - t < APPEND_MAX_MS)) {
      observer.sync(MAIN, 150)
      const after = store.get(MAIN)
      v = after && store.view(after, 'all')
      if (++ticks === 1) tickMs = Math.round(performance.now() - t)
    }
    if (!v) throw new Error(`no session ${MAIN} after the append`)
    console.log(`tick, 1 MB append ${tickMs} ms (sync + read + view, ${lines.length} new requests, ${ticks} ticks)`)
    check('append reaches the view', v.stats.totals.requests === requests + lines.length, `got ${v.stats.totals.requests - requests}`)
  } catch (err) {
    console.log(`  FAIL ${(err as Error).message}`)
    fail = 1
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
process.exit(fail)
