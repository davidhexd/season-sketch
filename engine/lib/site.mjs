// What's specific to the site hosting the page: its title, URL, licences header, credits and
// favicon. Read from the JSON file named by GOLF_SITE_CONFIG (see site.example.json); every field
// is optional, and the defaults suit a page opened from disk or put on any static host.
// GOLF_SITE (a URL) overrides `url`, so a host can build one page per channel.
import fs from 'node:fs';

let cfg = {};
if (process.env.GOLF_SITE_CONFIG) cfg = JSON.parse(fs.readFileSync(process.env.GOLF_SITE_CONFIG, 'utf8'));
export const config = cfg;

// The page's absolute URL with a trailing slash, or '' (no canonical; link-preview URLs relative).
// The canonical stays the site's own url when a host builds another channel with GOLF_SITE.
export const canonical = () => cfg.url ? cfg.url.replace(/\/?$/, '/') : url();
export const url = () => { const u = process.env.GOLF_SITE || cfg.url || ''; return u ? u.replace(/\/?$/, '/') : ''; };
// "{first}" is the player's first name.
export const title = first => (cfg.title || "{first}'s Golf Season").replace(/\{first\}/g, first);
export const licensesHeader = () => cfg.licensesHeader || (url() ? `Licences for the code and fonts on ${new URL(url()).host}` : 'Licences for the code and fonts on this page');
// The footer's data credit for the rounds: the site's, else from the rounds' sources.
export function roundsCredit(g) {
  if (typeof cfg.roundsCredit === 'string') return cfg.roundsCredit;
  // Each round's own credit (a reconstructed round's sources), then Garmin's if any round is from it.
  const own = [...new Set((g.rounds || []).map(r => r.credit).filter(Boolean))];
  if ((g.rounds || []).some(r => r.source === 'garmin')) own.push('Rounds: Garmin Golf');
  return own.join(' · ');
}
export const favicon = () => cfg.favicon || '';
// An optional link to the project's GitHub repository, drawn as GitHub's mark (an icon) under the
// footer's credits: {url, label}. Nothing is drawn when it's unset. The url is normalised (new URL:
// lowercase scheme and host); one that isn't http(s) is ignored with a warning. The label is only
// the link's accessible name and tooltip; it defaults to "Season Sketch on GitHub".
export function repoLink() {
  const m = cfg.repoLink;
  if (m == null) return null;
  let href = null;
  try {
    const u = new URL(m && typeof m === 'object' && typeof m.url === 'string' ? m.url.trim() : '');
    if (u.protocol === 'http:' || u.protocol === 'https:') href = u.href;
  } catch { /* not a URL */ }
  if (!href) {
    console.warn('site: repoLink.url must be an http(s) URL; the link is left out');
    return null;
  }
  const label = typeof m.label === 'string' && m.label.trim() ? m.label.trim() : 'Season Sketch on GitHub';
  return { url: href, label };
}
