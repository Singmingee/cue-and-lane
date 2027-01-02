/*
 * CUE & LANE — online rooms over the existing Firebase Realtime Database (REST).
 * Namespace: /cue-and-lane/rooms/{CODE}   (nothing else in the database is touched)
 *
 *   rooms/{CODE}/meta        { game, mode, maxPlayers, hostId, hostName, status, createdAt, startSeq }
 *   rooms/{CODE}/players/{pid} { id, name, slot, ready, joinedAt, lastSeen }
 *   rooms/{CODE}/start       { seq, by, cfg, init, at }     (host → everyone: game begins / rematch)
 *   rooms/{CODE}/shot        { seq, by, k, p, at, r? }      (latest shot params + authoritative result)
 *   rooms/{CODE}/aim/{pid}   { a, p, s, v, t }              (live aim ghost, throttled)
 */

export const FB_BASE = 'https://card-game-e5dc6-default-rtdb.firebaseio.com';
export const ROOT = '/cue-and-lane/rooms';
export const NICK_KEY = 'cue_lane_nick_v1';
export const PID_KEY = 'cue_lane_pid_v1';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';       // no I / O / 0 / 1
const CODE_LEN = 4;

export class NetError extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
}

function url(path) { return FB_BASE + path + '.json'; }

async function request(path, opts = {}, timeoutMs = 7000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, timeoutMs);
  try {
    const res = await fetch(url(path), { cache: 'no-store', signal: ctrl.signal, ...opts });
    const text = await res.text();
    if (!res.ok) throw new NetError('http_' + res.status, 'firebase ' + res.status);
    if (!text) return null;
    try { return JSON.parse(text); } catch (_) { return null; }
  } catch (e) {
    if (e instanceof NetError) throw e;
    throw new NetError(e && e.name === 'AbortError' ? 'timeout' : 'offline', e && e.message ? e.message : 'network');
  } finally { clearTimeout(timer); }
}

const jsonHeaders = { 'Content-Type': 'application/json' };

export const fb = {
  get: (path, timeout) => request(path, { method: 'GET' }, timeout),
  put: (path, val, timeout) => request(path, { method: 'PUT', headers: jsonHeaders, body: JSON.stringify(val) }, timeout),
  patch: (path, val, timeout) => request(path, { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify(val) }, timeout),
  del: (path, timeout) => request(path, { method: 'DELETE' }, timeout),
  delKeepalive: (path) => {
    try { return fetch(url(path), { method: 'DELETE', keepalive: true }).catch(() => {}); }
    catch (_) { return Promise.resolve(); }
  },
};

/* ------------------------------ identity ------------------------------ */
export function randomNick() {
  const A = ['ACE', 'MAX', 'KIM', 'LEE', 'JAY', 'RAY', 'SUN', 'MOON', 'KAI', 'ZEN', 'RIO', 'NOA'];
  const a = A[Math.floor(Math.random() * A.length)];
  return `${a}${Math.floor(100 + Math.random() * 900)}`;
}
export function getNick() {
  let n = '';
  try { n = localStorage.getItem(NICK_KEY) || ''; } catch (_) {}
  if (!n) { n = randomNick(); try { localStorage.setItem(NICK_KEY, n); } catch (_) {} }
  return n;
}
export function setNick(n) {
  n = String(n || '').trim().slice(0, 12) || randomNick();
  try { localStorage.setItem(NICK_KEY, n); } catch (_) {}
  return n;
}
export function getPid() {
  let p = '';
  try { p = sessionStorage.getItem(PID_KEY) || ''; } catch (_) {}
  if (!p) {
    p = Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
    try { sessionStorage.setItem(PID_KEY, p); } catch (_) {}
  }
  return p;
}

function genCode() {
  let s = '';
  const buf = new Uint32Array(CODE_LEN);
  if (globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(buf);
  else for (let i = 0; i < CODE_LEN; i++) buf[i] = Math.floor(Math.random() * 1e9);
  for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[buf[i] % CODE_ALPHABET.length];
  return s;
}
export function normalizeCode(c) { return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); }

export function sortPlayers(players) {
  const arr = Object.values(players || {}).filter((p) => p && typeof p === 'object');
  arr.sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99) || (a.joinedAt || 0) - (b.joinedAt || 0));
  return arr;
}

/* ------------------------------ room actions ------------------------------ */
export async function createRoom({ name, game, mode, games, maxPlayers, teams, gameKind, title }) {
  const pid = getPid();
  const titleId = typeof title === 'string' ? title.slice(0, 32) : '';   // v2.0.5: equipped title banner shown in the room
  let code = null;
  for (let tries = 0; tries < 6; tries++) {
    const c = genCode();
    const existing = await fb.get(`${ROOT}/${c}/meta`, 6000);
    if (!existing) { code = c; break; }
  }
  if (!code) throw new NetError('code_busy', 'no free room code');
  const now = Date.now();
  const room = {
    meta: { game, mode, games: games || 1, maxPlayers, hostId: pid, hostName: name, status: 'lobby', createdAt: now, startSeq: 0, v: 1, teams: teams || null, gameKind: gameKind || 'solo' },
    players: { [pid]: { id: pid, name, title: titleId, slot: 0, ready: true, joinedAt: now, lastSeen: now } },
  };
  await fb.put(`${ROOT}/${code}`, room);
  return { code, pid, slot: 0 };
}

export async function joinRoom(code, name, title) {
  const pid = getPid();
  const titleId = typeof title === 'string' ? title.slice(0, 32) : '';
  const room = await fb.get(`${ROOT}/${code}`, 6000);
  if (!room || !room.meta) throw new NetError('no_room', 'room not found');
  if (room.players && room.players[pid]) {
    await fb.patch(`${ROOT}/${code}/players/${pid}`, { name, title: titleId, lastSeen: Date.now() });
    return { code, pid, slot: room.players[pid].slot };
  }
  if (room.meta.status !== 'lobby') throw new NetError('in_game', 'game already started');
  const players = sortPlayers(room.players);
  if (players.length >= (room.meta.maxPlayers || 2)) throw new NetError('full', 'room full');
  const used = new Set(players.map((p) => p.slot));
  let slot = 0; while (used.has(slot)) slot++;
  const now = Date.now();
  await fb.put(`${ROOT}/${code}/players/${pid}`, { id: pid, name, title: titleId, slot, ready: false, joinedAt: now, lastSeen: now });
  return { code, pid, slot };
}

export async function leaveRoom(code, pid, isHost) {
  if (!code) return;
  if (isHost) { await fb.del(`${ROOT}/${code}`); return; }
  // if I am the last player, remove the room too
  try {
    const players = await fb.get(`${ROOT}/${code}/players`, 5000);
    const rest = Object.keys(players || {}).filter((k) => k !== pid);
    if (!rest.length) { await fb.del(`${ROOT}/${code}`); return; }
  } catch (_) {}
  await fb.del(`${ROOT}/${code}/players/${pid}`);
  await fb.del(`${ROOT}/${code}/aim/${pid}`);
}

export async function heartbeat(code, pid) {
  await fb.patch(`${ROOT}/${code}/players/${pid}`, { lastSeen: Date.now() });
}
/** v2.0.5 — update my equipped title in an online room (so the lobby list reflects an equip change). */
export async function setPlayerTitle(code, pid, title) {
  await fb.patch(`${ROOT}/${code}/players/${pid}`, { title: typeof title === 'string' ? title.slice(0, 32) : '' });
}
export async function setReady(code, pid, ready) {
  await fb.patch(`${ROOT}/${code}/players/${pid}`, { ready });
}
/** team league: host assigns a player to a team (0-based team index) */
export async function setPlayerTeam(code, pid, team) {
  await fb.patch(`${ROOT}/${code}/players/${pid}`, { team });
}
export async function putAim(code, pid, d) {
  await fb.put(`${ROOT}/${code}/aim/${pid}`, d, 4000);
}
export async function clearAim(code, pid) {
  try { await fb.del(`${ROOT}/${code}/aim/${pid}`, 4000); } catch (_) {}
}
export async function putShot(code, shot) {
  await fb.put(`${ROOT}/${code}/shot`, shot);
}
export async function patchShotResult(code, r) {
  await fb.patch(`${ROOT}/${code}/shot`, { r });
}
export async function putStart(code, start) {
  // write the start first so every client switches on the same seq, then clear the previous shot/aim
  await fb.put(`${ROOT}/${code}/start`, start);
  await fb.patch(`${ROOT}/${code}/meta`, { status: 'playing', startSeq: start.seq });
  try { await fb.del(`${ROOT}/${code}/shot`); } catch (_) {}
  try { await fb.del(`${ROOT}/${code}/aim`); } catch (_) {}
}
export async function setStatus(code, status) {
  await fb.patch(`${ROOT}/${code}/meta`, { status });
}
export async function getRoom(code) { return fb.get(`${ROOT}/${code}`, 6000); }
export async function deleteRoom(code) { await fb.del(`${ROOT}/${code}`, 5000); }

/* ------------------------------ poll client ------------------------------ */
/**
 * Polls the whole room document and hands it to onRoom(room).
 * Poll period is owned by the caller through `getInterval()`.
 */
export class RoomClient {
  constructor({ code, pid, getInterval }) {
    this.code = code; this.pid = pid;
    this.getInterval = getInterval || (() => 400);
    this.onRoom = null; this.onError = null; this.onGone = null;
    this.active = false;
    this.fails = 0;
    this._timer = 0; this._busy = false;
  }
  start() {
    if (this.active) return;
    this.active = true; this.fails = 0;
    this._tick();
  }
  stop() {
    this.active = false;
    clearTimeout(this._timer); this._timer = 0;
  }
  kick() { if (this.active && !this._busy) { clearTimeout(this._timer); this._timer = setTimeout(() => this._tick(), 0); } }
  async _tick() {
    if (!this.active || this._busy) return;
    this._busy = true;
    let room = null, gone = false, err = null;
    try {
      room = await getRoom(this.code);
      if (room === null || (room && !room.meta)) gone = true;
    } catch (e) { err = e; }
    this._busy = false;
    if (!this.active) return;
    if (err) {
      this.fails++;
      this.onError && this.onError(this.fails, err);
      if (this.fails >= 6) { this.active = false; return; }
    } else if (gone) {
      this.active = false;
      this.onGone && this.onGone();
      return;
    } else {
      this.fails = 0;
      this.onRoom && this.onRoom(room);
    }
    if (!this.active) return;
    const ms = this.fails > 0 ? Math.min(2500, 300 * this.fails) : this.getInterval();
    this._timer = setTimeout(() => this._tick(), ms);
  }
}
