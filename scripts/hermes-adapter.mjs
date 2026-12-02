#!/usr/bin/env node
/* agent-halo Hermes adapter — translates Hermes Agent sessions into the halo hive.
 *
 * Hermes stores every session in ~/.hermes/state.db (SQLite):
 *   sessions(id, source, model, title, cwd, started_at, ...)
 *   messages(id, session_id, role, content, tool_calls, tool_name, token_count, timestamp)
 * This adapter follows a session (default: the most recently active one), polls for
 * new messages every second and APPENDS translated events to
 *   ~/.agent-halo/hermes-<shortid>/events.jsonl
 * so the agent-halo server's hive tailer (and replay) pick them up for free.
 *
 * Usage:
 *   node scripts/hermes-adapter.mjs                # follow latest active session
 *   node scripts/hermes-adapter.mjs --session <id> # follow a specific session
 *   node scripts/hermes-adapter.mjs --backfill     # replay whole session into hive first
 */
'use strict';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';

const DB = process.env.HERMES_DB || path.join(process.env.HOME || '', '.hermes', 'state.db');
const HIVE = process.env.HALO_HIVE || path.join(process.env.HOME || '', '.agent-halo');
const POLL = 1000;

const args = process.argv.slice(2);
const wantSession = args.includes('--session') ? args[args.indexOf('--session') + 1] : null;
const BACKFILL = args.includes('--backfill');

const q = (sql) => new Promise((res, rej) =>
  execFile('sqlite3', ['-json', DB, sql], { maxBuffer: 64 << 20 }, (e, out) =>
    e ? rej(e) : res(out.trim() ? JSON.parse(out) : [])));

/* Hermes tool name → halo generic tool (drives card tint/verb) */
const TOOLMAP = {
  terminal: 'Bash', execute_code: 'Bash', computer_use: 'Bash', process_manage: 'Bash',
  read_file: 'Read', search_files: 'Grep', search: 'Grep', glob: 'Glob',
  write_file: 'Write', patch: 'Edit', edit: 'Edit',
  web_search: 'Grep', web_extract: 'Read', fetch: 'Read',
  delegate_task: 'Spawn', subagent: 'Spawn',
};

function extractPath(name, argsObj) {
  try {
    if (name === 'terminal' || name === 'execute_code') return String(argsObj.command || '').slice(0, 90);
    if (argsObj.file_path) return argsObj.file_path;
    if (argsObj.path) return argsObj.path;
    if (argsObj.pattern) return (argsObj.file_glob ? argsObj.file_glob + ' · ' : '') + argsObj.pattern;
    if (argsObj.url) return argsObj.url;
    if (argsObj.query) return String(argsObj.query).slice(0, 60);
    if (argsObj.image_url) return String(argsObj.image_url).slice(0, 60);
  } catch (e) {}
  return '';
}

let lastPhase = null;
function inferPhase(tool, pathStr) {
  const t = tool + ' ' + (pathStr || '');
  if (/test|spec/i.test(t)) return 'TEST';
  if (tool === 'Edit' || tool === 'Write' || tool === 'patch') return 'IMPLEMENT';
  if (/build|compile|npm run|pnpm/i.test(t)) return 'BUILD';
  if (tool === 'Read' || tool === 'Grep' || tool === 'Glob') return lastPhase === 'IMPLEMENT' ? 'IMPLEMENT' : 'PLAN';
  return lastPhase || 'RUN';
}

let dir = null, lastId = 0, seq = 0;
function append(ev) {
  if (!dir) return;
  fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify(ev) + '\n');
}

async function translate(rows, sessionMeta) {
  for (const m of rows) {
    if (m.role === 'assistant' && m.tool_calls) {
      let calls = [];
      try { calls = JSON.parse(m.tool_calls); } catch (e) { continue; }
      for (const c of calls) {
        const name = c.function ? c.function.name : c.name;
        if (!name) continue;
        let a = {};
        try { a = JSON.parse((c.function ? c.function.arguments : c.arguments) || '{}'); } catch (e) {}
        const gen = TOOLMAP[name] || 'Bash';
        const p = extractPath(name, a);
        const ph = inferPhase(gen, p);
        if (ph !== lastPhase) { append({ ts: Math.round(m.timestamp * 1000), type: 'phase', phase: ph }); lastPhase = ph; }
        append({ ts: Math.round(m.timestamp * 1000), type: 'tool_call', seq: ++seq, cid: c.call_id || '', tool: gen, path: p.slice(0, 90), detail: name, dur: 0 });
      }
    } else if (m.role === 'tool') {
      const raw = String(m.content || '');
      const ok = !/\berror\b|exit code [1-9]/i.test(raw.slice(0, 400));
      let snippet = '';
      try { const j = JSON.parse(raw); snippet = String(j.output ?? j.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 200); } catch (e) { snippet = raw.replace(/\s+/g, ' ').trim().slice(0, 200); }
      append({ ts: Math.round(m.timestamp * 1000), type: 'tool_result', seq: 0, cid: m.tool_call_id || '', tool: TOOLMAP[m.tool_name] || m.tool_name, ok, error: ok ? null : 'error in output', snippet });
    } else if (m.role === 'assistant' && m.token_count > 0) {
      append({ ts: Math.round(m.timestamp * 1000), type: 'token_usage', tokens: m.token_count, cost: +(m.token_count * 0.0000045).toFixed(4), model: sessionMeta ? sessionMeta.model : 'hermes' });
    }
  }
}

async function pickSession() {
  if (wantSession) {
    const hit = await q(`SELECT id, model, title FROM sessions WHERE id='${wantSession.replace(/'/g, "''")}'`);
    return hit[0] || { id: wantSession, model: 'hermes', title: wantSession };
  }
  // prefer live (unfinished) sessions with the newest activity, fall back to recent ones
  for (const where of ["s.ended_at IS NULL", "1=1"]) {
    const rows = await q(`SELECT s.id, s.model, s.title, MAX(m.id) last FROM sessions s JOIN messages m ON m.session_id = s.id WHERE ${where} GROUP BY s.id ORDER BY last DESC LIMIT 5`);
    for (const r of rows) if (r.last) return r;
  }
  const rows = await q(`SELECT id, model, title FROM sessions ORDER BY started_at DESC LIMIT 1`);
  return rows[0];
}

(async () => {
  if (!fs.existsSync(DB)) { console.error('no hermes state.db at', DB); process.exit(1); }
  const meta = await pickSession();
  const short = meta.id.replace(/^local-/, '').slice(0, 12);
  dir = path.join(HIVE, 'hermes-' + short);
  fs.mkdirSync(dir, { recursive: true });
  console.log(`hermes adapter: following ${meta.id.slice(0, 24)}… (${meta.title || 'untitled'}) → ${dir}/events.jsonl`);

  if (!BACKFILL) { // start from the tail unless backfilling
    const c = await q(`SELECT COALESCE(MAX(id),0) n FROM messages WHERE session_id='${meta.id.replace(/'/g, "''")}'`);
    lastId = c[0].n;
  }
  append({ ts: Date.now(), type: 'session_meta', session: short, title: meta.title || 'hermes session', model: meta.model || '' });

  for (;;) {
    try {
      const esc = meta.id.replace(/'/g, "''");
      const rows = await q(`SELECT id, role, tool_calls, tool_name, content, tool_call_id, token_count, timestamp FROM messages WHERE session_id='${esc}' AND id > ${lastId} ORDER BY id LIMIT 200`);
      if (rows.length) { lastId = rows[rows.length - 1].id; await translate(rows, meta); }
    } catch (e) { console.error('poll error:', e.message); }
    await new Promise(r => setTimeout(r, POLL));
  }
})();
