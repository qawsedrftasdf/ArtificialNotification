# AI 답변 완료 알림 v3.0.0 설계

작성일: 2026-12-11 · 기준 버전: v2.2.0 (이전 세션에서 zip 으로만 배포됨)

## 1. 목표

1. **놓치지 않는 감지**: v2.2.0 에서 확인된 "가끔 씹힘·Gemini 미감지·한두 번 뒤 감지가 죽는 느낌"의 원인을 구조적으로 없앤다.
2. **새 서비스**: GPT Dots(chatgpt.com/dots), Claude Duet(claude.ai/duet)의 새 메시지·작업 완료를 감지해 "GPT Dots" / "Claude Duet" 이름으로 알린다.
3. **서비스 장애 알림**: ChatGPT·Claude·Gemini 상태 페이지를 주기적으로 읽어 장애가 생기면 데스크톱 알림, 툴바 아이콘(서비스 아이콘 + 빨간 ⚠), 팝업 목록의 빨간 카드(마우스를 올리면 내용, 아이콘을 누르면 상태 페이지)로 알린다.
4. **Claude 채팅 알림 기본 켬**.
5. 메모리를 덜 쓰고 코드를 작게.

## 2. v2.2.0 에서 알림이 빠진 원인 (분석 결과)

| # | 원인 | v3 대응 |
|---|------|---------|
| 1 | 탭마다 같은 알림 id 를 재사용 → Windows 는 같은 태그 알림을 팝업 없이 알림 센터로만 보냄 | 알림마다 고유 id, 이전 알림은 지움 |
| 2 | 화면 신호가 1초 미만이면 버리고, 화면 "시작" 신호가 대기 중인 후보를 취소 → 네트워크 끝 신호까지 함께 사라짐 | 신호를 버리지 않는 "에피소드" 모델: 시작/끝은 신호원의 켜짐/꺼짐일 뿐 |
| 3 | 화면이 "생성 중"이라고 하면 최대 30분 대기 | 진행(화면 변화) 없는 화면 신호는 10분 뒤 무시 |
| 4 | 끝나지 않은 스트림 기록이 30분 동안 탭을 막음 | 스트림 20분 상한 + 더 새 스트림이 끝나면 90초 넘은 이전 스트림 정리 |
| 5 | 중단·오류(ERR_ABORTED, 4xx/5xx)로 끝난 스트림은 무시 | 사용자 중지(응답 전 ERR_ABORTED, 본문 수신 중 ERR_FAILED)는 정상 끝, 그 밖의 오류는 "오류로 끝남"으로 알림 |
| 6 | Claude Code 질문 키를 못 찾으면 `s:0` → 10분 동안 반복 알림이 조용히 처리됨 | 확실하지 않은 질문 키로는 억제하지 않음 |
| 7 | Gemini 중지 버튼을 영어 이름으로만 찾음, 백그라운드 탭이면 화면 신호 무시, 스트림이 미완성으로 끝나면 끝으로 봄 | 언어와 무관한 선택자(.send-button.stop, mat-icon[fonticon=stop]), 페이지 안 XHR 감시(page-hook), batchexecute(hNvQHb) 재조회를 "아직 진행 중" 신호로 |
| 8 | 서비스 워커 setTimeout 에만 의존 → 워커가 꺼지면 대기 중인 알림이 사라짐 | 상태는 storage.session, 타이머 + alarms 백업, 시작 시 밀린 에피소드 처리 |
| 9 | 1초 폴링 + 매번 3000 노드 순회 + getAnimations | 생성 중일 때만 촘촘히, 무거운 에이전트 검사는 끝 무렵에만 |

## 3. 감지 구조

### 3.1 신호원 (source)

| 종류 | 어디서 | 켜짐 | 꺼짐 |
|------|--------|------|------|
| net | webRequest (백그라운드) | 답변 스트림 POST 시작 | onCompleted / onErrorOccurred |
| hook | page-hook.js (페이지 MAIN world) → content → 백그라운드 | Gemini StreamGenerate XHR/fetch 시작 | loadend |
| dom | content.js | 중지 버튼·스트리밍 표시·Dots 입력 중 표시가 보임 | 사라지고 디바운스(1~3초) 지남 |
| duet | page-hook.js 의 Duet SSE(session_activity) | working=true | working=false |

펄스(pulse): 신호원은 아니지만 "아직 진행 중"을 뜻하는 활동.
- Gemini `batchexecute?rpcids=…hNvQHb…` (미완성 스트림 뒤 재조회) — 진행 중인 에피소드만 연장, 새로 시작하지 않음.
- Dots 새 메시지 — 에피소드가 없으면 새로 시작(선제 메시지).

### 3.2 에피소드 (bg/episode.js, 순수 함수)

탭마다 `eps[ekey]` (보통 `main`, Duet 은 `duet:<채널>:<스레드>`).

- 어떤 신호원이든 켜지면 active. 모두 꺼지면 settling: `settleAt = now + settle(site)`.
- settling 중 다시 켜지면 active 로 돌아감(아무것도 버리지 않음).
- 펄스는 settling 의 `settleAt` 을 늘림. 한 번에 최대 `pulseWindow`(12초), 마지막 꺼짐 뒤 최대 `pulseCap`(10분)까지.
- `settleAt` 이 지나면 finalize → 알릴지 결정.
- 정리(sweep): net/hook 20분 초과, dom 은 스트림 없이 진행 신호가 10분(claudecode·에이전트 30분) 없으면 버리고 기록에 남김.
  duet 은 6시간 활동이 없거나, 스트림이 끊긴 뒤 15초 안에 다시 연결되지 않으면 **알리지 않고** 에피소드를 버림(lost) — 끝 신호를 못 본 Duet 작업에 거짓 "완료"를 내지 않기 위해.
- 스트림 하나가 끝나면, 그보다 먼저 시작해 90초 넘게 열려 있는 다른 스트림은 정리(superseded).
- 신호원 없이 꺼짐만 온 dom 신호는, 마지막 finalize 이후에 시작된 것이면 받아들임(메시지 유실 대비).

settle 기본값(ms): chatgpt 2500(에이전트 8000), gemini 5000, claude 2000, claudecode 2000(+content 3000 디바운스), dots 4000, duet 4000.
테스트에서만 storage.session `__timings` 로 줄일 수 있다.

### 3.3 finalize 판단 (bg/policy.js 순수 + bg/detect.js)

1. 사이트 설정 꺼짐 → `disabled` 기록.
2. 페이지에 최신 상태를 물음(1초, 응답 없으면 저장된 info 사용).
3. Dots: 새 메시지가 0개면 `no-message`.
4. 보고 있는 탭(onlyWhenAway) → `present`.
5. Claude Code: 같은 세션의 **확실한** 같은 질문이 10분 안에 이미 알렸으면 `repeat`(조용히 목록에만).
6. 같은 **확실한** 질문 키에 이미 알렸고 아직 탭을 안 봤으면 `followup`(조용히).
7. 그 밖에는 알림. 오류로 끝났으면 "⚠️ … 답변 오류", 승인 대기면 "✋ … 확인 필요".

모든 건너뜀 이유는 최근 기록(팝업 설정 화면)에 보인다.

### 3.4 사이트별 신호

- ChatGPT: net `/backend-(api|anon)/(f/)?conversation(/resume)?`, dom stop-button 등(ophel 2026-12 선택자), 에이전트(Work) 표시는 끝 무렵에만 검사.
- Gemini: net StreamGenerate, hook StreamGenerate, dom `.send-button.stop`·`mat-icon[fonticon=stop]`·언어별 중지 이름, 펄스 batchexecute hNvQHb.
- Claude 채팅: net `…/completion`, dom `[data-is-streaming=true]`·중지 버튼. **기본 켬**.
- Claude Code: dom (v2.2.0 방식 유지, 사이드바 세션 끝은 세션 단위로 바로 판단).
- Codex: page-hook 이 받는 작업 상태(v2.2.0 유지).
- GPT Dots: content 의 메신저 감시. `.messaging-root article.message-row[data-message-id]` 중 끝에 새로 붙은 Dot 메시지(`[data-dot-message=true]`, `.assistant`, `:not(.self)`)만 셈. 처음 화면·위로 불러온 예전 메시지·내 메시지는 제외. 입력 중/작업 중 표시(`.typing-indicator[data-visible=true]`, `.working-indicator[data-visible=true]`)는 dom 신호원.
- Claude Duet: page-hook 이 `/v1/code/channels/<chan>/messages/stream` fetch 응답을 복제해 `event: session_activity` 의 `{working, thread_root_id}` 를 읽음. 세션(스레드)마다 에피소드.

### 3.5 탭 지키기 (keepAlive)

작업 중인 탭, Dots·Duet 탭은 열려 있는 동안 `autoDiscardable=false`. 작업이 끝나고(또는 Dots·Duet 에서 벗어나고) 2분 뒤 원래대로. 사용자가 직접 false 로 둔 탭은 건드리지 않음.

## 4. 서비스 장애 알림

| 서비스 | 주소 | 주기 | 관련 판단 |
|--------|------|------|-----------|
| ChatGPT(OpenAI) | status.openai.com/api/v2/summary.json | 5분 | 사건에 구성요소 목록이 없음 → 제목·업데이트 글이 ChatGPT·Codex·Dots 등을 말하거나, ChatGPT 구성요소가 이상하고 API 전용 사건이 아닐 때 |
| Claude | status.claude.com/api/v2/summary.json | 5분 | 사건 구성요소에 claude.ai·Claude Code(·Duet) 포함, 구성요소가 비면 API 전용이 아닐 때. 진행 중 점검 포함 |
| Gemini | www.google.com/appsstatus/dashboard/incidents.json | 10분 | `end` 가 없고 영향 제품이 Gemini(id npdyhgECDJ6tB66MxXyo 또는 이름) |

- 사건이 없는데 관련 구성요소가 이상하면 구성요소 항목을 만든다(부분·전체 장애만 알림, 성능 저하는 카드만).
- 정규화: `{vendor,id,title,level:'major'|'minor'|'maintenance'|'info',stage,startedAt,updatedAt,url,components,update,quiet}`.
- 새 사건(또는 더 심해짐) → 데스크톱 알림 `status:<vendor>:<id>:<seq>`. major/minor 만, quiet 제외.
- 목록에서 사라지면 알렸던 사건만 "복구됨" 알림 1회.
- 가져오기 실패 → "확인 실패" 표시, 이전 사건은 "마지막 확인" 표시로 유지, 복구 알림 없음.
- 툴바 아이콘: 장애 중인 서비스 아이콘 + 빨간 ⚠, 완료 아이콘과 번갈아 표시.
- 팝업 첫 화면 위쪽 빨간 카드. 마우스를 올리면 단계·최신 업데이트(영문 원문)·구성요소·시각, 서비스 아이콘을 누르면 상태 페이지, 카드를 누르면 사건 페이지.
- 설정: 장애 감시, 데스크톱 알림, 복구 알림, 서비스별 켜기/끄기 (모두 기본 켬).

## 5. 설정 기본값 변경

`site_claude: true`, `site_dots: true`, `site_duet: true`, `statusWatch/statusNotify/statusRecovery: true`, `status_openai/status_claude/status_google: true`.
3.0.0 미만에서 올라오면 `site_claude` 를 한 번 켠다.

## 6. 파일 구성

```
ai-done-notifier/          확장 폴더 (zip 으로 배포)
  manifest.json            3.0.0, 서비스 워커 bg/main.js (type: module)
  shared/defaults.js       설정 기본값 (ES module)
  shared/sites.js          사이트 표, URL 판별, 이름 (순수)
  bg/episode.js            에피소드 상태 기계 (순수)
  bg/policy.js             알릴지 판단 도우미 (순수)
  bg/status-parse.js       상태 페이지 해석·비교 (순수)
  bg/store.js              storage, 순서 큐, 기록·목록
  bg/detect.js             신호 → 에피소드 → finalize
  bg/alert.js              알림·소리·말풍선·열기
  bg/icon.js               툴바 아이콘 (완료 ✓ · 장애 ⚠)
  bg/status.js             상태 페이지 주기 확인·알림
  bg/main.js               리스너 등록
  content.js               페이지 감시 (classic content script)
  page-hook.js             페이지 MAIN world: Codex 작업, Gemini 스트림, Duet 활동
  popup.*, bubble.*, offscreen.*, sounds.js, icons/, sounds/, 설명서.txt
test/unit                  node:test
test/e2e                   Playwright + HTTPS 가짜 사이트 (--host-resolver-rules)
```

## 7. 개인정보

- 대화 내용은 알림 미리보기(앞 140자)에만 쓰고 저장하지 않는다(브라우저를 닫으면 지워지는 storage.session).
- Duet 스트림은 활동 상태(working)만 읽는다. 메시지 본문은 읽지 않는다.
- 상태 페이지 요청에는 로그인 정보·쿠키가 필요 없다 (`credentials: 'omit'`).
- 외부 서버로 보내는 정보는 없다.

## 8. 하지 않는 것

- 서버 푸시(웹 푸시) 구독, 로그인 API 호출, 대화 내용 저장.
- 크롬이 탭을 얼린(frozen) 동안의 감지: 풀리면 이어서 감지한다(기록에 남김).

## 9. 구현하며 바뀐 점 (2026-12-12, 테스트로 확인)

- **중지 = ERR_FAILED 도 있음**: 본문이 흐르는 중에 페이지가 요청을 끊으면 webRequest 는 `net::ERR_ABORTED` 가 아니라 `net::ERR_FAILED` 를 준다. 둘 다 정상 끝으로 본다 (`policy.netError`).
- **Duet 멈춘 신호**: 처음 설계(60분 뒤 정리 → settle)는 긴 Duet 작업에 거짓 완료를 내고 진짜 끝을 놓쳤다. 6시간 + 정리 시 lost 로 바꿈.
- **설정 옮기기는 워커가 켤 때마다**: 폴더를 덮어쓰고 크롬을 다시 켜는 업데이트는 `onInstalled`·`onStartup` 이 오지 않을 수 있다(명령줄로 올린 확장에서 확인). `storage.local.migratedTo` 표시로 한 번만, 사용자가 명시적으로 꺼 둔 `site_claude:false` 만 켠다.
- **툴바 아이콘 경로**: 서비스 워커(`bg/main.js`)에서 `action.setIcon({path})` 는 워커 위치 기준으로 풀린다 → `/icons/…` 절대 경로.
- **Dots 첫 화면**: 준비 여부를 "첫 흡수 때" 가 아니라 시간(`readyAt`)으로 판단 — 첫 1.5초 뒤 온 메시지를 삼키던 문제.

## 10. 3.0.1 — GPT Dots 는 일을 마친 마지막 답만 (2026-12-12, 테스트로 확인)

- **문제**: 닷은 일하는 동안 "생각 중…" 자리 행과 "~해 볼게요"·"~하는 중" 같은 진행 안내를 먼저 보낸다. 3.0.0 은 새 닷 행이 붙고 `data-visible="true"` 입력 표시가 없으면 4초 뒤 알렸다.
- **일하는 중 신호(`dom` 신호원)**: 확실 — 소켓 `calpico-is-responding-heartbeat`(page-hook 의 `WebSocket` Proxy, 하나가 10초 유효, `typing:false` 면 끝, 방별), `data-visible="true"` 표시, 마지막 메시지 글자 증가(2.5초). 짐작(최대 3분) — `data-visible` 없는 표시, 끝쪽 "생각 중" 자리 행. 짐작에 시간 한도를 둔 것은 남아 버린 표시가 알림을 막지 않게 하려는 것.
- **자리 행**: 빈 행·"생각 중" 행은 메시지로 세지 않고(`msgr.ph`), 같은 id 로 실제 답이 되면 그때 센다. 단 마지막 실제 닷 메시지보다 아래쪽일 때만(위쪽 빈 행이 늦게 채워진 것은 예전 메시지). "마지막으로 본 행" 위치에서 자리 행을 빼서, 맨 아래 자리 행 위로 끼워지는 메시지도 센다.
- **keep-alive**: 30초마다 보내는 `beat` 의 시각은 소켓 신호·글자 증가 시각만 쓴다. 활동 없이 표시만 남으면 예전처럼 10분 뒤 정리된다.
- **진행 안내 판단(`policy.isDotsInterim`)**: 끝날 때 마지막 메시지가 일을 하겠다는 약속·진행 중·잠시만이면 `interim` 으로 기록하고 알리지 않는다. 틀리면 알림을 놓치므로 좁게: 받아들이는 답·인사("그렇게 할게요", "Let me know …"), 끝낸 일을 먼저 말한 메시지, 한국어 120자·영어 160자 초과는 최종.
- **대기 시간**: dots settle 4초 → 8초 (진행 안내 뒤 곧 이어지는 결과를 한 번에 묶음).
- **테스트 주의**: FAST 의 domStale(4초)은 30초 keep-alive 보다 짧아 몇 초 넘게 일하는 Dots 테스트에서는 `dom` 신호원이 테스트 안에서만 버려진다 → 그런 테스트는 domStale 60초로 띄운다(실제 값 10분과 같은 관계).
- **검증 한계**: 실제 로그인한 Dots 화면에서는 확인하지 못함. 소켓 형식은 beeper/chatgpt-dots 브리지가 쓰는 형식을 따랐고, 화면 자리 행 구조는 추정이다.
