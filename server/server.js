#!/usr/bin/env node
/* agent-halo server — zero-dependency Node
 * - serves ./app as static files
 * - SSE endpoint /api/events: streams agent events to the frontend
 * - source "mock": simulated agent session (phases: PLAN → IMPLEMENT → TEST → DEBUG → VERIFY)
 * - source "hive": tails ~/.agent-halo/<session>/events.jsonl written by CLI hooks
 * API:
 *   GET /api/events?src=mock       live simulated session (default)
 *   GET /api/events?src=hive       real sessions from the hive dir
 *   GET /api/sessions              list hive sessions + event counts
 * See docs/EVENTS.md for the event schema.
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = +(process.env.PORT || 8488);
const APP = path.join(__dirname, '..', 'app');
const HIVE = process.env.HALO_HIVE || path.join(process.env.HOME || '', '.agent-halo');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.mp3': 'audio/mpeg', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.md': 'text/markdown', '.svg': 'image/svg+xml' };

/* ---------------- SSE hub ---------------- */
const clients = new Set(); // { res, src, session? }
function broadcast(obj, src, session) {
  const line = `data: ${JSON.stringify(obj)}\n\n`;
  for (const c of clients)
    if (c.src === src && (!c.session || !session || c.session === session)) c.res.write(line);
}

/* ---------------- mock session generator ----------------
 * A believable coding-agent session: uneven tool rhythm, phase changes,
 * bursts and stalls, occasional sub-agent spawns and token accounting. */
const rint = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pickw = (pairs) => { // [[tool, weight], ...]
  let sum = pairs.reduce((s, p) => s + p[1], 0), r = Math.random() * sum;
  for (const [t, w] of pairs) { r -= w; if (r <= 0) return t; }
  return pairs[0][0];
};

const FILES = ['src/app/bootstrap.js', 'src/world/world.js', 'src/world/WorldConfig.js', 'src/renderer/Renderer.js',
  'src/world/terrain.js', 'src/world/biomes.js', 'test/chunkManager.test.js', 'test/world.test.js',
  'package.json', 'pnpm-lock.yaml', 'AGENTS.md', 'src/assets/sources.js', 'src/script.js'];
const CMDS = { TEST: 'pnpm test', BUILD: 'pnpm build', LINT: 'node --check', GREP: 'rg -n pattern src/', GIT: 'git status --short' };

const PHASES = [
  { name: 'PLAN',      dur: [8, 14],  gap: [600, 2000], tools: [['Read', 5], ['Grep', 3], ['Glob', 2]], fail: 0 },
  { name: 'IMPLEMENT', dur: [18, 30], gap: [130, 750],  tools: [['Edit', 5], ['Write', 2.5], ['Read', 2], ['Bash', 1]], fail: 0.05 },
  { name: 'TEST',      dur: [10, 16], gap: [450, 1600], tools: [['Bash', 6], ['Read', 3]], fail: 0.45 },
  { name: 'DEBUG',     dur: [14, 24], gap: [280, 1100], tools: [['Read', 4], ['Bash', 3.5], ['Edit', 3], ['Grep', 1.5]], fail: 0.15 },
  { name: 'VERIFY',    dur: [8, 12],  gap: [500, 1800], tools: [['Bash', 5], ['Read', 4], ['Glob', 1]], fail: 0.1 },
];

function mockCall(phase) {
  const tool = pickw(phase.tools);
  const f = FILES[rint(0, FILES.length - 1)];
  const ev = { type: 'tool_call', ts: Date.now(), seq: 0, tool, phase: phase.name };
  if (tool === 'Bash') { const k = pickw([['TEST', 5], ['BUILD', 2], ['LINT', 2], ['GIT', 1]]); ev.path = CMDS[k]; ev.detail = k; ev.dur = rint(400, 6500); }
  else if (tool === 'Grep' || tool === 'Glob') { ev.path = FILES[rint(0, FILES.length - 1)]; ev.dur = rint(60, 400); }
  else { ev.path = f; ev.dur = rint(40, 900); }
  return ev;
}

let mockSeq = 0, mockPhase = null, mockPhaseEnd = 0;
function mockSnippet(ev, fail) {
  const f = ev.path || 'file';
  if (ev.tool === 'Edit' || ev.tool === 'Write') {
    const l = rint(8, 40);
    return `@@ -${rint(10, 200)},3 +${rint(10, 200)},${rint(4, 8)} @@ ${f} — ${l} lines ${ev.tool === 'Edit' ? 'changed' : 'written'}`;
  }
  if (ev.tool === 'Bash' && /test/i.test(ev.path || '')) return fail ? `✗ ${rint(1, 6)} tests failed — see stack above` : `✓ ${rint(12, 148)} passed · ${(0.8 + Math.random() * 3.2).toFixed(1)}s`;
  if (ev.tool === 'Bash') return fail ? 'exit 1' : pickw([['done', 4], ['ok — no output', 2], ['built in ' + rint(1, 9) + 's', 2]]);
  if (ev.tool === 'Read') return `L${rint(1, 400)} · ${rint(20, 400)} lines read`;
  return `${rint(3, 96)} matches`;
}
function mockStep() {
  const now = Date.now();
  if (!mockPhase || now > mockPhaseEnd) {
    mockPhase = PHASES[(PHASES.indexOf(mockPhase) + 1 + PHASES.length) % PHASES.length] || PHASES[0];
    mockPhaseEnd = now + mockPhase.dur[0] * 1000 + Math.random() * (mockPhase.dur[1] - mockPhase.dur[0]) * 1000;
    broadcast({ type: 'phase', ts: now, phase: mockPhase.name }, 'mock');
  }
  const ev = mockCall(mockPhase);
  ev.seq = ++mockSeq;
  broadcast(ev, 'mock');
  // result follows the call after its duration
  const fail = Math.random() < mockPhase.fail;
  const snip = mockSnippet(ev, fail);
  setTimeout(() => broadcast({ type: 'tool_result', ts: Date.now(), seq: ev.seq, tool: ev.tool, ok: !fail, error: fail ? 'exit 1 · non-zero status' : null, dur: ev.dur, snippet: snip }, 'mock'), ev.dur + 60);
  // sub-agent spawn during implementation/debug bursts; each lands 12-34s later
  if ((mockPhase.name === 'IMPLEMENT' || mockPhase.name === 'DEBUG') && Math.random() < 0.05) {
    const nm = 'worker-' + rint(1, 9);
    broadcast({ type: 'agent_spawn', ts: Date.now(), name: nm, brief: pickw([['refactor renderer module', 3], ['fix failing tests', 3], ['update world config', 2]]) }, 'mock');
    const ok = Math.random() < 0.8;
    setTimeout(() => broadcast({ type: 'agent_done', ts: Date.now(), name: nm, ok }, 'mock'), 12000 + Math.random() * 22000);
  }
  // token accounting every few calls
  if (mockSeq % 3 === 0) {
    const tok = rint(1800, 9500);
    broadcast({ type: 'token_usage', ts: Date.now(), tokens: tok, cost: +(tok * 0.0000045).toFixed(4), model: 'kimi-k3' }, 'mock');
  }
  // uneven rhythm: short gaps in bursts, long when thinking
  let gap = mockPhase.gap[0] + Math.random() * (mockPhase.gap[1] - mockPhase.gap[0]);
  if (Math.random() < 0.08) gap += 2500 + Math.random() * 4000; // thinking stall
  setTimeout(mockStep, gap);
}

/* ---------------- hive tailer ----------------
 * ~/.agent-halo/<session>/events.jsonl — hooks append one JSON per line,
 * we poll and stream new bytes (same seam as crommacode's hive). */
const offsets = new Map(); // file -> byte offset
function tailHive() {
  let sessions;
  try { sessions = fs.readdirSync(HIVE, { withFileTypes: true }).filter(d => d.isDirectory()); } catch { return; }
  for (const d of sessions) {
    const f = path.join(HIVE, d.name, 'events.jsonl');
    let st; try { st = fs.statSync(f); } catch { continue; }
    const off = offsets.get(f) || 0;
    if (st.size <= off) { if (st.size < off) offsets.set(f, 0); continue; }
    const fd = fs.openSync(f, 'r');
    const buf = Buffer.alloc(st.size - off);
    fs.readSync(fd, buf, 0, buf.length, off); fs.closeSync(fd);
    offsets.set(f, st.size);
    for (const line of buf.toString('utf8').split('\n')) {
      const t = line.trim(); if (!t) continue;
      try { broadcast(JSON.parse(t), 'hive', d.name); } catch { /* tolerate partial line mid-write */ }
    }
  }
}
setInterval(tailHive, 500);
// on connect, replay the tail of each session so late viewers get context
function hiveReplay(res, session) {
  let sessions;
  try { sessions = fs.readdirSync(HIVE, { withFileTypes: true }); } catch { return; }
  for (const d of sessions) {
    if (!d.isDirectory()) continue;
    if (session && d.name !== session) continue;
    const f = path.join(HIVE, d.name, 'events.jsonl');
    let buf; try { buf = fs.readFileSync(f); } catch { continue; }
    const lines = buf.toString('utf8').split('\n').filter(t => t.trim()).slice(-40);
    for (const t of lines) { try { res.write(`data: ${t}\n\n`); } catch {} }
  }
}

/* ---------------- http ---------------- */
function sessionsJson() {
  const out = [];
  try {
    for (const d of fs.readdirSync(HIVE, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const f = path.join(HIVE, d.name, 'events.jsonl');
      try {
        const lines = fs.readFileSync(f, 'utf8').split('\n').filter(t => t.trim());
        let title = d.name;
        const meta = lines.find(l => l.includes('"session_meta"'));
        if (meta) { try { title = JSON.parse(meta).title || title; } catch {} }
        out.push({ session: d.name, events: lines.length, title: String(title).slice(0, 46) });
      } catch {}
    }
  } catch {}
  return out.sort((a, b) => b.events - a.events);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api/events') {
    const src = u.searchParams.get('src') === 'hive' ? 'hive' : 'mock';
    const session = (u.searchParams.get('session') || '').replace(/[^a-zA-Z0-9_-]/g, '');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`retry: 2000\n\n`);
    res.write(`data: ${JSON.stringify({ type: 'hello', ts: Date.now(), src, session: session || null, phase: mockPhase ? mockPhase.name : null })}\n\n`);
    if (src === 'hive') hiveReplay(res, session || null);
    const c = { res, src, session: session || null };
    clients.add(c);
    const ka = setInterval(() => res.write(': ka\n\n'), 15000);
    req.on('close', () => { clearInterval(ka); clients.delete(c); });
    return;
  }
  if (u.pathname === '/api/sessions') { res.writeHead(200, { 'Content-Type': 'application/json' }); return void res.end(JSON.stringify(sessionsJson())); }
  if (u.pathname === '/api/replay') {
    // timed replay of a recorded hive session: ?session=&from=&speed=
    const sess = (u.searchParams.get('session') || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const from = Math.max(0, parseInt(u.searchParams.get('from'), 10) || 0);
    const speed = Math.max(0.2, Math.min(20, +u.searchParams.get('speed') || 4));
    let lines = [];
    try { lines = fs.readFileSync(path.join(HIVE, sess, 'events.jsonl'), 'utf8').split('\n').filter(t => t.trim()); } catch {}
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify({ type: 'replay_start', ts: Date.now(), total: lines.length, from, speed })}\n\n`);
    let i = from, lastTs = null, closed = false;
    const done = () => { if (closed) return; closed = true; try { res.write(`data: ${JSON.stringify({ type: 'replay_done', ts: Date.now(), played: i - from })}\n\n`); } catch {} try { res.end(); } catch {} };
    req.on('close', done);
    const step = () => {
      if (closed || res.destroyed) return done();
      if (i >= lines.length) return done();
      let ev = null;
      try { ev = JSON.parse(lines[i]); } catch { i++; return step(); }
      const wait = lastTs != null && ev.ts > lastTs ? Math.min(2000, Math.max(15, (ev.ts - lastTs) / speed)) : 0;
      lastTs = ev.ts;
      setTimeout(() => {
        if (closed || res.destroyed) return done();
        try { res.write(`data: ${lines[i]}\n\n`); } catch { return done(); }
        i++; step();
      }, wait);
    };
    step();
    return;
  }
  let p = path.normalize(path.join(APP, u.pathname === '/' ? '/index.html' : u.pathname));
  if (!p.startsWith(APP)) { res.writeHead(403); return void res.end(); }
  fs.readFile(p, (e, buf) => {
    if (e) { res.writeHead(404); return void res.end('nf'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(buf);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`agent-halo → http://127.0.0.1:${PORT}/  (hive: ${HIVE})`);
  mockStep();
});
