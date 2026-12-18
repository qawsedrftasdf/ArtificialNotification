/* 설정 기본값 (백그라운드·팝업·말풍선 공용) */
export const DEFAULTS = Object.freeze({
  site_chatgpt: true,    // ChatGPT
  site_codex: true,      // Codex 웹 (chatgpt.com/codex) 클라우드 작업
  site_dots: true,       // GPT Dots (chatgpt.com/dots)
  site_gemini: true,     // Gemini
  site_claude: true,     // Claude 채팅 (3.0.0 부터 기본 켬)
  site_claudecode: true, // Claude Code 웹 (claude.ai/code)
  site_duet: true,       // Claude Duet (claude.ai/duet)
  desktop: true,         // 데스크톱(OS) 알림
  sound: true,           // 알림음
  volume: 70,            // 알림음 크기 0~100
  soundPreset: 'bell',   // bell | marimba | pop | chime | 'file:<sounds 폴더의 파일 이름>'
  titleFlash: true,      // 탭 제목에 ✅ 표시
  toolbarIcon: true,     // 툴바 아이콘을 서비스 아이콘 + ✓(완료) / ⚠(장애)로 바꿈
  badgeCount: false,     // ✓ 대신 확인 안 한 알림 개수
  rotateMs: 1200,        // 여러 아이콘을 번갈아 보여 주는 간격 (ms)
  bubble: false,         // 툴바 아이콘 아래 말풍선 (뜨면 키보드 입력을 가져가서 기본 꺼짐)
  bubbleSeconds: 5,      // 말풍선 표시 시간(초), 0 = 닫을 때까지
  preview: true,         // 알림에 답변 앞부분 표시
  onlyWhenAway: true,    // 그 탭을 보고 있으면 알리지 않음
  keepAlive: true,       // 작업 중인 탭·Dots·Duet 탭은 메모리 절약 모드가 끄지 못하게
  statusWatch: true,     // 서비스 장애 감시 (상태 페이지)
  statusNotify: true,    // 장애가 생기면 데스크톱 알림
  statusRecovery: true,  // 알렸던 장애가 풀리면 "복구됨" 알림
  status_openai: true,   // ChatGPT · Codex · Dots
  status_claude: true,   // Claude · Claude Code · Duet
  status_google: true,   // Gemini
  statusEverySec: 60,    // 장애 확인 간격(초): 30·60·120·180·300·600 (Gemini 는 최소 60)
  debug: false,          // 서비스 워커 콘솔에 감지 로그
});
