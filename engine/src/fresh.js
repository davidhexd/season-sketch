// The page and golf.json from the same release (2026-12-14). Safari restored an old copy of the
// page and its old golf.js, which refetched the current golf.json and patched the new round's
// course, date and clock into the old layout. So the page carries the data it was built from
// (build-page.mjs: <html data-release> = golf.json's "updated", which the job keeps as built),
// and anything that applies refetched data asks here first:
//   'same'    the data is the page's own: apply it.
//   'reload'  newer (or older) data: reload the page once, patch nothing.
//   'stale'   it differs, but this tab already reloaded for that data in the last minute (a
//             cache still serving the old page), or the page can't tell: patch nothing, keep the
//             page as it was built. Never a mixed page, never a reload loop.
// "updated", not a hash of the bytes: a host may rewrite golf.json after the build, so the bytes
// can differ while the data is the same.
export const KEY = 'golf-reload';
export const WINDOW = 60e3;

// The verdict alone (no side effects). last: the tab's last reload ({ to, at }), null if none,
// undefined if the tab can't remember one (storage blocked): then never reload.
export function verdict(page, served, last, now) {
  if (!page || !served) return 'stale';
  if (page === served) return 'same';
  if (last === undefined) return 'stale';
  if (last && last.to === served && now - last.at >= 0 && now - last.at < WINDOW) return 'stale';
  return 'reload';
}

const store = () => { try { return globalThis.sessionStorage || null; } catch { return null; } };
// The tab's last reload: { to, at }, null (none, or a note that isn't one: overwritten below), or
// undefined (storage throws).
const recall = s => {
  let raw; try { raw = s.getItem(KEY); } catch { return undefined; }
  try { const v = JSON.parse(raw || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
};

// served: golf.json's "updated". Reloads on 'reload' (after noting it, so a stale cache can't loop).
export function guard(served, {
  page = globalThis.document?.documentElement.dataset.release,
  storage = store(), now = Date.now(), reload = () => location.reload(),
} = {}) {
  const last = storage ? recall(storage) : undefined;
  const v = verdict(page, served, last, now);
  if (v === 'same' && last) { try { storage.removeItem(KEY); } catch {} }
  if (v === 'reload') {
    // noted and read back before reloading: storage that drops writes would otherwise loop
    const note = JSON.stringify({ to: served, at: now });
    try { storage.setItem(KEY, note); if (storage.getItem(KEY) !== note) return 'stale'; } catch { return 'stale'; }
    reload();
  }
  return v;
}
