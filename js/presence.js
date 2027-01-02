/*
 * CUE & LANE v1.6 — live "N명 접속 중" presence over Firebase RTDB (REST).
 *
 *   /cue-and-lane/presence/{sessionId} = { ts: Date.now(), page: 'hub'|'pool'|'bowling', name }
 *
 *  · registers when the tab opens, refreshes `ts` every 22 s while visible
 *  · removes its own entry on pagehide / beforeunload
 *  · a session whose `ts` is older than 60 s is ignored when counting → zero ghost users
 *  · any network failure is silent: the badge simply hides (no errors, game unaffected)
 *
 * The pure helpers (countActivePresence / parsePresence) have no DOM or network so unit tests
 * can check the stale-session rule directly.
 */
import { FB_BASE } from './net.js?v=2.1.0';
import { isTitleId } from './titles.js?v=2.1.0';

export const PRESENCE_ROOT = '/cue-and-lane/presence';
export const PRESENCE_MAX_AGE_MS = 60000;
export const HEARTBEAT_MS = 22000;

/** v1.8 — list fresh sessions (same 60 s ghost filter as the count) for the "현재 접속자" modal.
 *  Returns [{ sid, name, page, ts }] newest first. Pure (no DOM / network) so Node tests can check it. */
export function listActivePresence(obj, now = Date.now(), maxAge = PRESENCE_MAX_AGE_MS) {
  if (!obj || typeof obj !== 'object') return [];
  const out = [];
  for (const k of Object.keys(obj)) {
    const s = obj[k];
    if (!s || typeof s !== 'object') continue;
    const ts = Number(s.ts) || 0;
    if (!(ts > 0 && now - ts <= maxAge && ts <= now + 5000)) continue;
    out.push({
      sid: String(k),
      name: typeof s.name === 'string' ? s.name.slice(0, 24) : '',
      page: typeof s.page === 'string' ? s.page : 'hub',
      title: (typeof s.title === 'string' && isTitleId(s.title)) ? s.title : '',   // v2.0.5: equipped title banner
      ts,
    });
  }
  out.sort((a, b) => b.ts - a.ts);
  return out;
}

/** Count fresh sessions (ts within maxAge of now). Accepts the raw RTDB object. */
export function countActivePresence(obj, now = Date.now(), maxAge = PRESENCE_MAX_AGE_MS) {
  return listActivePresence(obj, now, maxAge).length;
}

function newSessionId() {
  try { if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 20); } catch (_) {}
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export class Presence {
  constructor({ base = FB_BASE, root = PRESENCE_ROOT, fetchImpl = null } = {}) {
    this.url = String(base).replace(/\/+$/, '') + root;
    this.fetchImpl = fetchImpl || ((...a) => fetch(...a));
    this.sid = newSessionId();
    this.page = 'hub';
    this.name = '';
    this.title = '';
    this.running = false;
    this.timer = 0;
    this.state = { online: false, count: 0, list: [], error: '' };
    this._onHide = null;
    this._onVis = null;
    this._listeners = new Set();
  }
  on(fn) { this._listeners.add(fn); }
  _emit() { for (const fn of this._listeners) { try { fn({ ...this.state }); } catch (_) {} } }

  async _put() {
    try {
      const res = await this.fetchImpl(`${this.url}/${this.sid}.json?print=silent`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ ts: Date.now(), page: this.page, name: this.name || '', title: this.title || '' }),
      });
      return !!res && res.ok;
    } catch (_) { return false; }
  }
  async _delKeepalive() {
    try { await this.fetchImpl(`${this.url}/${this.sid}.json`, { method: 'DELETE', keepalive: true, cache: 'no-store' }); } catch (_) {}
  }
  async refreshCount() {
    try {
      const res = await this.fetchImpl(`${this.url}.json?t=${Date.now()}`, { method: 'GET', cache: 'no-store' });
      if (!res || !res.ok) throw new Error('http_' + (res ? res.status : 0));
      const text = await res.text();
      const obj = text ? JSON.parse(text) : null;
      const now = Date.now();
      const list = listActivePresence(obj, now);
      const count = list.length;
      this.state = { online: true, count: Math.max(1, count), list, error: '' };
    } catch (e) {
      this.state = { online: false, count: 0, list: [], error: (e && e.message) || 'offline' };
    }
    this._emit();
    return this.state;
  }
  async heartbeat() {
    if (!this.running) return;
    await this._put();
    await this.refreshCount();
  }
  async start(page = 'hub', name = '', title = '') {
    if (this.running) return;
    this.running = true; this.page = page; this.name = name; this.title = isTitleId(title) ? title : '';
    this._onHide = () => { if (this.running) { this.running = false; clearInterval(this.timer); this._delKeepalive(); } };
    this._onVis = () => { if (document.visibilityState === 'visible' && this.running) this.heartbeat(); };
    try { window.addEventListener('pagehide', this._onHide); window.addEventListener('beforeunload', this._onHide); document.addEventListener('visibilitychange', this._onVis); } catch (_) {}
    await this._put();
    this.timer = setInterval(() => { if (document.visibilityState !== 'hidden') this.heartbeat(); else this.refreshCount(); }, HEARTBEAT_MS);
    this.refreshCount();
  }
  async setPage(page) { this.page = page; if (this.running) await this._put(); }
  async setName(name) { this.name = name || ''; if (this.running) await this._put(); }
  async setTitle(title) { const t = isTitleId(title) ? title : ''; if (t === this.title) return; this.title = t; if (this.running) await this._put(); }
  async setProfile(name, title) { this.name = name || ''; this.title = isTitleId(title) ? title : ''; if (this.running) await this._put(); }
  stop() { if (this.running) this._onHide && this._onHide(); }
}
