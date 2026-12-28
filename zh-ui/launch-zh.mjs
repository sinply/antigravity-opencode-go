// 启用 Antigravity 桌面端内置简体中文界面（不修改安装目录）。
// 做两件事：
// 1. 在 %APPDATA%\Antigravity\app_storage.json 写入 enable-i18n 覆盖项与 agy.locale；
// 2. 以本机调试端口启动 Antigravity，用 CDP 在页面脚本执行前把
//    window.__APP_CONFIG__ 的 devMode 设为 true、locale 设为 zh-CN。
// 仅支持 Windows，需要 Node.js 22+（原生 WebSocket）。
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const PORT = 19222;
const LOCALE = 'zh-CN';
const EXE = process.env.ANTIGRAVITY_EXE
  || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity', 'Antigravity.exe');
const ROAMING = path.join(process.env.APPDATA || '', 'Antigravity');
const STORAGE = path.join(ROAMING, 'app_storage.json');
const BACKUP = path.join(ROAMING, 'app_storage.json.bak-i18n');
const OVERRIDE_KEY = 'jetski.developer.customFlagOverrides';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(...args) {
  console.log(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}]`, ...args);
}

function isRunning() {
  try {
    const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq Antigravity.exe', '/NH'], { encoding: 'utf8' });
    return /Antigravity\.exe/i.test(r.stdout || '');
  } catch {
    return false;
  }
}

function prepareStorage() {
  const raw = fs.readFileSync(STORAGE, 'utf8');
  const data = JSON.parse(raw);
  if (!fs.existsSync(BACKUP)) {
    fs.writeFileSync(BACKUP, raw, 'utf8');
    log('已备份原始配置到', BACKUP);
  }
  let overrides = {};
  try {
    overrides = JSON.parse(data[OVERRIDE_KEY] || '{}');
  } catch {
    overrides = {};
  }
  if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) overrides = {};
  overrides['enable-i18n'] = true;
  data[OVERRIDE_KEY] = JSON.stringify(overrides);
  data['agy.locale'] = LOCALE;
  const tmp = STORAGE + '.tmp-i18n';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, STORAGE);
  log('已写入 enable-i18n 覆盖项与 agy.locale=zh-CN');
}

function injectSource() {
  return `(() => {
    const force = ${JSON.stringify({ devMode: true, locale: LOCALE })};
    const apply = (value) => Object.assign({}, value && typeof value === 'object' ? value : {}, force);
    const install = (name) => {
      let current;
      try {
        Object.defineProperty(window, name, {
          configurable: false,
          enumerable: true,
          get() { return current; },
          set(value) { current = apply(value); },
        });
      } catch (e) {
        try { window[name] = apply(window[name]); } catch (e2) {}
      }
    };
    install('__APP_CONFIG__');
    install('APP_CONFIG');
  })();`;
}

async function fetchJson(url, timeoutMs = 2000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 0;
    this.pending = new Map();
    this.closed = false;
    this.ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
    this.ws.addEventListener('close', () => {
      this.closed = true;
      for (const { reject, timer } of this.pending.values()) {
        clearTimeout(timer);
        reject(new Error('CDP 连接已关闭'));
      }
      this.pending.clear();
    });
  }
  open() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP 连接超时')), 10000);
      this.ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      this.ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP 连接失败')); }, { once: true });
    });
  }
  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error('CDP 连接已关闭'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP 超时: ${method}`));
      }, 15000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

const attached = new Map(); // targetId -> Cdp
let verified = false;

async function verify(cdp) {
  try {
    const res = await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const cfg = window.__APP_CONFIG__ || {};
        const text = document.body ? document.body.innerText : '';
        return JSON.stringify({
          devMode: cfg.devMode === true,
          locale: cfg.locale || null,
          lang: document.documentElement.lang,
          hasChinese: /[\\u4e00-\\u9fff]/.test(text),
        });
      })()`,
      returnByValue: true,
    });
    const info = JSON.parse(res.result.value);
    if (info.lang === LOCALE && info.devMode) {
      if (!verified) {
        verified = true;
        log('注入成功: devMode=' + info.devMode + ', locale=' + info.locale + ', htmlLang=' + info.lang + ', 含中文=' + info.hasChinese);
        log('中文界面已启用；启动器将保持运行，以便重载/新窗口时重新注入。关闭 Antigravity 后本启动器会自动结束。');
      }
    }
  } catch {
    // 页面可能正在导航；下一次轮询或重载后继续校验。
  }
}

async function attachTarget(target) {
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  try {
    await cdp.open();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: injectSource() });
  } catch (e) {
    log('附加页面失败:', e.message);
    cdp.close();
    return;
  }
  attached.set(target.id, cdp);
  const url = target.url || '';
  if (/^http:\/\/127\.0\.0\.1:\d+\//.test(url)) {
    log('已附加本机界面，重载以应用中文配置…');
    try {
      await cdp.send('Page.reload', { ignoreCache: false });
    } catch (e) {
      log('重载失败:', e.message);
    }
    setTimeout(async () => {
      await sleep(6000);
      await verify(cdp);
    }, 200);
  }
}

async function pollTargets() {
  const list = await fetchJson(`http://127.0.0.1:${PORT}/json/list`);
  if (!Array.isArray(list)) return;
  for (const target of list) {
    if (target.type !== 'page' || !target.webSocketDebuggerUrl) continue;
    const existing = attached.get(target.id);
    if (existing) {
      if (!existing.closed) continue;
      attached.delete(target.id);
    }
    await attachTarget(target);
  }
}

async function main() {
  if (!fs.existsSync(EXE)) {
    console.error('未找到 Antigravity.exe:', EXE);
    console.error('可用环境变量 ANTIGRAVITY_EXE 指定可执行文件路径。');
    process.exit(1);
  }
  if (isRunning()) {
    console.error('检测到 Antigravity 正在运行。请先从托盘完全退出，再运行本启动器。');
    process.exit(2);
  }
  if (!fs.existsSync(STORAGE)) {
    console.error('未找到配置文件:', STORAGE);
    console.error('请先正常启动一次 Antigravity，让它生成用户配置后再运行本启动器。');
    process.exit(1);
  }
  prepareStorage();
  log('启动 Antigravity（本机调试端口 ' + PORT + '）…');
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  const child = spawn(EXE, [
    `--remote-debugging-port=${PORT}`,
    '--remote-debugging-address=127.0.0.1',
  ], { detached: true, stdio: 'ignore', env: childEnv });
  child.on('error', (e) => log('启动 Antigravity 失败:', e.message));
  child.unref();

  let version = null;
  for (let i = 0; i < 90; i++) {
    version = await fetchJson(`http://127.0.0.1:${PORT}/json/version`, 1500);
    if (version) break;
    if (i === 89) {
      console.error('未检测到调试端口，Antigravity 可能未成功启动。');
      process.exit(3);
    }
    await sleep(1000);
  }
  log('已连接:', version.Browser || 'Antigravity');

  let lastCleanup = Date.now();
  let exitPolls = 0;
  while (true) {
    await pollTargets();
    if (Date.now() - lastCleanup > 5000) {
      for (const [id, cdp] of attached) {
        if (cdp.closed) attached.delete(id);
      }
      lastCleanup = Date.now();
    }
    const anyAlive = [...attached.values()].some((c) => !c.closed);
    if (!anyAlive && !isRunning()) {
      exitPolls++;
      if (exitPolls >= 10) {
        log('Antigravity 已退出，启动器结束。');
        process.exit(0);
      }
    } else {
      exitPolls = 0;
    }
    await sleep(500);
  }
}

main().catch((e) => {
  console.error('启动器异常:', e && e.stack ? e.stack : e);
  process.exit(1);
});
