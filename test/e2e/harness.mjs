/* e2e 테스트 장치: 가짜 HTTPS 사이트(chatgpt.com·gemini.google.com·claude.ai·상태 페이지·릴리즈 노트·구글 번역) + 확장을 실은 Chromium
 *
 * --host-resolver-rules 로 실제 주소를 이 서버로 돌리므로, 확장은 실제 사이트에서처럼 동작한다.
 * 스트림(답변) 요청은 테스트가 끝낼 때까지 열려 있다: const s = await srv.nextStream('chatgpt'); s.write('…'); s.end();
 */
import { createRequire } from 'node:module';
import https from 'node:https';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageFor } from './fixtures/pages.mjs';
import { SAMPLES } from './fixtures/releases.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const EXT = path.resolve(HERE, '../../ai-done-notifier');
const HOSTS = ['chatgpt.com', 'ws.chatgpt.com', 'chat.openai.com', 'gemini.google.com', 'claude.ai', 'a.claude.ai',
  'status.openai.com', 'status.claude.com', 'www.google.com',
  'help.openai.com', 'claude.com', 'gemini.google', 'translate.googleapis.com'];
// 릴리즈 노트 원문 주소 → 업체
export const RELEASE_PATHS = {
  'help.openai.com/en/articles/6825453-chatgpt-release-notes': 'openai', 'claude.com/changelog': 'claude', 'gemini.google/release-notes/': 'google',
};
// 가짜 구글 번역: 줄마다 앞에 '[ko] ' 를 붙여 gtx 응답 모양으로
export function fakeGtx(q) {
  const lines = q.split('\n');
  const segs = lines.map((l, i) => {
    const nl = i < lines.length - 1 ? '\n' : '';
    return [l.trim() ? `[ko] ${l}${nl}` : nl, `${l}${nl}`, null, null, 3];
  });
  return [segs, null, 'en'];
}
export const fixture = (name) => JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', name), 'utf8'));

// 테스트용 짧은 대기 시간 (storage.session.__timings)
export const FAST = Object.freeze({
  settle: { chatgpt: 700, gemini: 1200, claude: 700, claudecode: 700, dots: 900, duet: 900 },
  settleDefault: 700, settleAgent: 1500, pulseWindow: 1800, pulseCap: 15_000,
  streamMax: 12_000, supersede: 2500, domStale: { default: 4000, claudecode: 5000, agent: 5000 }, duetStale: 6000,
  duetReconnect: 3000,
});
// 대부분의 테스트는 "보고 있는 탭"이어도 알리게 (헤드리스 창의 초점은 믿기 어려움)
export const TEST_SETTINGS = Object.freeze({ onlyWhenAway: false, sound: false, statusWatch: false, bubble: false });

let certCache = null;
function cert() {
  if (certCache) return certCache;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidn-cert-'));
  const key = path.join(dir, 'key.pem');
  const crt = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '2',
    '-subj', '/CN=aidn-e2e', '-addext', `subjectAltName=${HOSTS.map((h) => `DNS:${h}`).join(',')}`], { stdio: 'ignore' });
  certCache = { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
  fs.rmSync(dir, { recursive: true, force: true });
  return certCache;
}

const STREAM_ROUTES = [
  ['chatgpt', (h, p) => (h === 'chatgpt.com' || h === 'chat.openai.com') && /^\/backend-(api|anon)\/(f\/)?conversation\/?$/.test(p)],
  ['gemini', (h, p) => h === 'gemini.google.com' && /BardFrontendService\/StreamGenerate$/.test(p)],
  ['claude', (h, p) => h === 'claude.ai' && /\/chat_conversations\/[^/]+\/(retry_)?completion$/.test(p)],
];

class Stream {
  constructor(kind, req, res) {
    this.kind = kind;
    this.req = req;
    this.res = res;
    this.closed = false;
    this.startedAt = Date.now();
    res.on('close', () => { this.closed = true; });
  }
  write(text) { if (!this.closed) this.res.write(text); return this; }
  end(text = '') { if (!this.closed) this.res.end(text); return this; }
  destroy() { this.req.socket.destroy(); this.closed = true; }
}

class DuetStream {
  constructor(chan, res) {
    this.chan = chan;
    this.res = res;
    this.closed = false;
    res.on('close', () => { this.closed = true; });
  }
  activity(working, root = '') {
    const d = root ? { working, thread_root_id: root } : { working };
    if (!this.closed) this.res.write(`event: session_activity\ndata: ${JSON.stringify(d)}\n\n`);
    return this;
  }
  message(text) { // 큰 메시지 이벤트 (확장은 읽지 않아야 함)
    if (!this.closed) this.res.write(`event: message\ndata: ${JSON.stringify({ text })}\n\n`);
    return this;
  }
  end() { if (!this.closed) this.res.end(); }
}

export async function startServer() {
  const streams = [];
  const duets = [];
  const waiters = [];
  const requests = [];
  const failNext = {}; // kind → 상태 코드
  const duetSnapshot = {}; // chan → [[working, root], …] 연결되자마자 보낼 활동
  const codexTasks = { items: [] }; // Codex 작업 목록 (테스트가 바꿈)
  // 릴리즈 노트: 업체 → HTML 문자열, 또는 { __code, html } (오류), 또는 (req) => 둘 중 하나
  const releases = { openai: SAMPLES.openai(), claude: SAMPLES.claude(), google: SAMPLES.google() };
  const tr = { fail: null }; // (q) => 상태 코드(실패) | 0
  const status = {
    openai: fixture('openai-ok.json'),
    claude: fixture('claude-ok.json'),
    google: [],
  };

  const take = (pred) => {
    const s = [...streams, ...duets].find((x) => !x.taken && pred(x));
    if (s) s.taken = true;
    return s;
  };
  const wake = () => {
    for (const w of [...waiters]) {
      const s = take(w.pred);
      if (s) {
        waiters.splice(waiters.indexOf(w), 1);
        clearTimeout(w.timer);
        w.resolve(s);
      }
    }
  };
  const json = (res, body, code = 200) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  const server = https.createServer(cert(), (req, res) => {
    const host = String(req.headers.host || '').split(':')[0];
    const url = new URL(req.url, `https://${host}`);
    const p = url.pathname;
    requests.push({ host, method: req.method, path: p, query: url.search, t: Date.now(), cookie: String(req.headers.cookie || ''), lang: String(req.headers['accept-language'] || '') });

    // 릴리즈 노트 원문
    const relKey = req.method === 'GET' && RELEASE_PATHS[host + p];
    if (relKey) {
      let body = releases[relKey];
      if (typeof body === 'function') body = body(req);
      const code = body && typeof body === 'object' ? body.__code : 200;
      res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(typeof body === 'string' ? body : (body?.html || 'error'));
      return;
    }
    // 구글 번역 (gtx)
    if (host === 'translate.googleapis.com' && p === '/translate_a/single') {
      const q = url.searchParams.get('q') || '';
      const code = tr.fail ? tr.fail(q) : 0;
      if (code) { res.writeHead(code, { 'content-type': 'text/plain' }); res.end('error'); return; }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
      res.end(JSON.stringify(fakeGtx(q)));
      return;
    }

    // 상태 페이지
    const statusKey = (host === 'status.openai.com' && p === '/api/v2/summary.json' && 'openai')
      || (host === 'status.claude.com' && p === '/api/v2/summary.json' && 'claude')
      || (host === 'www.google.com' && p === '/appsstatus/dashboard/incidents.json' && 'google');
    if (statusKey) {
      const body = status[statusKey];
      if (body && body.__code) { res.writeHead(body.__code); res.end('error'); return; }
      json(res, body);
      return;
    }

    // Codex 작업 목록
    if (host === 'chatgpt.com' && p === '/backend-api/wham/tasks/list') {
      json(res, codexTasks);
      return;
    }

    // 답변 스트림
    if (req.method === 'POST') {
      const route = STREAM_ROUTES.find(([, match]) => match(host, p));
      if (route) {
        const kind = route[0];
        req.resume();
        if (failNext[kind]) {
          const code = failNext[kind];
          delete failNext[kind];
          res.writeHead(code, { 'content-type': 'text/plain' });
          res.end('server error');
          return;
        }
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write(' ');
        streams.push(new Stream(kind, req, res));
        wake();
        return;
      }
      if (host === 'gemini.google.com' && p.endsWith('/batchexecute')) {
        req.resume();
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(")]}'\n[]");
        return;
      }
    }

    // Duet 활동 스트림
    const dm = host === 'claude.ai' && req.method === 'GET' && p.match(/^\/v1\/code\/channels\/([^/]+)\/messages\/stream$/);
    if (dm) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      const d = new DuetStream(dm[1], res);
      for (const [working, root] of duetSnapshot[dm[1]] || []) d.activity(working, root);
      duets.push(d);
      wake();
      return;
    }

    // 화면
    const html = req.method === 'GET' ? pageFor(host, p) : null;
    if (html) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  // GPT Dots 메시지 소켓 (wss://ws.chatgpt.com): 테스트는 서버 → 페이지 방향으로만 보낸다
  const sockets = new Set();
  server.on('upgrade', (req, socket) => {
    const host = String(req.headers.host || '').split(':')[0];
    const key = req.headers['sec-websocket-key'];
    if (host !== 'ws.chatgpt.com' || !key) { socket.destroy(); return; }
    const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    socket.on('data', () => {}); // 페이지가 보내는 프레임은 읽지 않음
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));
  });
  const wsFrame = (text) => {
    const data = Buffer.from(text);
    const n = data.length;
    let head;
    if (n < 126) head = Buffer.from([0x81, n]);
    else if (n < 65536) head = Buffer.from([0x81, 126, n >> 8, n & 255]);
    else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
    return Buffer.concat([head, data]);
  };

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  return {
    port,
    status,
    releases,
    tr,
    codexTasks,
    requests,
    streams,
    duets,
    duetSnapshot,
    failNext(kind, code) { failNext[kind] = code; },
    wsCount: () => sockets.size,
    wsSend(obj) {
      const frame = wsFrame(typeof obj === 'string' ? obj : JSON.stringify(obj));
      for (const s of sockets) s.write(frame);
      return sockets.size;
    },
    nextStream(kind, timeout = 10_000) {
      return this.next((s) => s instanceof Stream && s.kind === kind, timeout, `${kind} 스트림`);
    },
    nextDuet(chan = 'chan_test', timeout = 10_000) {
      return this.next((s) => s instanceof DuetStream && s.chan === chan, timeout, 'Duet 스트림');
    },
    next(pred, timeout, label) {
      const s = take(pred);
      if (s) return Promise.resolve(s);
      return new Promise((resolve, reject) => {
        const w = { pred, resolve, timer: setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error(`${label} 요청이 오지 않음`)); }, timeout) };
        waiters.push(w);
      });
    },
    close() {
      for (const s of [...streams, ...duets]) { try { s.res.destroy(); } catch { /* 무시 */ } }
      for (const s of sockets) s.destroy();
      server.closeAllConnections?.();
      return new Promise((r) => server.close(() => r()));
    },
  };
}

/* ---------- 브라우저 ---------- */
// profile: 크롬을 껐다 켜도 남는 프로필 폴더 (비우면 매번 새 프로필) · locale: 브라우저 언어 (예: 'ko-KR')
export async function launch(srv, { settings = {}, timings = FAST, profile = '', locale = '' } = {}) {
  const rules = HOSTS.map((h) => `MAP ${h} 127.0.0.1:${srv.port}`).join(', ');
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    ...(locale ? { locale } : {}),
    ignoreHTTPSErrors: true,
    args: [
      `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`,
      `--host-resolver-rules=${rules}`, '--no-proxy-server', '--ignore-certificate-errors',
    ],
  });
  const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15_000 });
  const extId = new URL(sw.url()).host;
  const h = { context, extId, srv };
  h.sw = () => context.serviceWorkers().find((w) => w.url().startsWith(`chrome-extension://${extId}/`)) || sw;
  h.eval = async (fn, arg) => {
    for (let i = 0; ; i++) {
      try {
        return await h.sw().evaluate(fn, arg);
      } catch (e) { // 서비스 워커가 다시 시작된 경우: 새 워커로 한 번 더
        if (i >= 2) throw e;
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  };
  await h.eval(async ({ s, t }) => {
    await chrome.storage.session.set({ __timings: t });
    await chrome.storage.sync.set(s);
  }, { s: { ...TEST_SETTINGS, ...settings }, t: timings });
  h.events = () => h.eval(() => chrome.storage.session.get('events').then((r) => r.events || []));
  h.pending = () => h.eval(() => chrome.storage.session.get('pending').then((r) => r.pending || []));
  h.iconState = () => h.eval(() => chrome.storage.session.get('iconState').then((r) => r.iconState || null));
  h.statusState = () => h.eval(() => chrome.storage.local.get('statusState').then((r) => r.statusState || null));
  h.notifications = () => h.eval(() => chrome.notifications.getAll());
  h.set = (s) => h.eval((v) => chrome.storage.sync.set(v), s);
  h.open = async (url) => {
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForFunction(() => Boolean(window.__t));
    await settleContent(page);
    return page;
  };
  h.close = () => context.close();
  return h;
}

// 감시 스크립트(document_idle)가 자리 잡을 때까지: content.js 가 시작 끝에 보내는 hello 를 기다린다
export async function settleContent(page) {
  await page.waitForLoadState('load');
  await page.waitForFunction(() => window.__aidnReady > 0, null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(200);
}

/* ---------- 기다리기 ---------- */
export async function waitFor(fn, { timeout = 15_000, interval = 150, message = '조건' } = {}) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    last = await fn();
    if (last) return last;
    if (Date.now() > end) throw new Error(`${message}: ${timeout}ms 안에 만족하지 않음`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

export const notified = (evs, site) => evs.filter((e) => e.kind === 'notified' && (!site || e.site === site));
export const ofKind = (evs, kind) => evs.filter((e) => e.kind === kind);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 감지 → 알림까지 기다리고 그 사건 기록들을 돌려준다
export async function waitNotified(h, site, count = 1, timeout = 15_000) {
  return waitFor(async () => {
    const evs = await h.events();
    const n = notified(evs, site);
    return n.length >= count ? n : null;
  }, { timeout, message: `${site} 알림 ${count}개` });
}
