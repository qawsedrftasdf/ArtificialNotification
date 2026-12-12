/* AI 답변 완료 알림 — 페이지 감시 스크립트 (chatgpt.com, gemini.google.com, claude.ai)
 *
 * - 중지 버튼·스트리밍 표시가 보이면 "생성 중", 사라지면 "끝"을 백그라운드에 알린다 (최종 판단은 백그라운드).
 * - GPT Dots: 메신저 화면 끝에 새로 붙은 Dot 메시지와 입력 중 표시를 알린다.
 * - Claude Duet·Gemini·Codex: page-hook.js(페이지 안)가 본 활동을 백그라운드로 전달한다.
 * - Claude Code: 사이드바의 세션별 실행 표시도 지켜본다.
 * - 알림이 가면 탭 제목에 ✅ 를 띄우고, 탭으로 돌아오면 원래대로.
 */
(() => {
  // 확장 업데이트·재설치로 다시 주입되면 이전 인스턴스를 정리하고 새로 시작한다.
  try { window.__aiDoneNotifier?.teardown(); } catch { /* 무시 */ }

  // 여러 언어의 "중지" 버튼 이름 (입력창 안의 버튼에만 적용)
  const STOP_LABEL = /\bstop\b|\binterrupt\b|중지|정지|중단|停止|止める|detener|arrêter|stopp|interromp|остановить/i;

  const ADAPTERS = {
    chatgpt: {
      gen: true,
      stop: [
        'button[data-testid="stop-button"]',
        '[data-testid="stop-button"]',
        'form[data-type="unified-composer"] #composer-submit-button[aria-label*="Stop"]',
        'form[data-type="unified-composer"] button.composer-submit-btn[aria-label*="Stop"]',
        'form[data-chatgpt-composer] button[aria-label*="Stop"]',
        'form[data-thread-find-composer="true"] button[aria-label*="Stop"]',
        '#composer-submit-button[aria-label*="Stop"]',
      ],
      editor: '#prompt-textarea, .ProseMirror[contenteditable="true"], form textarea',
      composer: 'form',
      reply: [
        '[data-message-author-role="assistant"] .markdown',
        '[data-content-search-unit-key$=":assistant"] .markdown',
        '[data-chatgpt-search-unit-key$=":assistant"] .markdown',
        'li[data-message-role="assistant"] .markdown',
        '[data-markdown-text-style="assistant-message"]',
        '[data-message-author-role="assistant"]',
        '[data-content-search-unit-key$=":assistant"]',
        'li[data-message-role="assistant"]',
      ],
      user: '[data-message-author-role="user"], li[data-message-role="user"], [data-content-search-unit-key$=":user"], [data-chatgpt-search-unit-key$=":user"]',
      userId: 'data-message-id',
      titles: ['ChatGPT'],
      endMs: 1200,
      agent: true, // ChatGPT Work: 단계 사이에도 "Working…" 표시가 있으면 계속 작업 중
    },
    codex: { titles: ['ChatGPT', 'Codex'] }, // 작업 상태는 page-hook 으로만
    dots: { messenger: true, titles: ['ChatGPT', 'Dots', 'GPT Dots'] },
    gemini: {
      gen: true,
      stop: [
        'gem-icon-button.send-button.stop',
        'button.send-button.stop',
        '.send-button.stop',
        '[data-test-id="send-button-container"] mat-icon[fonticon="stop"]',
        '.input-area-container mat-icon[fonticon="stop"]',
        '[data-test-id*="stop-button"]',
      ],
      editor: 'rich-textarea [contenteditable="true"], .ql-editor[contenteditable="true"], [contenteditable="true"][role="textbox"]',
      composer: 'input-area-v2, .input-area-container, .input-area, fieldset, form',
      reply: ['model-response .markdown', 'model-response message-content', 'model-response'],
      user: 'user-query',
      titles: ['Gemini', 'Google Gemini'],
      endMs: 1200,
    },
    claude: {
      gen: true,
      stop: ['button[aria-label="Stop response"]', 'button[data-testid="chat-input-stop"]', '[data-is-streaming="true"]'],
      editor: 'div.ProseMirror[contenteditable="true"], [data-testid="chat-input"] [contenteditable="true"], [contenteditable="true"][role="textbox"]',
      composer: 'fieldset, form',
      reply: [
        '[data-is-streaming] .standard-markdown', '[data-is-streaming] .font-claude-message',
        '[data-testid="assistant-message"]', '.font-claude-response', '.font-claude-message', '[data-is-streaming]',
      ],
      user: '[data-testid="user-message"]',
      titles: ['Claude'],
      suffix: /\s+[-–|]\s+Claude$/,
      endMs: 1200,
      queue: true, // 예약해 둔 메시지가 남아 있으면 계속 작업 중으로 봄
    },
    duet: {
      reply: ['[data-testid="assistant-message"]', '.font-claude-response', '[data-message-author="assistant"]', 'article[data-transcript-row="true"]'],
      titles: ['Claude', 'Claude Duet', 'Duet'],
      suffix: /\s+[-–|]\s+Claude(?: Duet)?$/,
    },
    // Claude Code 웹: 세션이 클라우드에서 돌아서 화면 표시만 본다. 새 UI 는 a.claude.ai iframe 안에 그려진다.
    claudecode: {
      gen: true,
      stop: ['button[data-testid="code-prompt-stop"]'],
      spinner: '.code-spinner-animate',
      rowWorking: '.code-spinner-animate, [class*="working-dot"], [class*="animate-spin"], [aria-busy="true"]',
      editor: '.epitaxy-prompt [contenteditable="true"], .epitaxy-prompt textarea, #turn-form [contenteditable="true"], [aria-label="Enter your turn"][contenteditable="true"], .tiptap[contenteditable="true"], #turn-form textarea',
      composer: '.epitaxy-prompt, #turn-form, section[aria-labelledby="turn-form"], form',
      reply: ['.epitaxy-markdown', 'main .standard-markdown', 'main .prose', '.standard-markdown', '.prose'],
      user: '.epitaxy-user-turn',
      turnTextOnly: true, // 가상 스크롤로 질문 개수가 바뀜 → 마지막 질문 글자로만 구분
      titles: ['Claude', 'Claude Code'],
      suffix: /\s+[-–|]\s+Claude(?: Code)?$/,
      endMs: 3000, // 도구 실행 사이에 잠깐 표시가 사라져도 끝난 걸로 보지 않음
      rows: true,
      queue: true,
    },
  };

  function modeNow() {
    const h = location.hostname;
    const p = location.pathname;
    if (h === 'gemini.google.com') return 'gemini';
    if (h === 'a.claude.ai') return 'claudecode';
    if (h === 'claude.ai') {
      if (/^\/(code|epitaxy)(\/|$)/.test(p)) return 'claudecode';
      if (/^\/duet(\/|$)/.test(p)) return 'duet';
      return 'claude';
    }
    if (/^\/dots(\/|$)/.test(p)) return 'dots';
    if (/^\/codex(\/|$)/.test(p)) return 'codex';
    return 'chatgpt';
  }
  let MODE = modeNow();
  let A = ADAPTERS[MODE];

  let DEBUG = false;
  const log = (...a) => { if (DEBUG) console.debug('[AI 답변 알림]', ...a); };

  /* ---------- 공용 ---------- */
  function isShown(el) {
    if (!el || !el.isConnected || el.getClientRects().length === 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && Number(s.opacity) !== 0;
  }
  const textOf = (el, max = 140) => {
    let t = (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
    if (t.length > max) t = `${t.slice(0, max - 1)}…`;
    return t;
  };
  function lastMatch(selectors = []) {
    for (const sel of selectors) {
      const all = document.querySelectorAll(sel);
      if (all.length) return all[all.length - 1];
    }
    return null;
  }
  function findComposer() {
    if (!A.editor) return null;
    const editor = document.querySelector(A.editor);
    if (!editor) return null;
    return editor.closest(A.composer) || editor.parentElement?.parentElement?.parentElement || null;
  }
  function looksLikeStop(btn) {
    const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''} ${btn.getAttribute('data-testid') || ''} ${btn.getAttribute('data-test-id') || ''}`;
    if (STOP_LABEL.test(label)) return true;
    const icon = btn.querySelector('mat-icon');
    const name = icon ? (icon.getAttribute('fonticon') || icon.getAttribute('data-mat-icon-name') || icon.textContent || '') : '';
    return /^\s*stop/i.test(name) || btn.classList.contains('stop');
  }

  /* ---------- 생성 중인지 ---------- */
  function isGenerating() {
    for (const sel of A.stop || []) if (isShown(document.querySelector(sel))) return true;
    if (A.spinner) {
      for (const el of document.querySelectorAll(A.spinner)) if (!sessionRowOf(el) && isShown(el)) return true;
    }
    const composer = findComposer();
    if (!composer) return false;
    for (const btn of composer.querySelectorAll('button, [role="button"]')) if (looksLikeStop(btn) && isShown(btn)) return true;
    return false;
  }

  /* 예약(대기열) 메시지: 작업 중에 "이 응답 후에 전송"으로 예약한 메시지가 남아 있으면 곧 다음 작업이 시작된다 */
  const QUEUE_ATTR = '[data-testid*="queue" i], [aria-label*="queue" i], [class*="queued" i]';
  const QUEUE_TEXT = /sends? after (this|the current) response|queued (message|prompt)s?|응답 (후|뒤|다음)에 전송|응답이 끝나면 (전송|보냄)|대기 중인 메시지|예약된 메시지/i;
  const QUEUE_MAX_MS = 3 * 60_000;
  const skipForQueue = (el) => Boolean(el.closest('[contenteditable="true"], textarea, .epitaxy-markdown, [data-is-streaming], [data-testid="user-message"]'));
  function queuedPending() {
    const composer = findComposer();
    const scope = composer ? (composer.parentElement || composer) : null;
    if (!scope) return false;
    for (const el of scope.querySelectorAll(QUEUE_ATTR)) if (!skipForQueue(el) && isShown(el)) return true;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeType === Node.ELEMENT_NODE
        ? (skipForQueue(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT),
    });
    let seen = 0;
    for (let n = walker.nextNode(); n && seen < 500; n = walker.nextNode(), seen += 1) {
      const t = n.nodeValue.trim();
      if (t && t.length <= 80 && QUEUE_TEXT.test(t) && isShown(n.parentElement)) return true;
    }
    return false;
  }

  /* 에이전트 작업 표시 (ChatGPT Work): "Working…"·"Worked for 5m"·승인 버튼·도는 표시.
   * 무거운 검사라 생성 끝 무렵과 생성 중 5초마다만 본다. 글자 내용은 읽지 않고 짧은 상태 문구만. */
  const WORKING_LABEL = /^(?:working|thinking|reasoning|researching|searching|browsing|planning)(?:\s+for\s+[\w\s]{1,20})?\s*(?:…|\.{3})?$|^(?:[\d\s시간분초]*동안\s*)?(?:작업|생각|검색|조사|추론|탐색|계획)\s?(?:하는\s?)?중\s*(?:…|\.{3})?$/i;
  const DONE_LABEL = /^(?:worked|thought|reasoned|researched)\s+for\s+\S|동안\s?(?:작업|생각|추론|조사|검색|탐색)(?:함|했음|했습니다|완료)|^(?:작업|생각)\s?시간/i;
  const APPROVAL_LABEL = /^(?:allow|deny|approve|reject|허용|거부|승인|거절|허락)$/i;
  const AGENT_SKIP = '.markdown, .prose, pre, code, [contenteditable="true"], textarea, nav';
  const AGENT_MAX_MS = 2 * 60 * 60_000;
  const ANIM_IDLE_MS = 5 * 60_000;
  let lastContentAt = Date.now();
  let agentCache = { at: 0, v: null };

  function afterNode(node) {
    while (node) {
      if (node.nextSibling) return node.nextSibling;
      node = node.parentNode;
    }
    return null;
  }
  function agentState(withDetail = false) {
    const out = { workingText: false, animated: false, done: false, needsInput: false };
    const users = document.querySelectorAll(A.user);
    const lastUser = users[users.length - 1] || null;
    const root = document.querySelector('main') || document.body;
    const composer = findComposer();
    const box = composer?.closest('form') || composer;
    const skip = (el) => !el || (box && box.contains(el)) || (lastUser && lastUser.contains(el)) || Boolean(el.closest(AGENT_SKIP));
    const after = (el) => !lastUser || Boolean(lastUser.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (withDetail) out.labels = [];
    let start = lastUser ? afterNode(lastUser) : root.firstChild;
    if (start && !root.contains(start)) start = null;
    if (start) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT
          : (n.matches(AGENT_SKIP) || (box && n === box) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP)),
      });
      walker.currentNode = start;
      let n = start.nodeType === Node.TEXT_NODE ? start : walker.nextNode();
      for (let seen = 0; n && seen < 3000; n = walker.nextNode(), seen += 1) {
        const t = n.nodeValue.trim();
        if (!t || t.length > 40) continue;
        const el = n.parentElement;
        if (skip(el)) continue;
        let label = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (label.length > 40) label = t;
        let kind = '';
        if (APPROVAL_LABEL.test(label) && el.closest('button, [role="button"]')) kind = 'approval';
        else if (DONE_LABEL.test(label)) kind = 'done';
        else if (WORKING_LABEL.test(label)) kind = 'working';
        if (!kind || !isShown(el)) continue;
        if (kind === 'approval') out.needsInput = true;
        if (kind === 'done') out.done = true;
        if (kind === 'working') out.workingText = true;
        if (withDetail && out.labels.length < 6) out.labels.push(`${kind}:${label.slice(0, 30)}`);
      }
    }
    try {
      for (const an of document.getAnimations()) {
        if (an.playState !== 'running' || an.effect?.getTiming?.().iterations !== Infinity) continue;
        const el = an.effect?.target;
        if (!el || !el.isConnected || !root.contains(el) || skip(el) || !after(el) || !isShown(el)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width > 64 || rect.height > 64) continue; // 스피너·점 크기만
        out.animated = true;
        break;
      }
    } catch { /* getAnimations 미지원 */ }
    return out;
  }
  function agentInfo(now) {
    if (now - agentCache.at > 1500) agentCache = { at: now, v: agentState() };
    return agentCache.v;
  }

  /* ---------- 생성 시작 → 끝 ---------- */
  const gen = { on: false, since: 0, endTimer: null, queueSince: 0, agentSince: 0, agentSeen: false, agentDone: false, needsInput: false, beatAt: 0, agentAt: 0 };

  function stillWorking(now) {
    const stop = isGenerating();
    let ag = null;
    if (A.agent && (stop ? now - gen.agentAt > 5000 : gen.on)) {
      ag = agentInfo(now);
      gen.agentAt = now;
      gen.needsInput = Boolean(ag.needsInput && !ag.workingText);
      gen.agentDone = Boolean(ag.done);
      if (stop && (ag.workingText || ag.animated)) gen.agentSeen = true;
    }
    if (stop && !(gen.agentSeen && gen.needsInput)) { // 승인을 기다리면 중지 버튼이 있어도 사용자 차례
      gen.queueSince = 0;
      gen.agentSince = 0;
      return true;
    }
    if (!stop && ag && !ag.done && !gen.needsInput
      && (ag.workingText || (ag.animated && gen.on && now - lastContentAt < ANIM_IDLE_MS))) {
      gen.agentSince ||= now;
      gen.agentSeen = true;
      if (now - gen.agentSince <= AGENT_MAX_MS) return true;
    } else {
      gen.agentSince = 0;
    }
    if (!A.queue || !gen.on || !queuedPending()) {
      gen.queueSince = 0;
      return false;
    }
    gen.queueSince ||= now;
    return now - gen.queueSince <= QUEUE_MAX_MS;
  }

  let lastMainEnd = 0;
  function genCheck(now) {
    if (stillWorking(now)) {
      if (gen.endTimer) { clearTimeout(gen.endTimer); gen.endTimer = null; }
      if (!gen.on) {
        gen.on = true;
        gen.since = now;
        gen.beatAt = now;
        log('생성 시작');
        send({ type: 'gen', on: true, since: now });
      } else if (now - gen.beatAt >= 30_000) { // 진행 중이라는 심장 박동 (화면이 실제로 바뀐 시각을 보냄)
        gen.beatAt = now;
        send({ type: 'beat', at: lastContentAt, agent: gen.agentSeen });
      }
    } else if (gen.on && !gen.endTimer) {
      const endedAt = now;
      const wait = gen.agentSeen && !gen.agentDone ? Math.max(A.endMs, 3000) : A.endMs;
      gen.endTimer = setTimeout(() => {
        gen.endTimer = null;
        if (stillWorking(Date.now())) return; // 잠깐 깜빡였거나 예약 메시지로 이어지는 중
        gen.on = false;
        lastMainEnd = endedAt;
        log('생성 끝', `${((endedAt - gen.since) / 1000).toFixed(1)}초`);
        send({ type: 'gen', on: false, since: gen.since, at: endedAt, agent: gen.agentSeen && !gen.agentDone, info: snapshot() });
        gen.agentSeen = false;
        reportBusy();
      }, wait);
    }
  }

  function resetGen() {
    clearTimeout(gen.endTimer);
    if (gen.on) send({ type: 'gen', on: false, since: gen.since, at: Date.now(), info: snapshot() });
    Object.assign(gen, { on: false, since: 0, endTimer: null, queueSince: 0, agentSince: 0, agentSeen: false, agentDone: false, needsInput: false });
  }

  /* ---------- Claude Code 사이드바: 세션별 실행 표시가 꺼지면 그 세션이 끝난 것 ---------- */
  const ROW_SELECTOR = '[data-index]';
  const LINK_ROW_SELECTOR = 'a[href*="session_"]';
  const ROW_CONFIRM_MS = 6000;
  const ROW_RUN_MIN_MS = 2000;
  const rowState = new Map(); // 세션 키 → { running, since, firstSeen, timer }
  const rowTitleEl = (row) => row.querySelector('span.truncate');
  function sessionRowOf(node) {
    const link = node.closest(LINK_ROW_SELECTOR);
    if (link) return link;
    const row = node.closest(ROW_SELECTOR);
    return row && rowTitleEl(row) ? row : null;
  }
  const SELECTED = '[aria-current="page"], [aria-current="true"], [aria-selected="true"], [data-active="true"], [data-state="active"]';
  const isSelectedRow = (row) => row.matches(SELECTED) || Boolean(row.querySelector(`.bg-bg-300, ${SELECTED}`));
  const inSidebar = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.left <= window.innerWidth * 0.5;
  };
  function sessionRows() {
    if (!A.rows) return [];
    const rows = [];
    const keys = new Set();
    for (const el of document.querySelectorAll(ROW_SELECTOR)) {
      const titleEl = rowTitleEl(el);
      const title = titleEl?.textContent.trim();
      if (!title || title.length > 300 || !inSidebar(el)) continue;
      const spinner = el.querySelector(A.spinner);
      keys.add(title);
      rows.push({ el, titleEl, title, key: title, running: Boolean(spinner && isShown(spinner)), selected: isSelectedRow(el) });
    }
    for (const a of document.querySelectorAll(LINK_ROW_SELECTOR)) {
      const id = (a.getAttribute('href') || '').match(/session_[A-Za-z0-9]+/)?.[0];
      if (!id || keys.has(id) || !inSidebar(a)) continue;
      keys.add(id);
      const title = (a.getAttribute('aria-label') || a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80) || id;
      const working = a.querySelector(A.rowWorking);
      rows.push({ el: a, titleEl: a, title, key: id, running: Boolean(working && isShown(working)), selected: isSelectedRow(a) });
    }
    return rows;
  }
  function checkRows(now) {
    const present = new Set();
    for (const row of sessionRows()) {
      present.add(row.key);
      let st = rowState.get(row.key);
      if (!st) {
        st = { running: false, since: 0, firstSeen: 0, timer: null };
        rowState.set(row.key, st);
      }
      if (row.running) {
        if (st.timer) { clearTimeout(st.timer); st.timer = null; }
        if (!st.running) {
          st.firstSeen ||= now;
          if (now - st.firstSeen >= ROW_RUN_MIN_MS) {
            st.running = true;
            st.since = st.firstSeen;
          }
        }
      } else {
        st.firstSeen = 0;
        if (st.running && !st.timer) {
          const goneAt = now;
          st.timer = setTimeout(() => finishRow(row.key, goneAt), ROW_CONFIRM_MS);
        }
      }
    }
    for (const [key, st] of rowState) if (!present.has(key) && st.timer) { clearTimeout(st.timer); st.timer = null; }
    if (rowState.size > 300) rowState.delete(rowState.keys().next().value);
  }
  function finishRow(key, goneAt) {
    const st = rowState.get(key);
    if (!st) return;
    st.timer = null;
    const rows = sessionRows();
    const row = rows.find((r) => r.key === key);
    if (!row || row.running) return;
    st.running = false;
    // 열려 있는 세션이면 본문 신호가 이미 알렸을 수 있다 → 시기가 겹치면 건너뜀
    const maybeOpen = row.selected || !rows.some((r) => r.selected);
    if (maybeOpen && lastMainEnd && Math.abs(lastMainEnd - goneAt) < 10_000) return;
    send({ type: 'session-end', key, title: row.title, since: st.since, at: goneAt });
  }
  function openSession(key) {
    sessionRows().find((r) => r.key === key || r.title === key)?.titleEl.click();
  }

  /* ---------- GPT Dots 메신저 ----------
   * 새로 붙은 닷 메시지를 세고, 닷이 아직 일하는 중인지 본다. 일하는 중이면 중간 메시지로 알리지 않는다.
   * 일하는 중(확실): ① 메시지 소켓의 "응답 중" 신호(page-hook, 신호 하나가 10초 유효)
   *                 ② data-visible="true" 인 입력 중·작업 중 표시 ③ 마지막 메시지 글자가 아직 늘어나는 중
   * 일하는 중(짐작): ④ data-visible 이 없는 입력 중 표시 ⑤ 목록 끝의 "생각 중" 자리 행
   *   → 짐작은 최대 3분만 믿는다: 화면에 남아 버린 표시가 알림을 계속 막지 않게 */
  const DOT_ROW = 'article.message-row[data-message-id]';
  const DOT_INDICATORS = '.typing-indicator, .working-indicator';
  const DOT_PLACEHOLDER_MARK = '.typing-indicator, .working-indicator, [class*="typing"], [class*="thinking"], [class*="shimmer"], [aria-busy="true"]';
  // 자리표시 행의 짧은 문구 (bg/policy.js 의 중간 안내 판단과 별개로, 화면의 "메시지 아님"만 가린다)
  const DOT_THINKING = /^(?:생각(?:하는|하고|을)?\s*(?:중|있어요|있습니다|있어)|잠시만요|잠깐만요|입력\s*중|작성\s*중|thinking|working(?:\s+on\s+it)?|typing)$/i;
  const DOT_BUSY_MS = 10_000; // "응답 중" 신호 하나가 유효한 시간 (실제 화면·브리지와 같은 10초)
  const DOT_GROW_MS = 2500; // 마지막 메시지 글자가 늘어난 뒤 이만큼은 아직 쓰는 중
  const DOT_GUESS_MAX = 3 * 60_000; // 화면 모양으로 짐작한 "일하는 중"을 믿는 최대 시간
  const msgr = {
    root: null, key: '', seen: new Set(), ph: new Set(), readyAt: 0, typing: false, typingSince: 0, beatAt: 0,
    rooms: new Map(), hbAt: 0, socketBeats: 0, lastId: '', lastLen: 0, growAt: 0, guessSince: 0, // rooms: 방 id → "응답 중" 유효 시각
  };
  const isDotRow = (r) => r.matches('[data-dot-message="true"], .assistant') || !r.matches('.self');
  const dotName = () => textOf(document.querySelector('[data-orbit-profile-trigger] ~ div .truncate'), 60);
  const bodyOf = (r) => r.querySelector('.message-body, .message-text') || r;
  // 행 종류: 'msg' 실제 메시지 / 'thinking' "생각 중" 자리 행 (움직이는 점·"생각 중…"·표시 요소 안에만 있는 짧은 글)
  //          / 'empty' 아직 글이 없는 행 (그려지는 중이거나 첨부만 있는 메시지 — 메시지로 세지 않지만 "일하는 중"의 근거도 아님)
  function dotRowKind(r) {
    const body = bodyOf(r);
    const raw = textOf(body, 200);
    const t = raw.replace(/[\s.…·•]+$/u, '');
    if (!t) return raw || r.querySelector(DOT_PLACEHOLDER_MARK) ? 'thinking' : 'empty';
    if (t.length > 40) return 'msg';
    if (DOT_THINKING.test(t)) return 'thinking';
    // 짧은 글이 표시 요소 안에만 있으면 자리 행 (표시 요소 밖에 글이 있으면 실제 메시지: 예) 접힌 "생각한 과정" + 짧은 답)
    const marks = body.querySelectorAll(DOT_PLACEHOLDER_MARK);
    if (!marks.length) return 'msg';
    let rest = body.textContent || '';
    for (const m of marks) rest = rest.replace(m.textContent || '', '');
    return rest.replace(/[\s.…·•]+/gu, '') ? 'msg' : 'thinking';
  }
  const isPlaceholder = (r) => dotRowKind(r) !== 'msg';
  function lastDotRow() {
    const rows = (document.querySelector('.messaging-root') || msgr.root)?.querySelectorAll(DOT_ROW) || [];
    for (let i = rows.length - 1; i >= 0; i--) if (isDotRow(rows[i]) && !isPlaceholder(rows[i])) return rows[i];
    return null;
  }
  // 알림에 쓸 메시지 정보: 앞부분(preview)과, 중간 안내인지 판단할 끝부분·길이
  function msgInfo(r) {
    if (!r) return { title: dotName() }; // 메시지를 못 찾음 → 앞서 받은 미리보기·판단 정보를 그대로 둔다
    const full = (bodyOf(r).innerText || bodyOf(r).textContent || '').replace(/\s+/g, ' ').trim();
    return { preview: full.length > 140 ? `${full.slice(0, 139)}…` : full, title: dotName(), dotTail: full.slice(-160), dotLen: full.length };
  }
  const dotInfo = () => msgInfo(lastDotRow());
  function baseline(rows, now) {
    msgr.seen = new Set();
    msgr.ph = new Set();
    for (const r of rows) {
      const id = r.getAttribute('data-message-id');
      msgr.seen.add(id);
      if (isDotRow(r) && isPlaceholder(r)) msgr.ph.add(id);
    }
    msgr.readyAt = now + 1500; // 처음 그려지는 동안 붙는 메시지는 새 메시지가 아님
  }
  // 입력 중·작업 중 표시: data-visible="true" 는 확실, data-visible 이 아예 없으면 화면에 그려져 있는지로 짐작
  function dotIndicators(root) {
    const out = { sure: false, guess: false };
    for (const el of root.querySelectorAll(DOT_INDICATORS)) {
      const v = el.getAttribute('data-visible');
      if (v === 'true') out.sure = true;
      else if (v === null && el.getAttribute('aria-hidden') !== 'true' && el.getClientRects().length > 0) out.guess = true;
    }
    return out;
  }
  function messengerCheck(now) {
    const root = document.querySelector('.messaging-root');
    if (!root) {
      if (msgr.typing) setTyping(false, now);
      msgr.root = null;
      return;
    }
    const rows = root.querySelectorAll(DOT_ROW);
    const key = `${location.pathname}|${dotName()}`;
    if (root !== msgr.root || key !== msgr.key) { // 다른 대화로 바뀜 → 새 기준
      msgr.root = root;
      msgr.key = key;
      baseline(rows, now);
    } else if (now < msgr.readyAt) { // 아직 처음 그려지는 중: 붙는 메시지는 기준에 넣는다 (시간이 지나면 바로 새 메시지로 셈)
      for (const r of rows) {
        const id = r.getAttribute('data-message-id');
        msgr.seen.add(id);
        if (isDotRow(r) && isPlaceholder(r)) msgr.ph.add(id);
        else msgr.ph.delete(id);
      }
    } else {
      // 이미 본 행 중 마지막 실제 행·마지막 닷 메시지의 위치 (자리 행은 빼고: 맨 아래 "생각 중" 행 위로 끼워지는 새 메시지도 세려고)
      let anySeen = false;
      let lastSeen = -1;
      let lastDot = -1;
      rows.forEach((r, i) => {
        const id = r.getAttribute('data-message-id');
        if (!msgr.seen.has(id)) return;
        anySeen = true;
        if (msgr.ph.has(id)) return;
        lastSeen = i;
        if (isDotRow(r)) lastDot = i;
      });
      if (!anySeen && rows.length) {
        baseline(rows, now); // 목록이 통째로 바뀜 (가상 스크롤 등)
      } else {
        const fresh = [];
        rows.forEach((r, i) => {
          const id = r.getAttribute('data-message-id');
          const dot = isDotRow(r);
          if (msgr.seen.has(id)) {
            // 끝쪽의 자리 행이 그 자리에서 실제 메시지로 바뀜 (위쪽의 빈 행이 늦게 채워진 것은 새 메시지가 아님)
            if (msgr.ph.has(id) && !isPlaceholder(r)) { msgr.ph.delete(id); if (dot && i > lastDot) fresh.push(r); }
            return;
          }
          msgr.seen.add(id);
          if (dot && isPlaceholder(r)) { msgr.ph.add(id); return; }
          if (i > lastSeen && dot) fresh.push(r); // 위에 끼워진 예전 메시지·내 메시지는 제외
        });
        if (fresh.length > 3) log('한꺼번에 붙은 메시지 → 새 메시지로 보지 않음');
        else for (const r of fresh) send({ type: 'pulse', newMsg: true, info: msgInfo(r) });
        if (msgr.seen.size > 3000) baseline(rows, now);
      }
    }
    // 닷이 아직 일하는 중인가
    const last = lastDotRow();
    const lastId = last?.getAttribute('data-message-id') || '';
    const lastLen = last ? (bodyOf(last).textContent || '').length : 0;
    if (lastId && lastId === msgr.lastId && lastLen !== msgr.lastLen) msgr.growAt = now;
    msgr.lastId = lastId;
    msgr.lastLen = lastLen;
    const ind = dotIndicators(root);
    const sure = socketBusyUntil(now) > now || ind.sure || now - msgr.growAt < DOT_GROW_MS;
    let thinking = false;
    for (let i = rows.length - 1; i >= 0 && i >= rows.length - 3; i--) {
      if (isDotRow(rows[i]) && dotRowKind(rows[i]) === 'thinking') { thinking = true; break; }
    }
    const guess = ind.guess || thinking;
    if (sure || !guess) msgr.guessSince = 0;
    else if (!msgr.guessSince) msgr.guessSince = now;
    const busy = sure || (guess && now - msgr.guessSince < DOT_GUESS_MAX);
    if (busy !== msgr.typing) setTyping(busy, now);
    else if (busy && now - msgr.beatAt >= 30_000) {
      // 오래 일하는 중: 소켓 신호·글자 늘어남이 마지막으로 있던 시각을 보냄
      // (그런 활동 없이 표시만 남아 있으면 백그라운드가 10분 뒤 멈춘 것으로 정리 — 예전과 같음)
      msgr.beatAt = now;
      send({ type: 'beat', at: Math.max(msgr.hbAt, msgr.growAt) });
    }
  }
  function setTyping(on, now) {
    msgr.typing = on;
    if (on) {
      msgr.typingSince = now;
      msgr.beatAt = now;
      send({ type: 'gen', on: true, since: now });
    } else {
      send({ type: 'gen', on: false, since: msgr.typingSince, at: now, info: dotInfo() });
    }
  }
  // page-hook: 메시지 소켓의 "응답 중" 신호 (on=false 면 그 방의 응답 끝). 방마다 따로 센다:
  // 다른 방의 "끝" 신호가 지금 방의 응답 중을 지우면 안 되기 때문.
  function onDotsBusy(on, room) {
    const now = Date.now();
    msgr.socketBeats += 1;
    const key = room || '?';
    msgr.rooms.delete(key); // 최근에 신호가 온 방이 뒤로 가게 (끝난 방도 0 으로 남겨 주소와 맞춰 볼 수 있게)
    msgr.rooms.set(key, on ? now + DOT_BUSY_MS : 0);
    if (on) msgr.hbAt = now;
    while (msgr.rooms.size > 20) msgr.rooms.delete(msgr.rooms.keys().next().value);
    if (A.messenger) scheduleCheck();
  }
  // 지금 보는 방이 주소에 드러나면 그 방의 신호만, 아니면 모든 방의 신호를 본다
  function socketBusyUntil(now) {
    const href = location.href;
    for (const [k, until] of msgr.rooms) if (k !== '?' && href.includes(k)) return until;
    let max = 0;
    for (const until of msgr.rooms.values()) if (until > max) max = until;
    return max > now ? max : 0;
  }

  /* ---------- 알림에 넣을 정보 ---------- */
  let lastSendAt = 0;
  function onSendKey(e) {
    if (e.key !== 'Enter' || e.shiftKey || !A.editor) return;
    const ed = e.target?.closest?.(A.editor);
    if (ed && (ed.innerText || ed.value || '').trim()) lastSendAt = Date.now();
  }
  function onSendClick(e) {
    const btn = e.target?.closest?.('button');
    const composer = btn && findComposer();
    if (!composer || !composer.contains(btn)) return;
    if (/send|submit|보내|전송/i.test(`${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('data-testid') || ''}`)) lastSendAt = Date.now();
  }

  // 지금 답변 중인 "질문"의 식별자 (마지막 사용자 메시지). 같은 질문의 답변 조각을 묶는 데 쓴다.
  function turnKey() {
    if (!A.user) return '';
    const all = document.querySelectorAll(A.user);
    const last = all[all.length - 1];
    if (!last) return A.turnTextOnly ? `s:${lastSendAt}` : '';
    if (A.userId) {
      const id = last.getAttribute(A.userId) || last.closest(`[${A.userId}]`)?.getAttribute(A.userId)
        || last.getAttribute('data-content-search-unit-key') || last.getAttribute('data-chatgpt-search-unit-key')
        || last.closest('[data-turn-key]')?.getAttribute('data-turn-key');
      if (id) return id;
    }
    let h = 0;
    for (const ch of (last.textContent || '').trim().slice(0, 300)) h = (h * 31 + ch.codePointAt(0)) | 0;
    return A.turnTextOnly ? `h:${h}|${lastSendAt}` : `t${all.length}:${h}`;
  }

  function snapshot() {
    const dot = A.messenger ? dotInfo() : null;
    const preview = dot ? (dot.preview ?? '') : textOf(lastMatch(A.reply));
    // iframe(Claude Code 새 UI) 안의 문서 제목은 탭 제목이 아니므로 비워 두고 백그라운드가 탭 제목을 쓴다.
    let title = window === window.top ? (titleAlert.on ? titleAlert.base : stripMark(document.title)).trim() : '';
    if (A.suffix) title = title.replace(A.suffix, '').trim();
    if ((A.titles || []).includes(title)) title = '';
    if (A.messenger) title = dotName() || title;
    if (!title && A.rows) title = sessionRows().find((r) => r.selected)?.title || '';
    const snap = { preview, title: title.slice(0, 120), turn: turnKey(), needsInput: Boolean(gen.needsInput) };
    if (dot && typeof dot.dotLen === 'number') { snap.dotTail = dot.dotTail; snap.dotLen = dot.dotLen; }
    return snap;
  }

  /* ---------- 탭 제목 ✅ 표시 ---------- */
  const MARK = '✅ ';
  const titleAlert = { on: false, base: '', alt: '', flip: false, timer: null, lastSet: '', obs: null };
  let unseen = false;
  const stripMark = (t) => (t.startsWith(MARK) ? t.slice(MARK.length) : t);
  const userIsHere = () => document.visibilityState === 'visible' && document.hasFocus();
  function renderTitle() {
    const want = titleAlert.flip ? titleAlert.alt : `${MARK}${titleAlert.base}`;
    if (document.title !== want) {
      titleAlert.lastSet = want;
      document.title = want;
    }
  }
  function onTitleMutation() {
    if (!titleAlert.on) return;
    const t = document.title;
    if (t === titleAlert.lastSet || t === titleAlert.alt || t === `${MARK}${titleAlert.base}`) return;
    titleAlert.base = stripMark(t);
    renderTitle();
  }
  function startTitleAlert(text) {
    if (userIsHere() || window !== window.top) return;
    titleAlert.alt = `${MARK}${text}`;
    if (!titleAlert.on) {
      titleAlert.on = true;
      titleAlert.base = stripMark(document.title);
      titleAlert.flip = true;
      titleAlert.timer = setInterval(() => { titleAlert.flip = !titleAlert.flip; renderTitle(); }, 1500);
      titleAlert.obs = new MutationObserver(onTitleMutation);
      titleAlert.obs.observe(document.head || document.documentElement, { subtree: true, childList: true, characterData: true });
    }
    renderTitle();
  }
  function stopTitleAlert() {
    if (!titleAlert.on) return;
    titleAlert.on = false;
    clearInterval(titleAlert.timer);
    titleAlert.obs?.disconnect();
    if (document.title.startsWith(MARK)) document.title = titleAlert.base;
  }
  function onMaybeBack() {
    if (!userIsHere()) return;
    stopTitleAlert();
    if (unseen) {
      unseen = false;
      send({ type: 'seen' });
    }
  }

  /* ---------- Codex 작업 (page-hook.js 가 작업 목록에서 id·제목·상태만 넘겨줌) ---------- */
  const CODEX_ACTIVE = new Set(['pending', 'in_progress', 'queued', 'running', 'starting']);
  const CODEX_END = { completed: 'done', ready: 'done', applied: 'done', failed: 'failed', error: 'failed', cancelled: 'cancelled', canceled: 'cancelled' };
  const codexTasks = new Map();
  function onCodexTasks(tasks) {
    const now = Date.now();
    for (const t of tasks) {
      if (!t || typeof t.id !== 'string' || typeof t.status !== 'string') continue;
      const prev = codexTasks.get(t.id);
      const active = CODEX_ACTIVE.has(t.status);
      if (!prev) {
        codexTasks.set(t.id, { status: t.status, since: active ? now : 0, title: t.title || '', seenAt: now });
        continue;
      }
      if (t.title) prev.title = t.title;
      prev.seenAt = now;
      if (active) {
        if (!CODEX_ACTIVE.has(prev.status)) prev.since = now;
        prev.status = t.status;
        continue;
      }
      const end = CODEX_END[t.status];
      if (end && end !== 'cancelled' && CODEX_ACTIVE.has(prev.status)) {
        send({ type: 'task-end', site: 'codex', taskId: t.id, title: prev.title, result: end, startedAt: prev.since, endedAt: now });
      }
      prev.status = t.status;
    }
    if (codexTasks.size > 300) codexTasks.delete(codexTasks.keys().next().value);
    reportBusy(now);
  }

  /* ---------- page-hook.js(페이지 안)에서 온 소식 ---------- */
  const clip = (v, n = 80) => String(v ?? '').slice(0, n);
  function onWindowMessage(e) {
    const d = e.source === window ? e.data : null;
    if (!d || typeof d.__aidn !== 'string') return;
    if (d.__aidn === 'codex-tasks' && Array.isArray(d.tasks)) onCodexTasks(d.tasks.slice(0, 100));
    else if (d.__aidn === 'stream') send({ type: 'hook', id: clip(d.id, 24), phase: d.phase === 'end' ? 'end' : 'start' });
    else if (d.__aidn === 'duet') send({ type: 'duet', chan: clip(d.chan), root: clip(d.root), working: Boolean(d.working) });
    else if (d.__aidn === 'duet-closed') send({ type: 'duet-closed', chan: clip(d.chan) });
    else if (d.__aidn === 'dots-busy') onDotsBusy(d.on !== false, typeof d.room === 'string' ? d.room.slice(0, 80) : '');
  }

  /* ---------- 작업 중 보고 (백그라운드가 메모리 절약 모드로부터 탭을 지켜 줌) ---------- */
  let lastBusy = null;
  function reportBusy(now = Date.now()) {
    let busy = gen.on || A.messenger === true || MODE === 'duet';
    if (!busy) for (const st of rowState.values()) if (st.running || st.firstSeen) { busy = true; break; }
    if (!busy) for (const t of codexTasks.values()) if (CODEX_ACTIVE.has(t.status) && now - (t.seenAt || 0) < 5 * 60_000) { busy = true; break; }
    if (busy === lastBusy) return;
    lastBusy = busy;
    send({ type: 'busy', busy });
  }

  /* ---------- 검사 ---------- */
  function check() {
    const mode = modeNow();
    if (mode !== MODE) { // 같은 탭 안에서 다른 화면으로 (예: ChatGPT → Dots)
      resetGen();
      for (const r of rowState.values()) clearTimeout(r.timer);
      rowState.clear();
      if (msgr.typing) setTyping(false, Date.now());
      msgr.root = null;
      msgr.rooms.clear();
      MODE = mode;
      A = ADAPTERS[mode];
      log('화면 전환', mode);
    }
    const now = Date.now();
    if (A.gen) genCheck(now);
    if (A.messenger) messengerCheck(now);
    if (A.rows) checkRows(now);
    reportBusy(now);
  }

  let checkTimer = null;
  function scheduleCheck() {
    if (checkTimer) return;
    checkTimer = setTimeout(() => { checkTimer = null; check(); }, gen.on || msgr.typing ? 250 : 400);
  }

  /* ---------- 백그라운드와 통신 ---------- */
  const alive = () => { try { return Boolean(chrome.runtime?.id); } catch { return false; } };
  function send(msg) {
    if (!alive()) { teardown(); return; }
    try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch { teardown(); }
  }
  function onMessage(msg, _sender, sendResponse) {
    if (!msg || msg.target) return undefined;
    if (msg.type === 'query') {
      check();
      sendResponse({
        generating: gen.on && !gen.endTimer,
        agent: gen.agentSeen && !gen.agentDone,
        visible: document.visibilityState === 'visible',
        focused: document.hasFocus(),
        ...snapshot(),
      });
    } else if (msg.type === 'alerted') {
      unseen = true;
      if (msg.flash) startTitleAlert(String(msg.text || ''));
      sendResponse({ ok: true });
    } else if (msg.type === 'open-session') {
      openSession(msg.key || msg.title);
      sendResponse({ ok: true });
    }
    return undefined;
  }

  /* ---------- 진단: 구조만 (대화 내용 없음) ---------- */
  // 진단용: 행의 클래스·속성 이름·자리표시 여부·글자 수 (메시지 내용은 담지 않음)
  function rowShape(r) {
    const attrs = [...r.attributes].map((a) => a.name).filter((n) => n !== 'class' && n !== 'data-message-id' && n !== 'style');
    const kids = [...bodyOf(r).querySelectorAll('[class]')].slice(0, 6).map((k) => String(k.className).split(/\s+/)[0]).filter(Boolean);
    return {
      cls: String(r.className).slice(0, 80),
      attrs: attrs.slice(0, 12),
      dot: isDotRow(r),
      kind: isDotRow(r) ? dotRowKind(r) : 'mine',
      len: (bodyOf(r).textContent || '').trim().length,
      kids,
    };
  }
  function diag() {
    const count = (sel) => { try { return document.querySelectorAll(sel).length; } catch { return -1; } };
    const composer = findComposer();
    return {
      loaded: true,
      url: location.origin + location.pathname,
      top: window === window.top,
      mode: MODE,
      generating: A.gen ? isGenerating() : null,
      genOn: gen.on,
      composerFound: Boolean(composer),
      composerButtons: composer ? [...composer.querySelectorAll('button')].slice(0, 12)
        .map((b) => `${b.getAttribute('data-testid') || b.getAttribute('data-test-id') || '-'} | ${b.getAttribute('aria-label') || '-'} | ${isShown(b) ? '보임' : '숨김'}`) : [],
      stopMatches: (A.stop || []).map((s) => count(s)),
      counts: {
        userTurns: A.user ? count(A.user) : -1,
        replies: A.reply ? count(A.reply.join(',')) : -1,
        dotsRoot: count('.messaging-root'),
        dotsRows: count(DOT_ROW),
        dotsTyping: count('.typing-indicator[data-visible="true"], .working-indicator[data-visible="true"]'),
        dotsIndicators: count(DOT_INDICATORS),
        sessionLinks: count('a[href*="session_"]'),
        iframes: count('iframe'),
      },
      messenger: A.messenger ? {
        ready: Boolean(msgr.root) && Date.now() >= msgr.readyAt,
        seen: msgr.seen.size,
        typing: msgr.typing,
        guessFor: msgr.guessSince ? Date.now() - msgr.guessSince : 0,
        socketBeats: msgr.socketBeats,
        busyFor: Math.max(0, socketBusyUntil(Date.now()) - Date.now()),
        roomInUrl: [...msgr.rooms.keys()].some((k) => k !== '?' && location.href.includes(k)),
        rows: [...document.querySelectorAll(DOT_ROW)].slice(-3).map(rowShape), // 글 내용 없이 모양만
      } : null,
      sessionRows: sessionRows().slice(0, 10).map((r) => `${r.running ? '실행 중' : '대기'}${r.selected ? ' (열림)' : ''}`),
      agent: A.agent ? (({ workingText, animated, done, needsInput, labels }) => ({ workingText, animated, done, needsInput, labels }))(agentState(true)) : null,
      queue: A.queue ? queuedPending() : null,
      codexTasks: [...codexTasks.values()].slice(-10).map((t) => t.status),
      turnKeyShape: (turnKey() || '').replace(/[0-9a-f]{6,}/gi, '#').replace(/-?\d{3,}/g, '#').slice(0, 24),
    };
  }

  /* ---------- 시작·정리 ---------- */
  let observer = null;
  let poller = null;
  let removeListeners = () => {};
  function teardown() {
    removeListeners();
    observer?.disconnect();
    clearInterval(poller);
    clearTimeout(checkTimer);
    clearTimeout(gen.endTimer);
    for (const r of rowState.values()) clearTimeout(r.timer);
    stopTitleAlert();
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch { /* 무시 */ }
    if (window.__aiDoneNotifier?.teardown === teardown) delete window.__aiDoneNotifier;
  }

  try {
    chrome.storage.sync.get({ debug: false }).then((v) => { DEBUG = v.debug; }, () => {});
  } catch { /* 확장이 다시 로드됨 */ }
  const onStorage = (ch) => { if (ch.debug) DEBUG = Boolean(ch.debug.newValue); };
  chrome.storage.onChanged.addListener(onStorage);
  chrome.runtime.onMessage.addListener(onMessage);

  observer = new MutationObserver((records) => {
    for (const r of records) if (r.type !== 'attributes') { lastContentAt = Date.now(); break; }
    scheduleCheck();
  });
  observer.observe(document.documentElement, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['aria-label', 'data-testid', 'data-test-id', 'class', 'disabled', 'hidden', 'style', 'fonticon', 'data-is-streaming', 'data-visible'],
  });
  poller = setInterval(check, 2000); // 관찰이 놓친 변화를 위한 보조 확인

  const onVisibility = () => setTimeout(onMaybeBack, 150);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', onMaybeBack);
  window.addEventListener('pointerdown', onMaybeBack, true);
  window.addEventListener('keydown', onMaybeBack, true);
  window.addEventListener('message', onWindowMessage);
  document.addEventListener('keydown', onSendKey, true);
  document.addEventListener('click', onSendClick, true);
  removeListeners = () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', onMaybeBack);
    window.removeEventListener('pointerdown', onMaybeBack, true);
    window.removeEventListener('keydown', onMaybeBack, true);
    window.removeEventListener('message', onWindowMessage);
    document.removeEventListener('keydown', onSendKey, true);
    document.removeEventListener('click', onSendClick, true);
    try { chrome.storage.onChanged.removeListener(onStorage); } catch { /* 무시 */ }
  };

  window.__aiDoneNotifier = { teardown, diag };
  window.postMessage({ __aidn: 'hello' }, location.origin); // page-hook 이 그동안 본 Duet 상태를 다시 보내 줌
  check();
})();
