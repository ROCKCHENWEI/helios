#!/usr/bin/env node
/* Claude Code → HELIOS collector (writes to the hive).
 * Wired via ~/.claude/settings.json hooks (PreToolUse / PostToolUse / Stop).
 * Reads the hook JSON on stdin, appends one event line to the hive:
 *   ~/.agent-halo/<session_id>/events.jsonl
 * Never touches the agent's context; exit 0 always. */
'use strict';
const fs = require('fs');
const path = require('path');
const HOME = process.env.HOME || '';
const HIVE = process.env.HALO_HIVE || path.join(HOME, '.agent-halo');

let raw = '';
process.stdin.on('data', c => raw += c);
process.stdin.on('end', () => {
  try {
    const h = JSON.parse(raw || '{}');
    const dir = path.join(HIVE, h.session_id || 'default');
    fs.mkdirSync(dir, { recursive: true });
    let ev = null;
    if (h.hook_event_name === 'PreToolUse' && h.tool_name) {
      const ti = h.tool_input || {};
      ev = { ts: Date.now(), type: 'tool_call', tool: h.tool_name,
        path: ti.file_path || ti.path || ti.pattern || ti.command || ti.cmd || '',
        detail: h.tool_name === 'Bash' ? (ti.command || '').split(' ').slice(0, 2).join(' ') : '' };
    } else if (h.hook_event_name === 'SubagentStart') {
      ev = { ts: Date.now(), type: 'agent_spawn', name: h.subagent_id || h.agent_type || 'subagent', brief: String(h.prompt || '').slice(0, 60) };
    } else if (h.hook_event_name === 'SubagentStop') {
      ev = { ts: Date.now(), type: 'agent_done', name: h.subagent_id || h.agent_type || 'subagent', ok: true };
    } else if (h.hook_event_name === 'PostToolUse' && h.tool_name) {
      const ok = !(h.tool_response && h.tool_response.error);
      let snippet = '';
      try { snippet = (typeof h.tool_response === 'object' && h.tool_response !== null
        ? JSON.stringify(h.tool_response) : String(h.tool_response || '')).slice(0, 200); } catch (e) {}
      ev = { ts: Date.now(), type: 'tool_result', tool: h.tool_name, ok,
        error: ok ? null : String(h.tool_response && h.tool_response.error || 'error').slice(0, 120), snippet };
    }
    if (ev) fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify(ev) + '\n');
  } catch (e) { /* collector must never break the agent */ }
  process.exit(0);
});
