#!/usr/bin/env node
// A fake OpenAI-compatible server for testing Agent HQ in isolation: the chat completions API, no model behind it, no
// network beyond loopback, Node built-ins only. Start it (it prints "listening <port>") and give Agent HQ
// `http://127.0.0.1:<port>/v1` as the endpoint:
//
//   node scripts/fake-openai.mjs [--port 0]
//
// Knobs (environment):
//   FAKE_OPENAI_KEY     the key the server accepts (default: none needed). A wrong or missing key answers 401, like a real one.
//   FAKE_OPENAI_LOG     append one JSON line per request to this file (never the key itself)
//   FAKE_OPENAI_DELAY   ms of "thinking" per request (default 100)
//
// Per-prompt directives (anywhere in the last user message): fake:slow=<ms>, fake:limit (429, rate limit),
// fake:status=<code> (that HTTP status with an error body).

import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';

const env = process.env;
const KEY = env.FAKE_OPENAI_KEY || '';
const log = (data) => {
  if (!env.FAKE_OPENAI_LOG) return;
  try { appendFileSync(env.FAKE_OPENAI_LOG, `${JSON.stringify({ ts: new Date().toISOString(), ...data })}\n`); } catch {}
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const route = url.pathname.replace(/^\/v1/, '');
  const authorized = !KEY || req.headers.authorization === `Bearer ${KEY}`;
  let raw = '';
  for await (const chunk of req) raw += chunk;

  if (!authorized) {
    log({ route, status: 401, key: req.headers.authorization ? 'wrong' : 'missing' });
    return send(res, 401, { error: { message: 'Incorrect API key provided.', type: 'invalid_request_error', code: 'invalid_api_key' } });
  }
  if (req.method === 'GET' && route === '/models') return send(res, 200, { object: 'list', data: [{ id: 'fake-model', object: 'model' }] });
  if (req.method !== 'POST' || route !== '/chat/completions') return send(res, 404, { error: { message: `Unknown route ${req.method} ${url.pathname}` } });

  let body;
  try { body = JSON.parse(raw); } catch { return send(res, 400, { error: { message: 'The body is not JSON.' } }); }
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const last = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const directives = {};
  for (const m of String(last).matchAll(/fake:(\w+)(?:=([^\s]+))?/g)) directives[m[1]] = m[2] ?? true;
  log({
    route, model: body.model, key: KEY ? 'ok' : 'none', messages: messages.length, roles: messages.map((m) => m.role),
    system: messages[0]?.role === 'system', tools: body.tools !== undefined, stream: body.stream === true, prompt: String(last).slice(0, 300),
  });
  await sleep(Number(directives.slow ?? env.FAKE_OPENAI_DELAY ?? 100));

  if (directives.limit) return send(res, 429, { error: { message: 'Rate limit reached for requests on this plan. Try again later.', type: 'rate_limit_exceeded', code: 'rate_limit_exceeded' } });
  if (typeof directives.status === 'string') return send(res, Number(directives.status), { error: { message: `Fake error ${directives.status}`, type: 'fake_error' } });

  const clean = String(last).replace(/fake:\w+(=[^\s]+)?/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const text = `Hi! I'm a fake model (${body.model}). You said: "${clean}"`;
  send(res, 200, {
    id: `chatcmpl-${Date.now()}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model,
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 100 + String(last).length, completion_tokens: Math.ceil(text.length / 4), total_tokens: 120 },
  });
});

const i = process.argv.indexOf('--port');
server.listen(Number(i >= 0 ? process.argv[i + 1] : env.PORT ?? 0), '127.0.0.1', () => {
  console.log(`listening ${server.address().port}`);
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));
