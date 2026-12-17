// Browser QA for the Santa Preri renovation.
//
// Ten layout passes (five widths x two languages), the enquiry form driven
// for real in both languages and all four departments, the countdown driven
// through its three states on a test clock, and a live DOM contrast sweep
// over every element that holds its own text.
//
// The folder is served over http on 127.0.0.1 rather than opened as a
// file:// URL, because a file:// page loses query strings and reports a
// layout the real thing does not.
//
//   node santa_preri_v2/tools/qa.mjs            check
//   node santa_preri_v2/tools/qa.mjs --shots    check, then write screenshots
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..');
const SHOTS = join(ROOT, 'shots');
const WIDTHS = [375, 390, 768, 1024, 1440];
const SHOT = process.argv.includes('--shots');
const TYPES = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg',
                '.png': 'image/png', '.txt': 'text/plain; charset=utf-8',
                '.css': 'text/css', '.js': 'text/javascript' };

const server = createServer(async (req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const path = join(ROOT, p === '/' ? 'index.html' : p.slice(1));
  try {
    const body = await readFile(path);
    // The extension has to come off the RESOLVED path: extname('/') is '',
    // which serves index.html as a download and breaks page.goto.
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('no'); }
});
// --live <url> points the same ten passes at the deployed site instead of
// the local folder, so the thing that was verified is the thing visitors
// get. Without it the local server above is used.
const liveArg = process.argv.indexOf('--live');
const LIVE = liveArg > -1 ? process.argv[liveArg + 1] : null;
if (LIVE && !/^https?:\/\//.test(LIVE || '')) {
  console.error('--live needs a full URL, e.g. --live https://example.com/');
  process.exit(2);
}
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = LIVE
  ? (LIVE.endsWith('/') ? LIVE : LIVE + '/')
  : `http://127.0.0.1:${server.address().port}/`;
console.log(`testing ${BASE}${LIVE ? '  (LIVE)' : '  (local folder)'}`);

// Playwright's own browser download never completed in this sandbox, so
// drive the Chrome already on the machine.
const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find(p => existsSync(p));
const browser = await chromium.launch(CHROME ? { executablePath: CHROME } : {});

const bad = [], rows = [], consoleErrors = [], contrastBad = [];
let contrastChecked = 0;
// The saved sweep is lifted verbatim out of the Bosta/MOMAZ harness, so it
// still carries its own `const MEASURE = ` ... `;` wrapper. evaluate() needs
// the expression inside, not the declaration around it, and the wrapper's
// backslash escapes have to come back to life.
const MEASURE = readFileSync(join(here, '_measure.txt'), 'utf8')
  .replace(/^[\s\S]*?=\s*`/, '')
  .replace(/`;\s*$/, '')
  .replace(/\\\\/g, '\\');

async function settle(page) {
  // Lazy images only decode near the viewport, and fullPage screenshots do
  // not trigger them. Scroll instantly: scroll-behavior:smooth animates
  // window.scrollTo and a measurement taken after it lands mid-flight.
  await page.evaluate(async () => {
    const step = Math.round(innerHeight * 0.8);
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise(r => setTimeout(r, 60));
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  await page.waitForFunction(
    () => [...document.images].every(i => i.complete && i.naturalWidth > 0),
    null, { timeout: 20000 });
  await page.waitForTimeout(140);
}

// Every measurement is kept, not only the failures: a report that prints
// nothing but "all pass" cannot be checked by anyone reading it.
const allContrast = [];
async function sweep(page, lang, width, state) {
  const res = await page.evaluate(MEASURE);
  contrastChecked += res.length;
  for (const r of res) {
    allContrast.push({ lang, width, state, ...r });
    if (r.ratio < r.need) contrastBad.push({ lang, width, state, ...r });
  }
}

for (const lang of ['en', 'ar']) {
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({
      viewport: { width, height: 900 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on('pageerror', e => consoleErrors.push(`${lang}@${width} ${e}`));
    page.on('console', m => {
      if (m.type() === 'error') consoleErrors.push(`${lang}@${width} ${m.text()}`);
    });
    await page.goto(BASE, { waitUntil: 'load' });
    if (lang === 'ar') { await page.click('#lang'); await page.waitForTimeout(320); }
    await settle(page);

    const row = { lang, width };

    // ---- the document root -----------------------------------------
    row.root = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      dir: document.documentElement.getAttribute('dir'),
    }));
    if (row.root.lang !== lang) bad.push(`${lang}@${width}: root lang is "${row.root.lang}"`);
    const wantDir = lang === 'ar' ? 'rtl' : 'ltr';
    if (row.root.dir !== wantDir) bad.push(`${lang}@${width}: root dir is "${row.root.dir}", want ${wantDir}`);

    // ---- layout ------------------------------------------------------
    const layout = await page.evaluate(() => {
      const doc = document.documentElement;
      const over = Math.max(0, doc.scrollWidth - doc.clientWidth);
      const outside = [];
      document.querySelectorAll('body *').forEach(el => {
        const b = el.getBoundingClientRect();
        if (b.width < 1 || b.height < 1) return;
        if (getComputedStyle(el).position === 'fixed') return;
        if (b.left < -2 || b.right > doc.clientWidth + 2)
          outside.push((el.tagName + '.' + (el.className || '')).slice(0, 48));
      });
      // Never wider than its own pixels, never a changed shape.
      const imgs = [];
      document.querySelectorAll('img').forEach(i => {
        const b = i.getBoundingClientRect();
        if (b.width < 1) return;
        const fileR = i.naturalWidth / i.naturalHeight;
        const boxR = b.width / b.height;
        if (b.width > i.naturalWidth + 1)
          imgs.push(`UPSCALED ${i.src.split('/').pop()} ${Math.round(b.width)}>${i.naturalWidth}`);
        if (Math.abs(fileR - boxR) > 0.01)
          imgs.push(`DISTORTED ${i.src.split('/').pop()} ${boxR.toFixed(3)} vs ${fileR.toFixed(3)}`);
        if (getComputedStyle(i).objectFit === 'cover')
          imgs.push(`COVER ${i.src.split('/').pop()}`);
      });
      // Every photograph used once only.
      const used = {};
      document.querySelectorAll('img').forEach(i => {
        const f = i.src.split('/').pop();
        used[f] = (used[f] || 0) + 1;
      });
      const dupes = Object.keys(used).filter(k => used[k] > 1);
      // Links.
      const dead = [], missing = [];
      document.querySelectorAll('a[href]').forEach(a => {
        const h = a.getAttribute('href');
        if (h === '#' || h === '') dead.push(a.textContent.trim().slice(0, 24));
        if (h.startsWith('#') && h.length > 1 && !document.querySelector(h))
          missing.push(h);
      });
      const links = [...new Set([...document.querySelectorAll('a[href^="http"],a[href^="tel:"]')]
        .map(a => a.getAttribute('href')))];
      const langBtn = document.getElementById('lang');
      return { over, outside, imgs, dupes, dead, missing, links,
               langW: Math.round(langBtn.getBoundingClientRect().width),
               langText: langBtn.textContent.trim() };
    });
    Object.assign(row, layout);
    if (layout.over > 0) bad.push(`${lang}@${width}: horizontal overflow ${layout.over}px`);
    if (layout.outside.length) bad.push(`${lang}@${width}: out of bounds ${layout.outside.join(', ')}`);
    if (layout.imgs.length) bad.push(`${lang}@${width}: ${layout.imgs.join(' | ')}`);
    if (layout.dupes.length) bad.push(`${lang}@${width}: photograph reused ${layout.dupes.join(', ')}`);
    if (layout.dead.length) bad.push(`${lang}@${width}: dead href="#" on ${layout.dead.join(', ')}`);
    if (layout.missing.length) bad.push(`${lang}@${width}: anchor to nothing ${layout.missing.join(', ')}`);
    if (layout.langW < 40) bad.push(`${lang}@${width}: #lang collapsed to ${layout.langW}px`);

    // ---- every button must have a visible SHAPE ----------------------
    // A contrast sweep measures text against its ground and passes a
    // button whose fill and border both equal the surface behind it. The
    // label is readable; the button is not there. Measured separately.
    const SHAPES = (() => {
      const rgb = s => (s.match(/[\d.]+/g) || []).slice(0, 4).map(Number);
      const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92
                                   : Math.pow((c + 0.055) / 1.055, 2.4); };
      const lum = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
      const ratio = (a, b) => {
        const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
        return (x + 0.05) / (y + 0.05);
      };
      const ground = el => {
        let n = el.parentElement;
        while (n) {
          const c = rgb(getComputedStyle(n).backgroundColor);
          if (c.length === 3 || (c.length === 4 && c[3] > 0)) return c.slice(0, 3);
          n = n.parentElement;
        }
        return [255, 255, 255];
      };
      const out = [];
      let seen = 0;
      document.querySelectorAll('.btn, button, .dock a').forEach(el => {
        const b = el.getBoundingClientRect();
        if (b.width < 1 || b.height < 1) return;
        seen++;
        const cs = getComputedStyle(el);
        const bg = ground(el);
        const fill = rgb(cs.backgroundColor);
        const filled = fill.length === 4 ? fill[3] > 0.05 : fill.length === 3;
        const bw = parseFloat(cs.borderTopWidth) || 0;
        const bc = rgb(cs.borderTopColor);
        // The shape is visible if its fill, or its border, stands off the
        // surface behind it by the 3:1 a non-text control has to clear.
        const fillR = filled ? ratio(fill.slice(0, 3), bg) : 1;
        const bordR = bw > 0 ? ratio(bc.slice(0, 3), bg) : 1;
        const best = Math.max(fillR, bordR);
        if (best < 3) out.push({
          sel: el.id ? '#' + el.id : el.tagName + '.' + (el.className || ''),
          text: el.textContent.trim().slice(0, 26),
          fill: filled ? 'rgb(' + fill.slice(0, 3).join(',') + ')' : 'none',
          border: bw > 0 ? 'rgb(' + bc.slice(0, 3).join(',') + ')' : 'none',
          on: 'rgb(' + bg.join(',') + ')',
          best: Math.round(best * 100) / 100,
        });
      });
      return { seen, out };
    }).toString();
    let shapesSeen = 0;
    const checkShapes = async state => {
      const { seen, out } = await page.evaluate(`(${SHAPES})()`);
      shapesSeen += seen;
      for (const s of out)
        bad.push(`${lang}@${width} [${state}]: button has no visible shape ` +
                 `(${s.best}:1) ${s.sel} "${s.text}" fill ${s.fill} ` +
                 `border ${s.border} on ${s.on}`);
      return out.length;
    };
    row.shapeFaults = await checkShapes('rest');

    // ---- no placeholders anywhere in the visible text -----------------
    const placeholders = await page.evaluate(() => {
      const txt = document.body.innerText;
      return ['sleeps —', 'seats —', '$—', 'items to be added', 'undefined',
              'null', '(date)', '(name)', 'NaN', 'Invalid Date', 'lorem']
        .filter(p => txt.includes(p));
    });
    row.placeholders = placeholders.length;
    if (placeholders.length) bad.push(`${lang}@${width}: placeholder ${placeholders.join(', ')}`);

    // ---- Arabic must not leak Latin UI strings -----------------------
    if (lang === 'ar') {
      const leftovers = await page.evaluate(() => {
        // Proper nouns and units that stay Latin in an Arabic sentence.
        const ok = /^(Santa|Preri|Byblos|WhatsApp|PDF|MB|Omar|Alam)$/i;
        const out = [];
        document.querySelectorAll('body *').forEach(el => {
          // The notice band is bilingual on purpose. #lang correctly reads
          // "English" in Arabic mode — that is its whole job. script and
          // style hold source code, not visible words.
          if (el.closest('.oc, .ocnote, #lang, script, style')) return;
          [...el.childNodes].forEach(n => {
            if (n.nodeType !== 3) return;
            const s = n.textContent;
            if (!/[A-Za-z]/.test(s)) return;
            // Test each Latin RUN on its own: a whole-string match would
            // fail any Arabic sentence that legitimately contains "PDF".
            for (const run of s.match(/[A-Za-z][A-Za-z'’]*/g) || [])
              if (!ok.test(run)) out.push(run);
          });
        });
        return [...new Set(out)];
      });
      row.arLeftovers = leftovers.length;
      if (leftovers.length) bad.push(`ar@${width}: English left in ${leftovers.join(' | ')}`);
    }

    // ---- the phone bar must never cover the footer notice ------------
    if (width <= 820) {
      const clear = await page.evaluate(async () => {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
        await new Promise(r => setTimeout(r, 200));
        const note = document.querySelector('.ocnote').getBoundingClientRect();
        const dock = document.querySelector('.dock').getBoundingClientRect();
        return { noteBottom: Math.round(note.bottom), dockTop: Math.round(dock.top) };
      });
      row.dock = clear.noteBottom <= clear.dockTop ? 'ok'
               : `OVERLAP ${clear.noteBottom} > ${clear.dockTop}`;
      if (row.dock !== 'ok') bad.push(`${lang}@${width}: dock covers the notice`);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    }

    await sweep(page, lang, width, 'rest');

    // =================================================================
    // The enquiry form, driven for real. Only at one desktop and one
    // phone width per language, because it is behaviour, not layout.
    // =================================================================
    if (width === 1440 || width === 390) {
      const f = {};
      // -- stays ------------------------------------------------------
      await page.click('input[value="stay"]');
      await page.waitForTimeout(120);
      f.stayShowsArrive = await page.isVisible('#f-in');
      f.stayHidesEvDate = !(await page.isVisible('#f-evdate'));
      f.stayRouting = (await page.textContent('#routing')).replace(/\s+/g, ' ').trim();

      // required fields block the message
      await page.click('#build');
      await page.waitForTimeout(150);
      f.blockedWhenEmpty = await page.isHidden('#out');
      f.nameFlagged = await page.getAttribute('#f-name', 'aria-invalid') === 'true';
      await sweep(page, lang, width, 'form: validation error');

      // a date the wrong way round is refused
      await page.fill('#f-name', lang === 'ar' ? 'عمر' : 'Omar');
      await page.fill('#f-phone', '03 123 456');
      await page.fill('#f-guests', '2');
      await page.fill('#f-in', '2027-07-10');
      await page.fill('#f-out', '2027-07-04');
      await page.click('#build');
      await page.waitForTimeout(150);
      f.rejectsBackwardsDates = await page.isHidden('#out');

      // a date in the past is refused
      await page.fill('#f-in', '2020-01-01');
      await page.fill('#f-out', '2020-01-05');
      await page.click('#build');
      await page.waitForTimeout(150);
      f.rejectsPastDate = await page.isHidden('#out');

      // a good one goes through, with the optional box left empty
      await page.fill('#f-in', '2027-07-04');
      await page.fill('#f-out', '2027-07-10');
      await page.selectOption('#f-room', 'chalet');
      await page.click('#build');
      await page.waitForTimeout(220);
      f.stayBuilt = await page.isVisible('#out');
      f.stayUrl = await page.getAttribute('#go', 'href');
      f.stayMsg = await page.textContent('#msg');
      f.stayToStays = f.stayUrl.includes('9613311655');
      // an empty optional field must leave no trace at all
      f.noEmptyLabel = !/:\s*$/m.test(f.stayMsg) && !/undefined|null|—/.test(f.stayMsg);
      await sweep(page, lang, width, 'form: stay message shown');
      // The revealed panel brings its own button, which did not exist at rest.
      await checkShapes('form: message shown');

      // -- the phone number must not reverse in Arabic -----------------
      // textContent reads "70 123 456" whether or not it RENDERS that way,
      // so the only honest check is where the glyphs actually land. Each
      // digit group is measured with a Range; in an un-isolated RTL
      // paragraph the runs order right to left and "70" ends up rightmost.
      await page.fill('#f-phone', '70 123 456');
      await page.click('#build');
      await page.waitForTimeout(220);
      const bidi = await page.evaluate(() => {
        const box = document.getElementById('msg');
        const bdi = box.querySelector('bdi');
        if (!bdi) return { error: 'no <bdi> in the preview' };
        const node = bdi.firstChild;
        const text = node.textContent;
        const groups = [];
        let i = 0;
        for (const m of text.matchAll(/\d+/g)) {
          const r = document.createRange();
          r.setStart(node, m.index);
          r.setEnd(node, m.index + m[0].length);
          const b = r.getBoundingClientRect();
          groups.push({ digits: m[0], left: Math.round(b.left), order: i++ });
        }
        return {
          text,
          dir: bdi.getAttribute('dir'),
          unicodeBidi: getComputedStyle(bdi).unicodeBidi,
          groups,
          // left-to-right on screen means each group starts further right
          leftToRight: groups.every((g, n) => n === 0 || g.left > groups[n - 1].left),
        };
      });
      f.bidi = bidi;
      const url = await page.getAttribute('#go', 'href');
      const decoded = decodeURIComponent(url.split('?text=')[1] || '');
      // No directional control characters may reach the actual message.
      const CTRL = /[‎‏؜‪-‮⁦-⁩]/;
      f.msgHasCtrl = CTRL.test(decoded);
      f.urlHasPhone = decoded.includes('70 123 456');
      f.phoneTextExact = bidi.text === '70 123 456';

      if (bidi.error) bad.push(`${lang}@${width}: ${bidi.error}`);
      if (!f.phoneTextExact)
        bad.push(`${lang}@${width}: preview phone text is "${bidi.text}", want "70 123 456"`);
      if (!bidi.leftToRight)
        bad.push(`${lang}@${width}: phone groups render right-to-left: ` +
                 bidi.groups.map(g => `${g.digits}@${g.left}`).join(' '));
      if (f.msgHasCtrl)
        bad.push(`${lang}@${width}: a directional control character reached the WhatsApp message`);
      if (!f.urlHasPhone)
        bad.push(`${lang}@${width}: the phone number is not intact in the wa.me URL`);

      await page.fill('#f-phone', '03 123 456');
      await page.click('#build');
      await page.waitForTimeout(180);

      // -- weddings ---------------------------------------------------
      await page.click('input[value="wedding"]');
      await page.waitForTimeout(140);
      f.wedShowsEvDate = await page.isVisible('#f-evdate');
      f.wedHidesArrive = !(await page.isVisible('#f-in'));
      f.wedRouting = (await page.textContent('#routing')).replace(/\s+/g, ' ').trim();
      await page.fill('#f-evdate', '2027-09-18');
      await page.selectOption('#f-evtype', 'wedding');
      await page.click('#build');
      await page.waitForTimeout(220);
      f.wedUrl = await page.getAttribute('#go', 'href');
      f.wedMsg = await page.textContent('#msg');
      f.wedToWeddings = f.wedUrl.includes('96181162024');
      f.wedNotToStays = !f.wedUrl.includes('9613311655');
      await sweep(page, lang, width, 'form: wedding message shown');

      // -- new year's eve ---------------------------------------------
      await page.click('input[value="nye"]');
      await page.waitForTimeout(140);
      f.nyeRouting = (await page.textContent('#routing')).replace(/\s+/g, ' ').trim();
      await page.fill('#f-nyeguests', '6');
      await page.click('#build');
      await page.waitForTimeout(220);
      f.nyeUrl = await page.getAttribute('#go', 'href');
      f.nyeToNye = f.nyeUrl.includes('96181518418');

      // -- a day at the club: borrowed line, and it says so ------------
      await page.click('input[value="day"]');
      await page.waitForTimeout(140);
      f.dayRouting = (await page.textContent('#routing')).replace(/\s+/g, ' ').trim();
      f.daySaysBorrowed = /not published|ما نشرت/.test(f.dayRouting);

      await page.click('input[value="stay"]');
      await page.waitForTimeout(120);
      row.form = f;

      for (const [k, v] of Object.entries({
        stayShowsArrive: f.stayShowsArrive, stayHidesEvDate: f.stayHidesEvDate,
        blockedWhenEmpty: f.blockedWhenEmpty, nameFlagged: f.nameFlagged,
        rejectsBackwardsDates: f.rejectsBackwardsDates,
        rejectsPastDate: f.rejectsPastDate, stayBuilt: f.stayBuilt,
        stayToStays: f.stayToStays, noEmptyLabel: f.noEmptyLabel,
        wedShowsEvDate: f.wedShowsEvDate, wedHidesArrive: f.wedHidesArrive,
        wedToWeddings: f.wedToWeddings, wedNotToStays: f.wedNotToStays,
        nyeToNye: f.nyeToNye, daySaysBorrowed: f.daySaysBorrowed,
      })) if (!v) bad.push(`${lang}@${width}: form check "${k}" failed`);
    }

    // =================================================================
    // The countdown, on a test clock. The machine's own date is never
    // touched; the page reads window.__NOW__ when it is set.
    // =================================================================
    if (width === 1440) {
      const states = {};
      for (const [name, iso] of [
        ['before', '2026-12-20T12:00:00+02:00'],
        ['onTheDay', '2026-12-31T15:00:00+02:00'],
        ['after', '2027-01-02T12:00:00+02:00'],
      ]) {
        await page.evaluate(ms => { window.__NOW__ = ms; }, Date.parse(iso));
        await page.waitForTimeout(1200);          // let the 1s tick redraw
        states[name] = await page.evaluate(() => ({
          clock: (document.getElementById('clock').textContent || '').replace(/\s+/g, ' ').trim(),
          state: document.getElementById('nye-state').textContent.trim(),
          note: document.getElementById('nye-note').textContent.trim().slice(0, 60),
          acts: [...document.querySelectorAll('#nye-actions a')].map(a => a.getAttribute('href')),
          negative: /-\d/.test(document.getElementById('clock').textContent || ''),
        }));
        await sweep(page, lang, width, `nye: ${name}`);
      }
      row.nye = states;
      if (states.before.negative || states.onTheDay.negative || states.after.negative)
        bad.push(`${lang}@1440: countdown showed a negative number`);
      if (!/\d/.test(states.before.clock))
        bad.push(`${lang}@1440: no countdown before the event`);
      if (states.onTheDay.clock !== '')
        bad.push(`${lang}@1440: still counting down on the day`);
      if (states.after.clock !== '')
        bad.push(`${lang}@1440: still counting down after the event`);
      if (states.after.acts.some(h => h && h.includes('96181518418')))
        bad.push(`${lang}@1440: still offering the event line after the event`);
      if (!states.after.acts.some(h => h === '#stays'))
        bad.push(`${lang}@1440: no onward route after the event`);
      await page.evaluate(() => { window.__NOW__ = null; });
      await page.waitForTimeout(1100);
    }

    // ---- screenshots -------------------------------------------------
    if (SHOT && (width === 390 || width === 1440)) {
      mkdirSync(SHOTS, { recursive: true });
      const tag = `${lang}-${width}`;
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.waitForTimeout(140);
      await page.screenshot({ path: join(SHOTS, `${tag}-top.png`) });
      await page.screenshot({ path: join(SHOTS, `${tag}-full.png`), fullPage: true });
      for (const [name, sel] of [['beach', '#beach'], ['stays', '#stays'],
                                 ['weddings', '#weddings'], ['dining', '#dining'],
                                 ['nye', '#nye'], ['book', '#book']]) {
        await page.locator(sel).screenshot({ path: join(SHOTS, `${tag}-${name}.png`) })
          .catch(() => {});
      }
      // the revealed message
      await page.click('#build');
      await page.waitForTimeout(260);
      await page.locator('#out').screenshot({ path: join(SHOTS, `${tag}-message.png`) })
        .catch(() => {});
    }

    row.shapesSeen = shapesSeen;
    rows.push(row);
    await ctx.close();
  }
}

await browser.close();
server.close();

/* ---- the report ----------------------------------------------------- */
for (const r of rows) {
  console.log(`\n=== ${r.lang} @ ${r.width} ===`);
  console.log(`   root           lang=${r.root.lang} dir=${r.root.dir}`);
  console.log(`   overflow ${r.over}   out of bounds ${r.outside.length}` +
              `   image faults ${r.imgs.length}   reused ${r.dupes.length}`);
  console.log(`   dead links ${r.dead.length}   broken anchors ${r.missing.length}` +
              `   placeholders ${r.placeholders}`);
  console.log(`   buttons inspected ${r.shapesSeen}   with no visible shape ${r.shapeFaults}`);
  console.log(`   #lang "${r.langText}" ${r.langW}px` +
              (r.arLeftovers != null ? `   Arabic leftovers ${r.arLeftovers}` : '') +
              (r.dock ? `   dock ${r.dock}` : ''));
  if (r.form) {
    console.log('   -- enquiry form --');
    console.log('     routing, stay    : ' + r.form.stayRouting);
    console.log('     routing, wedding : ' + r.form.wedRouting);
    console.log('     routing, nye     : ' + r.form.nyeRouting);
    console.log('     routing, day     : ' + r.form.dayRouting);
    console.log('     stay  -> ' + r.form.stayUrl.split('?')[0]);
    console.log('     wed   -> ' + r.form.wedUrl.split('?')[0]);
    console.log('     nye   -> ' + r.form.nyeUrl.split('?')[0]);
    console.log('     message:\n' + r.form.stayMsg.split('\n').map(l => '       ' + l).join('\n'));
    if (r.form.bidi) {
      const b = r.form.bidi;
      console.log(`     phone "${b.text}"  <bdi dir=${b.dir}> ` +
                  `unicode-bidi:${b.unicodeBidi}`);
      console.log('       groups left-to-right on screen: ' +
                  b.groups.map(g => `${g.digits}@x${g.left}`).join('  ') +
                  `  => ${b.leftToRight ? 'YES' : 'NO — REVERSED'}`);
      console.log(`       control chars in the WhatsApp message: ` +
                  `${r.form.msgHasCtrl ? 'YES — BAD' : 'none'}` +
                  `   number intact in URL: ${r.form.urlHasPhone ? 'yes' : 'NO'}`);
    }
  }
  if (r.nye) {
    console.log('   -- countdown --');
    for (const [k, v] of Object.entries(r.nye))
      console.log(`     ${k.padEnd(9)} clock "${v.clock}"  state "${v.state}"`);
  }
  console.log('   links: ' + r.links.join('  '));
}

console.log(`\n=== contrast: ${contrastChecked} measurements ===`);
if (contrastBad.length) {
  for (const c of contrastBad.slice(0, 40))
    console.log(`   FAIL ${c.ratio}:1 (needs ${c.need}) ${c.lang}@${c.width} ` +
                `[${c.state}] ${c.sel} "${c.sample}" ${c.fg} on ${c.bg}`);
  console.log(`   ${contrastBad.length} failing measurement(s)`);
} else {
  console.log('   every text element meets its WCAG AA bar');
}

console.log('\n=== console errors ===');
console.log(consoleErrors.length ? consoleErrors.map(e => '   ' + e).join('\n') : '   none');

/* ---- CONTRAST-REPORT.txt -------------------------------------------- */
{
  const L = [];
  L.push('SANTA PRERI — CONTRAST REPORT');
  L.push('Measured in a real browser on the rendered page, not computed from');
  L.push('the stylesheet. Foreground opacity is folded in and the background');
  L.push('is the painted colour found by walking the ancestors.');
  L.push('');
  L.push(`Generated   ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`);
  L.push(`Widths      ${WIDTHS.join(', ')}`);
  L.push('Languages   en, ar');
  L.push('Bar         4.5:1 normal text, 3:1 large text (>=24px, or >=18.66px at weight >=700)');
  L.push(`Total       ${allContrast.length} measurements`);
  L.push(`Failing     ${contrastBad.length}`);
  L.push('');

  // Per state, so each state the brief names can be found by eye.
  const byState = {};
  for (const c of allContrast) (byState[c.state] ||= []).push(c);
  L.push('--- BY STATE ---------------------------------------------------');
  L.push('state'.padEnd(30) + 'n'.padStart(6) + 'lowest'.padStart(10) +
         'fails'.padStart(7));
  for (const [s, rows] of Object.entries(byState)) {
    const low = rows.reduce((a, r) => r.ratio < a.ratio ? r : a);
    L.push(s.padEnd(30) + String(rows.length).padStart(6) +
      (low.ratio + ':1').padStart(10) +
      String(rows.filter(r => r.ratio < r.need).length).padStart(7));
  }
  L.push('');

  // The tightest measurements, which is where a change would break it.
  L.push('--- THE 30 TIGHTEST MEASUREMENTS -------------------------------');
  L.push('Margin is ratio minus the bar it has to clear.');
  L.push('');
  const tight = [...allContrast]
    .sort((a, b) => (a.ratio - a.need) - (b.ratio - b.need)).slice(0, 30);
  for (const c of tight) {
    L.push(`${(c.ratio + ':1').padStart(9)}  needs ${c.need}  ` +
           `margin +${(c.ratio - c.need).toFixed(2)}  ${c.lang}@${c.width}  [${c.state}]`);
    L.push(`            ${c.sel}   ${c.px}px/${c.weight}${c.large ? ' large' : ''}`);
    L.push(`            ${c.fg} on ${c.bg}   "${c.sample}"`);
  }
  L.push('');

  // The distinct colour pairs, which is the thing a designer actually reads.
  L.push('--- DISTINCT COLOUR PAIRS --------------------------------------');
  const pairs = {};
  for (const c of allContrast) {
    const k = c.fg + ' on ' + c.bg;
    if (!pairs[k] || c.ratio < pairs[k].ratio) pairs[k] = c;
  }
  for (const [k, c] of Object.entries(pairs).sort((a, b) => a[1].ratio - b[1].ratio))
    L.push(`${(c.ratio + ':1').padStart(9)}  ${k}   ` +
           `${c.ratio < c.need ? 'FAIL' : 'pass'}  e.g. ${c.sel}`);
  L.push('');

  if (contrastBad.length) {
    L.push('--- FAILURES ---------------------------------------------------');
    for (const c of contrastBad)
      L.push(`FAIL ${c.ratio}:1 (needs ${c.need}) ${c.lang}@${c.width} ` +
             `[${c.state}] ${c.sel} ${c.fg} on ${c.bg} "${c.sample}"`);
  } else {
    L.push('--- FAILURES ---------------------------------------------------');
    L.push('None. No ratio was rounded up to reach a pass; the numbers above');
    L.push('are as measured, to two decimal places.');
  }
  L.push('');
  // A live run writes its own file, so a run against a different target
  // never quietly overwrites the report for the staged build.
  const name = LIVE ? 'CONTRAST-REPORT-LIVE.txt' : 'CONTRAST-REPORT.txt';
  L.splice(4, 0, `Target      ${BASE}`);
  writeFileSync(join(ROOT, name), L.join('\n') + '\n', 'utf8');
  console.log(`\nwrote ${name} (${allContrast.length} measurements)`);
}

const fails = bad.length + contrastBad.length + consoleErrors.length;
console.log('\n=== failures ===');
console.log(bad.length ? bad.map(b => '   ' + b).join('\n') : '   none');
console.log(fails ? `\n${fails} problem(s)` : '\nall 10 passes clean, contrast included');
process.exit(fails ? 1 : 0);
