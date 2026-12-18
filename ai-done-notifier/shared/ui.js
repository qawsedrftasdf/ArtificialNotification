/* 확장 페이지(팝업·릴리즈 노트)가 함께 쓰는 작은 화면 도우미 */

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function ago(t) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return new Date(t).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
}

export function faviconUrl(pageUrl) {
  const url = new URL(chrome.runtime.getURL('/_favicon/'));
  url.searchParams.set('pageUrl', pageUrl);
  url.searchParams.set('size', '32');
  return url.toString();
}

// icons 폴더에 직접 넣은 그림(chatgpt.png 등)이 있으면 그걸, 없으면 사이트 파비콘을 쓴다.
export function setServiceIcon(img, brand, pageUrl, onFail = null) {
  const list = brand ? ['png', 'webp', 'jpg', 'jpeg'].map((ext) => chrome.runtime.getURL(`icons/${brand}.${ext}`)) : [];
  if (pageUrl) list.push(faviconUrl(pageUrl));
  let i = 0;
  img.onerror = () => {
    i += 1;
    if (i < list.length) img.src = list[i];
    else onFail?.();
  };
  img.src = list[0];
}
