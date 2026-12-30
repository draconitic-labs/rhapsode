// @ts-check
/**
 * Everything a film needs, taken off the server it was drawn from: its plan with the pictures
 * and drawn diagrams inside it, and one stylesheet with the fonts it uses inside that.
 * src/render/page.js makes a web page of it.
 */

/** @param {string} url */
async function dataUrl(url) {
  if (url.startsWith('data:')) return url;
  const blob = await (await fetch(url)).blob();
  // The stage knows a drawing, whose curves it traces, by the end of its address.
  const end = blob.type.includes('svg') ? '#figure.svg' : '';
  const inside = await new Promise((yes, no) => {
    const reader = new FileReader();
    reader.onload = () => yes(reader.result);
    reader.onerror = () => no(reader.error);
    reader.readAsDataURL(blob);
  });
  return inside + end;
}

const plain = (/** @type {string} */ s) => s.replace(/["']/g, '').replace(/\bnormal\b/g, '400').replace(/\bbold\b/g, '700').trim().toLowerCase();

/** Whether the page has drawn anything in the face this rule brings. A face it cannot tell about counts. */
function used(/** @type {CSSFontFaceRule} */ rule) {
  const asked = ['font-family', 'font-style', 'font-weight'].map((k) => plain(rule.style.getPropertyValue(k) || '400')).join('|');
  const faces = [...document.fonts].filter((f) => [f.family, f.style, f.weight].map(plain).join('|') === asked);
  return !faces.length || faces.some((f) => f.status === 'loaded');
}

/** Every stylesheet of the page as it was written, in order, with only the fonts that are used. */
async function styles() {
  let out = '';
  for (const sheet of document.styleSheets) {
    // What the diagram library adds is in the drawn diagrams already.
    if (!sheet.href) continue;
    const { href } = sheet;
    const faces = [...sheet.cssRules].filter((rule) => rule instanceof CSSFontFaceRule);
    const text = await (await fetch(href)).text();
    let end = 0;
    for (const m of text.matchAll(/@font-face\s*\{[^}]*\}/g)) {
      out += text.slice(end, m.index);
      end = m.index + m[0].length;
      const rule = /** @type {CSSFontFaceRule | undefined} */ (faces.shift());
      const [, address, format] = /url\(["']?([^"')]+)["']?\)(\s*format\([^)]*\))?/.exec(m[0]) ?? [];
      if (!address || (rule && !used(rule))) continue;
      out += m[0].replace(/src:[^;}]*/, `src:url("${await dataUrl(new URL(address, href).href)}")${format ?? ''}`);
    }
    out += text.slice(end) + '\n';
  }
  return out;
}

/**
 * @param {import('../src/types').Plan} plan
 * @param {Map<string, string>} drawings  The diagrams as they were drawn, by the part they are.
 */
export async function pack(plan, drawings) {
  /** @type {import('../src/types').Plan} */
  const own = JSON.parse(JSON.stringify(plan));
  delete own.audio;
  for (const scene of own.scenes) {
    for (const item of 'items' in scene ? scene.items : []) {
      const drawn = item.parts.map((p) => drawings.get(p.u)).find(Boolean);
      if (drawn) item.html = drawn;
      const holder = document.createElement('template');
      holder.innerHTML = item.html;
      const pictures = [...holder.content.querySelectorAll('img[src]')];
      if (!pictures.length) continue;
      for (const img of pictures) img.setAttribute('src', await dataUrl(/** @type {string} */ (img.getAttribute('src'))));
      item.html = holder.innerHTML;
    }
  }
  return { plan: own, styles: await styles() };
}
