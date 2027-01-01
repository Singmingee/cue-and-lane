/*
 * CUE & LANE — Web Audio manager (real CC0 / CC BY recordings, first-touch unlock,
 * speed-driven volume & pitch, looping roll/ambience, mute toggle).
 */

const SFX = {
  // pool
  pool_cue: 'assets/sfx/pool_cue.mp3',
  pool_break: 'assets/sfx/pool_break.mp3',
  pool_clack_weak: 'assets/sfx/pool_clack_weak.mp3',
  pool_clack_med: 'assets/sfx/pool_clack_med.mp3',
  pool_clack_strong: 'assets/sfx/pool_clack_strong.mp3',
  pool_clack_single: 'assets/sfx/pool_clack_single.mp3',
  pool_cushion: 'assets/sfx/pool_cushion.mp3',
  pool_pocket: 'assets/sfx/pool_pocket.mp3',
  pool_chalk: 'assets/sfx/pool_chalk.mp3',
  pool_rack: 'assets/sfx/pool_rack.mp3',
  amb_pool: 'assets/sfx/amb_pool.mp3',
  // bowling
  bowl_strike: 'assets/sfx/bowl_strike.mp3',
  bowl_pin_hit: 'assets/sfx/bowl_pin_hit.mp3',
  bowl_pin_knock: 'assets/sfx/bowl_pin_knock.mp3',
  bowl_pins_fx: 'assets/sfx/bowl_pins_fx.mp3',
  bowl_gutter: 'assets/sfx/bowl_gutter.mp3',
  bowl_sweep: 'assets/sfx/bowl_sweep.mp3',
  bowl_fanfare: 'assets/sfx/bowl_fanfare.mp3',
  amb_bowling: 'assets/sfx/amb_bowling.mp3',
  bowl_machine_loop: 'assets/sfx/bowl_machine_loop.wav',
  bowl_roll_loop: 'assets/sfx/bowl_roll_loop.wav',
  ann_strike: 'assets/sfx/ann_strike.mp3',
  ann_spare: 'assets/sfx/ann_spare.mp3',
  ann_gutter: 'assets/sfx/ann_gutter.mp3',
  ann_victory: 'assets/sfx/ann_victory.mp3',
  ann_reset: 'assets/sfx/ann_reset.mp3',
  ann_game_over: 'assets/sfx/ann_game_over.mp3',
  // ui
  ui_click: 'assets/sfx/ui_click.mp3',
  ui_confirm: 'assets/sfx/ui_confirm.mp3',
  ui_back: 'assets/sfx/ui_back.mp3',
  ui_select: 'assets/sfx/ui_select.mp3',
  ui_error: 'assets/sfx/ui_error.mp3',
  ui_powerup: 'assets/sfx/ui_powerup.mp3',
  ui_glitch: 'assets/sfx/ui_glitch.mp3',
  arcade_bleep: 'assets/sfx/arcade_bleep.mp3',
  hit_plate: 'assets/sfx/hit_plate.mp3',
};

export const CRT_SOUNDS = {
  strike: ['ann_strike', 'bowl_strike', 'ui_powerup'],
  double: ['ann_strike', 'bowl_fanfare'],
  turkey: ['ann_strike', 'bowl_fanfare', 'ui_powerup'],
  spare: ['ann_spare', 'ui_confirm'],
  gutter: ['ann_gutter', 'ui_error'],
  split: ['ui_glitch', 'ann_reset'],
};

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.loading = {};
    this.master = null;
    this.muted = false;
    this.loops = {}; // name -> {src, gain, filter}
    this.unlocked = false;
    this.volume = 0.9;
  }

  unlock() {
    if (this.unlocked) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
      this.unlocked = true;
      this._preload();
    } catch (e) { console.warn('Audio unavailable', e); }
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  async _preload() {
    const names = Object.keys(SFX);
    // load in small parallel batches
    for (let i = 0; i < names.length; i += 6) {
      await Promise.all(names.slice(i, i + 6).map((n) => this._load(n)));
    }
  }

  _load(name) {
    if (this.buffers[name]) return Promise.resolve(this.buffers[name]);
    if (this.loading[name]) return this.loading[name];
    const url = SFX[name]; if (!url) return Promise.resolve(null);
    this.loading[name] = fetch(url).then((r) => r.arrayBuffer()).then((buf) => new Promise((res, rej) => {
      this.ctx.decodeAudioData(buf, (ab) => { this.buffers[name] = ab; res(ab); }, rej);
    })).catch(() => null);
    return this.loading[name];
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.02);
  }

  play(name, opts = {}) {
    if (!this.unlocked || !this.ctx) return;
    this.resume();
    const buf = this.buffers[name];
    if (!buf) { this._load(name); return; }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1;
    const g = this.ctx.createGain();
    g.gain.value = Math.max(0, Math.min(1.5, opts.volume ?? 0.8));
    src.connect(g); g.connect(opts.bus || this.master);
    src.start(this.ctx.currentTime + (opts.delay ?? 0));
  }

  /** Play a sequence of named sounds with small delays. */
  playSeq(names, opts = {}) {
    names.forEach((n, i) => setTimeout(() => this.play(n, opts[i] || opts), i * (opts.gap ?? 140)));
  }

  startLoop(name, opts = {}) {
    if (!this.unlocked || !this.ctx) return;
    this.resume();
    this.stopLoop(name);
    const buf = this.buffers[name];
    if (!buf) { this._load(name).then(() => { if (opts.wanted) this.startLoop(name, opts); }); return; }
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    src.playbackRate.value = opts.rate ?? 1;
    const g = this.ctx.createGain(); g.gain.value = opts.gain ?? 0.5;
    src.connect(g); g.connect(this.master);
    src.start();
    this.loops[name] = { src, gain: g, target: opts.gain ?? 0.5 };
  }

  updateLoop(name, { rate, gain } = {}) {
    const l = this.loops[name]; if (!l) return;
    if (rate !== undefined) l.src.playbackRate.setTargetAtTime(Math.max(0.3, Math.min(3, rate)), this.ctx.currentTime, 0.05);
    if (gain !== undefined) l.gain.gain.setTargetAtTime(Math.max(0, gain), this.ctx.currentTime, 0.08);
  }

  stopLoop(name, fade = 0.12) {
    const l = this.loops[name]; if (!l) return;
    const t = this.ctx.currentTime;
    try { l.gain.gain.setTargetAtTime(0, t, fade / 3); l.src.stop(t + fade + 0.05); } catch (e) { /* already stopped */ }
    delete this.loops[name];
  }

  stopAllLoops() { for (const n of Object.keys(this.loops)) this.stopLoop(n); }
}
