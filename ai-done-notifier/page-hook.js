/* AI 답변 완료 알림 — 페이지 안(MAIN world)에서 보는 신호 (chatgpt.com, gemini.google.com, claude.ai)
 *
 * 페이지가 스스로 보내는 요청의 "응답 사본"만 읽고, 새 요청을 보내거나 로그인 정보를 읽지 않는다.
 *  - Codex  : 작업 목록·작업 상태 응답에서 작업 id·제목·상태만 (/backend-api/wham/tasks…)
 *  - Gemini : 답변 스트림 요청(StreamGenerate)이 시작·끝나는 때만 (내용은 읽지 않음)
 *  - Duet   : 활동 스트림(/v1/code/channels/<채널>/messages/stream)의 session_activity {working, thread_root_id} 만
 * 결과는 window.postMessage 로 감시 스크립트(content.js)에 넘긴다. 대화·코드 내용은 넘기지 않는다.
 */
(() => {
  if (window.__aidnHook === 3) return; // 같은 버전이 이미 설치됨 (예전 버전 훅과는 함께 있어도 됨)
  window.__aidnHook = 3;

  const ORIGIN = location.origin;
  const post = (m) => window.postMessage(m, ORIGIN);
  const str = (v) => (typeof v === 'string' ? v : '');
  const urlOf = (input) => {
    try { return new URL(typeof input === 'string' ? input : (input?.url || String(input)), location.href).href; } catch { return ''; }
  };

  /* ---------- Codex 작업 ---------- */
  const WHAM_LIST = /\/backend-api\/wham\/tasks\/list(?:\?|$)/;
  const WHAM_DETAIL = /\/backend-api\/wham\/tasks\/(task_[A-Za-z0-9_-]+)(?:\?|$)/;
  function codexStatus(display, turn) {
    const latest = display && typeof display === 'object' ? display.latest_turn_status_display : null;
    return str(latest?.turn_status) || str(turn?.turn_status) || str(display?.state) || '';
  }
  function codexPick(url, data) {
    const out = [];
    if (WHAM_LIST.test(url)) {
      for (const it of Array.isArray(data?.items) ? data.items : []) {
        if (it && typeof it.id === 'string') out.push({ id: it.id, title: str(it.title).slice(0, 120), status: codexStatus(it.task_status_display) });
      }
      return out;
    }
    const m = url.match(WHAM_DETAIL);
    if (m && data && typeof data === 'object') {
      const task = data.task && typeof data.task === 'object' ? data.task : {};
      const status = codexStatus(data.task_status_display || task.task_status_display, data.current_assistant_turn);
      if (status) out.push({ id: str(task.id) || m[1], title: str(task.title).slice(0, 120), status });
    }
    return out;
  }
  function codexReport(url, res) {
    if (!res?.ok) return;
    res.clone().json().then((data) => {
      const tasks = codexPick(url, data);
      if (tasks.length) post({ __aidn: 'codex-tasks', tasks });
    }).catch(() => {});
  }

  /* ---------- Gemini 답변 스트림 ---------- */
  const GEMINI_STREAM = /BardFrontendService\/StreamGenerate(?:[?#]|$)/;
  const live = new Set();
  let seq = 0;
  function streamStart() {
    const id = `g${(seq += 1)}`;
    live.add(id);
    post({ __aidn: 'stream', id, phase: 'start' });
    return id;
  }
  function streamEnd(id) {
    if (live.delete(id)) post({ __aidn: 'stream', id, phase: 'end' });
  }
  function drain(res, id) { // fetch 로 받는 경우: 사본을 끝까지 읽어 끝난 시각을 안다
    const reader = res.clone().body?.getReader();
    if (!reader) return streamEnd(id);
    const next = () => reader.read().then(({ done }) => (done ? streamEnd(id) : next()), () => streamEnd(id));
    return next();
  }
  const xhrUrl = new WeakMap();
  if (location.hostname === 'gemini.google.com' && window.XMLHttpRequest) {
    const XHR = XMLHttpRequest.prototype;
    const open = XHR.open;
    const send = XHR.send;
    XHR.open = function aidnOpen(method, url) {
      try { xhrUrl.set(this, urlOf(url)); } catch { /* 무시 */ }
      return open.apply(this, arguments);
    };
    XHR.send = function aidnSend() {
      if (GEMINI_STREAM.test(xhrUrl.get(this) || '')) {
        const id = streamStart();
        this.addEventListener('loadend', () => streamEnd(id), { once: true });
      }
      return send.apply(this, arguments);
    };
  }

  /* ---------- Claude Duet 활동 스트림 (SSE) ---------- */
  const DUET_STREAM = /\/v1\/code\/channels\/([^/?#]+)\/messages\/stream(?:[?#]|$)/;
  const duetState = new Map(); // `${chan}|${root}` → { chan, root, working }
  const duetOpen = new Map(); // chan → 열려 있는 스트림 수
  function duetEvent(chan, d) {
    if (!d || typeof d !== 'object' || typeof d.working !== 'boolean') return;
    const root = str(d.thread_root_id).slice(0, 80);
    const key = `${chan}|${root}`;
    duetState.delete(key);
    duetState.set(key, { chan, root, working: d.working });
    if (duetState.size > 200) duetState.delete(duetState.keys().next().value);
    post({ __aidn: 'duet', chan, root, working: d.working });
  }
  function readDuet(chan, res) {
    const reader = res.clone().body?.getReader();
    if (!reader) return;
    duetOpen.set(chan, (duetOpen.get(chan) || 0) + 1);
    const dec = new TextDecoder();
    let buf = '';
    let ev = '';
    let data = '';
    let big = false;
    const dispatch = () => {
      if (ev === 'session_activity' && data && !big) {
        try { duetEvent(chan, JSON.parse(data)); } catch { /* 형식이 다름 */ }
      }
      ev = '';
      data = '';
      big = false;
    };
    const line = (l) => {
      if (l === '') return dispatch();
      if (l[0] === ':') return undefined;
      const c = l.indexOf(':');
      const field = c < 0 ? l : l.slice(0, c);
      let val = c < 0 ? '' : l.slice(c + 1);
      if (val[0] === ' ') val = val.slice(1);
      if (field === 'event') ev = val;
      else if (field === 'data') { // 활동 표시는 작다: 큰 데이터(메시지 본문 등)는 모으지 않는다
        if (data.length + val.length > 4096) big = true;
        else data = data ? `${data}\n${val}` : val;
      }
      return undefined;
    };
    const feed = (text) => {
      buf += text;
      const re = /\r\n|\r|\n/g;
      let start = 0;
      for (let m = re.exec(buf); m; m = re.exec(buf)) {
        if (m[0] === '\r' && m.index === buf.length - 1) break; // \r\n 이 조각 사이에서 잘렸을 수 있음
        line(buf.slice(start, m.index));
        start = re.lastIndex;
      }
      buf = buf.slice(start);
      if (buf.length > 65536) buf = ''; // 줄바꿈 없는 큰 데이터: 버림
    };
    const closed = () => {
      const n = (duetOpen.get(chan) || 1) - 1;
      if (n > 0) return duetOpen.set(chan, n);
      duetOpen.delete(chan);
      for (const [k, s] of duetState) if (s.chan === chan) duetState.delete(k);
      return post({ __aidn: 'duet-closed', chan });
    };
    const next = () => reader.read().then(({ value, done }) => {
      if (done) return closed();
      feed(dec.decode(value, { stream: true }));
      return next();
    }, closed);
    next();
  }

  /* ---------- fetch 감싸기 ---------- */
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function aidnFetch(input) {
      const p = origFetch.apply(this, arguments);
      try {
        const url = urlOf(input);
        if (url.includes('/backend-api/wham/tasks')) {
          p.then((res) => codexReport(url, res), () => {});
        } else if (GEMINI_STREAM.test(url)) {
          const id = streamStart();
          p.then((res) => drain(res, id), () => streamEnd(id));
        } else {
          const m = url.match(DUET_STREAM);
          if (m) {
            const chan = decodeURIComponent(m[1]).slice(0, 80);
            p.then((res) => { if (res?.ok) readDuet(chan, res); }, () => {});
          }
        }
      } catch { /* 페이지 동작은 그대로 */ }
      return p;
    };
  }

  /* ---------- 감시 스크립트가 (다시) 시작하면 지금 상태를 다시 알려 줌 ---------- */
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.__aidn !== 'hello') return;
    for (const id of live) post({ __aidn: 'stream', id, phase: 'start' });
    for (const s of duetState.values()) post({ __aidn: 'duet', ...s });
  });
})();
