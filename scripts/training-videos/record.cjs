const fs = require('fs'), path = require('path');
const [, , name, outRoot] = process.argv;
const video = JSON.parse(fs.readFileSync(path.join(__dirname, 'videos', name + '.json'), 'utf8'));
process.env.MK = video.sample || 'fin';
const { chromium } = require('@playwright/test');
const { hook, sess, R, RPC, FN } = require('./sample/app.cjs');
const APP = 'https://app.materialshub.gr';
const out = path.join(outRoot, name);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
R.supplier_bills = (R.vw_ap_aging || []).map((b) => ({ ...b, status: 'received', supplier_company_id: null, supplier_name: b.party_name, exclude_from_pnl: false, order_id: null }));
const types = [['1.1', 'Sales Invoice', 'TIM'], ['2.1', 'Service Rendered Invoice', 'TPY'], ['5.1', 'Credit Invoice / Associated', 'PIS'], ['11.1', 'Retail Sales Receipt', 'ALP']];
R.mydata_reference = types.map(([code, description], i) => ({ category: 'invoice_type', code, description, rate: null, rate_kind: 'percent', is_enabled: true, sort_order: i, direction: 'issued' }));
R.document_series = types.map(([doc_code, , series], i) => ({ id: 's' + i, workspace_id: Object.values(R.workspaces)[0].id, doc_code, series, next_number: 216, is_active: true, branch_id: null, sales_channel: null }));
for (const [table, rows] of Object.entries(video.tables || {})) R[table] = rows;
for (const [fn, answer] of Object.entries(video.rpc || {})) RPC[fn] = answer;
for (const [fn, answer] of Object.entries(video.functions || {})) FN[fn] = answer;

(async () => {
  const browser = await chromium.launch(video.gpu ? { channel: 'chromium', args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] } : {});
  const finish = async (code) => { await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 4000))]); process.exit(code); };
  setTimeout(() => { console.error(`${name}: gave up after 8 minutes`); process.exit(1); }, 480_000).unref();
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce', serviceWorkers: 'block', locale: 'en-GB', timezoneId: 'Europe/Athens' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  const missing = new Set(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)));
  await hook(page, { s: missing });
  await page.addInitScript((s) => {
    localStorage.setItem('sb-bgbavxtjlbvgplozizxu-auth-token', s);
    localStorage.setItem('mk-theme', 'light');
  }, JSON.stringify(sess));

  let count = 0;
  const shot = async () => {
    const file = String(count++).padStart(3, '0') + '.jpg';
    await page.screenshot({ path: path.join(out, file), type: 'jpeg', quality: 93, caret: 'initial', timeout: 60000 });
    return file;
  };
  const light = () => page.evaluate(() => { document.documentElement.classList.remove('dark'); document.documentElement.classList.add('light'); });
  const settle = async (ms = 900) => { await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {}); await page.waitForTimeout(ms); await light(); };
  const box = async (sel) => {
    const el = page.locator(sel).first();
    await el.waitFor({ state: 'visible' });
    await el.scrollIntoViewIfNeeded();
    const b = await el.boundingBox();
    return { x: b.x / 1600, y: b.y / 900, w: b.width / 1600, h: b.height / 900 };
  };

  const scenes = [];
  for (const [i, s] of video.scenes.entries()) {
    try {
      if (s.goto) {
        await page.goto(APP + s.goto, { waitUntil: 'commit', timeout: 60000 });
        await page.waitForSelector(s.ready || 'h1', { timeout: 40000 });
        await settle(2500);
      }
      for (const sel of s.quietly || []) { await page.locator(sel).first().click(); await settle(); }
      if (s.wait && !s.click) await settle(s.wait);
      if (s.scroll) { await page.locator(s.scroll).first().evaluate((e) => e.scrollIntoView({ block: 'center' })); await settle(300); }
      const scene = { say: s.say, focus: s.focus ? await box(s.focus) : null, pointer: null, shots: [] };
      const target = s.click || (s.type && s.type[0]);
      if (target) { const b = await box(target); scene.pointer = { x: b.x + b.w / 2, y: b.y + b.h / 2 }; scene.target = b; }
      scene.shots.push(await shot());
      if (s.click) { await page.locator(s.click).first().click(); await settle(s.wait); scene.shots.push(await shot()); }
      if (s.type) {
        const field = page.locator(s.type[0]).first(), text = s.type[1];
        const parts = Math.min(text.length, 8);
        for (let n = 1; n <= parts; n++) { await field.fill(text.slice(0, Math.ceil(text.length * n / parts))); await page.waitForTimeout(60); await light(); scene.shots.push(await shot()); }
      }
      scene.kind = s.type ? 'type' : s.click ? 'click' : 'show';
      scenes.push(scene);
    } catch (e) {
      await page.screenshot({ path: path.join(out, 'failed.jpg'), type: 'jpeg', quality: 70 }).catch(() => {});
      console.error(`${name}: step ${i + 1} failed: ${e.message.split('\n')[0]}`);
      await finish(1);
    }
  }
  fs.writeFileSync(path.join(out, 'video.json'), JSON.stringify({ name, title: video.title, scenes }, null, 1));
  console.log(name, scenes.length, 'steps', count, 'screens', errors.length ? 'ERRORS ' + [...new Set(errors)].join(' | ') : '', 'unanswered:', [...missing].join(' ').slice(0, 700));
  await finish(0);
})();
