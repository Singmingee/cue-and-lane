/*
 * CUE & LANE — retro CRT scoreboard + hilarious big-screen animations
 * (STRIKE / DOUBLE / TURKEY / SPARE / GUTTER / SPLIT) using the OpenGameArt
 * PS2 BowlingGUI logo bitmaps + Kenney particle sprites, all drawn on Canvas 2D.
 */

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** duration (s) of every gag show — shared with the bowling scene's monitor zoom timing */
export const SHOW_DUR = { strike: 3.1, double: 3.0, turkey: 3.6, spare: 2.8, gutter: 2.8, split: 2.6 };
const easeOutBack = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeInCubic = (t) => t * t * t;
const lerp = (a, b, t) => a + (b - a) * t;
const rnd = (a, b) => a + Math.random() * (b - a);

function loadImg(src) {
  return new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
}

/** Classic bowling pin silhouette path in local coords: base at (0,0), top at (0,-h). */
function pinPath(ctx, h) {
  const w = h * 0.36;
  ctx.beginPath();
  ctx.moveTo(-w * 0.36, 0);
  ctx.bezierCurveTo(-w * 0.72, 0, -w * 0.86, -h * 0.16, -w * 0.74, -h * 0.34);
  ctx.bezierCurveTo(-w * 0.55, -h * 0.52, -w * 0.24, -h * 0.58, -w * 0.25, -h * 0.72);
  ctx.bezierCurveTo(-w * 0.46, -h * 0.78, -w * 0.42, -h * 0.98, 0, -h);
  ctx.bezierCurveTo(w * 0.42, -h * 0.98, w * 0.46, -h * 0.78, w * 0.25, -h * 0.72);
  ctx.bezierCurveTo(w * 0.24, -h * 0.58, w * 0.55, -h * 0.52, w * 0.74, -h * 0.34);
  ctx.bezierCurveTo(w * 0.86, -h * 0.16, w * 0.72, 0, w * 0.36, 0);
  ctx.closePath();
}

export class CRT {
  constructor() {
    this.panelEl = null;
    this.scoreCanvas = null;
    this.bigEl = null;
    this.canvas = null;
    this.ctx = null;
    this.imgs = {};
    this.anim = null;
    this.particles = [];
    this.time = 0;
    this.onSound = null;
    this.flash = 0;
    this.shake = 0;
    this.ticker = '';
    this.scanCanvas = null;
  }

  async init() {
    this.panelEl = document.getElementById('crt-panel');
    this.scoreCanvas = document.getElementById('crt-score');
    this.bigEl = document.getElementById('crt-big');
    this.canvas = document.getElementById('crt-big-canvas');
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    const files = {
      strike: 'assets/ui/M_Strike.png', spare: 'assets/ui/M_Spare.png', turkey: 'assets/ui/M_Turkey.png',
      gutter: 'assets/ui/M_Gutter.png', double: 'assets/ui/M_Double.png',
      star0: 'assets/fx/star_01.png', star1: 'assets/fx/star_02.png', star2: 'assets/fx/star_03.png', star3: 'assets/fx/star_04.png',
      star4: 'assets/fx/star_05.png', star5: 'assets/fx/star_06.png', star6: 'assets/fx/star_07.png',
      spark: 'assets/fx/spark_04.png', flare: 'assets/fx/flare_01.png', light: 'assets/fx/light_01.png',
      twirl: 'assets/fx/twirl_01.png', smoke: 'assets/fx/smoke_04.png', flame: 'assets/fx/flame_01.png', magic: 'assets/fx/magic_02.png',
    };
    const entries = await Promise.all(Object.entries(files).map(async ([k, u]) => [k, await loadImg(u)]));
    for (const [k, im] of entries) this.imgs[k] = im;
    // scanline pattern
    const sc = document.createElement('canvas'); sc.width = 4; sc.height = 4;
    const c2 = sc.getContext('2d'); c2.fillStyle = 'rgba(0,0,0,0.22)'; c2.fillRect(0, 2, 4, 2);
    this.scanCanvas = sc;
  }

  /* ============================ CRT scoreboard ============================ */
  /** Draw the 660×400 logical scoreboard into any 2D context already transformed to that space. */
  drawScoreTo(ctx, state) {
    const W = 660, H = 400;
    // CRT tube background
    const g = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.62);
    g.addColorStop(0, '#0d2b20'); g.addColorStop(0.65, '#071711'); g.addColorStop(1, '#020705');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(120,255,180,0.10)'; ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 22) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 22) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.textBaseline = 'middle';
    const neon = (color, blur = 10) => { ctx.shadowColor = color; ctx.shadowBlur = blur; ctx.fillStyle = color; };
    if (!state) return;
    if (state.mode === 'spare') { this._drawSpareScore(ctx, W, H, state, neon); }
    else this._drawClassicScore(ctx, W, H, state, neon);
    // scanlines + glass glare
    ctx.shadowBlur = 0; ctx.fillStyle = ctx.createPattern(this.scanCanvas, 'repeat'); ctx.fillRect(0, 0, W, H);
    const gl = ctx.createLinearGradient(0, 0, 0, H * 0.45); gl.addColorStop(0, 'rgba(255,255,255,0.08)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gl; ctx.fillRect(0, 0, W, H * 0.45);
  }

  drawScore(state) {
    const cv = this.scoreCanvas; if (!cv) return;
    const ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(cv.width / 660, 0, 0, cv.height / 400, 0, 0);
    this.drawScoreTo(ctx, state);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  _drawClassicScore(ctx, W, H, state, neon) {
    // header
    neon('#8dffc4', 8); ctx.font = 'bold 22px "Courier New", monospace'; ctx.textAlign = 'left';
    ctx.fillText('CUE & LANE  BOWLING', 22, 26);
    ctx.textAlign = 'right'; neon('#ffe066', 8);
    ctx.fillText(`GAME ${state.game || 1}/${state.games || 1}  FRAME ${Math.min(10, state.frame + 1)}/10`, W - 22, 26);
    ctx.shadowBlur = 0;
    // table
    const left = 20, top = 48, nameW = 108, frameW = 47, rollH = 24, scoreH = 30, rowH = 56;
    const x0 = left + nameW;
    // frame numbers
    ctx.font = 'bold 15px "Courier New", monospace'; ctx.textAlign = 'center';
    for (let f = 0; f < 10; f++) {
      const fx = x0 + f * frameW;
      const active = state.turnPlayer === state.turn && f === state.frame && !state.done;
      neon(active ? '#ffe066' : 'rgba(150,255,200,0.65)', active ? 8 : 0);
      ctx.fillText(String(f + 1), fx + frameW / 2, top + 8);
    }
    ctx.shadowBlur = 0;
    for (let p = 0; p < state.players.length; p++) {
      const ry = top + 20 + p * rowH;
      const active = p === state.turn && !state.done;
      ctx.fillStyle = active ? 'rgba(255,224,102,0.16)' : 'rgba(0,0,0,0.28)';
      ctx.fillRect(left - 6, ry, nameW + frameW * 10 + 6, rowH - 4);
      if (active) { ctx.strokeStyle = '#ffe066'; ctx.lineWidth = 2; ctx.shadowColor = '#ffe066'; ctx.shadowBlur = 10; ctx.strokeRect(left - 6, ry, nameW + frameW * 10 + 6, rowH - 4); ctx.shadowBlur = 0; }
      neon(active ? '#ffe066' : '#9dffc9', active ? 8 : 3);
      ctx.font = 'bold 19px "Courier New", monospace'; ctx.textAlign = 'left';
      ctx.fillText(state.players[p], left, ry + 17);
      ctx.font = 'bold 20px "Courier New", monospace'; ctx.textAlign = 'center'; neon(p === 0 ? '#7fd1ff' : '#ff9f7f', 6);
      ctx.fillText(String(state.totals[p] ?? 0), left + 44, ry + 40);
      ctx.shadowBlur = 0;
      // rolls & cumulative
      for (let f = 0; f < 10; f++) {
        const fx = x0 + f * frameW;
        const fr = (state.rolls[p] && state.rolls[p][f]) || [];
        ctx.strokeStyle = 'rgba(120,255,180,0.22)'; ctx.lineWidth = 1;
        ctx.strokeRect(fx, ry, frameW, rowH - 4);
        ctx.beginPath(); ctx.moveTo(fx, ry + rollH); ctx.lineTo(fx + frameW, ry + rollH); ctx.stroke();
        // marks
        const marks = [];
        for (let i = 0; i < fr.length; i++) {
          const v = fr[i];
          let ch = String(v);
          if (f < 9) {
            if (i === 0 && v === 10) ch = 'X';
            else if (i === 1 && fr[0] + v === 10) ch = '/';
            else if (v === 0) ch = '-';
          } else {
            if (v === 10) ch = 'X';
            else if (i === 1 && fr[0] !== 10 && fr[0] + v === 10) ch = '/';
            else if (i === 2 && fr[1] !== 10 && fr[0] === 10 && fr[1] + v === 10) ch = '/';
            else if (v === 0) ch = '-';
          }
          marks.push({ ch, x: fx + frameW * ((i + 0.5) / (f === 9 ? 3 : 2)) });
        }
        neon('#f3ffe9', 4); ctx.font = 'bold 17px "Courier New", monospace';
        for (const m of marks) ctx.fillText(m.ch, m.x, ry + rollH / 2 + 1);
        ctx.shadowBlur = 0;
        const sc = state.frameScores[p] ? state.frameScores[p][f] : null;
        if (sc !== null && sc !== undefined) { neon('#8dffc4', 5); ctx.font = 'bold 18px "Courier New", monospace'; ctx.fillText(String(sc), fx + frameW / 2, ry + rollH + scoreH / 2 + 1); ctx.shadowBlur = 0; }
      }
    }
    // footer message ticker
    const msg = state.message || '';
    neon('#ffe066', 8); ctx.font = 'bold 21px "Courier New", monospace'; ctx.textAlign = 'center';
    ctx.fillText(msg.slice(0, 36), W / 2, H - 30);
    // player tag
    ctx.shadowBlur = 0; ctx.font = 'bold 15px "Courier New", monospace'; ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(150,255,200,0.75)'; ctx.fillText(state.turnName, W - 22, H - 52);
    // multi-game grand total + average (left bottom)
    if (state.grandTotals) {
      ctx.textAlign = 'left'; ctx.fillStyle = '#d8a454'; ctx.font = 'bold 15px "Courier New", monospace';
      const agg = state.grandTotals.map((v, i) => `${(state.players[i] || '').slice(0, 7)} ${v}`).join('  ·  ');
      ctx.fillText(`TOTAL  ${agg}`, 22, H - 52);
      if ((state.games || 1) > 1) {
        ctx.fillStyle = 'rgba(216,164,84,0.8)'; ctx.font = 'bold 13px "Courier New", monospace';
        ctx.fillText(`GAME ${state.game || 1} / ${state.games}`, 22, H - 32);
      }
    }
  }

  _drawSpareScore(ctx, W, H, state, neon) {
    neon('#8dffc4', 8); ctx.font = 'bold 22px "Courier New", monospace'; ctx.textAlign = 'left';
    ctx.fillText('SPARE CHALLENGE', 22, 26);
    neon('#ffe066', 8); ctx.textAlign = 'right'; ctx.fillText(`STAGE ${Math.min(5, state.stage + 1)}/5`, W - 22, 26);
    ctx.shadowBlur = 0;
    // 5 stage cells
    for (let s = 0; s < 5; s++) {
      const x = 26 + s * 124, y = 52, w = 112, h = 56;
      const cur = s === state.stage && !state.done;
      ctx.fillStyle = state.stageResults[s] === true ? 'rgba(80,255,140,0.22)' : state.stageResults[s] === false ? 'rgba(255,90,90,0.18)' : 'rgba(0,0,0,0.3)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = cur ? '#ffe066' : 'rgba(120,255,180,0.3)'; ctx.lineWidth = cur ? 3 : 1; ctx.strokeRect(x, y, w, h);
      neon('#bfffe0', 4); ctx.font = 'bold 16px "Courier New", monospace'; ctx.textAlign = 'center';
      ctx.fillText(`#${s + 1}`, x + w / 2, y + 18); ctx.shadowBlur = 0;
      ctx.font = 'bold 26px "Courier New", monospace'; neon(state.stageResults[s] === true ? '#7dff9a' : state.stageResults[s] === false ? '#ff7d7d' : '#9dffc9', 8);
      ctx.fillText(state.stageResults[s] === true ? 'O' : state.stageResults[s] === false ? 'X' : '-', x + w / 2, y + 40); ctx.shadowBlur = 0;
    }
    // pin diagram (top view) of the standing pins
    neon('#9dffc9', 6); ctx.font = 'bold 18px "Courier New", monospace'; ctx.textAlign = 'left';
    ctx.fillText(`${state.stageName || ''} — 남은 핀 ${state.pinMap.filter(Boolean).length}개`, 26, 138);
    ctx.shadowBlur = 0;
    const cxp = W * 0.32, cyp = 238, sp = 30;
    const spots = [[0, 0], [-0.5, 1], [0.5, 1], [-1, 2], [0, 2], [1, 2], [-1.5, 3], [-0.5, 3], [0.5, 3], [1.5, 3]];
    for (let i = 0; i < 10; i++) {
      const id = i + 1; const [sx, sz] = spots[i];
      const x = cxp + sx * sp * 0.866 * 2 * 0.9, y = cyp - sz * sp * 0.5 + 34;
      const standing = state.pinMap[i];
      ctx.beginPath(); ctx.arc(x, y, 11, 0, TAU);
      ctx.fillStyle = standing ? '#d8ffe9' : 'rgba(20,40,32,0.9)'; ctx.fill();
      ctx.strokeStyle = standing ? '#8dffc4' : 'rgba(120,255,180,0.25)'; ctx.lineWidth = 2; ctx.stroke();
      if (standing) { ctx.fillStyle = '#0a2b1e'; ctx.font = 'bold 11px monospace'; ctx.textAlign = 'center'; ctx.fillText(String(id), x, y + 1); }
    }
    // right: message / ball indicator
    ctx.textAlign = 'left'; neon('#ffe066', 8); ctx.font = 'bold 22px "Courier New", monospace';
    ctx.fillText(state.message || '', W * 0.52, 300);
    ctx.shadowBlur = 0; neon('#9dffc9', 4); ctx.font = 'bold 18px "Courier New", monospace';
    ctx.fillText(`볼 ${state.ballInFrame + 1}/2`, W * 0.52, 340);
    ctx.fillText(`성공 ${state.stageResults.filter(Boolean).length}/5`, W * 0.52, 372);
  }

  /* ============================ big funny animations ============================ */
  durationOf(kind) { return SHOW_DUR[kind] || 2.8; }

  play(kind) {
    const dur = this.durationOf(kind);
    this.anim = { kind, t: 0, dur };
    this.particles = [];
    this.flash = 1; this.shake = 1;
    if (kind === 'strike' || kind === 'double' || kind === 'turkey') this._burst(120);
    if (kind === 'spare') this._burst(60, true);
    this.onSound && this.onSound('big:' + kind);
  }

  stop() { this.anim = null; }

  _burst(n, sparkle = false) {
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * TAU, sp = rnd(90, 520);
      this.particles.push({
        x: rnd(0.15, 0.85) * 1000, y: rnd(0.2, 0.6) * 560, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 80,
        life: rnd(0.7, 1.9), age: 0, size: rnd(16, 52), rot: Math.random() * TAU, vr: rnd(-6, 6),
        img: sparkle ? ['star0', 'star3', 'star5', 'magic'][i % 4] : ['star0', 'star1', 'star2', 'star3', 'star4', 'star5', 'star6', 'spark', 'flare'][i % 9],
        color: ['#ffd166', '#ff7b54', '#7dff9a', '#7fd1ff', '#ff8ad8'][i % 5],
      });
    }
  }

  update(dt) {
    if (!this.anim) return;
    const a = this.anim; a.t += dt;
    if (a.t >= a.dur) this.stop();
  }

  /** v1.1: draw the running show straight onto the bowling alley's 3D monitor glass (any size). */
  renderShowTo(ctx, W, H) {
    if (!this.anim) return false;
    ctx.save();
    ctx.setTransform(W / 1000, 0, 0, H / 560, 0, 0);
    try { this._render(1 / 60, ctx, 1000, 560); } catch (e) { /* never break the game for a draw error */ }
    ctx.restore();
    return true;
  }

  _render(dt, ctx, W, H) {
    const a = this.anim; const t = a.t, dur = a.dur;
    const S = W / 1000;
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    // CRT background
    ctx.fillStyle = '#04060a'; ctx.fillRect(0, 0, W, H);
    // shake
    if (this.shake > 0) {
      const s = this.shake * (a.kind === 'gutter' || a.kind === 'split' ? 3 : 12) * S;
      ctx.translate(rnd(-s, s), rnd(-s, s));
      this.shake = Math.max(0, this.shake - dt * 2.2);
    }
    // background glow
    const hue = { strike: ['#3a1c00', '#ff9d2e'], double: ['#061a3a', '#38a8ff'], turkey: ['#2a1200', '#ffb347'], spare: ['#08301e', '#5dffa0'], gutter: ['#03182e', '#2a8fd8'], split: ['#2b0505', '#ff4646'] }[a.kind];
    const rg = ctx.createRadialGradient(W / 2, H * 0.48, 20 * S, W / 2, H * 0.5, W * 0.72);
    rg.addColorStop(0, hue[0]); rg.addColorStop(1, '#02040a');
    ctx.fillStyle = rg; ctx.fillRect(-20, -20, W + 40, H + 40);
    // animated sunburst rays
    ctx.save(); ctx.translate(W / 2, H * 0.55); ctx.globalAlpha = 0.10;
    const rays = a.kind === 'gutter' ? 0 : 18;
    for (let i = 0; i < rays; i++) {
      const ang = (i / rays) * TAU + t * (a.kind === 'turkey' ? 0.5 : 0.25);
      ctx.fillStyle = hue[1]; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(ang) * W, Math.sin(ang) * W); ctx.lineTo(Math.cos(ang + 0.09) * W, Math.sin(ang + 0.09) * W); ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    // kind-specific scene
    const draw = this['_scene_' + a.kind].bind(this);
    draw(ctx, W, H, S, t, dur);

    // logo (from openGameArt M_*.bmp, black = transparent via 'screen')
    const logoKey = { strike: 'strike', double: 'double', turkey: 'turkey', spare: 'spare', gutter: 'gutter', split: null }[a.kind];
    if (logoKey && this.imgs[logoKey]) {
      const im = this.imgs[logoKey];
      let scale = 1, x = W / 2, y = H * 0.115;
      if (t < 0.38) { const k = easeOutBack(t / 0.38); scale = lerp(3.4, 1, k); ctx.globalAlpha = clamp(t / 0.1, 0, 1); }
      else scale = 1 + Math.sin((t - 0.38) * 6) * 0.02 + (a.kind === 'turkey' ? Math.abs(Math.sin(t * 5)) * 0.04 : 0);
      const dw = W * 0.72, dh = dw * im.height / im.width;
      ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
      ctx.globalCompositeOperation = 'screen';
      ctx.drawImage(im, -dw / 2, -dh / 2, dw, dh);
      ctx.restore(); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    }

    // particles
    for (const p of this.particles) {
      p.age += dt; p.x += p.vx * dt * (S); p.y += p.vy * dt * (S); p.vy += 620 * dt * S; p.vx *= (1 - 0.6 * dt); p.rot += p.vr * dt;
    }
    this.particles = this.particles.filter((p) => p.age < p.life && p.y < H + 80);
    ctx.globalCompositeOperation = 'screen';
    for (const p of this.particles) {
      const im = this.imgs[p.img]; if (!im) continue;
      const k = 1 - p.age / p.life; ctx.globalAlpha = clamp(k * 1.4, 0, 1);
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); const sz = p.size * S * (0.6 + k * 0.6); ctx.drawImage(im, -sz / 2, -sz / 2, sz, sz); ctx.restore();
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';

    // white flash in
    if (this.flash > 0) { ctx.fillStyle = `rgba(255,255,255,${this.flash * 0.85})`; ctx.fillRect(-30, -30, W + 60, H + 60); this.flash = Math.max(0, this.flash - dt * 5.5); }

    // scanlines + vignette
    ctx.fillStyle = ctx.createPattern(this.scanCanvas, 'repeat'); ctx.fillRect(-20, -20, W + 40, H + 40);
    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.75)');
    ctx.fillStyle = vg; ctx.fillRect(-20, -20, W + 40, H + 40);
    // fade out
    if (t > dur - 0.3) { ctx.fillStyle = `rgba(0,0,0,${(t - (dur - 0.3)) / 0.3})`; ctx.fillRect(-20, -20, W + 40, H + 40); }
    ctx.restore();
  }

  /* ---- character drawing helper: a pin with a face, optional limbs/props ---- */
  _pinChar(ctx, S, x, y, h, opt = {}) {
    const t = opt.t ?? 0;
    ctx.save();
    ctx.translate(x, y);
    if (opt.rot) ctx.rotate(opt.rot);
    if (opt.sx || opt.sy) ctx.scale(opt.sx ?? 1, opt.sy ?? 1);
    const w = h * 0.36;
    // arms
    if (opt.arms) {
      ctx.strokeStyle = opt.armColor || '#f6f1e2'; ctx.lineWidth = h * 0.055; ctx.lineCap = 'round';
      const sw = Math.sin(t * (opt.armSpeed || 10)) * (opt.armSwing ?? 0.7);
      for (const side of [-1, 1]) {
        const ang = (opt.armPose ?? 1) * side * (1.1 + sw * side);
        const ax = side * w * 0.55, ay = -h * 0.52;
        const ex = ax + Math.sin(ang) * h * 0.34, ey = ay - Math.cos(ang) * h * 0.34;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(ax + Math.sin(ang) * h * 0.2 + side * h * 0.06, ay - h * 0.12, ex, ey); ctx.stroke();
        if (opt.hands) { ctx.fillStyle = opt.hands; ctx.beginPath(); ctx.arc(ex, ey, h * 0.06, 0, TAU); ctx.fill(); }
      }
    }
    // legs
    if (opt.legs) {
      ctx.strokeStyle = opt.armColor || '#f6f1e2'; ctx.lineWidth = h * 0.06; ctx.lineCap = 'round';
      const sw = Math.sin(t * (opt.legSpeed || 11)) * (opt.legSwing ?? 0.6);
      for (const side of [-1, 1]) {
        const lx = side * w * 0.28, ly = 0;
        const kx = lx + side * Math.abs(sw) * h * 0.12, ky = h * 0.16;
        const fx = kx + side * sw * h * 0.22, fy = h * 0.32;
        ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
        // shoe
        ctx.fillStyle = opt.shoe || '#e64848'; ctx.beginPath(); ctx.ellipse(fx + side * h * 0.04, fy + h * 0.015, h * 0.075, h * 0.035, 0, 0, TAU); ctx.fill();
      }
    }
    // body
    const grad = ctx.createLinearGradient(-w, 0, w, 0);
    grad.addColorStop(0, '#e9e2cf'); grad.addColorStop(0.35, '#ffffff'); grad.addColorStop(1, '#c9c1ad');
    ctx.fillStyle = opt.body || grad;
    pinPath(ctx, h); ctx.fill();
    ctx.strokeStyle = 'rgba(60,40,30,0.35)'; ctx.lineWidth = Math.max(1.5, h * 0.012); ctx.stroke();
    // red neck stripes
    ctx.save(); pinPath(ctx, h); ctx.clip();
    ctx.fillStyle = opt.stripe || '#d92b20';
    ctx.fillRect(-w, -h * 0.73, w * 2, h * 0.035); ctx.fillRect(-w, -h * 0.665, w * 2, h * 0.035);
    ctx.restore();
    // face
    const fy = -h * 0.855, eyeR = h * 0.036;
    if (opt.sunglasses) {
      ctx.fillStyle = '#101014';
      ctx.beginPath(); ctx.roundRect(-w * 0.44, fy - eyeR * 1.5, w * 0.40, eyeR * 2.6, eyeR * 0.6); ctx.roundRect(w * 0.04, fy - eyeR * 1.5, w * 0.40, eyeR * 2.6, eyeR * 0.6); ctx.fill();
      ctx.fillRect(-w * 0.06, fy - eyeR * 0.5, w * 0.12, eyeR * 0.7);
      // glint sweep
      const gl = opt.glint ?? 0;
      if (gl > 0) {
        ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = gl;
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = eyeR * 0.9; ctx.beginPath();
        const gx = lerp(-w * 0.6, w * 0.6, 1 - gl); ctx.moveTo(gx - eyeR, fy + eyeR); ctx.lineTo(gx + eyeR, fy - eyeR); ctx.stroke();
        ctx.restore();
      }
    } else if (opt.eyes !== false) {
      for (const side of [-1, 1]) {
        ctx.fillStyle = '#1a1410'; ctx.beginPath(); ctx.arc(side * w * 0.2, fy, eyeR, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(side * w * 0.2 - eyeR * 0.3, fy - eyeR * 0.35, eyeR * 0.35, 0, TAU); ctx.fill();
      }
    }
    // mouth
    if (opt.mouth === 'open') {
      ctx.fillStyle = '#7a1d18'; ctx.beginPath(); ctx.ellipse(0, fy + h * 0.055, w * 0.17, h * 0.045, 0, 0, TAU); ctx.fill();
    } else if (opt.mouth === 'sad') {
      ctx.strokeStyle = '#3a2a22'; ctx.lineWidth = h * 0.022; ctx.beginPath(); ctx.arc(0, fy + h * 0.12, w * 0.2, Math.PI * 1.18, Math.PI * 1.82); ctx.stroke();
    } else if (opt.mouth === 'grin') {
      ctx.strokeStyle = '#3a2a22'; ctx.lineWidth = h * 0.024; ctx.beginPath(); ctx.arc(0, fy + h * 0.02, w * 0.22, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
    } else if (opt.mouth === 'worried') {
      ctx.strokeStyle = '#3a2a22'; ctx.lineWidth = h * 0.022; ctx.beginPath(); ctx.moveTo(-w * 0.16, fy + h * 0.08); ctx.quadraticCurveTo(0, fy + h * 0.055, w * 0.16, fy + h * 0.08); ctx.stroke();
    }
    // blush
    if (opt.blush) { ctx.fillStyle = 'rgba(255,120,120,0.45)'; for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(side * w * 0.42, fy + h * 0.03, w * 0.14, h * 0.022, 0, 0, TAU); ctx.fill(); } }
    // crown
    if (opt.crown) {
      ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = '#a37500'; ctx.lineWidth = h * 0.012;
      ctx.beginPath(); ctx.moveTo(-w * 0.42, -h * 1.0); ctx.lineTo(-w * 0.48, -h * 1.19); ctx.lineTo(-w * 0.2, -h * 1.09); ctx.lineTo(0, -h * 1.24); ctx.lineTo(w * 0.2, -h * 1.09); ctx.lineTo(w * 0.48, -h * 1.19); ctx.lineTo(w * 0.42, -h * 1.0); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#e63946'; ctx.beginPath(); ctx.arc(0, -h * 1.1, h * 0.03, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  _text(ctx, S, txt, x, y, size, color, opt = {}) {
    ctx.save(); ctx.translate(x, y); if (opt.rot) ctx.rotate(opt.rot); if (opt.scale) ctx.scale(opt.scale, opt.scale);
    ctx.font = `900 ${size * S}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = size * S * 0.16; ctx.strokeStyle = opt.stroke || '#140a00'; ctx.strokeText(txt, 0, 0);
    ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 18 * S; ctx.fillText(txt, 0, 0);
    ctx.restore();
  }

  _sparkle(ctx, S, x, y, r, t, color = '#fff2a8') {
    ctx.save(); ctx.translate(x, y); ctx.rotate(t * 1.5); ctx.fillStyle = color; ctx.globalAlpha = 0.9;
    ctx.beginPath(); for (let i = 0; i < 8; i++) { const ang = (i / 8) * TAU, rr = i % 2 ? r * 0.34 : r; ctx.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr); }
    ctx.closePath(); ctx.fill(); ctx.restore();
  }

  /* ---------------- STRIKE: pins dance + sunglasses glint + fireworks ---------------- */
  _scene_strike(ctx, W, H, S, t, dur) {
    const baseY = H * 0.9, h = H * 0.52;
    // firework rings behind
    for (let i = 0; i < 3; i++) {
      const tt = ((t * 0.9 + i * 0.33) % 1);
      ctx.strokeStyle = ['#ffd166', '#ff7b54', '#7dff9a'][i]; ctx.globalAlpha = (1 - tt) * 0.6; ctx.lineWidth = 6 * S;
      ctx.beginPath(); ctx.arc(W * (0.2 + i * 0.3), H * (0.35 + 0.1 * (i % 2)), 40 * S + tt * 300 * S, 0, TAU); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // 5 dancing pins
    for (let i = 0; i < 5; i++) {
      const ph = t * 9 + i * 1.1;
      const x = W * (0.16 + i * 0.17), y = baseY - Math.abs(Math.sin(ph)) * h * 0.13;
      const lean = Math.sin(ph * 0.5) * 0.16;
      this._pinChar(ctx, S, x, y, h * (0.9 + (i % 2) * 0.08), {
        t, rot: lean, arms: true, legs: true, hands: '#fff', sunglasses: true, glint: clamp(1 - Math.abs(t - 1.0) * 3.2, 0, 1),
        mouth: 'open', armSpeed: 9 + i, legSpeed: 9 + i, blush: true,
      });
      if (i === 1 || i === 3) this._sparkle(ctx, S, x + h * (i === 1 ? 0.16 : -0.16), y - h * 0.86, h * 0.07, t + i, '#fffbe0');
    }
    // spotlight floor
    ctx.fillStyle = 'rgba(255,200,90,0.16)'; ctx.beginPath(); ctx.ellipse(W / 2, baseY + 18 * S, W * 0.46, 26 * S, 0, 0, TAU); ctx.fill();
    if (t > 0.5) this._text(ctx, S, 'STRIKE!!', W / 2, H * 0.77, 64 + Math.sin(t * 12) * 3, '#ffe066', { rot: Math.sin(t * 8) * 0.03, stroke: '#5a1a00' });
  }

  /* ---------------- DOUBLE: twin pins high-five + neon lightning ---------------- */
  _scene_double(ctx, W, H, S, t, dur) {
    // neon lightning bolts
    ctx.strokeStyle = '#7fe0ff'; ctx.lineWidth = 6 * S; ctx.shadowColor = '#38a8ff'; ctx.shadowBlur = 25 * S;
    for (let b = 0; b < 3; b++) {
      const flick = Math.sin(t * 24 + b * 2) > 0.2 ? 1 : 0.15;
      ctx.globalAlpha = flick; ctx.beginPath();
      let bx = W * (0.12 + b * 0.34), by = H * 0.3;
      ctx.moveTo(bx, by);
      for (let k = 0; k < 6; k++) { bx += rnd(-34, 34) * S; by += H * 0.09; ctx.lineTo(bx, by); }
      ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.shadowBlur = 0;
    const baseY = H * 0.92, h = H * 0.5;
    const k = clamp((t - 0.25) / 0.45, 0, 1); const clap = easeOutCubic(k);
    const jump = Math.sin(clamp((t - 0.25) / 0.9, 0, 1) * Math.PI) * h * 0.16;
    const lx = lerp(W * 0.28, W * 0.44, clap), rx = lerp(W * 0.72, W * 0.56, clap);
    // arms reaching to each other
    for (const [x, side, tx] of [[lx, 1, rx], [rx, -1, lx]]) {
      ctx.save(); ctx.translate(x, baseY - jump); ctx.scale(side, 1);
      this._pinChar(ctx, S, 0, 0, h, { t, rot: side * -0.12 * clap, arms: true, legs: true, hands: '#fff', sunglasses: true, mouth: 'grin', armPose: 0.7, armSwing: 0.1, armSpeed: 6, glint: clamp(1 - Math.abs(t - 0.85) * 3, 0, 1), blush: true });
      ctx.restore();
    }
    // clap spark at meeting point
    if (t > 0.68 && t < 1.5) { const tt = (t - 0.68) / 0.82; this._sparkle(ctx, S, W / 2, baseY - h * 0.78 - jump, h * 0.26 * (0.5 + tt), t * 3, '#fff6b0'); ctx.strokeStyle = `rgba(255,240,150,${1 - tt})`; ctx.lineWidth = 5 * S; for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; ctx.beginPath(); ctx.moveTo(W / 2 + Math.cos(a) * h * 0.16, baseY - h * 0.78 - jump + Math.sin(a) * h * 0.16); ctx.lineTo(W / 2 + Math.cos(a) * (h * 0.22 + tt * h * 0.3), baseY - h * 0.78 - jump + Math.sin(a) * (h * 0.22 + tt * h * 0.3)); ctx.stroke(); } }
    this._text(ctx, S, '×2', W * 0.86, H * 0.42, 70, '#7fe0ff', { rot: 0.15 + Math.sin(t * 10) * 0.05 });
    if (t > 0.5) this._text(ctx, S, 'DOUBLE!', W / 2, H * 0.78, 54, '#bfe9ff', { rot: Math.sin(t * 9) * 0.03, stroke: '#05284a' });
  }

  /* ---------------- TURKEY: cool turkey with sunglasses & crown ---------------- */
  _scene_turkey(ctx, W, H, S, t, dur) {
    const cx = W / 2, cy = H * 0.9, h = H * 0.5;
    const sway = Math.sin(t * 7) * 0.22; // left-right dance
    // tail feathers fan behind
    ctx.save(); ctx.translate(cx, cy - h * 0.42); ctx.rotate(sway * 0.4);
    for (let i = -4; i <= 4; i++) {
      const ang = (i / 4) * 1.15 + Math.sin(t * 7 + i * 0.5) * 0.06;
      ctx.save(); ctx.rotate(ang);
      const grd = ctx.createLinearGradient(0, 0, 0, -h * 0.78);
      grd.addColorStop(0, '#8a3b12'); grd.addColorStop(0.6, '#d9722a'); grd.addColorStop(1, '#ffd166');
      ctx.fillStyle = grd; ctx.beginPath(); ctx.ellipse(0, -h * 0.42, h * 0.13, h * 0.44, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#5c2608'; ctx.lineWidth = 3 * S; ctx.stroke();
      ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(0, -h * 0.78, h * 0.055, 0, TAU); ctx.fill();
      ctx.restore();
    }
    ctx.restore();
    // turkey body = chunky pin-like body with brown feathers
    ctx.save(); ctx.translate(cx + sway * h * 0.28, cy - Math.abs(Math.sin(t * 7)) * h * 0.1); ctx.rotate(sway * 0.45);
    // legs
    ctx.strokeStyle = '#e8a33d'; ctx.lineWidth = h * 0.05; ctx.lineCap = 'round';
    for (const s of [-1, 1]) { const sw = Math.sin(t * 14 + (s > 0 ? 0 : Math.PI)) * h * 0.12; ctx.beginPath(); ctx.moveTo(s * h * 0.09, -h * 0.02); ctx.lineTo(s * h * 0.1 + sw, h * 0.16); ctx.lineTo(s * h * 0.16 + sw, h * 0.2); ctx.lineTo(s * h * 0.06 + sw, h * 0.2); ctx.stroke(); }
    // body
    const grd = ctx.createLinearGradient(-h * 0.3, 0, h * 0.3, 0);
    grd.addColorStop(0, '#6e3410'); grd.addColorStop(0.45, '#b3601f'); grd.addColorStop(1, '#7a3a12');
    ctx.fillStyle = grd; ctx.beginPath(); ctx.ellipse(0, -h * 0.26, h * 0.3, h * 0.3, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#4c2108'; ctx.lineWidth = 3 * S; ctx.stroke();
    // wings flapping
    for (const s of [-1, 1]) {
      const flap = Math.sin(t * 12 + (s > 0 ? 0 : Math.PI)) * 0.5;
      ctx.save(); ctx.translate(s * h * 0.26, -h * 0.34); ctx.rotate(s * (0.5 + flap));
      ctx.fillStyle = '#8a4a18'; ctx.beginPath(); ctx.ellipse(s * h * 0.14, 0, h * 0.2, h * 0.085, s * 0.3, 0, TAU); ctx.fill(); ctx.restore();
    }
    // head
    ctx.fillStyle = '#c96a25'; ctx.beginPath(); ctx.arc(0, -h * 0.62, h * 0.15, 0, TAU); ctx.fill(); ctx.strokeStyle = '#4c2108'; ctx.stroke();
    // wattle & beak
    ctx.fillStyle = '#e63946'; ctx.beginPath(); ctx.ellipse(h * 0.02, -h * 0.5, h * 0.05, h * 0.085, 0.15, 0, TAU); ctx.fill();
    ctx.fillStyle = '#ffb703'; ctx.beginPath(); ctx.moveTo(-h * 0.05, -h * 0.62); ctx.lineTo(-h * 0.2, -h * 0.585); ctx.lineTo(-h * 0.05, -h * 0.55); ctx.closePath(); ctx.fill();
    // sunglasses
    ctx.fillStyle = '#0c0c12'; ctx.beginPath(); ctx.roundRect(-h * 0.15, -h * 0.685, h * 0.13, h * 0.07, h * 0.02); ctx.roundRect(-h * 0.005, -h * 0.685, h * 0.13, h * 0.07, h * 0.02); ctx.fill();
    ctx.fillRect(-h * 0.03, -h * 0.66, h * 0.03, h * 0.02);
    const gl = clamp(1 - Math.abs(t - 1.1) * 3, 0, 1); if (gl > 0) { ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.strokeStyle = '#fff'; ctx.lineWidth = h * 0.03; const gx = lerp(-h * 0.2, h * 0.12, 1 - gl); ctx.beginPath(); ctx.moveTo(gx - h * 0.04, -h * 0.63); ctx.lineTo(gx + h * 0.04, -h * 0.69); ctx.stroke(); ctx.restore(); }
    // crown (drops in after 0.6s)
    if (t > 0.55) {
      const k = easeOutBack(clamp((t - 0.55) / 0.4, 0, 1));
      ctx.save(); ctx.translate(0, -h * 0.62 - h * 0.16 - (1 - k) * h * 0.5); ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = '#a37500'; ctx.lineWidth = 3 * S;
      ctx.beginPath(); ctx.moveTo(-h * 0.14, 0); ctx.lineTo(-h * 0.17, -h * 0.14); ctx.lineTo(-h * 0.06, -h * 0.07); ctx.lineTo(0, -h * 0.17); ctx.lineTo(h * 0.06, -h * 0.07); ctx.lineTo(h * 0.17, -h * 0.14); ctx.lineTo(h * 0.14, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    // confetti rain
    if (t > 0.3 && Math.random() < 0.7) this.particles.push({ x: rnd(0, W), y: -20, vx: rnd(-40, 40), vy: rnd(80, 240), life: rnd(1.0, 2.0), age: 0, size: rnd(14, 30), rot: rnd(0, TAU), vr: rnd(-5, 5), img: ['star0', 'star3', 'spark', 'circle_01'][Math.floor(rnd(0, 4))] || 'star0', color: '#ffd166' });
    this._text(ctx, S, 'TURKEY!', W / 2, H * 0.775, 58, '#ffd166', { rot: sway * 0.25, stroke: '#5a1a00' });
  }

  /* ---------------- SPARE: thumbs-up pin + broom sparkle sweep ---------------- */
  _scene_spare(ctx, W, H, S, t, dur) {
    const baseY = H * 0.9, h = H * 0.5;
    // sparkle trail sweep (broom)
    const sweep = (t * 1.6) % 1;
    const bx = lerp(W * 0.1, W * 0.9, easeOutCubic(clamp(sweep / 0.7, 0, 1)));
    ctx.strokeStyle = 'rgba(160,255,200,0.8)'; ctx.lineWidth = 10 * S; ctx.lineCap = 'round'; ctx.shadowColor = '#5dffa0'; ctx.shadowBlur = 20 * S;
    ctx.beginPath(); ctx.moveTo(W * 0.1, baseY + 8 * S); ctx.lineTo(bx, baseY + 8 * S); ctx.stroke(); ctx.shadowBlur = 0;
    // broom
    ctx.save(); ctx.translate(bx, baseY - 6 * S); ctx.rotate(-0.5 + Math.sin(t * 14) * 0.12);
    ctx.strokeStyle = '#b5813f'; ctx.lineWidth = 9 * S; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -h * 0.55); ctx.stroke();
    ctx.fillStyle = '#f2c14e'; ctx.beginPath(); ctx.moveTo(-34 * S, 0); ctx.lineTo(34 * S, 0); ctx.lineTo(18 * S, 46 * S); ctx.lineTo(-18 * S, 46 * S); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#a37500'; ctx.lineWidth = 3 * S; ctx.stroke();
    ctx.restore();
    for (let i = 0; i < 5; i++) this._sparkle(ctx, S, bx - 30 * S - i * 46 * S, baseY - 12 * S - Math.sin(t * 6 + i) * 22 * S, (20 - i * 2.4) * S, t + i, '#d6ffe8');
    // pin with thumbs up
    const cx = W * 0.5, bob = Math.abs(Math.sin(t * 5)) * h * 0.06;
    this._pinChar(ctx, S, cx, baseY - bob, h, { t, arms: true, armPose: 0.9, armSwing: 0.15, armSpeed: 5, hands: '#fff', mouth: 'grin', blush: true, eyes: true });
    // big thumbs-up glove at right hand
    ctx.save(); ctx.translate(cx + h * 0.42, baseY - h * 0.88 - bob); ctx.rotate(0.2 + Math.sin(t * 5) * 0.08);
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#b9b2a0'; ctx.lineWidth = 3 * S;
    ctx.beginPath(); ctx.roundRect(-h * 0.09, -h * 0.05, h * 0.18, h * 0.16, h * 0.05); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.roundRect(-h * 0.04, -h * 0.2, h * 0.085, h * 0.18, h * 0.045); ctx.fill(); ctx.stroke();
    ctx.restore();
    this._sparkle(ctx, S, cx + h * 0.42, baseY - h * 1.02 - bob, h * 0.08, t * 2, '#ffffff');
    if (t > 0.45) this._text(ctx, S, 'SPARE!', W / 2, H * 0.775, 58, '#7dff9a', { rot: Math.sin(t * 8) * 0.03, stroke: '#043d22' });
  }

  /* ---------------- GUTTER: crying pin sliding into the ditch ---------------- */
  _scene_gutter(ctx, W, H, S, t, dur) {
    // gutter channel bottom-right
    const gy = H * 0.88;
    ctx.fillStyle = '#0b1a2a'; ctx.fillRect(0, gy, W, H - gy);
    ctx.fillStyle = '#14365a'; ctx.fillRect(0, gy, W, 12 * S);
    ctx.strokeStyle = 'rgba(120,190,255,0.35)'; ctx.lineWidth = 3 * S;
    for (let x = 0; x < W; x += 70 * S) { ctx.beginPath(); ctx.moveTo(x, gy + 12 * S); ctx.lineTo(x + 30 * S, H); ctx.stroke(); }
    // rain drops background (gloomy)
    ctx.strokeStyle = 'rgba(90,150,220,0.35)'; ctx.lineWidth = 2.5 * S;
    for (let i = 0; i < 34; i++) { const x = ((i * 137 + t * 80 * (1 + (i % 3))) % W); const y = ((i * 97 + t * 460) % (H * 0.85)); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 6 * S, y + 24 * S); ctx.stroke(); }
    // pin slides right & sinks in gutter after t=0.9
    const slide = clamp((t - 0.7) / 1.2, 0, 1);
    const h = H * 0.5;
    const px = lerp(W * 0.36, W * 0.72, easeInCubic(slide));
    const py = gy + easeInCubic(slide) * h * 0.28;
    const rot = easeInCubic(slide) * 1.25;
    this._pinChar(ctx, S, px, py, h, { t, rot, mouth: 'sad', eyes: true, blush: true, sy: 1 - slide * 0.08 });
    // tears
    for (let i = 0; i < 2; i++) {
      for (let k = 0; k < 4; k++) {
        const tt = ((t * 1.3 + k * 0.25 + i * 0.12) % 1);
        const tx = px + (i ? 0.09 : -0.09) * h + rot * h * 0.2, ty = py - h * 0.78 + tt * h * 0.5;
        ctx.fillStyle = `rgba(120,200,255,${(1 - tt) * 0.95})`;
        ctx.beginPath(); ctx.ellipse(tx, ty, h * 0.022, h * 0.034 * (1 + tt * 0.3), 0, 0, TAU); ctx.fill();
      }
    }
    // speech bubble "아이코..."
    if (t > 0.35) {
      const bx = W * 0.56, by = H * 0.5, bw = 250 * S, bh = 74 * S;
      const pop = easeOutBack(clamp((t - 0.35) / 0.3, 0, 1));
      ctx.save(); ctx.translate(bx, by); ctx.scale(pop, pop);
      ctx.fillStyle = '#eaf4ff'; ctx.strokeStyle = '#0e2c4a'; ctx.lineWidth = 4 * S;
      ctx.beginPath(); ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 18 * S); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-bw * 0.2, bh / 2); ctx.lineTo(-bw * 0.3, bh / 2 + 22 * S); ctx.lineTo(-bw * 0.06, bh / 2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#0e2c4a'; ctx.font = `900 ${30 * S}px "Arial Black", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('아이코... ㅠㅠ', 0, 2);
      ctx.restore();
    }
    // puddle ripples at gutter
    if (slide > 0.5) { const rr = ((t - 1.4) % 0.7) / 0.7; ctx.strokeStyle = `rgba(150,210,255,${(1 - rr) * 0.8})`; ctx.lineWidth = 4 * S; ctx.beginPath(); ctx.ellipse(W * 0.72, gy + 10 * S, 30 * S + rr * 120 * S, 8 * S + rr * 24 * S, 0, 0, TAU); ctx.stroke(); }
    // GUTTER text (drawn separately since logo is blue)
    if (t > 0.45) this._text(ctx, S, 'GUTTER...', W / 2, H * 0.32, 50, '#7fc8ff', { stroke: '#062544' });
  }

  /* ---------------- SPLIT: siren + panicking split pins ---------------- */
  _scene_split(ctx, W, H, S, t, dur) {
    // warning stripes
    ctx.save(); ctx.globalAlpha = 0.9;
    for (const yy of [H * 0.855, H * 0.93]) {
      ctx.fillStyle = '#ffcf1a'; ctx.fillRect(0, yy, W, 34 * S);
      ctx.fillStyle = '#141414';
      const off = (t * 140 * S) % (72 * S);
      for (let x = -100 * S; x < W + 100 * S; x += 72 * S) { ctx.beginPath(); ctx.moveTo(x + off, yy); ctx.lineTo(x + off + 36 * S, yy); ctx.lineTo(x + off + 36 * S - 34 * S, yy + 34 * S); ctx.lineTo(x + off - 34 * S, yy + 34 * S); ctx.closePath(); ctx.fill(); }
    }
    ctx.restore();
    // siren light bar
    const on = Math.floor(t * 6) % 2;
    for (const [cx, col] of [[W * 0.28, '#ff2d2d'], [W * 0.72, '#2d8cff']]) {
      const onNow = (cx < W / 2) === (on === 0);
      ctx.fillStyle = onNow ? col : '#1a1a1a'; ctx.shadowColor = col; ctx.shadowBlur = onNow ? 40 * S : 0;
      ctx.beginPath(); ctx.roundRect(cx - 70 * S, H * 0.035, 140 * S, 34 * S, 12 * S); ctx.fill(); ctx.shadowBlur = 0;
      if (onNow) { const g = ctx.createRadialGradient(cx, H * 0.06, 10, cx, H * 0.06, 420 * S); g.addColorStop(0, col + 'aa'); g.addColorStop(1, col + '00'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
    }
    // two pins far apart, trembling & sweating
    const baseY = H * 0.88, h = H * 0.46;
    for (const [x0, id] of [[W * 0.3, '7-10'], [W * 0.7, 'SPLIT']]) {
      const jx = Math.sin(t * 40 + x0) * 5 * S, jy = Math.abs(Math.sin(t * 22 + x0)) * 8 * S;
      this._pinChar(ctx, S, x0 + jx, baseY - jy, h, { t, mouth: 'worried', eyes: true, blush: true, arms: true, armPose: 1.3, armSwing: 0.9, armSpeed: 16 });
      // sweat drops
      for (let k = 0; k < 3; k++) {
        const tt = ((t * 1.1 + k * 0.33) % 1);
        ctx.fillStyle = `rgba(140,210,255,${(1 - tt) * 0.9})`;
        const sx = x0 + (k % 2 ? 1 : -1) * h * 0.2, sy = baseY - h * (0.98 - tt * 0.55);
        ctx.beginPath(); ctx.ellipse(sx, sy, h * 0.022, h * 0.034, 0, 0, TAU); ctx.fill();
      }
      this._text(ctx, S, '!', x0 + h * 0.26, baseY - h * 1.0 - jy, 54 + Math.sin(t * 20) * 6, '#ffe066', { rot: 0.2 });
    }
    // jagged crack between them
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 5 * S; ctx.shadowColor = '#fff'; ctx.shadowBlur = 15 * S; ctx.globalAlpha = 0.5 + Math.sin(t * 24) * 0.4;
    ctx.beginPath(); ctx.moveTo(W * 0.5, H * 0.72); ctx.lineTo(W * 0.47, H * 0.78); ctx.lineTo(W * 0.53, H * 0.82); ctx.lineTo(W * 0.49, H * 0.88); ctx.stroke();
    ctx.shadowBlur = 0; ctx.globalAlpha = 1;
    if (t > 0.15) this._text(ctx, S, 'SPLIT!!', W / 2, H * 0.36, 62 + Math.sin(t * 26) * 5, '#ff5252', { rot: Math.sin(t * 18) * 0.05, stroke: '#3a0000' });
    this._text(ctx, S, '어쩌지?!', W / 2, H * 0.6, 30, '#ffe066', { stroke: '#3a0000' });
  }
}
