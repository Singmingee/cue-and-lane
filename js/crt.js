/*
 * CUE & LANE v1.2 — CRT scoreboard renderer (2D canvas → CanvasTexture on the 3D monitor glass).
 *
 * Gag shows are painted by bowling-scene.js (_drawShowFrame: OpenGameArt M_*.png logos + Korean
 * typography/scanlines/particles, with a setShowMedia() slot for downloaded GIF/video). This module
 * only draws crisp Korean scoreboards:
 *   · drawScoreTo(ctx, state)  — classic 10-frame board (1–4 players, multi-game totals + average) / spare board
 *   · drawTeamTo(ctx, state)   — TEAM LEAGUE board (2–4 teams × 1–4 members: team total, average, members)
 */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class CRT {
  constructor() {
    this.anim = null;      // kept as a harmless flag for code that checks it (no canvas shows any more)
    this.time = 0;
  }

  async init() { /* nothing to preload: the scoreboards are drawn on demand */ }

  update(dt) { this.time += dt; }
  durationOf() { return 0; }
  play() { return null; }
  stop() { this.anim = null; }

  /** Draw the 660×400 logical scoreboard into any 2D context already transformed to that space. */
  drawScoreTo(ctx, state) {
    const W = 660, H = 400;
    this._bg(ctx, W, H);
    ctx.textBaseline = 'middle';
    const neon = (color, blur = 10) => { ctx.shadowColor = color; ctx.shadowBlur = blur; ctx.fillStyle = color; };
    if (!state) return;
    if (state.mode === 'spare') this._drawSpareScore(ctx, W, H, state, neon);
    else if (state.teams && state.teams.length > 1) this._drawTeamScore(ctx, W, H, state, neon);
    else this._drawClassicScore(ctx, W, H, state, neon);
    this._glass(ctx, W, H);
  }

  _bg(ctx, W, H) {
    const g = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.62);
    g.addColorStop(0, '#0d2b20'); g.addColorStop(0.65, '#071711'); g.addColorStop(1, '#020705');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(120,255,180,0.10)'; ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 22) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 22) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  }

  _glass(ctx, W, H) {
    // scanlines + glass glare
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    for (let y = 0; y < H; y += 4) ctx.fillRect(0, y + 2, W, 2);
    const gl = ctx.createLinearGradient(0, 0, 0, H * 0.45); gl.addColorStop(0, 'rgba(255,255,255,0.07)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gl; ctx.fillRect(0, 0, W, H * 0.45);
  }

  drawScore(state) { /* legacy DOM hook — the scoreboard lives on the 3D monitor */ }

  _drawClassicScore(ctx, W, H, state, neon) {
    // header
    neon('#8dffc4', 8); ctx.font = 'bold 22px "Courier New", monospace'; ctx.textAlign = 'left';
    ctx.fillText('CUE & LANE · 볼링', 22, 26);
    ctx.textAlign = 'right'; neon('#ffe066', 8);
    ctx.fillText(`${state.game || 1}/${state.games || 1}게임 · ${Math.min(10, state.frame + 1)}프레임`, W - 22, 26);
    ctx.shadowBlur = 0;
    // table
    const left = 20, top = 48, nameW = 108, frameW = 47, rollH = 24, scoreH = 30, rowH = Math.min(56, (H - 96) / Math.max(1, state.players.length + 0.6));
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
      ctx.fillText(String(state.players[p] || '').slice(0, 9), left, ry + 17);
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
    ctx.fillStyle = 'rgba(150,255,200,0.75)'; ctx.fillText(state.turnName || '', W - 22, H - 52);
    // multi-game grand total + average (left bottom)
    if (state.grandTotals) {
      ctx.textAlign = 'left'; ctx.fillStyle = '#d8a454'; ctx.font = 'bold 15px "Courier New", monospace';
      const agg = state.grandTotals.map((v, i) => `${String(state.players[i] || '').slice(0, 7)} ${v}`).join('  ·  ');
      ctx.fillText(`총점  ${agg}`, 22, H - 52);
      if ((state.games || 1) > 1) {
        ctx.fillStyle = 'rgba(216,164,84,0.8)'; ctx.font = 'bold 13px "Courier New", monospace';
        ctx.fillText(`${state.game || 1}/${state.games}게임   평균 ${(state.averages || []).map((a, i) => `${String(state.players[i] || '').slice(0, 5)} ${a}`).join('  ')}`, 22, H - 32);
      }
    }
  }

  _drawTeamScore(ctx, W, H, state, neon) {
    const teams = state.teams;
    // header
    neon('#8dffc4', 8); ctx.font = 'bold 22px "Courier New", monospace'; ctx.textAlign = 'left';
    ctx.fillText('CUE & LANE · 팀 리그', 20, 24);
    ctx.textAlign = 'right'; neon('#ffe066', 8);
    ctx.fillText(`${state.game || 1}/${state.games || 1}게임 · ${Math.min(10, (state.frame | 0) + 1)}프레임`, W - 20, 24);
    ctx.shadowBlur = 0;
    // column header
    ctx.font = 'bold 12px "Courier New", monospace'; ctx.fillStyle = 'rgba(150,255,200,0.6)'; ctx.textAlign = 'left';
    ctx.fillText('순위  팀', 20, 46);
    ctx.textAlign = 'right'; ctx.fillText('합계     평균', W - 20, 46);
    const n = teams.length;
    const top = 56, rowH = Math.min(78, (H - 56 - 34) / n);
    const curTeam = state.turnTeam;
    for (let r = 0; r < n; r++) {
      const t = teams[r];
      const y = top + r * rowH;
      const active = t.team === curTeam && !state.done;
      ctx.fillStyle = active ? 'rgba(255,224,102,0.15)' : 'rgba(0,0,0,0.30)';
      ctx.fillRect(14, y, W - 28, rowH - 6);
      if (active) { ctx.strokeStyle = '#ffe066'; ctx.lineWidth = 2; ctx.shadowColor = '#ffe066'; ctx.shadowBlur = 8; ctx.strokeRect(14, y, W - 28, rowH - 6); ctx.shadowBlur = 0; }
      // rank
      neon(r === 0 ? '#ffe066' : '#9dffc9', 6); ctx.textAlign = 'center'; ctx.font = 'bold 26px "Courier New", monospace';
      ctx.fillText(String(r + 1), 36, y + (rowH - 6) / 2 + 1);
      // team name
      ctx.textAlign = 'left'; neon(active ? '#ffe066' : '#9dffc9', active ? 8 : 3);
      ctx.font = 'bold 26px "Courier New", monospace';
      ctx.fillText(String(t.name || '').slice(0, 6), 56, y + (rowH - 6) / 2 - 6 + 1);
      // members line
      ctx.shadowBlur = 0; ctx.font = 'bold 14px "Courier New", monospace';
      const mem = t.members || [];
      let mx = 60;
      for (const m of mem) {
        const isNow = m.p === state.turn && !state.done;
        ctx.fillStyle = isNow ? '#ffe066' : 'rgba(190,255,220,0.82)';
        const txt = `${String(m.name || '').slice(0, 6)} ${m.total}`;
        ctx.fillText(txt, mx, y + (rowH - 6) / 2 + 14);
        mx += ctx.measureText(txt).width + 16;
        if (mx > W - 190) break;
      }
      // team total + average
      ctx.textAlign = 'right'; neon(active ? '#ffe066' : '#8dffc4', 8);
      ctx.font = 'bold 32px "Courier New", monospace';
      ctx.fillText(String(t.total), W - 96, y + (rowH - 6) / 2 + 1);
      neon('#7fd1ff', 6); ctx.font = 'bold 16px "Courier New", monospace';
      ctx.fillText(String(t.avg), W - 16, y + (rowH - 6) / 2 - 8);
      ctx.shadowBlur = 0; ctx.font = 'bold 11px "Courier New", monospace'; ctx.fillStyle = 'rgba(127,209,255,0.7)';
      ctx.fillText('평균', W - 16, y + (rowH - 6) / 2 + 10);
    }
    // footer: now bowling + message
    ctx.textAlign = 'left'; neon('#ffe066', 6); ctx.font = 'bold 18px "Courier New", monospace';
    ctx.fillText((state.message || '').slice(0, 30), 20, H - 22);
    ctx.textAlign = 'right'; ctx.shadowBlur = 0; ctx.fillStyle = 'rgba(190,255,220,0.85)'; ctx.font = 'bold 15px "Courier New", monospace';
    const nowTeam = curTeam !== undefined && teams.find((x) => x.team === curTeam);
    ctx.fillText(`현재 · ${nowTeam ? nowTeam.name + ' · ' : ''}${state.turnName || ''}`, W - 20, H - 22);
  }

  _drawSpareScore(ctx, W, H, state, neon) {
    neon('#8dffc4', 8); ctx.font = 'bold 22px "Courier New", monospace'; ctx.textAlign = 'left';
    ctx.fillText('스페어 챌린지', 22, 26);
    neon('#ffe066', 8); ctx.textAlign = 'right'; ctx.fillText(`${Math.min(5, state.stage + 1)}단계 / 5`, W - 22, 26);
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
      ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.fillStyle = standing ? '#d8ffe9' : 'rgba(20,40,32,0.9)'; ctx.fill();
      ctx.strokeStyle = standing ? '#8dffc4' : 'rgba(120,255,180,0.25)'; ctx.lineWidth = 2; ctx.stroke();
      if (standing) { ctx.fillStyle = '#0a2b1e'; ctx.font = "bold 11px 'Pretendard', sans-serif"; ctx.textAlign = 'center'; ctx.fillText(String(id), x, y + 1); }
    }
    // right: message / ball indicator
    ctx.textAlign = 'left'; neon('#ffe066', 8); ctx.font = 'bold 22px "Courier New", monospace';
    ctx.fillText(state.message || '', W * 0.52, 300);
    ctx.shadowBlur = 0; neon('#9dffc9', 4); ctx.font = 'bold 18px "Courier New", monospace';
    ctx.fillText(`볼 ${state.ballInFrame + 1}/2`, W * 0.52, 340);
    ctx.fillText(`성공 ${state.stageResults.filter(Boolean).length}/5`, W * 0.52, 372);
  }
}
