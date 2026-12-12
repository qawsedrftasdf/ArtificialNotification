# AI 답변 완료 알림 (Chrome 확장)

ChatGPT · Codex · GPT Dots · Gemini · Claude(Claude Code 웹 · Claude Duet 포함)에 일을 맡겨 두고 다른 곳에 가 있으면,
답변·작업이 끝났을 때 알려 주는 크롬 확장 프로그램입니다. ChatGPT · Claude · Gemini 서비스 장애도 알려 줍니다.

- Manifest V3 · 크롬 계열 116 이상 (크롬 · 엣지 · 웨일)
- 사용자용 설명서: [`ai-done-notifier/설명서.txt`](ai-done-notifier/설명서.txt) (팝업 › 설정 › **설명서** 버튼으로도 열림)

## 기능

| 무엇을 | 어떻게 알려 주나 |
|---|---|
| ChatGPT · Gemini · Claude 채팅 답변 완료 | ✅ 데스크톱 알림 · 알림음 · 탭 제목 ✅ · 툴바 아이콘 ✓ · 알림 목록 |
| ChatGPT Work 승인 대기 | ✋ 확인 필요 |
| 서버 오류 · 연결 끊김으로 끝난 답변 | ⚠️ 답변 오류 |
| Claude Code 웹 (열린 세션 · 사이드바의 다른 세션) | ✅ 작업 완료 / 세션 완료 |
| Codex 웹 클라우드 작업 | ✅ 작업 완료 / ⚠️ 작업 실패 |
| GPT Dots (`chatgpt.com/dots`) 새 메시지 | 💬 GPT Dots 새 메시지 |
| Claude Duet (`claude.ai/duet`) 작업 끝 | ✅ Claude Duet 작업 완료 (스레드마다) |
| 서비스 장애 (공식 상태 페이지) | ⚠️ 데스크톱 알림 · 툴바 아이콘 빨간 ⚠ · 목록 맨 위 빨간 카드 (마우스를 올리면 자세히, 누르면 상태 페이지) · ✅ 복구됨 |

보고 있는 탭에서 끝난 답변은 알리지 않습니다(설정으로 바꿀 수 있음). 작업 중인 탭과 Dots·Duet 탭은 크롬 메모리 절약 모드가 끄지 못하게 지킵니다.

## 설치

1. 이 저장소를 받거나(**Code › Download ZIP**) 배포된 `ai-done-notifier-3.0.0.zip` 을 풀어, `ai-done-notifier` 폴더를 지우지 않을 곳에 둡니다.
2. `chrome://extensions`(엣지는 `edge://extensions`, 웨일은 `whale://extensions`) → 오른쪽 위 **개발자 모드** 켜기 → **압축해제된 확장 프로그램을 로드합니다** → `ai-done-notifier` 폴더 선택
3. 툴바의 퍼즐 아이콘에서 핀으로 고정하고, 팝업 › 설정 › **테스트 알림 보내기**로 확인합니다.

**업데이트**: 새 파일을 기존 폴더에 덮어쓰고 `chrome://extensions` 에서 새로고침(↻)하거나 크롬을 다시 켭니다. 설정은 이어집니다.
다른 폴더에 새로 설치했다면 예전 것은 꼭 삭제하세요(두 개가 켜져 있으면 알림이 두 번 옵니다).

## 구조

```
ai-done-notifier/
  manifest.json
  content.js        각 사이트 화면 감시 (사이트별 어댑터, Dots 새 메시지)
  page-hook.js      페이지(MAIN world) 안: Gemini 답변 요청, Duet 활동 스트림, Codex 작업 목록
  popup.*           알림 목록 · 장애 카드 · 설정
  bubble.*          툴바 아이콘 아래 말풍선
  offscreen.*       알림음 재생
  sounds.js         소리 목록 · 재생
  bg/               서비스 워커 (ES 모듈)
    main.js         시작점: webRequest · 메시지 · 알람 연결, 설치·업데이트, 설정 옮기기
    detect.js       신호 → 에피소드 → 끝나면 알릴지 판단 (finalize)
    episode.js      에피소드 규칙 (순수 함수)
    policy.js       알림 문구 · 반복 억제 · 네트워크 오류 분류 (순수 함수)
    alert.js        알림 · 말풍선 · 알림음 · 알림 목록
    icon.js         툴바 아이콘 그리기 (✓ · 개수 · ⚠)
    keep.js         작업 중인 탭 autoDiscardable 관리
    status.js       상태 페이지 확인 주기 · 장애/복구 알림
    status-parse.js 상태 페이지 응답 해석 (순수 함수)
    store.js        storage 래퍼 · 직렬 실행 · 기록
  shared/           defaults.js (기본 설정), sites.js (주소 규칙)
test/
  unit/             순수 모듈 단위 테스트 (node:test)
  e2e/              실제 Chromium 에 확장을 올린 종단 테스트 (Playwright)
tools/zip.mjs       배포용 zip 만들기 (의존성 없음)
docs/superpowers/   v3 설계서 · 구현 계획
```

## 감지 방식 (요약)

한 번의 답변에서 나오는 신호들을 **에피소드** 하나로 묶습니다.

- 신호원: `net`(webRequest 로 본 답변 요청), `hook`(page-hook 이 본 Gemini 페이지 안 요청), `dom`(중지 버튼 등 화면),
  `duet`(Duet 활동 스트림의 `session_activity`), 펄스(Gemini 재조회 `hNvQHb`, Dots 새 메시지)
- 켜진 신호원이 모두 꺼지고 사이트별 대기 시간(ChatGPT 2.5초, Claude 2초, Gemini 5초, Dots·Duet 4초)이 지나면 끝
- 멈춘 신호 정리: 화면 신호는 내용 변화 없이 10분(Claude Code·Work 30분), 요청은 20분, 먼저 시작해 90초 넘게 열린 요청은
  새 요청이 끝날 때 정리. Duet 은 끊기면 15초 안에 다시 연결돼야 하고, 6시간 소식이 없으면 알리지 않고 버림
- 대기는 `setTimeout` + `chrome.alarms` 예비, 상태는 `storage.session` 에 두어 서비스 워커가 다시 켜져도 이어서 처리
- 알림 id 는 매번 새로 만든다. 같은 id 를 다시 쓰면 앞 알림이 알림 센터에 남아 있거나 사용자가 닫은 뒤에는
  새 알림이 화면에 뜨지 않는 일이 있다(크롬 문서 설명과 다르게 동작한다는 보고: GoogleChrome/developer.chrome.com#4349)
- 사용자 중지(`net::ERR_ABORTED`, 본문 수신 중이면 `net::ERR_FAILED`)는 보통의 끝, HTTP 4xx·5xx 와 그 밖의 네트워크 오류는 "답변 오류"

## 서비스 장애 감시

| 서비스 | 출처 | 주기 | 대상 |
|---|---|---|---|
| ChatGPT | `status.openai.com/api/v2/summary.json` | 5분 | ChatGPT · Codex · Dots 관련 구성요소와 글 (API 만의 장애는 제외) |
| Claude | `status.claude.com/api/v2/summary.json` | 5분 | claude.ai · Claude Code · Duet 관련 구성요소와 글 (API·콘솔만의 장애는 제외) |
| Gemini | `www.google.com/appsstatus/dashboard/incidents.json` | 10분 | 진행 중인 Gemini 사건 |

- 장애·일부 장애는 데스크톱 알림 + 아이콘 ⚠ + 빨간 카드, 성능 저하·안내·점검은 노란 카드만
- 같은 사건은 한 번만(더 커지면 한 번 더), 처음 봤을 때 이미 "복구 확인 중"이면 카드만, 못 읽으면 이전 상태 유지(거짓 복구 없음)
- 요청은 쿠키 없이(`credentials: 'omit'`), 열 수 있는 주소는 세 상태 페이지 호스트로 제한

## 테스트

```sh
npm install                      # playwright
npx playwright install chromium  # 처음 한 번 (e2e 용 브라우저)
npm test                         # 단위 테스트
npm run test:e2e                 # 종단 테스트 (실제 Chromium, 헤드리스)
```

- Node 22 이상, `openssl`(테스트용 자체 서명 인증서 생성) 필요
- e2e 는 `--host-resolver-rules` 로 chatgpt.com · gemini.google.com · claude.ai · 상태 페이지들을 로컬 가짜 서버(127.0.0.1)로 보내고,
  실제 사이트 구조를 흉내 낸 페이지(`test/e2e/fixtures/pages.mjs`)와 상태 페이지 응답 형식의 JSON(`test/e2e/fixtures/*.json`)으로 확인합니다.
  **실제 로그인한 사이트에서 돌린 테스트가 아니므로**, 사이트가 화면·요청 구조를 바꾸면 테스트가 통과해도 감지가 빠질 수 있습니다.
- 테스트 때만 `storage.session` 의 `__timings` 로 대기 시간을 줄입니다.

`npm run zip` 은 `ai-done-notifier-<버전>.zip` 을 만듭니다(Node 만으로 동작, 파일 이름은 UTF-8 표시를 붙여 한국어 Windows 에서도 `설명서.txt` 가 깨지지 않음).

## 개인정보

- 대화·답변을 밖으로 보내지 않습니다. 밖으로 나가는 요청은 장애 감시를 켰을 때 공개 상태 페이지 세 곳을 읽는 것뿐입니다.
- 답변·메시지 앞부분은 알림 미리보기를 만들 때 탭 안에서 읽어 알림과 목록에만 씁니다(설정 "알림에 답변 앞부분 보여주기"를 끄면 표시하지 않음).
- 네트워크 감지는 주소·시간·결과 상태만 보고(요청·응답 본문은 읽지 않음), Duet 은 채널·스레드 id 와 작업 중 여부만, Codex 는 작업 id·이름·상태만 읽습니다.
- 알림 목록은 `storage.session`(브라우저를 닫으면 지워짐)에, 설정은 `storage.sync` 에, 장애 상태는 `storage.local` 에 둡니다.

## 변경 기록

### 3.0.0
- 감지 엔진을 에피소드 방식으로 다시 작성: 알림 id 재사용(두 번째 알림부터 화면에 안 뜨고 알림 센터로만 감), 짧은 답변 버림,
  화면 신호가 30분 동안 알림을 막던 문제, 끝 신호를 놓친 요청, 서비스 워커가 재워지며 사라지던 타이머,
  Claude Code 질문 키를 모를 때 두 번째 알림이 막히던 문제, Gemini 선택자(언어 의존)·뒤쪽 탭 문제를 고침
- 답변 오류 알림, 사용자 중지는 보통의 끝으로
- GPT Dots 새 메시지 · Claude Duet 작업 완료 감지
- 서비스 장애 알림 (ChatGPT · Claude · Gemini 상태 페이지), 툴바 ⚠ · 빨간 장애 카드 · 복구 알림
- Claude 채팅 알림 기본 켬 (2.x 에서 꺼 둔 설정도 한 번 켬. 폴더를 덮어쓰고 크롬을 다시 켜는 업데이트에서도 동작)
- 화면 감시를 가볍게 (변화가 있을 때만 확인 + 2초 보조 확인)

### 2.2.0
- ChatGPT Work 중간 진행 답변에는 울리지 않고 끝날 때만, 승인 대기는 "확인 필요", ChatGPT 새 화면 구조 대응
### 2.1.0
- 작업 중인 탭을 메모리 절약 모드에서 지킴, 꺼지면 "확인하지 못했어요"로 남김
### 2.0.0
- 알림 목록 팝업, 알림 개수 표시 옵션, Codex 웹 작업 감지, Claude Code 같은 세션 반복 알림 수정, 말풍선 기본 꺼짐
