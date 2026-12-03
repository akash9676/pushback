// Measure load + interaction speed of the demo build with headless Chrome (CPU throttled like a mid-range phone).
// usage: node tools/perf.mjs <base-url> [cpuSlowdown=4] [runs=3]
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [base = 'http://localhost:4173/', slow = '4', runs = '3'] = process.argv.slice(2);
const chrome = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function session() {
  const port = 9800 + Math.floor(Math.random() * 400);
  const proc = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'pbperf-'))}`, '--no-first-run', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
  let ws;
  for (let i = 0; i < 50 && !ws; i++) {
    try { const pg = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); if (pg) ws = new WebSocket(pg.webSocketDebuggerUrl); } catch {}
    await sleep(150);
  }
  if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.value;
  return { send, evaluate, close: () => proc.kill() };
}

// Waits inside the page until a condition holds, returns ms elapsed since `t0` (set just before the action).
const until = (cond) => `new Promise((res) => { const t0 = window.__t0; const tick = () => { let ok = false; try { ok = !!(${cond}); } catch {} if (ok) requestAnimationFrame(() => res(Math.round(performance.now() - t0))); else if (performance.now() - t0 > 15000) res(-1); else setTimeout(tick, 4); }; tick(); })`;
const click = (selectorJs) => `(() => { window.__t0 = performance.now(); const el = ${selectorJs}; el.click(); return !!el; })()`;
const byText = (tag, re) => `[...document.querySelectorAll('${tag}')].find((e) => ${re}.test(e.textContent))`;

const results = [];
const log = (...a) => process.env.DEBUG && console.error(...a);
for (let r = 0; r < +runs; r++) {
  log('start'); const s = await session(); log('session');
  await s.send('Page.enable'); await s.send('Runtime.enable'); await s.send('Performance.enable');
  await s.send('Network.enable'); log('enabled');
  await s.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: (10 * 1024 * 1024) / 8, uploadThroughput: (5 * 1024 * 1024) / 8 });
  await s.send('Emulation.setCPUThrottlingRate', { rate: +slow });
  // Seed a signed-in demo account with Demo Bank linked.
  await s.send('Page.navigate', { url: base }); await sleep(1500);
  await s.evaluate(`localStorage.setItem('pushback-demo-v2', JSON.stringify({ user: { id: 'demo', email: 'you@example.com', name: '', currency: 'USD', preferences: {}, hasPassword: true, workos: false, emailVerified: false, calendar: false, createdAt: new Date().toISOString() }, linked: { id: 'x', createdAt: new Date().toISOString(), lastSyncedAt: new Date().toISOString() }, actions: {}, trials: [], activity: [] })); true`);
  log('seeded'); await s.send('Network.clearBrowserCache');
  await s.send('Page.navigate', { url: base });
  const ready = await s.evaluate(`(window.__t0 = 0, ${until(`[...document.querySelectorAll('p')].some((p) => /Subscriptions each month/.test(p.textContent)) && document.querySelector('.num')`)})`);
  log('ready', ready);
  const paint = await s.evaluate(`JSON.stringify({ fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0), bytes: Math.round(performance.getEntriesByType('resource').reduce((n, e) => n + (e.transferSize || 0), 0) / 1024) })`);
  await sleep(600);
  await s.evaluate(click(`document.querySelector('a[href="#/subscriptions"]')`));
  const toList = await s.evaluate(until(`${byText('button', /Max 20x · seat 1/)}`));
  log('toList', toList);
  await sleep(400);
  await s.evaluate(click(byText('button', /Max 20x · seat 1/)));
  const toSheet = await s.evaluate(until(`${byText('button', /^Keep it$/)}`));
  log('toSheet', toSheet);
  await sleep(500);
  await s.evaluate(click(byText('button', /^Keep it$/)));
  const toDecision = await s.evaluate(until(`${byText('p', /keeping this/)}`));
  log('toDecision', toDecision);
  await s.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); true`);
  await sleep(600);
  await s.evaluate(click(byText('button[role=tab]', /Stopped/)));
  const toTab = await s.evaluate(until(`${byText('button[role=tab][aria-selected=true]', /Stopped/)} && document.querySelectorAll('ul li').length > 0`));
  await s.evaluate(click(`document.querySelector('a[href="#/"]')`));
  const toOverview = await s.evaluate(until(`[...document.querySelectorAll('p')].some((p) => /Subscriptions each month/.test(p.textContent))`));
  const m = Object.fromEntries((await s.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
  results.push({ ...JSON.parse(paint), ready, toList, toSheet, toDecision, toTab, toOverview, scriptMs: Math.round(m.ScriptDuration * 1000), layoutMs: Math.round(m.LayoutDuration * 1000), heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(1) });
  s.close();
}
const med = (k) => { const v = results.map((x) => x[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
const keysOut = Object.keys(results[0]);
console.log(`CPU ${slow}x slower, ${runs} runs, median:`);
console.log(Object.fromEntries(keysOut.map((k) => [k, med(k)])));
