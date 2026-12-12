/* 가짜 AI 사이트 화면. 실제 사이트의 선택자(2026-12 기준)를 흉내 내고, 테스트는 window.__t 로 조작한다. */

const page = (title, body, script) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:14px sans-serif} button{min-width:20px;min-height:20px}</style>
<script>addEventListener('message', (e) => { if (e.source === window && e.data && e.data.__aidn === 'hello') window.__aidnReady = (window.__aidnReady || 0) + 1; });</script></head>
<body>${body}<script>${script}</script></body></html>`;

// 스트림을 읽어 답변 칸에 붙이는 공용 도우미
const READ = `
async function readInto(res, el) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    el.textContent += dec.decode(value, { stream: true });
  }
}`;

export const chatgpt = () => page('ChatGPT', `
<main><div id="thread"></div>
<form data-type="unified-composer">
  <div id="prompt-textarea" contenteditable="true"></div>
  <button id="composer-submit-button" type="button" data-testid="send-button" aria-label="Send prompt">↑</button>
</form></main>`, `${READ}
const thread = document.getElementById('thread');
const btn = document.getElementById('composer-submit-button');
let n = 0; let ctrl = null; const raw = [];
function setStop(on) {
  btn.setAttribute('data-testid', on ? 'stop-button' : 'send-button');
  btn.setAttribute('aria-label', on ? 'Stop streaming' : 'Send prompt');
}
window.__t = {
  async ask(text) {
    n += 1;
    const u = document.createElement('div');
    u.setAttribute('data-message-author-role', 'user'); u.setAttribute('data-message-id', 'u' + n); u.textContent = text;
    const a = document.createElement('div'); a.setAttribute('data-message-author-role', 'assistant');
    const md = document.createElement('div'); md.className = 'markdown'; a.append(md);
    thread.append(u, a);
    setStop(true);
    ctrl = new AbortController();
    try {
      const res = await fetch('/backend-api/conversation', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), signal: ctrl.signal });
      await readInto(res, md);
    } catch { md.textContent += ' [중단]'; }
    setStop(false);
  },
  abort() { ctrl?.abort(); },
  setStop,
  rawStream() { const c = new AbortController(); raw.push(c); fetch('/backend-api/conversation', { method: 'POST', body: '{}', signal: c.signal }).then((r) => r.text()).catch(() => {}); return raw.length - 1; },
};`);

export const gemini = () => page('Gemini', `
<div id="chat-history"></div>
<input-area-v2><div class="input-area-container">
  <rich-textarea><div class="ql-editor" contenteditable="true" role="textbox"></div></rich-textarea>
  <div data-test-id="send-button-container"><button class="send-button" aria-label="메시지 보내기"><mat-icon fonticon="send">send</mat-icon></button></div>
</div></input-area-v2>`, `
const hist = document.getElementById('chat-history');
const btn = document.querySelector('.send-button');
const icon = btn.querySelector('mat-icon');
let req = 0;
function setStop(on) {
  btn.classList.toggle('stop', on);
  btn.setAttribute('aria-label', on ? '대답 생성 중지' : '메시지 보내기');
  icon.setAttribute('fonticon', on ? 'stop' : 'send'); icon.textContent = on ? 'stop' : 'send';
}
window.__t = {
  ask(text, { keepStop = false } = {}) {
    const q = document.createElement('user-query'); q.textContent = text; hist.append(q);
    setStop(true);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate?bl=boq_assistant&hl=ko&_reqid=' + (++req) + '&rt=c');
    xhr.onloadend = () => {
      const r = document.createElement('model-response');
      const m = document.createElement('div'); m.className = 'markdown'; m.textContent = xhr.responseText || '(빈 답변)';
      r.append(m); hist.append(r);
      if (!keepStop) setStop(false);
    };
    xhr.send('f.req=%5B%5D');
  },
  pulse() {
    fetch('/_/BardChatUi/data/batchexecute?rpcids=hNvQHb&source-path=%2Fapp&bl=boq_assistant&hl=ko&_reqid=' + (++req) + '&rt=c', { method: 'POST', body: 'f.req=%5B%5D' });
  },
  setStop,
};`);

export const claude = () => page('테스트 대화 - Claude', `
<div id="thread"></div>
<fieldset><div class="ProseMirror" contenteditable="true"></div><div id="btns"><button aria-label="Send message">↑</button></div></fieldset>`, `${READ}
const thread = document.getElementById('thread');
const btns = document.getElementById('btns');
window.__t = {
  async ask(text) {
    const u = document.createElement('div'); u.setAttribute('data-testid', 'user-message'); u.textContent = text;
    const a = document.createElement('div'); a.setAttribute('data-is-streaming', 'true');
    const md = document.createElement('div'); md.className = 'standard-markdown'; a.append(md);
    thread.append(u, a);
    const stop = document.createElement('button'); stop.setAttribute('aria-label', 'Stop response'); stop.textContent = '■'; btns.append(stop);
    try {
      const res = await fetch('/api/organizations/org-1/chat_conversations/conv-1/completion', { method: 'POST', body: JSON.stringify({ prompt: text }) });
      await readInto(res, md);
    } catch { /* 무시 */ }
    a.setAttribute('data-is-streaming', 'false');
    stop.remove();
  },
};`);

export const claudecode = () => page('버그 고치기 - Claude Code', `
<main><div id="turns"></div></main>
<div class="epitaxy-prompt"><div class="tiptap" contenteditable="true"></div><div id="cbtns"></div></div>`, `
const turns = document.getElementById('turns');
const cbtns = document.getElementById('cbtns');
window.__t = {
  run(on) {
    const cur = cbtns.querySelector('[data-testid="code-prompt-stop"]');
    if (on && !cur) { const b = document.createElement('button'); b.setAttribute('data-testid', 'code-prompt-stop'); b.textContent = '■'; cbtns.append(b); }
    if (!on && cur) cur.remove();
  },
  reply(text) { const d = document.createElement('div'); d.className = 'epitaxy-markdown'; d.textContent = text; turns.append(d); },
};`);

export const dots = () => page('Dots - ChatGPT', `
<div class="messaging-root">
  <header><button data-orbit-profile-trigger>●</button><div><span class="truncate">Ari</span></div></header>
  <div id="rows">
    <article class="message-row assistant" data-dot-message="true" data-message-id="m1"><div class="message-body">예전 인사</div></article>
    <article class="message-row self" data-message-id="m2"><div class="message-body">내 예전 메시지</div></article>
    <article class="message-row assistant" data-dot-message="true" data-message-id="m3"><div class="message-body">예전 답</div></article>
  </div>
  <div class="typing-indicator" data-visible="false">…</div>
</div>`, `
const rows = document.getElementById('rows');
const typing = document.querySelector('.typing-indicator');
let seq = 100;
function row({ id, self = false, text = '' } = {}) {
  const a = document.createElement('article');
  a.className = 'message-row ' + (self ? 'self' : 'assistant');
  if (!self) a.setAttribute('data-dot-message', 'true');
  a.setAttribute('data-message-id', id || ('m' + (++seq)));
  const b = document.createElement('div'); b.className = 'message-body'; b.textContent = text || ('메시지 ' + seq); a.append(b);
  return a;
}
window.__t = {
  add(o) { rows.append(row(o)); },
  prepend(n) { for (let i = 0; i < n; i++) rows.prepend(row({ text: '더 예전 메시지 ' + i })); },
  bulk(n) { const f = document.createDocumentFragment(); for (let i = 0; i < n; i++) f.append(row({ text: '한꺼번에 ' + i })); rows.append(f); },
  typing(on) { typing.setAttribute('data-visible', on ? 'true' : 'false'); },
  // 응답을 기다리는 동안 목록 끝에 붙는 "생각 중" 자리표시 행
  thinking(on) {
    const old = document.querySelector('[data-message-id="pending-reply"]');
    if (!on) { if (old) old.remove(); return; }
    if (old) return;
    const a = document.createElement('article');
    a.className = 'message-row assistant';
    a.setAttribute('data-dot-message', 'true');
    a.setAttribute('data-message-id', 'pending-reply');
    a.innerHTML = '<div class="message-body"><span class="thinking-shimmer">생각 중…</span></div>';
    rows.append(a);
  },
  // 위쪽에 아직 내용이 없는 예전 행이 붙었다가(가상 스크롤 등) 나중에 채워짐
  prependEmpty(id) { const a = row({ id }); a.querySelector('.message-body').textContent = ''; rows.prepend(a); },
  fillRow(id, text) { const b = document.querySelector('[data-message-id="' + id + '"] .message-body'); if (b) b.textContent = text; },
  // 맨 아래 "생각 중" 자리 행은 그대로 두고 그 위에 메시지가 끼워짐
  addAboveThinking(text) {
    const ph = document.querySelector('[data-message-id="pending-reply"]');
    const a = row({ text });
    if (ph) ph.before(a); else rows.append(a);
  },
  // "생각 중" 자리 행이 그 자리(같은 id)에서 실제 답으로 바뀜
  fillThinking(text) {
    const body = document.querySelector('[data-message-id="pending-reply"] .message-body');
    if (body) body.textContent = text;
  },
  // 본문에 표시 요소가 섞인 닷 메시지 (예: 접힌 "생각한 과정" + 짧은 답)
  addHtml(html) {
    const a = row({});
    a.querySelector('.message-body').innerHTML = html;
    rows.append(a);
  },
  // data-visible 없이 붙었다 떨어지는 입력 중 표시
  indicator(on) {
    const old = document.querySelector('.typing-indicator.mounted');
    if (!on) { if (old) old.remove(); return; }
    if (old) return;
    const d = document.createElement('div');
    d.className = 'typing-indicator mounted';
    d.textContent = '•••';
    document.querySelector('.messaging-root').append(d);
  },
};
// 실제 화면처럼 메시지 소켓(ws.chatgpt.com)에 연결해 둔다
window.__wsOpen = false;
try {
  const ws = new WebSocket('wss://ws.chatgpt.com/celsius/ws/user');
  ws.addEventListener('open', () => { window.__wsOpen = true; });
  ws.addEventListener('message', () => { window.__wsFrames = (window.__wsFrames || 0) + 1; });
} catch (e) { window.__wsError = String(e); }`);

export const duet = () => page('Duet - Claude', `
<main><div id="msgs"><div data-testid="assistant-message">On it — 작업을 시작할게요</div></div></main>`, `
window.__opened = 0; window.__closed = 0; window.__reconnect = true;
async function connect() {
  window.__opened += 1;
  try {
    const res = await fetch('/v1/code/channels/chan_test/messages/stream?from=tail', { headers: { accept: 'text/event-stream', 'anthropic-version': '2023-06-01' } });
    const reader = res.body.getReader();
    while (!(await reader.read()).done) { /* 화면은 메시지 본문을 따로 그림 */ }
  } catch { /* 끊김 */ }
  window.__closed += 1;
  if (window.__reconnect) setTimeout(connect, 500);
}
connect();
window.__t = {
  say(text) { const d = document.createElement('div'); d.setAttribute('data-testid', 'assistant-message'); d.textContent = text; document.getElementById('msgs').append(d); },
};`);

export const codex = () => page('Codex', `
<main><div id="tasks"></div></main>`, `
window.__t = { polls: 0 };
async function poll() {
  try {
    const r = await fetch('/backend-api/wham/tasks/list?task_filter=current&limit=20');
    const d = await r.json();
    window.__t.polls += 1;
    document.getElementById('tasks').textContent = (d.items || []).map((i) => i.title).join(', ');
  } catch { /* 무시 */ }
  setTimeout(poll, 400);
}
poll();`);

// 주소 → 화면
export function pageFor(host, pathname) {
  if (host === 'chatgpt.com' || host === 'chat.openai.com') {
    if (/^\/dots(\/|$)/.test(pathname)) return dots();
    if (/^\/codex(\/|$)/.test(pathname)) return codex();
    return chatgpt();
  }
  if (host === 'gemini.google.com') return gemini();
  if (host === 'claude.ai') {
    if (/^\/(code|epitaxy)(\/|$)/.test(pathname)) return claudecode();
    if (/^\/duet(\/|$)/.test(pathname)) return duet();
    return claude();
  }
  return null;
}
