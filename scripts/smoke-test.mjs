#!/usr/bin/env node
/**
 * Optional verification: send one tiny Chat Completions request to every model
 * configured in Antigravity's gateway. Requires the gateway config written by
 * setup.mjs. Makes real API calls against your OpenCode Go quota (very small).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_CONFIG = path.join(os.homedir(), '.gemini', 'config', 'config.json');

function expandHome(input) {
  if (input === '~') return os.homedir();
  if (input.startsWith('~/') || input.startsWith('~\\')) return path.join(os.homedir(), input.slice(2));
  return input;
}

function usage() {
  console.log(`Smoke-test the gateway models in Antigravity's config.

Usage:
  node scripts/smoke-test.mjs [options]

Options:
  --config <file.json>   Antigravity config (default: ~/.gemini/config/config.json)
  --concurrency <n>      Parallel requests (default: 4)
  --limit <n>            Test only the first n configured models
  --timeout <ms>         Per-request timeout (default: 90000)
  -h, --help             Show this help

Each model receives: "Reply with exactly two uppercase letters: OK" with
max_tokens 64. HTTP 200 counts as reachable. Exit code is 1 if any request fails.
`);
}

function parsePositiveInt(value, flag) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${flag} must be a positive integer`);
  return n;
}

function parseArgs(argv) {
  const opts = { configPath: DEFAULT_CONFIG, concurrency: 4, limit: null, timeoutMs: 90000, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const take = (flag) => {
      if (i + 1 >= argv.length) throw new Error(`${flag} requires a value`);
      return argv[++i];
    };
    switch (arg) {
      case '-h':
      case '--help':
        opts.help = true;
        break;
      case '--config':
        opts.configPath = path.resolve(expandHome(take(arg)));
        break;
      case '--concurrency':
        opts.concurrency = parsePositiveInt(take(arg), '--concurrency');
        break;
      case '--limit':
        opts.limit = parsePositiveInt(take(arg), '--limit');
        break;
      case '--timeout':
        opts.timeoutMs = parsePositiveInt(take(arg), '--timeout');
        break;
      default:
        throw new Error(`Unknown option: ${arg} (use --help)`);
    }
  }
  if (opts.concurrency > 16) throw new Error('--concurrency must be 16 or lower');
  return opts;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    usage();
    return;
  }

  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(opts.configPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new Error(`Cannot read Antigravity config at ${opts.configPath}: ${err.message}`);
  }
  const gateway = cfg && cfg.gateway;
  if (!gateway || gateway.enabled !== true) throw new Error('gateway.enabled is not true in the config');
  if (typeof gateway.url !== 'string' || !/^https?:\/\//i.test(gateway.url)) throw new Error('gateway.url is missing or not http(s)');
  if (typeof gateway.apiKey !== 'string' || !gateway.apiKey) throw new Error('gateway.apiKey is missing');
  const models = (cfg.models && Array.isArray(cfg.models.list) ? cfg.models.list : [])
    .map((entry) => entry && entry.modelId)
    .filter((id) => typeof id === 'string' && id);
  if (models.length === 0) throw new Error('models.list is empty; run scripts/setup.mjs first');
  const targets = opts.limit ? models.slice(0, opts.limit) : models;

  const base = gateway.url.replace(/\/+$/, '');
  const url = `${base}/v1/chat/completions`;
  const extraHeaders = gateway.customHeaders && typeof gateway.customHeaders === 'object' ? gateway.customHeaders : {};
  const headers = {
    ...extraHeaders,
    Authorization: `Bearer ${gateway.apiKey}`,
    'Content-Type': 'application/json',
    'User-Agent': 'antigravity-opencode-go/smoke-test',
  };
  console.log(`Testing ${targets.length} model(s) at ${url}`);
  if (!extraHeaders['x-opencode-session']) {
    console.warn('Warning: x-opencode-session is not set in gateway.customHeaders; OpenCode Go normally requires it.');
  }

  const results = [];
  let next = 0;
  async function worker() {
    while (next < targets.length) {
      const model = targets[next++];
      const started = Date.now();
      try {
        const res = await fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model,
              messages: [{ role: 'user', content: 'Reply with exactly two uppercase letters: OK' }],
              max_tokens: 64,
              stream: false,
            }),
          },
          opts.timeoutMs
        );
        const text = await res.text();
        let detail = '';
        let ok = res.ok;
        try {
          const data = JSON.parse(text);
          if (res.ok) {
            detail = ((data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '')
              .replace(/\s+/g, ' ')
              .slice(0, 60);
            if (!detail) detail = '(empty content; reasoning may have used the token budget)';
          } else {
            const message = data.error && (data.error.message || JSON.stringify(data.error));
            detail = String(message || text).replace(/\s+/g, ' ').slice(0, 200);
          }
        } catch {
          detail = text.replace(/\s+/g, ' ').slice(0, 200);
        }
        results.push({ model, status: res.status, ok, ms: Date.now() - started, detail });
      } catch (err) {
        results.push({ model, status: 'ERR', ok: false, ms: Date.now() - started, detail: err.message });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(opts.concurrency, targets.length) }, () => worker()));

  results.sort((a, b) => targets.indexOf(a.model) - targets.indexOf(b.model));
  for (const r of results) {
    const status = String(r.status).padEnd(4);
    console.log(`${status} ${String(r.ms).padStart(6)}ms  ${r.model.padEnd(30)} ${r.detail}`);
  }
  const okCount = results.filter((r) => r.ok).length;
  console.log(`\nSUMMARY ok=${okCount}/${results.length}`);
  if (okCount !== results.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
});
