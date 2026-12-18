/* 릴리즈 노트 원문 페이지 해석: DOMParser 로 만든 Document → 글 목록 (확장 페이지 창에서만 돈다)
 *   글: { id, date: 'YYYY-MM-DD', title, blocks: [{ t: 'p' | 'li' | 'h', text }], url, tags: [] }
 *   최신순, 최대 MAX_ENTRIES 개. 글자만 꺼낸다 (원문 HTML 은 화면에 넣지 않음).
 *   2026-12-18 에 받은 실제 페이지의 마크업 기준:
 *     ChatGPT  help.openai.com  .article-content 안 h1 날짜 · h2 제목 · p / h3 소제목 / ul·ol
 *     Claude   claude.com       article[data-post]: postDate · h2>a 제목 · summary 문단 · tags 링크
 *     Gemini   gemini.google    main 안 h2 날짜(2026.12.15) · h3 제목 · li(What/Why) · p
 */
import { parseDate, safeHref, MAX_ENTRIES } from './releases.js';

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// 요소의 글을 문단 단위로: <br>·<p>·<div> 경계는 줄바꿈, 안쪽 목록(ul·ol)은 따로 다루므로 뺀다
function pieces(el) {
  const c = el.cloneNode(true);
  for (const x of c.querySelectorAll('ul, ol')) x.remove();
  for (const br of c.querySelectorAll('br')) br.replaceWith('\n');
  for (const p of c.querySelectorAll('p, div')) p.append('\n');
  return c.textContent.split('\n').map(clean).filter(Boolean);
}

// 목록 항목의 첫 문단은 글머리표, 이어지는 문단은 보통 문단
function addBlocks(blocks, el) {
  pieces(el).forEach((text, i) => blocks.push({ t: el.tagName === 'LI' && i === 0 ? 'li' : 'p', text }));
}

// 날짜 제목과 글 제목이 차례로 나오는 페이지 (ChatGPT·Gemini)
function walk(root, base, { isDate, isTitle }) {
  const out = [];
  if (!root) return out;
  let date = '';
  let cur = null;
  for (const el of root.querySelectorAll('h1, h2, h3, h4, p, li')) {
    if (el.tagName !== 'LI' && el.closest('li')) continue; // 목록 항목 안의 문단은 그 항목이 다룬다
    const d = isDate(el) ? parseDate(el.textContent) : '';
    if (d) {
      date = d;
      cur = null; // 날짜 바로 아래 소개 문단은 어느 글에도 붙이지 않음
      continue;
    }
    if (isTitle(el)) {
      if (out.length >= MAX_ENTRIES) break;
      const title = clean(el.textContent);
      cur = title && date ? { id: '', date, title, blocks: [], url: base, tags: [] } : null;
      if (cur) out.push(cur);
      continue;
    }
    if (!cur) continue;
    if (/^H\d$/.test(el.tagName)) {
      const text = clean(el.textContent);
      if (text) cur.blocks.push({ t: 'h', text });
    } else addBlocks(cur.blocks, el);
  }
  return out;
}

function parseClaude(doc, base) {
  const out = [];
  for (const art of doc.querySelectorAll('article[data-post]')) {
    if (out.length >= MAX_ENTRIES) break;
    const head = art.querySelector('h2, h3');
    const title = clean(head?.textContent);
    const dateText = art.querySelector('[class*="postDate"]')?.textContent
      || art.closest('[data-day]')?.querySelector('[data-when]')?.textContent;
    const date = parseDate(dateText);
    if (!title || !date) continue;
    const link = head.querySelector('a[href]') || art.querySelector('a[href*="/changelog/"]');
    const blocks = [];
    const summary = art.querySelector('[class*="summary"]');
    if (summary) {
      for (const el of summary.querySelectorAll('p, li')) {
        if (el.tagName !== 'LI' && el.closest('li')) continue;
        addBlocks(blocks, el);
      }
      if (!blocks.length && clean(summary.textContent)) blocks.push({ t: 'p', text: clean(summary.textContent) });
    }
    const tags = [...art.querySelectorAll('[class*="tags"] a')].map((a) => clean(a.textContent)).filter(Boolean);
    out.push({ id: '', date, title, blocks, url: safeHref(link?.getAttribute('href'), base, 'claude.com') || base, tags });
  }
  return out;
}

const PARSERS = {
  openai: (doc, base) => walk(doc.querySelector('.article-content'), base, {
    isDate: (el) => el.tagName === 'H1', isTitle: (el) => el.tagName === 'H2',
  }),
  claude: parseClaude,
  google: (doc, base) => walk(doc.querySelector('main') || doc.body, base, {
    isDate: (el) => el.tagName === 'H2', isTitle: (el) => el.tagName === 'H3',
  }),
};

export function parseReleases(vendor, doc, baseUrl) {
  const list = PARSERS[vendor] ? PARSERS[vendor](doc, baseUrl) : [];
  // id: 날짜 + 제목 (Claude 는 글 주소). 같은 것이 있으면 번호를 붙인다
  const seen = new Map();
  for (const e of list) {
    const key = `${e.date}|${e.url !== baseUrl ? e.url : e.title}`;
    const n = seen.get(key) || 0;
    seen.set(key, n + 1);
    e.id = n ? `${key}#${n + 1}` : key;
  }
  return list;
}
