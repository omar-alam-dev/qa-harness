// Checks the portfolio hub the way the brief asks: 0px overflow at 390
// and 1440, 0 console errors, WCAG AA contrast measured in the rendered
// DOM, in both languages. Serves over http - a file:// page cannot read
// its own images onto a canvas, and localStorage is unavailable there.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, extname } from 'node:path';

const DIR = 'portfolio_stage';
const PORT = 8097;
const MIME = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg',
               '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml' };

const srv = createServer((q, r) => {
  const f = join(DIR, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0]));
  try {
    r.setHeader('content-type', MIME[extname(f)] || 'application/octet-stream');
    r.end(readFileSync(f));
  } catch { r.statusCode = 404; r.end('404'); }
});
await new Promise(res => srv.listen(PORT, res));

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' });

const CONTRAST = () => {
  // --- WCAG relative luminance and ratio -------------------------------
  const lum = ([r, g, b]) => {
    const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const parse = s => {
    const m = (s || '').match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(',').map(x => parseFloat(x.trim()));
    return { rgb: [p[0], p[1], p[2]], a: p.length > 3 ? p[3] : 1 };
  };
  // the painted background behind an element: walk up through anything
  // transparent, compositing partial alpha onto what is behind it
  const behind = el => {
    let acc = null;
    for (let n = el; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (!c || c.a === 0) continue;
      acc = acc === null ? c.rgb.slice() : acc;
      if (c.a >= 1) {
        return acc === null ? c.rgb : acc;
      }
      // partial alpha: keep walking, composite later
      const under = (() => {
        for (let m = n.parentElement; m; m = m.parentElement) {
          const d = parse(getComputedStyle(m).backgroundColor);
          if (d && d.a >= 1) return d.rgb;
        }
        return [255, 255, 255];
      })();
      return c.rgb.map((v, i) => Math.round(v * c.a + under[i] * (1 - c.a)));
    }
    return [255, 255, 255];
  };

  const out = [];
  const walk = document.querySelectorAll('body *');
  for (const el of walk) {
    // only elements that actually paint text of their own
    const hasOwnText = [...el.childNodes].some(
      n => n.nodeType === 3 && n.textContent.trim().length);
    if (!hasOwnText) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
    const fg = parse(cs.color);
    if (!fg) continue;
    const bg = behind(el);
    const px = parseFloat(cs.fontSize);
    const w = cs.fontWeight === 'bold' ? 700 : (parseInt(cs.fontWeight, 10) || 400);
    const large = px >= 24 || (px >= 18.66 && w >= 700);
    const need = large ? 3 : 4.5;
    const got = ratio(fg.rgb, bg);
    out.push({
      tag: el.tagName.toLowerCase(),
      text: (el.textContent || '').trim().slice(0, 42),
      px: Math.round(px * 10) / 10, large, need,
      got: Math.round(got * 100) / 100,
      pass: got >= need - 0.005,
    });
  }
  return out;
};

let problems = 0, measured = 0;

for (const lang of ['en', 'ar']) {
  for (const width of [390, 768, 1024, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errs = [];
    page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    page.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });

    // 'load' waits for the Google Fonts files too, and on a 28 kB/s link
    // that alone cost minutes per pass. The web fonts still arrive - the
    // wait below gives them time - but a slow CDN no longer stalls the run.
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    await page.waitForTimeout(600);
    if (lang === 'ar') {
      await page.click('#lang');
      await page.waitForTimeout(500);
    }
    // bring every lazy image in before measuring
    await page.evaluate(async () => {
      window.scrollTo(0, document.body.scrollHeight);
      await new Promise(r => setTimeout(r, 900));
      window.scrollTo(0, 0);
      await Promise.all([...document.images].map(i => i.decode().catch(() => {})));
    });
    await page.waitForTimeout(500);

    const root = await page.evaluate(() => ({
      lang: document.documentElement.getAttribute('lang'),
      dir: document.documentElement.getAttribute('dir'),
      overflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      broken: [...document.images].filter(i => !i.complete || i.naturalWidth === 0).length,
      imgs: document.images.length,
      // anything sticking out past the viewport on either side
      out: [...document.querySelectorAll('body *')].filter(el => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.left < -1 || r.right > window.innerWidth + 1);
      }).length,
    }));

    const cons = await page.evaluate(CONTRAST);
    const fails = cons.filter(c => !c.pass);
    measured += cons.length;

    const bad = [];
    if (root.overflow > 0) bad.push(`overflow ${root.overflow}px`);
    if (root.out > 0) bad.push(`${root.out} element(s) out of bounds`);
    if (root.broken > 0) bad.push(`${root.broken} broken image(s)`);
    if (errs.length) bad.push(`${errs.length} console error(s)`);
    if (fails.length) bad.push(`${fails.length} contrast failure(s)`);
    if (lang === 'ar' && root.dir !== 'rtl') bad.push(`dir is "${root.dir}", expected rtl`);
    if (lang === 'en' && root.dir !== 'ltr') bad.push(`dir is "${root.dir}", expected ltr`);

    problems += bad.length;
    console.log(`${lang} @ ${String(width).padStart(4)}  lang=${root.lang} dir=${root.dir}  `
      + `${root.imgs} images  ${cons.length} contrast checks  `
      + (bad.length ? 'FAIL: ' + bad.join(', ') : 'clean'));
    for (const f of fails.slice(0, 6)) {
      console.log(`      ${f.got} < ${f.need}  <${f.tag}> ${f.px}px  "${f.text}"`);
    }
    for (const e of errs.slice(0, 4)) console.log('      ' + e);
    await page.close();
  }
}

await browser.close();
srv.close();
console.log(`\n${measured} contrast measurements across 8 passes`);
console.log(problems ? `\n${problems} PROBLEM(S)` : '\nall passes clean');
process.exit(problems ? 1 : 0);
