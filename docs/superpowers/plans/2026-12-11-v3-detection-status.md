# AI 답변 완료 알림 v3.0.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** v2.2.0 의 감지 판단부를 신호원/에피소드 구조로 다시 짜서 알림 누락을 없애고, GPT Dots·Claude Duet 감지와 ChatGPT·Claude·Gemini 장애 알림을 더한 v3.0.0 을 만든다.

**Architecture:** 백그라운드는 ES module 서비스 워커. 판단 로직(사이트 표, 에피소드, 알림 정책, 상태 페이지 해석)은 순수 함수 모듈로 떼어 node 로 단위 테스트한다. 크롬 API 를 쓰는 부분은 store/detect/alert/icon/status 로 나누고, 실제 확장을 Playwright 로 띄워 가짜 HTTPS 사이트(--host-resolver-rules)로 끝에서 끝까지 확인한다.

**Tech Stack:** Chrome MV3 (Chrome 116+), 바닐라 JS (빌드 없음), node:test (Node 22), Playwright 1.63 (설치돼 있는 Chromium, headless), openssl (테스트 인증서).

**Spec:** `docs/superpowers/specs/2026-12-11-v3-detection-status-design.md`

## Global Constraints

- manifest `version: "3.0.0"`, `minimum_chrome_version: "116"`, background `{ "service_worker": "bg/main.js", "type": "module" }`.
- 빌드 도구·npm 의존성 없음. 확장 폴더 `ai-done-notifier/` 를 그대로 "압축해제된 확장"으로 로드.
- 모든 리스너는 bg/main.js 최상위에서 동기적으로 등록.
- 알림 id: 완료 `ai-done:<tabId>:<seq>`(매번 고유), 장애 `status:<vendor>:<incidentId>:<seq>`.
- 사이트 이름: ChatGPT, Codex, Gemini, Claude, Claude Code, GPT Dots, Claude Duet. 브랜드(아이콘): dots/codex→chatgpt, duet/claudecode→claude.
- 사용자에게 보이는 글은 한국어. 상태 페이지의 업데이트 원문은 영어 그대로.
- 대화 내용은 storage.session 에만, 미리보기 140자 이하.
- 공개 저장소: 개인정보·이메일·토큰을 코드·문서·커밋에 넣지 않음.

## Review Focus

- 탭이 오래 백그라운드에 있어 타이머가 늦어지거나 서비스 워커가 꺼진 사이 settle 이 끝남 → 알람 백업·시작 시 밀린 에피소드 처리로 알림이 와야 한다 (Task 2 단위 테스트 `startup scan finalizes overdue`).
- 사이트가 한국어 화면(중지 버튼 이름이 한국어) → 언어와 무관하게 생성 중을 잡아야 한다 (Task 3 e2e `gemini korean ui`).
- 상태 페이지가 HTML/깨진 JSON/시간 초과를 돌려줌 → "확인 실패"로만 표시, 예외 없이, 복구 알림 없음 (Task 5 단위 `parse garbage` + e2e `status fetch failure`).
- 답변이 끝나자마자(settle 안에) 다음 질문을 보냄 → 두 답변 모두 결국 한 번씩 알림 (Task 2 단위 `reopen during settle then finish`, Task 3 e2e `two answers two notifications`).
- 확장 업데이트로 이미 열린 탭에 다시 주입 → 이전 감시 정리(teardown), 중복 알림 없음 (Task 3 e2e `reinject no duplicates`).

---

### Task 1: 저장소 뼈대와 e2e 하네스

**Files:**
- Create: `package.json`, `.gitignore`, `ai-done-notifier/manifest.json`, `ai-done-notifier/shared/defaults.js`, `ai-done-notifier/bg/main.js`(빈 진입점)
- Create: `test/e2e/harness.mjs`, `test/e2e/smoke.e2e.mjs`

**Interfaces:**
- Produces: `startMock(): Promise<Mock>` — `mock.port`, `mock.route(host, path, handler)`, `mock.stream(key)` 로 열린 SSE 응답 제어(`push(text)`, `end()`, `destroy()`), `mock.json(host, path, body|fn)`, `mock.close()`.
- Produces: `launch(mock, { settings, timings }): Promise<Env>` — `env.ctx`, `env.sw()`(현재 서비스 워커), `env.open(url)`, `env.events()`, `env.notifications()`, `env.waitEvent(pred, ms)`, `env.close()`.
- Produces: `DEFAULTS` (shared/defaults.js, 스펙 5절의 키 포함).

- [ ] Step 1: `test/e2e/smoke.e2e.mjs` — 확장이 로드되고 `chrome.runtime.getManifest().version === '3.0.0'`, 가짜 `https://chatgpt.com/` 페이지가 열리는지.
- [ ] Step 2: 실행 → 실패 확인 (`node --test test/e2e/smoke.e2e.mjs`).
- [ ] Step 3: manifest, defaults, main.js 작성. 하네스: openssl 로 SAN(chatgpt.com, chat.openai.com, gemini.google.com, claude.ai, a.claude.ai, status.openai.com, status.claude.com, www.google.com) 인증서 생성, `--host-resolver-rules`, `--no-proxy-server`, `ignoreHTTPSErrors`.
- [ ] Step 4: 통과 확인.
- [ ] Step 5: 커밋.

### Task 2: 순수 모듈 — 사이트 표, 에피소드, 정책

**Files:**
- Create: `ai-done-notifier/shared/sites.js`, `ai-done-notifier/bg/episode.js`, `ai-done-notifier/bg/policy.js`
- Test: `test/unit/sites.test.mjs`, `test/unit/episode.test.mjs`, `test/unit/policy.test.mjs`

**Interfaces:**
- `siteOfPage(url: string): SiteKey|null` — dots(/dots), codex(/codex), duet(/duet), claudecode(/code,/epitaxy, a.claude.ai), chatgpt, gemini, claude.
- `siteOfStream(url: string): SiteKey|null` (chatgpt/gemini/claude 스트림 정규식), `isGeminiPulse(url): boolean`, `brandOf(site)`, `SITE_NAME[site]`, `NET_FILTER`, `PULSE_FILTER`, `PAGE_MATCHES`.
- `TIMINGS` 기본값 (스펙 3.2), `apply(ep|null, ev, now, t) → ep|null`, `sweep(ep, now, t) → { ep, dropped: string[] }`, `isDue(ep, now) → boolean`, `nextCheck(ep, t) → number`.
  - ev: `{type:'on', id, kind, site}`, `{type:'off', id, kind, site, since?, info?, error?, agent?}`, `{type:'beat', id, at}`, `{type:'pulse', site, newMsg?, info?}`.
- `turnReliable(turn) → boolean`, `shouldFollowupQuiet(st, turn, needsInput) → boolean`, `isCcRepeat(rec, now, turn, keyed) → boolean`, `headingFor(site, flags) → string`, `bodyFor(site, flags) → string`.

- [ ] Step 1: 실패하는 단위 테스트 작성. 핵심 단언:
  - `on → off → isDue` 는 settle 전 false, 후 true. chatgpt agent 면 8000.
  - `reopen during settle then finish`: off 뒤 1초에 다시 on → isDue false, 다시 off 뒤 settle 후 true.
  - 짧은 깜빡임(on/off 200ms) 뒤 net off → 한 에피소드로 due.
  - pulse: 에피소드 없으면 null(Gemini), newMsg pulse 는 에피소드 생성·newMsgs=1, settling 중 pulse 는 settleAt 을 now+12000 까지 늘리되 lastOffAt+pulseCap 을 넘지 않음.
  - sweep: net 20분 초과 제거, 스트림 없을 때 dom beat 10분 초과 제거(dropped 에 id), 스트림 있으면 dom 유지.
  - supersede: 오래된 스트림(90초 초과, 먼저 시작)이 열린 채 새 스트림이 끝나면 오래된 것 제거.
  - orphan dom off: ep 없고 `since >= lastDoneAt` 이면 settling 에피소드 생성, 아니면 null.
  - `turnReliable('s:0') === false`, `turnReliable('')===false`, `turnReliable('abc')===true`, `h:…|0` false.
  - `isCcRepeat`: 같은 확실한 turn 10분 안 true, 다른 turn false, 불확실 turn false, keyed(사이드바) 10분 안 true.
  - `siteOfPage('https://chatgpt.com/dots/home') === 'dots'`, `'https://claude.ai/duet/chan_1' → 'duet'`, `siteOfStream('https://chatgpt.com/backend-api/f/conversation') === 'chatgpt'`, `…/conversation/resume` chatgpt, `isGeminiPulse('…/batchexecute?rpcids=hNvQHb&…') === true`, 다른 rpcids false.
- [ ] Step 2: 실패 확인 (`node --test test/unit`).
- [ ] Step 3: 구현.
- [ ] Step 4: 통과 확인.
- [ ] Step 5: 커밋.

### Task 3: 백그라운드 감지·알림 + content.js + page-hook (ChatGPT·Gemini·Claude·Claude Code·Codex)

**Files:**
- Create: `ai-done-notifier/bg/store.js`, `bg/detect.js`, `bg/alert.js`, `bg/icon.js`(완료 프레임만, 장애는 Task 5), `bg/main.js`
- Create: `ai-done-notifier/content.js`, `ai-done-notifier/page-hook.js`, `popup.html/js`, `bubble.html/js` (v2.2.0 기능 유지, module 로)
- Test: `test/e2e/detect.e2e.mjs`, 가짜 페이지 `test/e2e/pages.mjs`

**Interfaces:**
- content → bg 메시지: `{type:'gen', on, since, at, info?, agent?}`, `{type:'beat', at}`, `{type:'hook', id, phase:'start'|'end', ok}`, `{type:'pulse', newMsg:true, info}`, `{type:'duet', chan, root, working}`, `{type:'session-end', key, title, since, at}`, `{type:'task-end', …}`(v2.2.0 그대로), `{type:'busy', busy}`, `{type:'seen'}`.
- bg → content: `{type:'query'}` → `{generating, visible, focused, preview, title, turn, needsInput, agent, newMsgs?}`, `{type:'alerted', flash, text}`, `{type:'open-session', key, title}`.
- 기록(events) 항목: `{t, site, kind, source?, heading?, nid?, detail?}`. kind: notified, present, followup, repeat, disabled, no-message, closed, stale, superseded, discarded, frozen, test, bubble.
- `alertUser(tabId, site, cfg, details, source, entry) → result` (alert.js), `refreshIcon()` (icon.js).

- [ ] Step 1: e2e 테스트 작성 (onlyWhenAway 끔, timings 축소):
  - `chatgpt basic`: 스트림 시작→끝 → notified 1개, 제목 "✅ ChatGPT 답변 완료", 미리보기 포함.
  - `two answers two notifications`: 연속 두 답변 → 알림 id 2개 서로 다름.
  - `flicker then net end`: 중지 버튼 300ms 깜빡임 뒤 스트림 끝 → 알림.
  - `stuck dom stale`: 중지 버튼이 남은 채 스트림 끝, 화면 변화 없음 → domStale(테스트 3초) 뒤 알림 + stale 기록.
  - `superseded stream`: 첫 스트림 열린 채 둘째 스트림 끝 → 알림.
  - `aborted stream`: 서버가 연결 끊음(ERR) → "오류" 알림, 클라이언트 abort → 일반 알림.
  - `gemini korean ui`: 중지 버튼 aria-label "대답 생성 중지" + mat-icon fonticon=stop, StreamGenerate XHR → 알림. batchexecute hNvQHb 펄스가 오는 동안은 알림 없음, 멈추면 알림.
  - `claude default on`: 설정 건드리지 않고 Claude 채팅 completion 스트림 → 알림.
  - `claude code unknown turn`: 같은 세션에서 질문 키 없이 두 번 작업 끝 → 두 번 모두 알림.
  - `presence`: onlyWhenAway 켬, 탭을 보고 있으면 present 기록·알림 없음, 다른 탭으로 가 있으면 알림.
  - `reinject no duplicates`: content.js 를 executeScript 로 한 번 더 넣은 뒤 답변 → 알림 1개.
- [ ] Step 2: 실패 확인.
- [ ] Step 3: 구현 (store→detect→alert→icon→main, content, page-hook, popup/bubble 이식).
- [ ] Step 4: 통과 확인 (`node --test test/e2e/detect.e2e.mjs`).
- [ ] Step 5: 커밋.

### Task 4: GPT Dots · Claude Duet

**Files:**
- Modify: `ai-done-notifier/content.js`(메신저 감시), `page-hook.js`(Duet SSE), `bg/detect.js`(duet 에피소드 키, no-message)
- Test: `test/e2e/messenger.e2e.mjs`

**Interfaces:**
- Dots: content 가 꼬리에 새로 붙은 Dot 메시지마다 `{type:'pulse', newMsg:true, info:{preview, title}}`, 입력/작업 표시는 `gen` 신호.
- Duet: page-hook → `postMessage({__aidn:'duet', chan, root, working})` → content → `{type:'duet', …}` → bg 에피소드 키 `duet:<chan>:<root||'main'>`.

- [ ] Step 1: e2e 작성:
  - `dots new message`: 입력 중 표시 → Dot 메시지 추가 → 표시 꺼짐 → "💬 GPT Dots 새 메시지", 미리보기 = 메시지 글.
  - `dots own message only`: 내 메시지만 추가 → 알림 없음, no-message 기록 없음(에피소드 자체가 없음).
  - `dots baseline and older rows`: 처음부터 있던 메시지·위에 끼워 넣은 예전 메시지 → 알림 없음.
  - `dots proactive`: 입력 표시 없이 Dot 메시지만 추가 → 알림.
  - `duet activity`: SSE 로 working true→false → "✅ Claude Duet 작업 완료". 스냅샷 working=false 만 오면 알림 없음.
- [ ] Step 2~5: 실패 확인 → 구현 → 통과 → 커밋.

### Task 5: 장애 알림

**Files:**
- Create: `ai-done-notifier/bg/status-parse.js`, `bg/status.js`
- Modify: `bg/icon.js`(⚠ 프레임), `bg/main.js`(alarms·알림 클릭), `popup.html/js/css`(빨간 카드·설정), manifest host_permissions
- Test: `test/unit/status-parse.test.mjs`, `test/e2e/status.e2e.mjs`, fixtures `test/e2e/fixtures/*.json`

**Interfaces:**
- `parseStatuspage(vendor, json, now) → Incident[]`, `parseGoogle(json, now) → Incident[]`, `diffIncidents(prev: Incident[], next: Incident[], notified) → { notify: Incident[], escalate: Incident[], resolved: Incident[] }`, `VENDORS` (url, period, statusPage, brand, name).
- statusState (storage.local): `{ vendors: { [v]: { checkedAt, ok, error?, incidents: Incident[] } }, notified: { [v:id]: { level, at } } }`.
- `checkVendor(vendor, { force })`, `scheduleStatus()`.

- [ ] Step 1: 단위 테스트: OpenAI 사건(ChatGPT 언급) 포함·API 전용 제외·구성요소 합성, Claude 사건 구성요소(claude.ai) 포함·API 만 제외·진행 중 점검, Google `end` 없음+Gemini 포함·다른 제품 제외, 깨진 입력 → throw 없이 `[]`/오류, diff 새 사건·심해짐·해결.
- [ ] Step 2: e2e: 가짜 status 에 ChatGPT 장애 → 알림 "⚠️ ChatGPT 장애", 아이콘 상태에 outage, 팝업 카드(빨강, 툴팁 내용, 아이콘 링크 = status.openai.com); 해결 → "✅ ChatGPT 복구됨"; 500 응답 → 카드 "확인 실패", 복구 알림 없음.
- [ ] Step 3~5: 실패 확인 → 구현 → 통과 → 커밋.

### Task 6: 마무리 — 이전 설정 옮기기, 설명서, README, zip, push

**Files:**
- Modify: `bg/main.js`(워커가 켤 때마다 `migratedTo` 확인 → 3.0.0 미만이고 `site_claude:false` 로 저장돼 있으면 한 번 켬), `ai-done-notifier/설명서.txt`, `README.md`
- Test: `test/e2e/upgrade.e2e.mjs`(같은 프로필로 다시 켜서 v2 → v3 흉내).

- [ ] Step 1: 전체 테스트 실행 (`npm test`) 통과.
- [ ] Step 2: 설명서·README 갱신 (바뀐 점, Dots·Duet, 장애 알림, 탭 지키기, 개인정보, 한계).
- [ ] Step 3: zip 만들기 (`ai-done-notifier-3.0.0.zip`, 폴더 이름 ai-done-notifier).
- [ ] Step 4: 커밋·push (`origin main`).
