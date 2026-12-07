#!/usr/bin/env node
// SchoolKick MCP bridge for agents that start a local command (Claude Desktop, Claude Code, Cursor, ...).
// It forwards MCP messages from standard input to your SchoolKick server's /mcp endpoint and prints the replies.
//   SCHOOLKICK_URL      https://your-school.example.com   (the address of the app, without /app)
//   SCHOOLKICK_API_KEY  sk_...                            (Integrations > API keys; use the "admin" scope for full control)
// No packages to install. Needs Node 18 or newer.
import { createInterface } from 'node:readline';

const base = (process.env.SCHOOLKICK_URL ?? '').replace(/\/+$/, '');
const key = process.env.SCHOOLKICK_API_KEY ?? '';
if (!base || !key) { console.error('Set SCHOOLKICK_URL and SCHOOLKICK_API_KEY.'); process.exit(1); }

const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const rl = createInterface({ input: process.stdin });
let pending = 0, closed = false;
const done = () => { if (closed && !pending) process.exit(0); };
rl.on('close', () => { closed = true; done(); });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let msg; try { msg = JSON.parse(line); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  pending++;
  try {
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${key}` }, body: line, signal: AbortSignal.timeout(120_000) });
    if (res.status === 202) return;
    const text = await res.text();
    try { send(JSON.parse(text)); } catch { if (msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: `HTTP ${res.status}: ${text.slice(0, 200)}` } }); }
  } catch (e) {
    if (msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: `Could not reach ${base}: ${e.message}` } });
  } finally { pending--; done(); }
});
