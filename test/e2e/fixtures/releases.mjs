/* 가짜 릴리즈 노트 페이지. 2026-12-18 에 받은 실제 세 페이지의 마크업 뼈대(태그·클래스·중첩)를 흉내 내고,
 * 글은 시험용으로 지어낸 영어다 (남의 글을 공개 저장소에 옮겨 싣지 않으려고).
 */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const doc = (title, body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<script>window.__shouldNotRun = 1</script></head><body>${body}</body></html>`;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = MONTHS.map((m) => m.slice(0, 3));
// 2026-12-17 부터 하루씩 거꾸로
const dayOf = (i) => new Date(Date.UTC(2026, 11, 17 - i));
const longDate = (d) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
const shortDate = (d) => `${SHORT[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
const dotDate = (d) => `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}`;

/* ---------- ChatGPT: help.openai.com (Intercom) ---------- */
// days: [{ date: 'December 17, 2026', items: [{ title, paras: [...], sub, bullets: [...], steps: [...] }] }]
export function openaiPage(days) {
  const item = (it) => [
    `<h2><b>${esc(it.title)}</b></h2>`,
    ...(it.paras || []).map((p) => `<p>${p}</p>`), // p 는 이미 HTML (<br/>·<a> 포함)
    it.sub ? `<h3><b>${esc(it.sub)}</b></h3>` : '',
    it.bullets ? `<ul>${it.bullets.map((b) => `<li><p>${b}</p></li>`).join('')}</ul>` : '',
    it.steps ? `<ol>${it.steps.map((b) => `<li><p>${b}</p></li>`).join('')}</ol>` : '',
  ].join('');
  const body = days.map((d) => `<div class="intercom-interblocks-callout callout-transparent"><h1>${esc(d.date)}</h1>${d.items.map(item).join('')}</div>`).join('');
  return doc('ChatGPT release notes | OpenAI Help Center', `<main><article>
<h1 class="heading-2xl text-default mb-3 leading-tight font-extrabold">ChatGPT release notes</h1>
<p class="text-secondary mb-3">Review the latest updates and release notes for ChatGPT.</p>
<div class="prose article-content text-prose mb-12 max-w-none text-base font-normal">${body}</div></article>
<section><h2>Related articles</h2><p>Not a release note.</p></section></main>`);
}

/* ---------- Claude: claude.com/changelog (Next.js) ---------- */
const C = 'Changelog-module-scss-module__tw2lHa__';
// days: [{ date: 'Dec 17, 2026', posts: [{ slug, title, summary: [...], tags: [...], more }] }]
export function claudePage(days) {
  const post = (p, date) => `<article class="${C}post" data-post=""><div class="${C}postBody">`
    + `<span class="${C}postDate text-caption">${esc(date)}</span>`
    + `<h2 class="text-headline-6"><a href="/changelog/${esc(p.slug)}">${esc(p.title)}</a></h2>`
    + `<div class="text-rich-text ${C}summary">${p.summary.map((s) => `<p class="text-body-3">${s}</p>`).join('')}</div>`
    + `<div class="${C}tags">${p.tags.map((t, i) => `<a class="${C}tag${i === 0 ? ` ${C}tagType` : ''} text-caption" href="/changelog?x=${i}">${esc(t)}</a>`).join('')}`
    + (p.more ? `<button type="button" class="${C}tag text-caption" aria-label="Show ${p.more} more tags">+${p.more}</button>` : '')
    + `</div><div class="${C}media"><img src="https://assets.claude.com/x.png" alt="screenshot"></div></div></article>`;
  const body = days.map((d) => `<section class="${C}day" data-day=""><div class="${C}when text-caption" data-when=""><i></i><span>${esc(d.date)}</span></div>`
    + `<div class="${C}posts">${d.posts.map((p) => post(p, d.date)).join('')}</div></section>`).join('');
  return doc('Changelog | Claude', `<header><h2>Claude</h2></header><main><h1>Changelog</h1>
<div class="${C}feed ${C}homeFeed">${body}</div></main>`);
}

/* ---------- Gemini: gemini.google/release-notes/ ---------- */
// cards: [{ date: '2026.12.15', features: [{ title, what, rollout, why }] }] — legacy: true 면 2023년 모양(본문 안에 h3·ul)
export function geminiPage(cards) {
  const feature = (f) => `<div><h3 class="_featureTitle_1le3z_180 _size:body-large_ydzyg_85">${esc(f.title)}</h3>`
    + '<ul class="_featureBullets_1le3z_140">'
    + `<li><div class="_featureBulletBody_1le3z_109"><p><b>What:</b> ${f.what}</p>${f.rollout ? `<p>${f.rollout}</p>` : ''}</div></li>`
    + `<li><div class="_featureBulletBody_1le3z_109"><p><b>Why:</b> ${f.why}</p></div></li></ul></div>`;
  const legacy = (c) => `<div>${c.intro ? `<p>${c.intro}</p>` : ''}${c.features.map((f) => `<h3>${esc(f.title)}</h3><ul><li><b>What:</b> ${f.what}</li><li><b>Why:</b> ${f.why}</li></ul>`).join('')}</div>`;
  const card = (c) => '<div class="_releaseNoteCard_1le3z_90">'
    + `<h2 class="_releaseNoteCardTitle_1le3z_104 _v2_ydzyg_75">${esc(c.date)}</h2>`
    + `<div class="_releaseNoteCardBody_1le3z_108 _size:body_ydzyg_85">${c.legacy ? legacy(c) : ''}</div>`
    + (c.legacy ? '' : `<div class="_features_1le3z_174">${c.features.map(feature).join('')}</div>`)
    + '</div>';
  return doc('Release notes | Gemini', `<header><h2>Gemini</h2></header><main id="main">
<div class="_headline_1le3z_74"><h1 class="_size:headline-2_ydzyg_76">Release Notes</h1></div>
<div class="_releaseNotes_1le3z_79">${cards.map(card).join('')}</div></main><footer><h3>Footer</h3></footer>`);
}

export const challengePage = () => `<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>
<div>Verifying you are human. This may take a few seconds.</div><script>window._cf_chl_opt={cType: 'managed'}</script></body></html>`;

/* ---------- 기본 시험 데이터 ---------- */
const MARK = '&lt;img src=x onerror="window.__xss=1"&gt;'; // 글자로만 보여야 하는 마크업

// ChatGPT: 12일 × 2~3개 = 30개 (첫 글에 줄바꿈·링크·소제목·목록). fresh: 그 제목의 새 글을 12월 18일로 맨 위에
export function openaiSample({ markup = false, fresh = '' } = {}) {
  let n = 0;
  const days = fresh ? [{ date: longDate(dayOf(-1)), items: [{ title: fresh, paras: ['A brand new paragraph.'] }] }] : [];
  for (let i = 0; i < 12; i++) {
    const items = [];
    for (let k = 0; k < (i % 2 ? 2 : 3); k++) {
      n += 1;
      items.push(n === 1 ? {
        title: 'Watch app for your assistant',
        paras: [
          'You can now reply from your watch.<br/><br/>It works over Wi-Fi or cellular.',
          `Learn more in <a href="https://help.openai.com/articles/20001530" target="_blank"><u>the help article</u></a>.${markup ? ` ${MARK}` : ''}`,
        ],
        sub: 'Availability',
        bullets: ['<b>Plus and Pro.</b> Rolling out today.', 'Business users next week.'],
        steps: ['Open Settings.', 'Choose <b>Watch</b>.'],
      } : { title: `Feature ${n} for testing`, paras: [`Feature ${n} is now available on web and mobile.`] });
    }
    days.push({ date: longDate(dayOf(i * 2)), items });
  }
  return openaiPage(days);
}

// Claude: 11일 × 2개 = 22개
export function claudeSample({ markup = false } = {}) {
  let n = 0;
  const days = [];
  for (let i = 0; i < 11; i++) {
    const posts = [];
    for (let k = 0; k < 2; k++) {
      n += 1;
      posts.push(n === 1 ? {
        slug: 'sheets-generally-available', title: 'Sheets is now generally available',
        summary: [`Ask for a tracker and Claude builds a working sheet.${markup ? ` ${MARK}` : ''}`],
        tags: ['Generally available', 'Artifacts', 'Claude'], more: 3,
      } : {
        slug: `post-${n}`, title: `Changelog post ${n}`, summary: [`Post ${n} summary sentence.`], tags: [n % 3 ? 'Beta' : 'Deprecated', 'Claude Code'],
      });
    }
    days.push({ date: shortDate(dayOf(i)), posts });
  }
  return claudePage(days);
}

// Gemini: 새 모양 3장(2+2+1 기능) + 2023년 모양 1장(소개 + 2기능) = 7개
export function geminiSample({ markup = false } = {}) {
  const f = (n) => ({
    title: `Gemini feature ${n}`, what: `Feature ${n} helps you plan.`, rollout: n === 1 ? `Rolling out in English.${markup ? ` ${MARK}` : ''}` : '', why: `People asked for feature ${n}.`,
  });
  return geminiPage([
    { date: dotDate(dayOf(2)), features: [f(1), f(2)] },
    { date: dotDate(dayOf(3)), features: [f(3), f(4)] },
    { date: dotDate(dayOf(30)), features: [f(5)] },
    { date: '2023.04.10', legacy: true, intro: 'Welcome to the first update!', features: [{ title: 'Legacy update one', what: 'Old what.', why: 'Old why.' }, { title: 'Legacy update two', what: 'Old what 2.', why: 'Old why 2.' }] },
  ]);
}

export const SAMPLES = { openai: openaiSample, claude: claudeSample, google: geminiSample };
