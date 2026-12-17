// Temp folders and headless Chrome for the golf scripts, cleaned up on every way out: the normal
// end, process.exit (the render's deadline, its failure exits), a thrown error or unhandled
// rejection, and SIGINT, SIGTERM, SIGHUP and SIGALRM (build-golf.sh's hard stop). Cleanup kills
// Chrome and its helper processes, waits for them to go, then deletes the folders. It runs once,
// synchronously, on the process's 'exit' event; a signal runs it and then re-raises the signal,
// so the exit status is what it was before. Only SIGKILL skips it: the next run's sweep of stale
// folders (older than 6 hours) catches what that leaves.
//
// Once, 147 golf-bake-* (now golf-render-*) Chrome profiles (~20 GB) had piled up in $TMPDIR.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const dirs = new Set(), procs = new Set();
let installed = false, cleaned = false;

// The folders these scripts make in the system temp dir, as fs.mkdtemp names them; the sweep
// also takes lc- and tiles-, the names layout-check and shot-tiles used before 2026-12-13, and
// tap-, fc- and sw-, the profiles tap-check, frame-check and switch-check never removed before
// they moved to lib/browser.mjs (2026-12-14: 205 of them, 19 GB).
const OURS = /^(golf-(bake|stills|render|spike|lc|tiles|load|check)|lc|tiles|tap|fc|sw)-[A-Za-z0-9]{6}$/;
const STALE_MS = 6 * 3600 * 1000;

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// Every process with its parent, from ps, or /proc where ps is missing (slim Linux containers);
// null if neither works (then only the pid itself is killed).
function table() {
  try {
    return execFileSync('ps', ['-A', '-o', 'pid=,ppid=,stat='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .trim().split('\n').map(l => l.trim().split(/\s+/)).map(([pid, ppid, stat]) => ({ pid: +pid, ppid: +ppid, zombie: /^Z/.test(stat || '') }));
  } catch {}
  try {
    return fs.readdirSync('/proc').filter(d => /^\d+$/.test(d)).map(d => {
      try { const s = fs.readFileSync(`/proc/${d}/stat`, 'utf8'), f = s.slice(s.lastIndexOf(')') + 2).split(' '); return { pid: +d, ppid: +f[1], zombie: f[0] === 'Z' }; } catch { return null; }
    }).filter(Boolean);
  } catch { return null; }
}
function tree(pid, t) {
  const out = [pid];
  if (t) for (let i = 0; i < out.length; i++) for (const p of t) if (p.ppid === out[i] && !out.includes(p.pid)) out.push(p.pid);
  return out;
}

// SIGKILL a process and its descendants (Chrome's renderer, GPU and utility helpers), and wait up
// to 5 s for them to be gone (a zombie, dead but not yet reaped by us, counts as gone).
function killTree(pid) {
  const t = table(), pids = tree(pid, t);
  for (const p of pids) { try { process.kill(p, 'SIGKILL'); } catch {} }
  for (let i = 0; i < 50; i++) {
    const now = table();
    const left = now ? pids.filter(p => now.some(r => r.pid === p && !r.zombie)) : pids.filter(p => p !== pid && alive(p));
    if (!left.length) return;
    sleepSync(100);
  }
}

function rm(dir) {
  for (let i = 0; i < 5; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch {}
    if (!fs.existsSync(dir)) return;
    sleepSync(200);
  }
  console.error(`could not remove ${dir}`);
}

// Kill every Chrome this process started and delete every temp folder it made. Idempotent.
export function cleanup() {
  if (cleaned) return;
  cleaned = true;
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) killTree(p.pid);
  for (const d of dirs) rm(d);
}

function install() {
  if (installed) return;
  installed = true;
  process.on('exit', cleanup);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGALRM']) {
    const on = () => { cleanup(); process.removeListener(sig, on); process.kill(process.pid, sig); };
    process.on(sig, on);
  }
  sweep();
}

// A temp folder (os.tmpdir()/<prefix>XXXXXX) deleted when this process ends.
export function tempDir(prefix) {
  install();
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.add(d);
  return d;
}

// Delete this folder (made elsewhere, e.g. a work folder beside the output) when this process
// ends, if it's still there then.
export function removeOnExit(dir) {
  install();
  dirs.add(dir);
  return dir;
}

// Headless Chrome with its own temp profile (<prefix>XXXXXX), both cleaned up when this process
// ends. args are Chrome's other flags. The profile folder is proc.profile.
// GOLF_CHROME wins; else the path asked for if it exists (macOS Google Chrome), else the first
// Chrome or Chromium found on PATH (Linux).
export function chromePath(bin) {
  if (process.env.GOLF_CHROME) return process.env.GOLF_CHROME;
  if (bin && fs.existsSync(bin)) return bin;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
      const p = path.join(dir, name);
      if (dir && fs.existsSync(p)) return p;
    }
  }
  return bin;
}

export function launchChrome(bin, prefix, args) {
  bin = chromePath(bin);
  const profile = tempDir(prefix);
  const proc = spawn(bin, [`--user-data-dir=${profile}`, ...args], { stdio: 'ignore' });
  proc.profile = profile;
  procs.add(proc);
  return proc;
}

// Folders left by older runs that ended with SIGKILL (or before this cleanup existed): ours by
// name, untouched for 6 hours. An orphaned Chrome still running on one is killed first; a folder
// whose Chrome still has its parent (a run in progress) is left alone.
export function sweep(now = Date.now()) {
  let names;
  try { names = fs.readdirSync(os.tmpdir()); } catch { return; }
  const old = [];
  for (const n of names) {
    if (!OURS.test(n)) continue;
    const d = path.join(os.tmpdir(), n);
    try { const s = fs.lstatSync(d); if (s.isDirectory() && now - s.mtimeMs > STALE_MS) old.push(d); } catch {}
  }
  if (!old.length) return;
  let cmds = [];
  try {
    cmds = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 24 })
      .trim().split('\n').map(l => { const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l); return m && { pid: +m[1], ppid: +m[2], cmd: m[3] }; }).filter(Boolean);
  } catch {
    const t = table() || [];
    cmds = t.map(p => { try { return { ...p, cmd: fs.readFileSync(`/proc/${p.pid}/cmdline`, 'utf8').split('\0').join(' ') }; } catch { return null; } }).filter(Boolean);
  }
  for (const d of old) {
    // Chrome's main process carries the flag (the path maybe spelled differently, so by name);
    // its helpers are its children.
    const flag = new RegExp(`--user-data-dir=\\S*/${path.basename(d)}/?(\\s|$)`), uses = c => flag.test(c.cmd);
    const users = cmds.filter(c => uses(c) && !cmds.some(p => p.pid === c.ppid && uses(p)));
    if (users.some(c => c.ppid !== 1)) continue;
    for (const c of users) killTree(c.pid);
    rm(d);
  }
}
