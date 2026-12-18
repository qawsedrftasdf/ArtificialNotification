# AI 답변 완료 알림 3.1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 이 계획은 두 가지를 만든다.
- 팝업에서 여는 릴리즈 노트 페이지: ChatGPT·Claude·Gemini 영어 원문을 구글 번역(gtx)으로 한국어로 보여 준다.
- 장애 확인 간격 슬라이더 (30초~10분).

**Architecture:**
- 간격 계산은 `bg/status-parse.js` 의 순수 함수로 두고, `bg/status.js` 가 알람 주기와 중복 확인 기준에 쓴다.
- 릴리즈 노트는 확장 페이지 `releases.html` 이 담당한다. 원문 HTML 을 fetch → `DOMParser` → `shared/releases-parse.js` 로 해석한다.
  번역은 gtx 로 하고, 저장본·번역 캐시는 `storage.local` 에 둔다.
- 순수 도우미 `shared/releases.js` 는 node 로 단위 테스트한다. 파서와 페이지는 Playwright e2e 로 시험한다 (가짜 HTTPS 서버가 실제 페이지를 줄인 고정본과 가짜 번역을 준다).

**Tech Stack:** Chrome MV3 (116+), 바닐라 JS (빌드 없음), node:test, Playwright 1.63 (설치된 Chromium).

**Spec:** `docs/superpowers/specs/2026-12-18-release-notes-status-interval-design.md`

## Global Constraints

- manifest `version: "3.1.0"`, `minimum_chrome_version: "116"` 그대로. `SETTINGS_VERSION` 은 `'3.0.0'` 그대로 (새 키는 DEFAULTS 로 충분).
- 새 설정 `statusEverySec` 기본 `60`. 허용 값은 `[30, 60, 120, 180, 300, 600]`.
- 새 host_permissions: `https://help.openai.com/*`, `https://claude.com/*`, `https://gemini.google/*`, `https://translate.googleapis.com/*`.
- 출처 주소
  - ChatGPT: `https://help.openai.com/en/articles/6825453-chatgpt-release-notes`
  - Claude: `https://claude.com/changelog`
  - Gemini: `https://gemini.google/release-notes/`
- 번역 주소: `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ko&dt=t&q=<글>`. 한 요청은 1800자 이하, 동시에 3개.
- 한도
  - 서비스마다 글 20개
  - 저장본 신선도 10분
  - 번역 캐시 최대 600개 (오래된 것부터 버림)
  - 원문 받기 시간 제한 20초
- 남의 HTML 은 절대 innerHTML 로 넣지 않는다. 글자는 `textContent`. 링크는 https 이고 그 업체 호스트일 때만 쓴다.
- 사용자에게 보이는 글은 한국어. 공개 저장소이므로 개인정보는 넣지 않는다.

## Review Focus

- 사이트 구조가 바뀌어 글이 0개로 해석됨 → 빈 화면이 아니라 "글을 찾지 못했어요" + 저장본 유지 + [원문 열기] (Task 4 e2e `parse finds nothing keeps cache`).
- 번역 요청 일부가 실패(429/503) → 성공한 글은 한국어, 실패한 글은 영어 + 안내. 다음에 열면 실패한 글만 다시 요청 (Task 4 e2e `partial translation failure`).
- 릴리즈 글 안에 `<img onerror>`·`<script>` 같은 글자 → 글자로만 보이고 요소가 생기지 않음 (Task 3 e2e `markup in text stays text`).
- 저장된 간격이 이상한 값(없음·45·"abc"·99999) → 가장 가까운 허용 값으로 (Task 1 단위 `snapEvery`).
- 번역 결과의 줄 수가 원문과 다름 → 글머리표를 어긋나게 짝짓지 않고 통째로 한 문단 (Task 2 단위 `splitTranslated mismatch`).

---

### Task 1: 장애 확인 간격 슬라이더

**Files:**
- Modify: `ai-done-notifier/shared/defaults.js`, `ai-done-notifier/bg/status-parse.js`, `ai-done-notifier/bg/status.js`, `ai-done-notifier/popup.html`, `ai-done-notifier/popup.js`, `ai-done-notifier/popup.css`
- Test: `test/unit/status-parse.test.mjs`, `test/e2e/status.e2e.mjs`

**Interfaces:**
- Produces (`bg/status-parse.js`):
  - `STATUS_STEPS = [30, 60, 120, 180, 300, 600]`
  - `snapEvery(v: any): number` (숫자가 아니면 60)
  - `periodSec(cfg, vendor): number` = `max(snapEvery(cfg.statusEverySec), VENDORS[vendor].minSec)`
  - `recentCheckMs(sec: number): number` = `min(60_000, sec * 500)`
  - `fmtEvery(sec): string` ('30초' · '1분' · '10분')
- `VENDORS[v].everyMin` 을 지우고 `minSec` 을 둔다. openai·claude 는 30. google 은 Step 0 결과에 따라 30 또는 60.

- [ ] **Step 0:** incidents.json 응답 헤더(ETag/Last-Modified/Cache-Control)를 실제로 확인해 google `minSec` 을 정한다.
  - 사이트 접속이 필요하다: get_environment → update_environment 로 허용 요청.
  - 조건부 요청이 되면 30, 아니면 60.
- [ ] **Step 1: 단위 테스트** (`status-parse.test.mjs`)
  - `snapEvery`: `(undefined)→60`, `('abc')→60`, `(45)→30`(같은 거리면 작은 쪽), `(99999)→600`, `(120)→120`
  - `periodSec({statusEverySec:30},'openai')===30`, `periodSec({statusEverySec:30},'google')===VENDORS.google.minSec`
  - `recentCheckMs(30)===15000`, `recentCheckMs(600)===60000`
  - `fmtEvery(30)==='30초'`, `fmtEvery(120)==='2분'`
- [ ] **Step 2:** `npm test` → 새 테스트가 실패하는지 확인.
- [ ] **Step 3:** status-parse 함수를 구현한다.
  - `status.js`
    - `start()` 는 `periodSec/60` 으로 알람을 만들고, 주기가 0.001 넘게 다르면 다시 만든다.
    - `checkVendor` 의 1분 고정을 `recentCheckMs(periodSec)` 로 바꾼다.
    - `fetchJson` 은 `cache:'no-cache'` 로 보낸다.
    - storage 감시 키에 `statusEverySec` 를 더한다.
  - `defaults.js`: `statusEverySec: 60`.
- [ ] **Step 4:** 팝업
  - [장애 감시] 바로 아래에 `<label class="row sub status-sub" id="every-row">` 를 넣는다.
    - 안에 `확인 간격 <output id="every-out">` 과 `<input type="range" min="0" max="5" step="1" data-key="statusEverySec" data-steps="30,60,120,180,300,600">`.
  - `popup.js` 의 공용 바인딩
    - `data-steps` 가 있으면 init 은 값 → 칸 번호, save 는 칸 번호 → 초로 바꾼다.
    - syncUi 는 `fmtEvery` 로 표시한다.
  - 안내 "ChatGPT·Claude 5분, Gemini 10분마다 확인" 을 "상태 페이지에 올라오면 이 간격 안에 알려요" 로 바꾼다.
- [ ] **Step 5: e2e** (`status.e2e.mjs`) `interval slider sets alarm period`
  - 팝업 설정에서 슬라이더를 0칸(30초)으로 바꾼다.
  - `chrome.alarms.get('status:openai').periodInMinutes === 0.5` 와 `storage.sync.statusEverySec === 30` 이 될 때까지 기다린다.
  - `#every-out` 글자가 '30초' 인지 확인한다.
- [ ] **Step 6:** `npm test` 와 `node --test test/e2e/status.e2e.mjs` 를 돌려 모두 통과하는지 보고, 커밋한다.

### Task 2: 릴리즈 노트 순수 도우미

**Files:**
- Create: `ai-done-notifier/shared/releases.js`
- Test: `test/unit/releases.test.mjs`

**Interfaces:**
- Produces
  - `RELEASE_SOURCES = { openai:{name:'ChatGPT', brand:'chatgpt', url, host:'help.openai.com'}, claude:{name:'Claude', brand:'claude', url, host:'claude.com'}, google:{name:'Gemini', brand:'gemini', url, host:'gemini.google'} }`
  - 상수 `MAX_ENTRIES=20`, `STALE_MS=600_000`, `TR_MAX=600`, `CHUNK_MAX=1800`, `FETCH_TIMEOUT_MS=20_000`
  - `parseDate(text): 'YYYY-MM-DD' | ''`
  - `fmtDateKo(iso): string` ('2026년 12월 17일')
  - `chunkLines(lines: string[], max=CHUNK_MAX): string[]`
  - `gtxUrl(text, tl='ko'): string`
  - `parseGtx(json): { text, lang } | null`
  - `splitTranslated(text, n): string[] | null`
  - `textKey(text): string`
  - `trimCache(obj, max=TR_MAX): obj` (앞에서부터 버림)
  - `needsTranslation(text): boolean`
  - `safeHref(href, base, host): string` (아니면 '')
  - `isChallenge(html): boolean`

- [ ] **Step 1: 단위 테스트**
  - `parseDate`: `'December 17, 2026'`, `'Dec 17, 2026'`, `'Dec 17th, 2026'`, `'2026.12.15'` → ISO. 이상한 글자 → ''.
  - `chunkLines`
    - 3000자 한 줄 → 조각마다 ≤1800, 이어 붙이면 원문과 같음.
    - 짧은 줄 여러 개 → 한 조각, `\n` 으로 연결.
  - `parseGtx(실제 응답 고정본)` → `text` 는 '프로젝트에…\n…' 을 이어 붙인 것, `lang==='en'`. `parseGtx({})` → null.
  - `splitTranslated('a\nb\n', 2)` → `['a','b']`. `splitTranslated mismatch`: `('a\nb', 3)` → null.
  - `textKey` 는 같은 글이면 같고, 다른 글이면 다름.
  - `trimCache` 키 700개 → 600개이고 마지막 키는 남음.
  - `needsTranslation('새 기능')===false`, `needsTranslation('New feature')===true`.
  - `safeHref`
    - `('/en/articles/1#h_a', 'https://help.openai.com/en/articles/6825453', 'help.openai.com')` → 절대 주소
    - `('https://evil.com', …)` → ''
    - `('javascript:alert(1)', …)` → ''
  - `isChallenge` 는 `window._cf_chl_opt`, `<title>Just a moment...</title>` 이면 true.
- [ ] **Step 2:** `npm test` → 실패하는지 확인.
- [ ] **Step 3:** 구현한다.
  - `textKey` 는 `${length}:${FNV-1a 32비트 hex}`.
  - `chunkLines` 는 줄 경계에서 자르고, 긴 줄은 `(?<=[.!?])\s+` 문장 경계에서, 그래도 길면 강제로 자른다.
- [ ] **Step 4:** `npm test` 가 통과하면 커밋한다.

### Task 3: 실제 페이지 고정본 + 업체별 파서

**Files:**
- Create: `ai-done-notifier/shared/releases-parse.js`
- Create: `test/e2e/fixtures/rel-openai.html`, `rel-claude.html`, `rel-google.html` (실제 HTML 에서 스크립트·스타일·큰 데이터를 빼고 최근 글 25개 안팎만 남긴 것)
- Create: `test/e2e/releases.e2e.mjs`
- Modify: `test/e2e/harness.mjs`
  - HOSTS 에 `help.openai.com`, `claude.com`, `gemini.google`, `translate.googleapis.com` 을 더한다.
  - `srv.releases = {openai, claude, google}` (HTML 문자열 또는 `{__code}`) 와 `srv.translate` 모드(`'ok'|503|'fail:<글>'`)를 더한다.
  - 가짜 번역은 줄마다 앞에 `[ko] ` 를 붙여 gtx 응답 모양으로 돌려준다.

**Interfaces:**
- Consumes: Task 2 의 `parseDate`, `safeHref`, `MAX_ENTRIES`.
- Produces: `parseReleases(vendor, doc: Document, baseUrl: string): Entry[]`.
  - `Entry = { id, date, title, blocks: [{t:'p'|'li', text}], url, tags: string[] }`. 최신순, 최대 20개, 같은 id 없음.

- [ ] **Step 0:** 사이트 접속이 허용되면 세 페이지를 받아 scratchpad 의 별도 폴더에 저장한다. 구조를 보고 줄인 고정본을 만든다.
- [ ] **Step 1: e2e** `parsers read real page structure`
  - 확장 페이지에서 `import('/shared/releases-parse.js')` 후 고정본을 `DOMParser` 로 해석한다.
  - 업체마다 확인할 것
    - 글 ≥ 10개, 첫 글 date 는 고정본의 최신 날짜, title 이 비어 있지 않음
    - blocks ≥ 1개
    - url 이 그 업체 호스트
    - Claude 는 tags ≥ 1개
- [ ] **Step 2: e2e** `markup in text stays text`
  - 고정본 글에 `&lt;img src=x onerror=alert(1)&gt;` 를 넣는다.
  - 해석 결과의 text 에 그 글자가 그대로 있어야 한다.
- [ ] **Step 3:** 실패를 확인하고 → 파서를 구현하고 → 통과를 확인한 뒤 커밋한다.

### Task 4: 릴리즈 노트 페이지 + 번역 + 팝업 버튼 + 권한

**Files:**
- Create: `ai-done-notifier/releases.html`, `releases.css`, `releases.js`
- Modify: `ai-done-notifier/manifest.json` (host_permissions), `popup.html` (헤더에 `#open-releases` "📋 릴리즈"), `popup.js`, `popup.css`
- Test: `test/e2e/releases.e2e.mjs`

**Interfaces:**
- Consumes: Task 2 의 전부, Task 3 의 `parseReleases`.
- 저장 키 (`storage.local`)
  - `releases = { [vendor]: { fetchedAt, entries: Entry[], error: '' } }`
  - `relTr = { [textKey]: 번역 }`
  - `releasesUi = { vendor, original: boolean }`
- DOM (시험이 기대는 것)
  - 탭 `button.rtab[data-vendor]`
  - 목록 `#entries` 안 `article.rel[data-id]`, 그 안에 `h3`·`.blk`·`a.orig`·`.tag`
  - 상태 줄 `#rel-status`, `#refresh`, `#original`(체크박스), 오류 알림 `#rel-error`

- [ ] **Step 1: e2e**
  - `popup button opens releases page`: 팝업 `#open-releases` 를 누르면 `releases.html` 탭이 생긴다.
  - `shows translated entries`
    - ChatGPT 탭에 글 ≥ 10개, 첫 `h3` 가 `[ko] ` 로 시작한다.
    - Claude 탭으로 바꾸면 `.tag` 가 있다.
  - `original toggle`: `#original` 을 켜면 첫 h3 가 영어(`[ko]` 없음)이고, 다시 열어도 켜져 있다.
  - `cache and refresh`
    - 두 번째로 열면 원문 요청 없이(저장본이 10분 안) 바로 그린다.
    - `#refresh` 를 누르면 요청이 1번 더 간다.
    - 번역 요청은 새 글만 간다.
  - `fetch error keeps cache`: 저장본이 있는 상태에서 503 → `#rel-error` 표시, 글은 그대로.
  - `cloudflare challenge`: 확인 페이지 → 두 번 요청(두 번째는 쿠키 포함) → `#rel-error` 에 '사람 확인', [원문 열기] 링크.
  - `parse finds nothing keeps cache`: 글 없는 HTML → '글을 찾지 못했어요', 저장본 유지.
  - `partial translation failure`
    - 한 글의 번역만 503 → 그 글만 영어 + 안내, 나머지는 `[ko]`.
    - 다시 열면 그 글만 다시 요청한다.
- [ ] **Step 2:** 실패를 확인한다.
- [ ] **Step 3:** 페이지를 구현한다.
  - 저장본을 그리고 → 오래됐거나 새로고침이면 받기(시간 제한, Cloudflare 면 `credentials:'include'` 로 한 번 더) → 해석 → 저장 → 그리기 → 번역(동시 3개, 캐시) → 다시 그리기.
  - 팝업 버튼은 열린 releases 탭이 있으면 그 탭으로 가고, 없으면 새로 연다.
- [ ] **Step 4:** 릴리즈 e2e 전체와 기존 e2e 전체(`npm run test:e2e`)가 통과하면 커밋한다.

### Task 5: 문서 · 버전 · 압축 · 배포

**Files:** `ai-done-notifier/manifest.json`, `package.json` (3.1.0), `ai-done-notifier/설명서.txt`, `README.md`, 설계 문서 7절의 결정 반영

- [ ] **Step 1:** 3.1.0 버전을 올리고 문서를 고친다.
  - 설명서: 3.1.0 바뀐 점, 릴리즈 노트 사용법, 간격 슬라이더, 개인정보(번역 주소로 보내는 것), 한계(비공식 번역 주소, Cloudflare)
  - README: 기능 표, 권한, 변경 기록
- [ ] **Step 2:** `npm test` 와 `npm run test:e2e` 가 모두 통과하는지 확인한다.
- [ ] **Step 3:** `npm run zip` 후 `unzip -t` 를 하고, 풀어서 Chromium 에 로드해 버전 3.1.0·팝업·릴리즈 페이지 오류가 없는지 본다.
- [ ] **Step 4:** 커밋 → `git push -u origin main` → zip 을 전달하고 한국어로 요약한다.
