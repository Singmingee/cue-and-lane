/*
 * CUE & LANE — Web Audio manager (v1.1)
 *  - Real CC0 / CC BY recordings; first-touch unlock that also survives iPad Safari
 *    (context resume on pointerdown/touchstart + a silent buffer kick).
 *  - Every buffer preloads in parallel; a play() or startLoop() that arrives before its buffer
 *    is decoded is queued and fires the moment the buffer lands (v1.0 dropped those silently —
 *    that is why ball roll / pin crashes were often silent).
 *  - No background music / field-recording ambience is auto-played. `setBGM(url)` is an empty hook
 *    reserved for the user's own MP3s later.
 */

export const SFX = {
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
  // bowling
  bowl_strike: 'assets/sfx/bowl_strike.mp3',
  bowl_pin_hit: 'assets/sfx/bowl_pin_hit.mp3',
  bowl_pin_knock: 'assets/sfx/bowl_pin_knock.mp3',
  bowl_pins_fx: 'assets/sfx/bowl_pins_fx.mp3',
  bowl_gutter: 'assets/sfx/bowl_gutter.mp3',
  // ---- v1.3 sound fix ----
  // REMOVED (never loaded, never played): bowl_sweep (420 Hz whirring tone "위이이잉"),
  // bowl_machine_loop.wav (160 Hz engine-like drone / rms 0.36), bowl_return_loop & pool_return_loop.
  // Only the quiet lane rolling loop (bowl_roll_loop) is left, and it plays ONLY while the thrown ball
  // is actually rolling (see LOOP_ALLOW + bowling-scene update()).
  bowl_roll_loop: 'assets/sfx/bowl_roll_loop.wav',
  // v1.3: the OpenGameArt "Announcer Voice Pack" yelling voices were REMOVED (too loud / startling).
  // Result sounds are now soft, refined arcade chimes / bell fanfares built from Kenney CC0 UI chimes
  // (Interface Sounds: confirmation_001/003/004, glass_001/002/006; Digital/Interface drop + question tones).
  jingle_strike: 'assets/sfx/jingle_strike.mp3',
  jingle_double: 'assets/sfx/jingle_double.mp3',
  jingle_turkey: 'assets/sfx/jingle_turkey.mp3',
  jingle_spare: 'assets/sfx/jingle_spare.mp3',
  jingle_gutter: 'assets/sfx/jingle_gutter.mp3',
  jingle_split: 'assets/sfx/jingle_split.mp3',
  jingle_victory: 'assets/sfx/jingle_victory.mp3',
  jingle_gameover: 'assets/sfx/jingle_gameover.mp3',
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
  // ---- v1.4 layered real one-shots ----
  pool_tip: 'assets/sfx/pool_tip.mp3',
  pool_clack_hi: 'assets/sfx/pool_clack_hi.mp3',
  pool_cushion_heavy: 'assets/sfx/pool_cushion_heavy.mp3',
  pool_pocket_drop: 'assets/sfx/pool_pocket_drop.mp3',
  bowl_crack: 'assets/sfx/bowl_crack.mp3',
  bowl_scatter_a: 'assets/sfx/bowl_scatter_a.mp3',
  bowl_scatter_b: 'assets/sfx/bowl_scatter_b.mp3',
  bowl_scatter_c: 'assets/sfx/bowl_scatter_c.mp3',
  bowl_gutter_thud: 'assets/sfx/bowl_gutter_thud.mp3',
};

/**
 * v1.3 — result sounds are clean, soft arcade chimes (Kenney CC0 bell chimes) instead of the old announcer
 * voice pack. `JINGLE_VOL` is the play gain used by the scenes (≈0.5, well under the pin-crash SFX).
 */
export const CRT_SOUNDS = {
  strike: ['jingle_strike'],
  double: ['jingle_double'],
  turkey: ['jingle_turkey'],
  spare: ['jingle_spare'],
  gutter: ['jingle_gutter'],
  split: ['jingle_split'],
};
export const JINGLE_VOL = 0.5;

/* v1.3: continuous loops that are permitted at all (rolling ball on the lane only). */
export const LOOP_ALLOW = { bowl_roll_loop: true };

/** v1.5 — the user said the SFX felt too loud. Master SFX gain is scaled to 0.5× of the v1.4 level
 *  (0.9 → 0.45): every one-shot, jingle and the lane roll loop pass through this master gain, then the
 *  compressor + brick-wall limiter stay in place, so nothing can spike and nothing startles. */
export const SFX_MASTER = 0.5;
export const SFX_BASE_VOLUME = 0.9;


export class AudioManager {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.loading = {};
    this.failed = {};
    this.master = null;
    this.comp = null;
    this.voiceEnds = [];   // v1.2: simultaneous one-shot voice cap (12)
    this.muted = false;
    this.loops = {};       // name -> { src, gain, rate, target }
    this.loopWanted = {};  // name -> opts (starts as soon as its buffer is decoded)
    this.pendingPlays = []; // { name, opts, at } waiting on decode
    this.unlocked = false;
    this.volume = SFX_BASE_VOLUME * SFX_MASTER;   // v1.5: 0.9 → 0.45 (≈0.5× softer master SFX gain)
    this.stats = { played: 0, byName: {}, decoded: 0, failed: 0, loopsStarted: 0 };
    this._bindResume();
  }

  _bindResume() {
    if (typeof window === 'undefined') return;
    const kick = () => { this.unlock(); this.resume(); };
    window.addEventListener('pointerdown', kick, { passive: true, capture: true });
    window.addEventListener('touchstart', kick, { passive: true, capture: true });
    window.addEventListener('keydown', kick, { passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.resume(); });
  }

  unlock() {
    if (this.unlocked) { this.resume(); return; }
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      // v1.2 master chain: sources → master gain → compressor → destination (benchmark P1-12)
      try {
        this.comp = this.ctx.createDynamicsCompressor();
        this.comp.threshold.value = -12; this.comp.knee.value = 12; this.comp.ratio.value = 4;
        this.comp.attack.value = 0.004; this.comp.release.value = 0.18;
        this.master.connect(this.comp);
        // v1.3: brick-wall peak limiter after the compressor so no one-shot can ever spike (no startling jumps)
        try {
          this.limiter = this.ctx.createDynamicsCompressor();
          this.limiter.threshold.value = -4; this.limiter.knee.value = 0; this.limiter.ratio.value = 20;
          this.limiter.attack.value = 0.002; this.limiter.release.value = 0.10;
          this.comp.connect(this.limiter); this.limiter.connect(this.ctx.destination);
        } catch (_) { this.comp.connect(this.ctx.destination); }
      } catch (_) { this.master.connect(this.ctx.destination); }
      this.unlocked = true;
      // iOS Safari: play a 1-sample silent buffer inside the gesture to fully open the output
      try {
        const b = this.ctx.createBuffer(1, 1, 22050);
        const s = this.ctx.createBufferSource(); s.buffer = b; s.connect(this.ctx.destination); s.start(0);
      } catch (_) {}
      this.resume();
      this._preload();
    } catch (e) { console.warn('[audio] unavailable', e); }
  }

  resume() {
    if (this.ctx && this.ctx.state !== 'running') { try { this.ctx.resume(); } catch (_) {} }
  }

  _preload() { this._ensureAll(); }

  _ensureAll() {
    for (const n of Object.keys(SFX)) {
      if (this.buffers[n] || this.loading[n] || this.failed[n]) continue;
      this._ensure(n);
    }
  }

  _ensure(name) {
    if (this.buffers[name]) return Promise.resolve(this.buffers[name]);
    if (this.failed[name]) return Promise.resolve(null);
    if (this.loading[name]) return this.loading[name];
    const url = SFX[name]; if (!url || !this.ctx) return Promise.resolve(null);
    this.loading[name] = fetch(url)
      .then((r) => { if (!r.ok) throw new Error('http ' + r.status); return r.arrayBuffer(); })
      .then((buf) => new Promise((res, rej) => {
        try {
          const p = this.ctx.decodeAudioData(buf, (ab) => res(ab), (err) => rej(err || new Error('decode')));
          if (p && p.then) p.then(res, rej);
        } catch (e) { rej(e); }
      }))
      .then((ab) => {
        this.buffers[name] = ab; this.stats.decoded++;
        delete this.loading[name];
        this._flush(name);
        return ab;
      })
      .catch((e) => {
        this.failed[name] = true; this.stats.failed++;
        console.warn('[audio] load failed:', name, e && e.message ? e.message : e);
        delete this.loading[name];
        return null;
      });
    return this.loading[name];
  }

  /** fire queued plays / wanted loops once a buffer has arrived */
  _flush(name) {
    for (let i = this.pendingPlays.length - 1; i >= 0; i--) {
      const p = this.pendingPlays[i];
      if (p.name === name) { this.pendingPlays.splice(i, 1); this._playNow(name, p.opts); }
    }
    const w = this.loopWanted[name];
    if (w) { delete this.loopWanted[name]; this._startLoopNow(name, w); }
  }

  setMuted(m) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.02);
  }

  play(name, opts = {}) {
    if (!this.unlocked || !this.ctx) return;
    this.resume();
    const buf = this.buffers[name];
    if (!buf) {
      if (!this.failed[name]) {
        if (this.pendingPlays.length < 24) this.pendingPlays.push({ name, opts });
        this._ensure(name);
      }
      return;
    }
    this._playNow(name, opts);
  }

  /** v1.3: final one-shot gain (clamped 0..1.5). No voice multiplier is needed any more — all result sounds are gentle chimes. */
  effectiveVolume(name, opts = {}) {
    return Math.max(0, Math.min(1.5, opts.volume ?? 0.8));
  }

  _playNow(name, opts = {}) {
    try {
      const buf = this.buffers[name];
      if (!buf) return;
      // v1.2: cap simultaneous one-shot voices at 12 (oldest is stolen)
      const now = this.ctx.currentTime;
      this.voiceEnds = this.voiceEnds.filter((v) => v.end > now);
      if (this.voiceEnds.length >= 12) this.voiceEnds.shift();
      const rate0 = Math.max(0.5, Math.min(2.5, opts.rate ?? 1));
      this.voiceEnds.push({ end: now + Math.max(0.05, (buf.duration || 0.3) / rate0) });
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate0;
      const g = this.ctx.createGain();
      g.gain.value = this.effectiveVolume(name, opts);
      // v1.4: optional per-shot low-pass so hit brightness tracks impact strength (soft taps are duller, breaks crack)
      if (opts.cutoff) {
        try {
          const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.6;
          f.frequency.value = Math.max(200, Math.min(18000, opts.cutoff));
          src.connect(f); f.connect(g);
        } catch (_) { src.connect(g); }
      } else src.connect(g);
      g.connect(opts.bus || this.master);
      src.start(this.ctx.currentTime + (opts.delay ?? 0));
      this.stats.played++; this.stats.byName[name] = (this.stats.byName[name] || 0) + 1;
    } catch (e) { console.warn('[audio] play failed', name, e); }
  }

  startLoop(name, opts = {}) {
    // v1.3: hard allowlist — the ONLY continuous loop allowed is the lane rolling rumble of a thrown ball.
    // No motor / sweep / return / ambience loops can ever be started (no "위이이잉" · no engine drone).
    if (!LOOP_ALLOW[name]) return;
    if (!this.unlocked || !this.ctx) {
      // remember it so the very first gesture still produces the sound
      this.loopWanted[name] = opts;
      return;
    }
    this.resume();
    const buf = this.buffers[name];
    if (!buf) {
      this.loopWanted[name] = opts;      // v1.1 fix: was dropped unless opts.wanted was set
      this._ensure(name);
      return;
    }
    this._startLoopNow(name, opts);
  }

  _startLoopNow(name, opts = {}) {
    if (!LOOP_ALLOW[name]) return;
    if (!this.ctx) return;
    const buf = this.buffers[name]; if (!buf) return;
    this.stopLoop(name, 0.01);
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      src.playbackRate.value = opts.rate ?? 1;
      // v1.2: per-loop lowpass filter (distance feel for the roll loop — benchmark P0-14)
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass'; filter.Q.value = 0.7;
      filter.frequency.value = Math.max(80, Math.min(18000, opts.cutoff ?? 18000));
      const g = this.ctx.createGain(); g.gain.value = opts.gain ?? 0.5;
      src.connect(filter); filter.connect(g); g.connect(this.master);
      src.start();
      this.loops[name] = { src, gain: g, filter, target: opts.gain ?? 0.5 };
      this.stats.loopsStarted++;
    } catch (e) { console.warn('[audio] loop failed', name, e); }
  }

  updateLoop(name, { rate, gain, cutoff } = {}) {
    const l = this.loops[name]; if (!l || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (rate !== undefined) l.src.playbackRate.setTargetAtTime(Math.max(0.3, Math.min(3, rate)), t, 0.05);
    if (gain !== undefined) l.gain.gain.setTargetAtTime(Math.max(0, gain), t, 0.08);
    if (cutoff !== undefined && l.filter) l.filter.frequency.setTargetAtTime(Math.max(80, Math.min(18000, cutoff)), t, 0.06);
  }

  stopLoop(name, fade = 0.12) {
    const l = this.loops[name]; if (!l) return;
    delete this.loops[name];
    delete this.loopWanted[name];
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    try { l.gain.gain.setTargetAtTime(0, t, Math.max(0.005, fade / 3)); l.src.stop(t + fade + 0.05); } catch (e) { /* already stopped */ }
  }

  stopAllLoops() { for (const n of Object.keys(this.loops)) this.stopLoop(n); for (const n of Object.keys(this.loopWanted)) delete this.loopWanted[n]; }

  /**
   * v1.1 hook reserved for the user's own BGM MP3 files. Never called automatically:
   * background music / field ambience is OFF until a track is set here later.
   */
  setBGM(url, opts = {}) { this.bgm = url ? { url, ...opts } : null; return this.bgm; }
}
