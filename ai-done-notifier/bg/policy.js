/* 알릴지·어떻게 알릴지 판단하는 작은 규칙들 (순수 함수) */
import { SITE_NAME } from '../shared/sites.js';

export const CC_REPEAT_MS = 10 * 60_000; // Claude Code: 같은 세션·같은 질문의 완료는 이 시간 안에 한 번만 소리 내어 알림

// 질문(사용자 메시지) 식별자를 믿을 수 있는가. 's:…' 는 "이 페이지에서 보낸 시각"으로 만든 임시 키라
// 다른 탭·다른 기기에서 보낸 질문이면 늘 같은 값(s:0)이 된다 → 이런 키로는 알림을 줄이지 않는다.
export const turnReliable = (turn) => typeof turn === 'string' && turn.length > 0 && !turn.startsWith('s:');

// 같은 질문에 이미 알렸고 사용자가 아직 그 탭을 안 봤으면, 뒤이은 답변 조각은 조용히 처리
export function shouldFollowupQuiet(st, turn, needsInput) {
  return turnReliable(turn) && !needsInput && st?.notifiedTurn === turn && (st.seenAt || 0) < (st.notifiedAt || 0);
}

// Claude Code 반복: 같은 세션에서 같은 (확실한) 질문으로 다시 멈춘 것, 또는 사이드바가 같은 세션을 또 알린 것
export function isCcRepeat(rec, now, turn, keyed, windowMs = CC_REPEAT_MS) {
  if (!rec || now - rec.at >= windowMs) return false;
  if (keyed) return true;
  return turnReliable(turn) && rec.turn === turn;
}

// 스트림 요청이 끝난 모습 → 오류 문구('' 이면 보통의 끝). onCompleted·onErrorOccurred 둘 다 이걸 쓴다.
// 사용자가 중지하면 응답 전엔 ERR_ABORTED, 본문이 흐르는 중엔 ERR_FAILED(페이지가 받는 파이프를 닫음)가 온다.
const CANCELLED = new Set(['net::ERR_ABORTED', 'net::ERR_FAILED']);
export function netError(d) {
  if (d.error) return CANCELLED.has(d.error) ? '' : String(d.error);
  return d.statusCode >= 400 ? `HTTP ${d.statusCode}` : '';
}

const WORK = new Set(['claudecode', 'codex', 'duet']);
const nameOf = (site) => SITE_NAME[site] || 'AI';

export function headingFor(site, f = {}) {
  if (site === 'test') return '✅ 알림 테스트';
  if (site === 'dots') return '💬 GPT Dots 새 메시지';
  if (site === 'codex') return f.failed ? '⚠️ Codex 작업 실패' : '✅ Codex 작업 완료';
  if (site === 'claudecode' && f.session) return '✅ Claude Code 세션 완료';
  if (f.error) return `⚠️ ${nameOf(site)} 답변 오류`;
  if (f.needsInput) return `✋ ${nameOf(site)} 확인 필요`;
  return `✅ ${nameOf(site)} ${WORK.has(site) ? '작업' : '답변'} 완료`;
}

export function bodyFor(site, f = {}) {
  if (site === 'dots') return '새 메시지가 왔어요. 눌러서 확인하세요.';
  if (site === 'duet') return 'Claude가 일을 마쳤어요. 눌러서 확인하세요.';
  if (site === 'codex') return f.failed ? '작업이 실패했어요. 눌러서 확인하세요.' : 'Codex 작업이 끝났어요. 눌러서 확인하세요.';
  if (site === 'claudecode') return '작업이 끝났거나 입력을 기다려요. 눌러서 확인하세요.';
  if (f.error) return '답변이 오류로 끝났을 수 있어요. 눌러서 확인하세요.';
  if (f.needsInput) return '승인이나 답을 기다리고 있어요. 눌러서 확인하세요.';
  return '답변이 준비됐어요. 눌러서 확인하세요.';
}

// 탭 제목에 번갈아 보여 줄 짧은 글
export function flashText(site, f = {}) {
  if (site === 'dots') return 'GPT Dots 새 메시지';
  if (site === 'claudecode' && f.session) return 'Claude Code 세션 완료';
  if (f.needsInput) return `${nameOf(site)} 확인 필요`;
  return `${nameOf(site)} ${WORK.has(site) ? '작업' : '답변'} 완료`;
}
