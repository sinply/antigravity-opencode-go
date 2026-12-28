#!/usr/bin/env node
/**
 * Configure the Antigravity desktop app to use OpenCode Go through its built-in
 * gateway setting. No Antigravity CLI, no third-party gateway, no npm dependencies.
 *
 * Tested with Antigravity 2.43.1 (Hub) on Windows and the OpenCode Go catalog
 * from 2026-12-28. This uses a gateway configuration block that is officially
 * documented for Antigravity Enterprise Gateway; personal use is unsupported
 * and upgrades may change behavior. Review README.md before using.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_BASE_URL = 'https://opencode.ai/inference/go';
const DEFAULT_SESSION_ID = 'ses_antigravity_desktop_opencode_go';
const DEFAULT_MODEL = 'deepseek-v4.1-flash';
const DEFAULT_PROFILE = path.join(REPO_ROOT, 'profiles', 'curated.json');
const MAX_CUSTOM_MODELS = 32;

function expandHome(input) {
  if (input === '~') return os.homedir();
  if (input.startsWith('~/') || input.startsWith('~\\')) return path.join(os.homedir(), input.slice(2));
  return input;
}

function resolveInputPath(input) {
  return path.resolve(expandHome(input));
}

function usage() {
  console.log(`Antigravity desktop -> OpenCode Go (gateway mode)

Usage:
  node scripts/setup.mjs [options]

Options:
  --dry-run              Fetch and validate everything, but do not write files.
  --print-redacted       Print the resulting config with gateway.apiKey hidden.
  --all-chat             Select every OpenCode Go model of type "chat" (max 32).
  --allow <file.json>    Use a custom allowlist (JSON array or { "models": [...] }).
  --default <modelId>    Default model (default: ${DEFAULT_MODEL}, or profile default).
  --base-url <url>       OpenCode Go base URL (default: ${DEFAULT_BASE_URL}).
  --session-id <value>   Fixed x-opencode-session header value.
  --no-limits            Do not write maxTokens / maxOutputTokens from model metadata.
  --catalog <file.json>  Use a saved /v1/models response instead of fetching it.
  --auth <file.json>     OpenCode auth.json path (default: auto-detect).
  --config <file.json>   Antigravity config path (default: ~/.gemini/config/config.json).
  --restore <backup>     Restore a config backup, then exit. Does not need the API key.
  -h, --help             Show this help.

Default model selection: the curated profile at profiles/curated.json (28 chat models).
The default profile is intentionally limited to stay inside Antigravity's cap of
32 custom (non-built-in) gateway models.
`);
}

function parseArgs(argv) {
  const opts = {
    help: false,
    dryRun: false,
    printRedacted: false,
    noLimits: false,
    allChat: false,
    allow: null,
    defaultModel: null,
    baseUrl: DEFAULT_BASE_URL,
    sessionId: DEFAULT_SESSION_ID,
    catalogPath: null,
    authPath: null,
    configPath: null,
    restore: null,
  };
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
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--print-redacted':
        opts.printRedacted = true;
        break;
      case '--no-limits':
        opts.noLimits = true;
        break;
      case '--all-chat':
        opts.allChat = true;
        break;
      case '--allow':
        opts.allow = take(arg);
        break;
      case '--default':
        opts.defaultModel = take(arg);
        break;
      case '--base-url':
        opts.baseUrl = take(arg);
        break;
      case '--session-id':
        opts.sessionId = take(arg);
        break;
      case '--catalog':
        opts.catalogPath = take(arg);
        break;
      case '--auth':
        opts.authPath = take(arg);
        break;
      case '--config':
        opts.configPath = take(arg);
        break;
      case '--restore':
        opts.restore = take(arg);
        break;
      default:
        throw new Error(`Unknown option: ${arg} (use --help)`);
    }
  }
  if (opts.allChat && opts.allow) throw new Error('Use either --all-chat or --allow, not both');
  return opts;
}

const defaultConfigPath = () => path.join(os.homedir(), '.gemini', 'config', 'config.json');

function uniquePaths(list) {
  return [...new Set(list.filter(Boolean).map((p) => path.resolve(p)))];
}

function authCandidates() {
  const home = os.homedir();
  const env = process.env;
  const dataDir = env.XDG_DATA_HOME ? path.resolve(env.XDG_DATA_HOME) : path.join(home, '.local', 'share');
  const candidates = [
    path.join(dataDir, 'opencode', 'auth.json'),
    path.join(home, '.local', 'share', 'opencode', 'auth.json'),
  ];
  if (process.platform === 'darwin') {
    candidates.push(path.join(home, 'Library', 'Application Support', 'opencode', 'auth.json'));
  }
  if (process.platform === 'win32') {
    if (env.APPDATA) candidates.push(path.join(env.APPDATA, 'opencode', 'auth.json'));
    if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, 'opencode', 'auth.json'));
  }
  return uniquePaths(candidates);
}

function readJsonFile(file, label) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    throw new Error(`Cannot read ${label} at ${file}: ${err.message}`);
  }
  text = text.replace(/^\uFEFF/, '');
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`Cannot parse ${label} at ${file}: ${err.message}`);
  }
}

function extractKeyFromAuth(auth, file) {
  const provider = auth && auth['opencode-go'];
  const key = provider && (provider.key || provider.access);
  if (typeof key !== 'string' || !key.trim()) {
    throw new Error(`No "opencode-go" API key found in ${file}. Sign in to OpenCode Go or use --auth / OPENCODE_GO_API_KEY.`);
  }
  return key.trim();
}

/**
 * Key resolution order: explicit --auth file, OpenCode's auth.json candidates,
 * then the OPENCODE_GO_API_KEY environment variable.
 */
function resolveKey(opts) {
  if (opts.authPath) {
    const file = resolveInputPath(opts.authPath);
    return { key: extractKeyFromAuth(readJsonFile(file, 'OpenCode auth file'), file), source: file };
  }
  for (const file of authCandidates()) {
    if (!fs.existsSync(file)) continue;
    const key = extractKeyFromAuth(readJsonFile(file, 'OpenCode auth file'), file);
    return { key, source: file };
  }
  const envKey = (process.env.OPENCODE_GO_API_KEY || '').trim();
  if (envKey) return { key: envKey, source: 'OPENCODE_GO_API_KEY environment variable' };
  throw new Error(
    'OpenCode Go API key not found. Sign in to OpenCode Go (auth.json), set OPENCODE_GO_API_KEY, or pass --auth <file>.'
  );
}

function loadProfile(file) {
  const resolved = resolveInputPath(file);
  const data = readJsonFile(resolved, 'model allowlist');
  let models;
  let defaultModelId;
  if (Array.isArray(data)) {
    models = data;
  } else if (data && typeof data === 'object') {
    models = data.models;
    defaultModelId = data.defaultModelId;
  }
  if (!Array.isArray(models) || models.length === 0 || models.some((id) => typeof id !== 'string')) {
    throw new Error(`Invalid model allowlist at ${resolved}. Expected a non-empty JSON array, or { "models": [...], "defaultModelId": "..." }.`);
  }
  if (defaultModelId !== undefined && typeof defaultModelId !== 'string') {
    throw new Error(`Invalid defaultModelId in ${resolved}`);
  }
  return { models: [...new Set(models.map((x) => x.trim()).filter(Boolean))], defaultModelId };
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

async function loadCatalog(opts, key) {
  if (opts.catalogPath) {
    const data = readJsonFile(resolveInputPath(opts.catalogPath), 'model catalog');
    if (!data || !Array.isArray(data.data)) {
      throw new Error(`Invalid model catalog at ${opts.catalogPath}. Expected a saved OpenCode /v1/models JSON response with a "data" array.`);
    }
    return data.data;
  }
  const base = opts.baseUrl.replace(/\/+$/, '');
  const url = `${base}/v1/models`;
  let res;
  try {
    res = await fetchWithTimeout(
      url,
      {
        headers: {
          Authorization: `Bearer ${key}`,
          'User-Agent': 'antigravity-opencode-go/setup',
        },
      },
      60000
    );
  } catch (err) {
    throw new Error(`Failed to fetch ${url}: ${err.message}`);
  }
  if (!res.ok) {
    let body = '';
    try {
      body = (await res.text()).replace(/\s+/g, ' ').slice(0, 240);
    } catch {}
    throw new Error(`OpenCode Go returned HTTP ${res.status} from ${url}. ${body}`);
  }
  const data = await res.json();
  if (!data || !Array.isArray(data.data)) {
    throw new Error(`Unexpected response from ${url}: missing "data" array`);
  }
  return data.data;
}

function isChatModel(model) {
  // OpenCode Go returns type: "chat" | "decision" | "embedding". Only chat
  // models work in Antigravity's Chat Completions agent loop.
  return model.type === undefined || model.type === 'chat';
}

function selectModels(catalog, opts, profile) {
  const byId = new Map(catalog.map((m) => [m.id, m]));
  const allowChatOnly = true;
  const requested = opts.allChat ? catalog.map((m) => m.id) : profile.models;
  const seen = new Set();
  const selected = [];
  const missing = [];
  const skippedNonChat = [];
  for (const id of requested) {
    if (seen.has(id)) continue;
    seen.add(id);
    const model = byId.get(id);
    if (!model) {
      missing.push(id);
      continue;
    }
    if (allowChatOnly && !isChatModel(model)) {
      skippedNonChat.push(id);
      continue;
    }
    selected.push(model);
  }
  const overCap = selected.slice(MAX_CUSTOM_MODELS);
  const capped = selected.slice(0, MAX_CUSTOM_MODELS);
  return {
    selected: capped,
    missing,
    skippedNonChat,
    overCap: overCap.map((m) => m.id),
  };
}

function toListEntry(model, includeLimits) {
  const entry = { modelId: model.id };
  if (typeof model.name === 'string' && model.name.trim()) entry.displayName = model.name.trim();
  if (includeLimits && model.limit && typeof model.limit === 'object') {
    const lim = model.limit;
    const input = Number.isFinite(lim.input) && lim.input > 0 ? lim.input : undefined;
    const context = Number.isFinite(lim.context) && lim.context > 0 ? lim.context : undefined;
    const maxTokens = input ?? context;
    if (maxTokens) entry.maxTokens = maxTokens;
    if (Number.isFinite(lim.output) && lim.output > 0) entry.maxOutputTokens = lim.output;
  }
  return entry;
}

function redactConfig(config) {
  const copy = JSON.parse(JSON.stringify(config));
  if (copy.gateway && copy.gateway.apiKey) copy.gateway.apiKey = '<redacted>';
  if (copy.gateway && copy.gateway.customHeaders && copy.gateway.customHeaders.Authorization) {
    copy.gateway.customHeaders.Authorization = '<redacted>';
  }
  return copy;
}

function makeTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function writeJsonFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(file, 0o600);
    } catch {}
  }
}

function backupIfExists(configPath) {
  if (!fs.existsSync(configPath)) return null;
  const backup = `${configPath}.backup-${makeTimestamp()}.json`;
  fs.copyFileSync(configPath, backup);
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(backup, 0o600);
    } catch {}
  }
  return backup;
}

function restoreBackup(opts, configPath) {
  const source = resolveInputPath(opts.restore);
  const restored = readJsonFile(source, 'backup config');
  if (!restored || typeof restored !== 'object' || Array.isArray(restored)) {
    throw new Error(`Backup at ${source} is not a JSON object`);
  }
  const safety = fs.existsSync(configPath) ? backupIfExists(configPath) : null;
  writeJsonFile(configPath, restored);
  console.log(`Restored: ${configPath}`);
  console.log(`Source:    ${source}`);
  if (safety) console.log(`Saved current config as: ${safety}`);
  console.log('Restart Antigravity completely to load the restored config.');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    usage();
    return;
  }
  const configPath = opts.configPath ? resolveInputPath(opts.configPath) : defaultConfigPath();

  if (opts.restore) {
    restoreBackup(opts, configPath);
    return;
  }

  const major = Number(process.versions.node.split('.')[0]);
  if (major < 18) throw new Error(`Node.js 18 or newer is required (found ${process.versions.node})`);

  try {
    const u = new URL(opts.baseUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('base URL must be http(s)');
  } catch (err) {
    throw new Error(`Invalid --base-url: ${err.message}`);
  }
  opts.baseUrl = opts.baseUrl.replace(/\/+$/, '');
  if (!/^[\x20-\x7e]+$/.test(opts.sessionId)) {
    throw new Error('--session-id must contain printable ASCII characters only');
  }

  let profile = null;
  if (!opts.allChat) {
    const profilePath = opts.allow ? opts.allow : DEFAULT_PROFILE;
    profile = loadProfile(profilePath);
  }

  const { key, source: keySource } = resolveKey(opts);
  const catalog = await loadCatalog(opts, key);
  const selection = opts.allChat
    ? selectModels(catalog, opts, { models: catalog.map((m) => m.id) })
    : selectModels(catalog, opts, profile);
  if (selection.selected.length === 0) throw new Error('No usable chat models were selected.');

  const defaultModel = opts.defaultModel || (profile && profile.defaultModelId) || DEFAULT_MODEL;
  if (!selection.selected.some((m) => m.id === defaultModel)) {
    throw new Error(
      `Default model "${defaultModel}" is not in the selected chat models. Include it or pass --default <modelId>.`
    );
  }

  let existing = {};
  if (fs.existsSync(configPath)) {
    existing = readJsonFile(configPath, 'Antigravity config');
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      throw new Error(`Antigravity config at ${configPath} is not a JSON object`);
    }
  }

  const next = {
    ...existing,
    gateway: {
      ...(existing.gateway || {}),
      enabled: true,
      url: opts.baseUrl,
      apiKey: key,
      wireProtocol: 'openai',
      customHeaders: {
        ...(existing.gateway && existing.gateway.customHeaders ? existing.gateway.customHeaders : {}),
        'x-opencode-session': opts.sessionId,
      },
    },
    models: {},
  };
  const nextModels = { ...(existing.models || {}) };
  // The inline list is authoritative; remove a prior remote catalog source so it
  // cannot override the selection or reintroduce models over the app's cap.
  delete nextModels.listSource;
  nextModels.defaultModelId = defaultModel;
  nextModels.list = selection.selected.map((m) => toListEntry(m, !opts.noLimits));
  nextModels.tiers = { ...(nextModels.tiers || {}), flashLite: [defaultModel], flash: [defaultModel] };
  next.models = nextModels;

  console.log(`Gateway:       ${opts.baseUrl} (wire protocol: openai)`);
  console.log(`API key from:  ${keySource} (not printed)`);
  console.log(`Models:        ${selection.selected.length} (of ${catalog.length} returned by OpenCode Go)`);
  console.log(`Default model: ${defaultModel}`);
  console.log(`Config path:   ${configPath}`);
  if (selection.missing.length) console.log(`Not in catalog (skipped): ${selection.missing.join(', ')}`);
  if (selection.skippedNonChat.length) console.log(`Non-chat models (skipped): ${selection.skippedNonChat.join(', ')}`);
  if (selection.overCap.length) console.log(`Beyond Antigravity's ${MAX_CUSTOM_MODELS}-model cap (dropped): ${selection.overCap.join(', ')}`);

  if (opts.dryRun) {
    console.log('Dry run: no files were changed.');
    if (opts.printRedacted) console.log(JSON.stringify(redactConfig(next), null, 2));
    return;
  }

  const backup = backupIfExists(configPath);
  writeJsonFile(configPath, next);
  console.log(`Wrote:         ${configPath}`);
  if (backup) console.log(`Backup:        ${backup}`);
  else console.log('Backup:        (no previous config existed)');
  if (opts.printRedacted) console.log(JSON.stringify(redactConfig(next), null, 2));
  console.log('Restart Antigravity completely to load the gateway. On Windows you can run:');
  console.log('  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/restart-antigravity.ps1');
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
});
