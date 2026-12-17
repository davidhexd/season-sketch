// One headless Chrome per check run, shared by every page the run looks at
// (66 Chrome processes were running at once when each check launched a browser per page or width).
//
//   const browser = await launch();                 // Chrome on its own temp profile
//   const tab = await browser.tab();                // a page in its own window (visible, so rAF runs)
//   await tab.send('Page.navigate', { url });  await tab.ev('document.title');
//   await each(widths, concurrency(), async (w, tab) => …, browser);   // a few tabs at a time
//   await browser.close();
//
// Built on lib/tmpdir.mjs: the profile is a temp folder (golf-check-XXXXXX unless a prefix is
// given), and Chrome and its helpers are killed and the folder deleted on every way out (normal
// end, process.exit, a throw, an unhandled rejection, Ctrl-C and the other signals), so nothing is
// orphaned even if a check never calls close(). DevTools listens on a port Chrome picks itself
// (no collisions between concurrent runs). A dead browser rejects every pending call, so a crash
// fails the check instead of hanging it.
//
// Concurrency: correctness checks run widths or pages in a few tabs at once (default 2,
// GOLF_CHECK_CONCURRENCY overrides); timing checks pass { timing: true } and always get 1, so
// their numbers aren't shared with another tab.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChrome } from './tmpdir.mjs';

export const CHROME = process.env.GOLF_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Branded headless Chrome otherwise runs a WebUI renderer, component extensions, a spare renderer
// and back/forward-cached pages beside the checked page (about 15 renderers for one tab, 2026-12-14),
// plus background networking. None of it is the page; it only costs processes and memory. The
// backgrounding flags keep a tab that isn't frontmost running at full rate.
const LEAN = ['--disable-extensions', '--disable-component-extensions-with-background-pages', '--disable-default-apps',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-service-autorun', '--mute-audio',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
  '--disable-features=BackForwardCache,SpareRendererForSitePerProcess,Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions,CalculateNativeWinOcclusion'];

// How many tabs a run uses at once.
export function concurrency({ timing = false } = {}) {
  if (timing) return 1;
  const n = parseInt(process.env.GOLF_CHECK_CONCURRENCY, 10);
  return n > 0 ? Math.min(n, 8) : 2;
}

// A good citizen on the developer's machine: before the first launch, the check (and so the
// Chrome it starts, which inherits it) drops to background priority, so it yields to foreground
// apps: macOS's PRIO_DARWIN_BG via taskpolicy, else nice 10. Timing checks stay at normal
// priority (background scheduling would skew their numbers; they run on a quiet machine under
// the perf lock anyway). GOLF_CHECK_PRIORITY=background|nice|normal overrides.
// Then a polite gate: while the 1-minute load is over 1.5x the cores, wait, 5 s at a time, up to
// 30 s, then start anyway (it never blocks a run). GOLF_CHECK_GATE=0 skips it.
let polite = null;
export function politely({ timing = false } = {}) {
  return polite ||= (async () => {
    let mode = process.env.GOLF_CHECK_PRIORITY || (timing ? 'normal' : 'background');
    if (mode === 'background') try { execFileSync('taskpolicy', ['-b', '-p', String(process.pid)], { stdio: 'ignore' }); } catch { mode = 'nice'; }
    if (mode === 'nice') try { os.setPriority(10); } catch {}
    if (process.env.GOLF_CHECK_GATE === '0') return;
    const limit = 1.5 * os.cpus().length;
    for (let waited = 0; os.loadavg()[0] > limit && waited < 30000; waited += 5000) {
      if (!waited) console.error(`load ${os.loadavg()[0].toFixed(1)} is over ${limit} (1.5x the cores): waiting up to 30 s before starting Chrome`);
      await sleep(5000);
    }
  })();
}

// Headless Chrome. args: extra flags (e.g. SwiftShader for render-hole); prefix: the profile's
// temp folder name (one tmpdir.mjs sweeps); hideScrollbars: --hide-scrollbars, which the layout
// and screenshot checks have always used and the others never have; timing: a timing check
// (normal priority, above).
export async function launch({ args = [], prefix = 'golf-check-', hideScrollbars = true, timing = false } = {}) {
  await politely({ timing });
  const proc = launchChrome(CHROME, prefix, ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', ...LEAN,
    ...(hideScrollbars ? ['--hide-scrollbars'] : []), ...args, 'about:blank']), profile = proc.profile;
  // Chrome writes the port it picked to DevToolsActivePort in the profile.
  let ws = null;
  for (let i = 0; i < 100 && !ws; i++) {
    if (proc.exitCode !== null || proc.signalCode !== null) break;
    await sleep(100);
    try { const [port, p] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n'); if (port && p) ws = `ws://127.0.0.1:${port.trim()}${p.trim()}`; } catch {}
  }
  if (!ws) throw new Error('Chrome did not start');
  const sock = new WebSocket(ws);
  await new Promise((ok, no) => { sock.addEventListener('open', ok, { once: true }); sock.addEventListener('error', () => no(new Error('could not connect to Chrome')), { once: true }); });

  let id = 0, dead = null;
  const pending = new Map(), handlers = new Map();   // handlers: sessionId ('' for the browser) -> method -> Set(fn)
  sock.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.id != null) { const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m); } return; }
    if (m.method) for (const f of [...(handlers.get(m.sessionId || '')?.get(m.method) || [])]) f(m.params, m);
  });
  const die = why => { if (dead) return; dead = new Error(why); for (const p of pending.values()) p({ error: dead }); pending.clear(); };
  sock.addEventListener('close', () => die('Chrome closed the DevTools connection'));
  proc.once('exit', () => die('Chrome exited'));

  // Resolves with the raw reply ({ result } or { error }); rejects only when Chrome is gone.
  const raw = (method, params = {}, sessionId) => new Promise((ok, no) => {
    if (dead) return no(dead);
    const i = ++id;
    pending.set(i, m => m.error instanceof Error ? no(m.error) : ok(m));
    sock.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const listen = (sessionId, method, fn) => {
    if (!handlers.has(sessionId)) handlers.set(sessionId, new Map());
    const h = handlers.get(sessionId);
    if (!h.has(method)) h.set(method, new Set());
    h.get(method).add(fn);
    return () => h.get(method)?.delete(fn);
  };

  // The about:blank Chrome opened with is the first tab's, so a one-tab run has one renderer.
  let spare = (await raw('Target.getTargets')).result?.targetInfos?.find(t => t.type === 'page')?.targetId || null;
  const tabs = new Set();

  // A tab. context: its own browser context (empty cache and cookies, own connections), disposed
  // with the tab. Each tab is its own window, so it counts as visible and keeps painting.
  async function tab({ context = false } = {}) {
    let browserContextId, targetId;
    if (context) browserContextId = (await raw('Target.createBrowserContext', { disposeOnDetach: true })).result.browserContextId;
    if (!context && spare) { targetId = spare; spare = null; }
    else targetId = (await raw('Target.createTarget', { url: 'about:blank', newWindow: true, ...(browserContextId ? { browserContextId } : {}) })).result.targetId;
    const sessionId = (await raw('Target.attachToTarget', { targetId, flatten: true })).result.sessionId;
    const offs = [];
    const t = {
      targetId, sessionId,
      // The raw reply: { result } or { error }, as the checks used it before (r.result?.result?.value).
      send: (method, params = {}) => raw(method, params, sessionId),
      // An expression's value (awaiting a promise); undefined if it threw.
      ev: async expr => (await raw('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId)).result?.result?.value,
      // The same, but a page exception throws (with its details).
      evaluate: async expr => {
        const r = await raw('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
        if (r.error) throw new Error(JSON.stringify(r.error).slice(0, 800));
        if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 800));
        return r.result?.result?.value;
      },
      on: (method, fn) => { const off = listen(sessionId, method, fn); offs.push(off); return off; },
      once: method => new Promise(ok => { const off = t.on(method, p => { off(); ok(p); }); }),
      async close() {
        if (!tabs.delete(t)) return;
        for (const off of offs) off();
        handlers.delete(sessionId);
        if (dead) return;
        try { await raw('Target.closeTarget', { targetId }); } catch {}
        if (browserContextId) try { await raw('Target.disposeBrowserContext', { browserContextId }); } catch {}
      },
    };
    tabs.add(t);
    await t.send('Emulation.setFocusEmulationEnabled', { enabled: true });   // every tab focused, as a lone tab was
    return t;
  }

  // Close the tabs, then Chrome, gracefully (it writes to its profile while it quits); the exit
  // hook in tmpdir.mjs kills whatever is left and deletes the profile.
  async function close() {
    for (const t of [...tabs]) await t.close();
    if (!dead) {
      const gone = new Promise(ok => proc.exitCode !== null || proc.signalCode !== null ? ok() : proc.once('exit', ok));
      try { await Promise.race([raw('Browser.close'), sleep(3000)]); } catch {}
      await Promise.race([gone, sleep(5000)]);
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    }
    try { sock.close(); } catch {}
  }

  return { send: (method, params) => raw(method, params), on: (method, fn) => listen('', method, fn), tab, close, proc, profile };
}

// Run fn(item, tab, index) over items, at most n at a time, each worker on its own tab (opened
// once and reused for its items). Results come back in the items' order. The first error stops
// new items from starting and is rethrown once the running ones finish.
export async function each(items, n, fn, browser) {
  const out = new Array(items.length);
  let next = 0, err = null;
  const worker = async () => {
    if (next >= items.length) return;
    const t = await browser.tab();
    try {
      while (!err && next < items.length) {
        const i = next++;
        try { out[i] = await fn(items[i], t, i); } catch (e) { err = err || e; }
      }
    } finally { await t.close(); }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, worker));
  if (err) throw err;
  return out;
}
