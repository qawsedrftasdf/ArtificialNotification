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

/* ---------- GPT Dots: 마지막 메시지가 "중간 안내"인가 ----------
 * 닷은 일하는 동안 "~해 볼게요", "~하는 중이에요", "I'll check …" 같은 짧은 진행 안내를 먼저 보내고 결과는 나중에 보낸다.
 * 응답이 멈춘 뒤 마지막 메시지가 이런 안내면 결과가 아직 오지 않은 것 → 알리지 않는다 (결과가 오면 그때 알림).
 * 잘못 "중간"으로 보면 알림을 아예 놓치므로 좁게 본다:
 *  - "일을 하겠다"는 약속(확인·조사·비교·정리·찾아보기·알려 드리기 …)과 "~하는 중", "잠시만요"만 중간 안내
 *  - "그렇게 할게요", "도와드릴게요", "Let me know …", "I'll keep that in mind" 같은 답·인사는 최종
 *  - 끝낸 일을 먼저 말한 메시지("예약했어요. 내일 알려 드릴게요", "A는 완료, B는 진행 중")는 최종
 *  - 결과가 담겼을 수 있는 긴 메시지(한국어 120자, 영어 160자 넘음)는 최종
 * info: { preview(앞부분), dotTail(끝 160자), dotLen(전체 길이) } — dotLen 이 없으면(정보 없음) 막지 않는다. */
const DOT_THINKING = /^(?:생각(?:하는|하고|을)?\s*(?:중|있어요|있습니다|있어)|잠시만요|잠깐만요|입력\s*중|작성\s*중|thinking|working(?:\s+on\s+it)?|typing|one\s+(?:moment|sec(?:ond)?)|just\s+a\s+(?:moment|sec(?:ond)?))$/i;
const KO_WORK = '확인|검토|조사|분석|비교|정리|요약|검색|탐색|계산|준비|작성|수정|처리|조회|파악|점검|추천|예약|업데이트|공유';
const DOT_PROMISE_KO = new RegExp(`(?:${[
  '볼게요|볼께요|보겠습니다|보겠어요', // 해 볼게요·찾아볼게요·살펴볼게요·알아보겠습니다
  '(?:알려|전해|보내|찾아|살펴|알아봐|고쳐|만들어|[가-힣]{1,4}해)\\s*(?:드릴게요|드릴께요|드리겠습니다|줄게요|줄께요)', // 알려드릴게요·정리해 드릴게요 (도와드릴게요는 아님)
  `(?:${KO_WORK})(?:을|를)?\\s*(?:할게요|할께요|하겠습니다|하겠어요)`, // 확인할게요·정리하겠습니다 (그렇게 할게요는 아님)
  '(?:찾아|가져|알아|다녀|하고|보고)\\s*올게요', // 금방 찾아올게요
  '(?:찾을|읽을|모을|고칠|만들)(?:게요|께요)',
].join('|')})$`);
const DOT_PROGRESS_KO = /(?:(?:하|보|찾|읽|쓰|모으|만들|고치|기다리|정리하|알아보|살펴보|비교하|준비하|처리하|확인하|검토하|분석하|조사하|계산하|작성하)는\s*중|(?:진행|작업|확인|검토|분석|조사|준비|처리|수정|정리|고민|검색|탐색|계산|실행|테스트|생각|작성)\s*중)(?:이에요|입니다|이야|예요|이랍니다)?$/;
const DOT_WAIT_KO = /(?:잠시만|조금만)\s*기다려(?:\s*주세요|\s*줘|\s*주십시오)?$/;
// 끝낸 일을 말하는 말 (약속 앞에 있으면 최종): 과거형 문장 끝(받았어요·알았어요·들었어요 같은 "잘 받았다"는 답은 빼고), 완료·끝났·마쳤
const KO_DONE = /(?:(?<!받|알|들)(?:었|았|였|했|됐|냈|쳤|줬|뒀|놨|겼|렸|웠|왔|봤|졌|났|샀|썼)(?:어요|습니다|어|네요|답니다|거든요)[.!?…~]*\s|완료(?!\s*(?:되|하|후|시|면|까지|예정|될|할))|끝났|마쳤|끝냈)/;
const EN_WORK = '(?:check|look|dig|pull|investigate|research|compare|gather|review|search|find|draft|prepare|put\\s+together|work\\s+on|get\\s+back|follow\\s+up|report\\s+back|circle\\s+back|send|update|summari[sz]e|analy[sz]e|go\\s+through|take\\s+a\\s+look|figure\\s+out|see\\s+(?:what|if|whether)|book|fix|test|reach\\s+out|confirm|verify|ping|keep\\s+you\\s+posted)';
const DOT_PROMISE_EN = new RegExp(`^(?:(?:ok(?:ay)?|sure|got\\s+it|alright|great)[,!.]?\\s+)?(?:i'?ll|i\\s+will|i\\s+am\\s+going\\s+to|i'?m\\s+going\\s+to|let\\s+me|i'?m\\s+about\\s+to)\\s+(?:\\w+\\s+){0,2}?${EN_WORK}\\b`, 'i');
const DOT_BUSY_EN = /^(?:i'?m\s+(?:now\s+|still\s+)?(?:looking|checking|working|digging|pulling|investigating|researching|gathering|reviewing|comparing|searching|on\s+it)|working\s+on\s+it|on\s+it|give\s+me\s+a\s+(?:moment|sec(?:ond)?|minute|bit)|one\s+moment|hang\s+on|hold\s+on)\b/i;
const EN_DONE = /^(?:done|finished|all\s+set|completed|fixed|booked|sent|here(?:'s|\s+is|\s+are)\b|i(?:'ve|\s+have)\s+\w+|i\s+(?:\w+ed|found|made|sent|wrote|built|ran|put|took|did)\b|(?:it|that|this|everything)(?:'s|\s+is|\s+was)\s+(?:done|ready|booked|fixed|sent|set|updated))/i;
const TRAILING = /[\s.!?~…·,'"”’)\]\p{Extended_Pictographic}️‍]+$/u;

// 한국어 진행 안내로 끝나면 그 안내 앞부분을, 아니면 null
function koInterimHead(bare) {
  for (const re of [DOT_PROMISE_KO, DOT_PROGRESS_KO, DOT_WAIT_KO]) {
    const m = re.exec(bare);
    if (m) return bare.slice(0, m.index);
  }
  return null;
}

export function isDotsInterim(info = {}) {
  if (typeof info.dotLen !== 'number') return false;
  const len = info.dotLen;
  if (len === 0) return true;
  const text = String(info.dotTail || info.preview || '').replace(/\s+/g, ' ').trim();
  const bare = text.replace(TRAILING, '');
  if (!bare) return true;
  if (len <= 40 && DOT_THINKING.test(bare)) return true;
  if (len <= 120) {
    const head = koInterimHead(bare);
    // 끝말은 약속이어도, 그 앞에 끝낸 일을 말했으면 최종 ("예약 완료했어요 내일 알려 드릴게요"처럼 마침표가 없어도)
    if (head != null) return !KO_DONE.test(`${head} `);
  }
  if (len <= 160) {
    const sentences = text.split(/(?<=[.!?…])\s+/);
    const last = (sentences.pop() || '').trim();
    if (DOT_PROMISE_EN.test(last) || DOT_BUSY_EN.test(last)) return !sentences.some((x) => EN_DONE.test(x.trim()));
  }
  return false;
}
