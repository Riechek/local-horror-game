import { S, me, isWatcher, unhookPct, execNeed } from './state.js';
import { canvas, ctx, minimap, mctx } from './dom.js';
import { MINI_W, MINI_H, HIDE_RANGE, CHECK_RANGE, GATE_RANGE } from './config.js';
import { spawnSpark } from './ui.js';

const FLOORS = {
    1: { wall: '#263244', top: '#3b4d66', ind: '#38bdf8' },
    2: { wall: '#352b4d', top: '#4e4070', ind: '#a855f7' },
    3: { wall: '#263a34', top: '#3b5449', ind: '#2ed573' },
    4: { wall: '#3a2634', top: '#543b49', ind: '#ff6b81' },
    5: { wall: '#3a3326', top: '#54493b', ind: '#ffa502' }
};
function floorTheme(f) { return FLOORS[f] || FLOORS[1]; }
function maxFloor() { return (S.map && S.map.floors) || 2; }

let lastFrame = 0;

export function init() {
    createPatterns();
    window.addEventListener('resize', () => {
        S.VIEW_W = window.innerWidth; S.VIEW_H = window.innerHeight;
        canvas.width = S.VIEW_W; canvas.height = S.VIEW_H;
        if (S.fogCanvas) { S.fogCanvas.width = S.VIEW_W; S.fogCanvas.height = S.VIEW_H; S.fogCtx = S.fogCanvas.getContext('2d'); }
    });
    canvas.width = S.VIEW_W; canvas.height = S.VIEW_H;
    setInterval(() => { if (S.deanVisionActive) { S.deanVisionTimer -= 100; if (S.deanVisionTimer <= 0) S.deanVisionActive = false; } }, 100);
}

function createPatterns() {
    const c1 = document.createElement('canvas'); c1.width = 64; c1.height = 64;
    const x1 = c1.getContext('2d');
    x1.fillStyle = '#121622'; x1.fillRect(0, 0, 64, 64);
    x1.fillStyle = '#161b29'; x1.fillRect(1, 1, 30, 30); x1.fillRect(33, 33, 30, 30);
    x1.strokeStyle = '#0b0e17'; x1.lineWidth = 1; x1.strokeRect(0.5, 0.5, 31, 31); x1.strokeRect(32.5, 32.5, 31, 31);
    S.floor1Pattern = ctx.createPattern(c1, 'repeat');
    const c2 = document.createElement('canvas'); c2.width = 64; c2.height = 64;
    const x2 = c2.getContext('2d');
    x2.fillStyle = '#181426'; x2.fillRect(0, 0, 64, 64);
    x2.fillStyle = '#1d182e'; x2.fillRect(0, 0, 64, 15); x2.fillRect(0, 32, 64, 15);
    x2.strokeStyle = '#100d1a';
    x2.beginPath();
    x2.moveTo(0, 16); x2.lineTo(64, 16); x2.moveTo(0, 32); x2.lineTo(64, 32);
    x2.moveTo(0, 48); x2.lineTo(64, 48); x2.moveTo(32, 0); x2.lineTo(32, 16);
    x2.moveTo(16, 16); x2.lineTo(16, 32); x2.moveTo(48, 32); x2.lineTo(48, 48);
    x2.stroke();
    S.floor2Pattern = ctx.createPattern(c2, 'repeat');
}

function updateCamera(p, dt) {
    const tx = Math.max(0, Math.min(S.MAP_W - S.VIEW_W, p.x - S.VIEW_W / 2));
    const ty = Math.max(0, Math.min(S.MAP_H - S.VIEW_H, p.y - S.VIEW_H / 2));
    const k = 1 - Math.exp(-dt * (isWatcher() ? 16 : 60));
    S.camera.x += (tx - S.camera.x) * k;
    S.camera.y += (ty - S.camera.y) * k;
    if (S.camera.shake > 0) { S.camera.shake *= Math.exp(-dt * 9); if (S.camera.shake < 0.3) S.camera.shake = 0; }
}

function castRay(ox, oy, angle, maxDist, walls) {
    const dx = Math.cos(angle), dy = Math.sin(angle);
    let minT = maxDist;
    for (const w of walls) {
        if (ox + maxDist < w.x || ox - maxDist > w.x + w.w || oy + maxDist < w.y || oy - maxDist > w.y + w.h) continue;
        const t1 = (w.x - ox) / dx, t2 = (w.x + w.w - ox) / dx, t3 = (w.y - oy) / dy, t4 = (w.y + w.h - oy) / dy;
        const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4));
        const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4));
        if (tmax >= 0 && tmin <= tmax && tmin >= 0 && tmin < minT) minT = tmin;
    }
    return { x: ox + dx * minT, y: oy + dy * minT };
}
function rayPoly(ox, oy, a0, a1, n, maxDist, walls) {
    const pts = [], step = (a1 - a0) / n;
    for (let i = 0; i <= n; i++) pts.push(castRay(ox, oy, a0 + step * i, maxDist, walls));
    return pts;
}
function hasLOS(a, b) {
    if (!a || !b) return false;
    if ((a.floor || 1) !== (b.floor || 1)) return false;
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    if (d === 0) return true;
    const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
    const walls = [];
    for (const w of S.map.walls) {
        if ((w.floor || 1) !== (a.floor || 1)) continue;
        if (w.x > maxX || w.x + w.w < minX || w.y > maxY || w.y + w.h < minY) continue;
        walls.push(w);
    }
    if (!walls.length) return true;
    const steps = Math.ceil(d / 12);
    for (let i = 1; i < steps; i++) {
        const t = i / steps, x = a.x + dx * t, y = a.y + dy * t;
        for (const w of walls) if (x > w.x && x < w.x + w.w && y > w.y && y < w.y + w.h) return false;
    }
    return true;
}

function drawFog(m, floorWalls) {
    const hunter = m.role === 'maniac' || m.role === 'furry';
    const base = hunter ? 290 : 165, cone = hunter ? 560 : 410, half = hunter ? 0.62 : 0.52;
    if (!S.fogCanvas) { S.fogCanvas = document.createElement('canvas'); S.fogCanvas.width = S.VIEW_W; S.fogCanvas.height = S.VIEW_H; S.fogCtx = S.fogCanvas.getContext('2d'); }
    const f = S.fogCtx;
    f.globalCompositeOperation = 'source-over';
    f.fillStyle = 'rgba(4,6,12,0.96)'; f.fillRect(0, 0, S.VIEW_W, S.VIEW_H);
    const cx = m.x - S.camera.x, cy = m.y - S.camera.y, ang = m.angle || 0;
    const around = rayPoly(m.x, m.y, 0, Math.PI * 2, 72, base, floorWalls);
    const conePts = rayPoly(m.x, m.y, ang - half, ang + half, 54, cone, floorWalls);
    f.globalCompositeOperation = 'destination-out';
    const g = f.createRadialGradient(cx, cy, base * 0.15, cx, cy, base);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.75, 'rgba(255,255,255,0.85)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    f.fillStyle = g; f.beginPath(); f.moveTo(cx, cy);
    for (const p of around) f.lineTo(p.x - S.camera.x, p.y - S.camera.y);
    f.closePath(); f.fill();
    const cg = f.createRadialGradient(cx, cy, 15, cx, cy, cone);
    cg.addColorStop(0, 'rgba(255,255,255,1)'); cg.addColorStop(0.7, 'rgba(255,255,255,0.75)'); cg.addColorStop(1, 'rgba(255,255,255,0)');
    f.fillStyle = cg; f.beginPath(); f.moveTo(cx, cy);
    for (const p of conePts) f.lineTo(p.x - S.camera.x, p.y - S.camera.y);
    f.closePath(); f.fill();
    f.globalCompositeOperation = 'source-over';
    ctx.drawImage(S.fogCanvas, 0, 0);
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    const bg = ctx.createRadialGradient(cx, cy, 10, cx, cy, cone * 0.9);
    if (hunter) { bg.addColorStop(0, 'rgba(255,71,87,0.22)'); bg.addColorStop(1, 'rgba(255,71,87,0)'); }
    else { bg.addColorStop(0, 'rgba(255,244,214,0.20)'); bg.addColorStop(1, 'rgba(255,244,214,0)'); }
    ctx.fillStyle = bg; ctx.beginPath(); ctx.moveTo(cx, cy);
    for (const p of conePts) ctx.lineTo(p.x - S.camera.x, p.y - S.camera.y);
    ctx.closePath(); ctx.fill(); ctx.restore();
}

function drawMinimap(m) {
    const fl = m.floor || 1, watch = isWatcher();
    mctx.fillStyle = 'rgba(8,12,20,0.92)'; mctx.fillRect(0, 0, MINI_W, MINI_H);
    const sx = MINI_W / S.MAP_W, sy = MINI_H / S.MAP_H;
    mctx.strokeStyle = 'rgba(46,213,115,0.08)'; mctx.lineWidth = 1;
    for (let x = 0; x < MINI_W; x += 25) { mctx.beginPath(); mctx.moveTo(x, 0); mctx.lineTo(x, MINI_H); mctx.stroke(); }
    for (let y = 0; y < MINI_H; y += 25) { mctx.beginPath(); mctx.moveTo(0, y); mctx.lineTo(MINI_W, y); mctx.stroke(); }
    mctx.fillStyle = '#475569';
    for (const w of S.map.walls) if ((w.floor || 1) === fl) mctx.fillRect(w.x * sx, w.y * sy, Math.max(1.5, w.w * sx), Math.max(1.5, w.h * sy));
    if (S.map.stairs) { mctx.fillStyle = '#f1c40f'; for (const st of S.map.stairs) if ((st.floor || 1) === fl) mctx.fillRect(st.x * sx, st.y * sy, st.w * sx, st.h * sy); }
    for (const gate of S.gates) { if ((gate.floor || 1) !== fl) continue; mctx.fillStyle = gate.open ? '#2ed573' : S.gatesPowered ? '#ffa502' : '#64748b'; mctx.fillRect(gate.x * sx, gate.y * sy, Math.max(2, gate.w * sx), Math.max(2, gate.h * sy)); }
    for (const g of S.generators) { if ((g.floor || 1) !== fl) continue; mctx.fillStyle = g.fixed ? '#2ed573' : '#ffa502'; mctx.beginPath(); mctx.arc(g.x * sx + 2, g.y * sy + 2, 3, 0, Math.PI * 2); mctx.fill(); }
    if (watch) for (const id in S.players) { const p = S.players[id]; if (p.offline || (p.floor || 1) !== fl) continue; mctx.fillStyle = p.color; mctx.beginPath(); mctx.arc(p.x * sx, p.y * sy, 2.5, 0, Math.PI * 2); mctx.fill(); }
    if (S.camping && S.camping.active && m.role === 'student') {
        const man = S.players[S.camping.maniacId];
        if (man && (man.floor || 1) === fl) { mctx.fillStyle = '#ff4757'; mctx.beginPath(); mctx.arc(man.x * sx, man.y * sy, 3.5, 0, Math.PI * 2); mctx.fill(); }
    }
    mctx.strokeStyle = 'rgba(255,255,255,0.25)'; mctx.lineWidth = 1;
    mctx.strokeRect(S.camera.x * sx, S.camera.y * sy, S.VIEW_W * sx, S.VIEW_H * sy);
    mctx.fillStyle = m.color; mctx.beginPath(); mctx.arc(m.x * sx, m.y * sy, 4, 0, Math.PI * 2); mctx.fill();
    mctx.fillStyle = floorTheme(fl).ind; mctx.font = 'bold 11px "Courier New", monospace'; mctx.textAlign = 'left';
    mctx.fillText(`ЭТ ${fl}/${maxFloor()}`, 6, 14);
}

function drawCharacter(p, isMe, m, myFloor) {
    const angle = p.angle || 0, dying = p.healthState === 'dying', hooked = p.healthState === 'hooked';
    const hunter = p.role === 'maniac' || p.role === 'furry';
    ctx.save(); ctx.translate(p.x, p.y);
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.beginPath(); ctx.ellipse(0, 12, 16, 8, 0, 0, Math.PI * 2); ctx.fill();
    if (p.role === 'maniac') {
        const pulse = 22 + Math.sin(Date.now() / 100) * 5;
        const aura = ctx.createRadialGradient(0, 0, 8, 0, 0, pulse + 12);
        aura.addColorStop(0, 'rgba(255,71,87,0.45)'); aura.addColorStop(1, 'rgba(255,71,87,0)');
        ctx.fillStyle = aura; ctx.beginPath(); ctx.arc(0, 0, pulse + 12, 0, Math.PI * 2); ctx.fill();
    } else if (p.role === 'furry') { ctx.strokeStyle = 'rgba(255,165,2,0.7)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 19, 0, Math.PI * 2); ctx.stroke(); }
    else if (p.eliminated) { ctx.strokeStyle = 'rgba(148,163,184,0.6)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 19, 0, Math.PI * 2); ctx.stroke(); }
    else if (m && m.role === 'student' && !isMe) { ctx.strokeStyle = 'rgba(46,213,115,0.55)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(0, 0, 18, 0, Math.PI * 2); ctx.stroke(); }

    if (hunter && (p.execCharges || 0) > 0) {
        const r = 27 + Math.sin(Date.now() / 150) * 3;
        ctx.strokeStyle = 'rgba(255,71,87,0.9)'; ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 5]); ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    if (dying && m && (m.role === 'maniac' || m.role === 'furry') && (m.execCharges || 0) > 0) {
        const r = 24 + Math.sin(Date.now() / 120) * 4;
        ctx.strokeStyle = 'rgba(255,195,18,0.95)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#f1c40f'; ctx.font = 'bold 11px "Courier New", monospace'; ctx.textAlign = 'center';
        ctx.fillText('[R] КАЗНЬ', 0, 40);
    }

    ctx.save(); ctx.rotate(angle);
    if (dying) {
        const pulse = 22 + Math.sin(Date.now() / 160) * 4;
        ctx.strokeStyle = 'rgba(255,71,87,0.65)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, pulse, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#1e293b'; ctx.strokeStyle = '#0a0d14'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.roundRect(-22, -7, 14, 6, 3); ctx.roundRect(-20, 2, 13, 6, 3); ctx.fill(); ctx.stroke();
        ctx.fillStyle = p.color; ctx.beginPath(); ctx.roundRect(-2, -16, 6, 12, 3); ctx.roundRect(1, 5, 6, 12, 3); ctx.fill(); ctx.stroke();
        ctx.fillStyle = p.color; ctx.beginPath(); ctx.roundRect(-11, -9, 20, 18, 6); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#f8fafc'; ctx.beginPath(); ctx.arc(13, 1, 8.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(14, -3.5); ctx.lineTo(17, -1); ctx.moveTo(17, -3.5); ctx.lineTo(14, -1);
        ctx.moveTo(14, 2.5); ctx.lineTo(17, 5); ctx.moveTo(17, 2.5); ctx.lineTo(14, 5);
        ctx.stroke();
    } else {
        ctx.fillStyle = p.role === 'maniac' ? '#b31222' : p.color;
        ctx.beginPath(); ctx.ellipse(0, 0, 11, 17, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#0a0d14'; ctx.lineWidth = 2; ctx.stroke();
        if (p.role === 'student') { ctx.fillStyle = '#cbd5e1'; ctx.fillRect(6, 9, 10, 4); ctx.fillStyle = '#fef08a'; ctx.fillRect(15, 9, 2, 4); }
        if (hunter) { ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(8, 12); ctx.lineTo(20, 10); ctx.moveTo(8, 15); ctx.lineTo(21, 15); ctx.stroke(); }
        ctx.fillStyle = p.role === 'maniac' ? '#ff4757' : '#f8fafc';
        ctx.beginPath(); ctx.arc(2, 0, 10, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#0a0d14'; ctx.lineWidth = 1.8; ctx.stroke();
        if (hunter || p.eliminated) {
            ctx.fillStyle = p.role === 'maniac' ? '#ff4757' : p.eliminated ? '#94a3b8' : '#ffa502';
            ctx.beginPath();
            ctx.moveTo(-2, -7); ctx.lineTo(-9, -15); ctx.lineTo(4, -9);
            ctx.moveTo(-2, 7); ctx.lineTo(-9, 15); ctx.lineTo(4, 9);
            ctx.fill();
            ctx.fillStyle = p.eliminated ? '#e2e8f0' : '#fff200';
            ctx.shadowColor = p.eliminated ? '#94a3b8' : '#ff4757'; ctx.shadowBlur = 8;
            ctx.beginPath(); ctx.arc(9, -3.5, 2, 0, Math.PI * 2); ctx.arc(9, 3.5, 2, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
        }
    }
    ctx.restore();
    let badge = '';
    if (p.eliminated) badge = '💀';
    else if (p.role === 'maniac') badge = '🐺';
    else if (p.role === 'furry') badge = '🐾';
    else if (p.role === 'escaped') badge = '🏃';
    else if (hooked) badge = '🪝';
    else if (dying) badge = '☠️';
    else if (p.healthState === 'injured') badge = '🩸';
    if (hunter && (p.execCharges || 0) > 0) badge += '☠️'.repeat(Math.min(3, p.execCharges));
    if (p.isBot) badge = '🤖' + badge;
    if (badge) { ctx.font = '15px Arial'; ctx.textAlign = 'center'; ctx.fillText(badge, 0, -34); }
    ctx.font = 'bold 12px "Courier New", monospace'; ctx.textAlign = 'center';
    const label = `${p.name}${S.deanVisionActive && (p.floor || 1) !== myFloor ? ` [${p.floor || 1} эт.]` : ''}`;
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    const tw = ctx.measureText(label).width;
    ctx.fillRect(-tw / 2 - 4, -29, tw + 8, 15);
    ctx.fillStyle = p.eliminated ? '#cbd5e1' : p.role === 'maniac' ? '#ff6b81' : '#f8fafc';
    ctx.fillText(label, 0, -18);
    if (hooked) {
        const pct = Math.max(0, p.hookTimer / 45000);
        ctx.fillStyle = 'rgba(0,0,0,0.8)'; ctx.fillRect(-24, 20, 48, 6);
        ctx.fillStyle = '#ff4757'; ctx.fillRect(-23, 21, 46 * pct, 4);
        if (p.unhookProgress > 0) { ctx.fillStyle = '#2ed573'; ctx.fillRect(-23, 28, 46 * (p.unhookProgress / 100), 4); }
        if (isMe) {
            ctx.fillStyle = 'rgba(0,0,0,0.8)'; ctx.fillRect(-24, 34, 48, 6);
            ctx.fillStyle = '#f1c40f'; ctx.fillRect(-23, 35, 46 * ((p.selfUnhookProgress || 0) / 100), 4);
            ctx.fillStyle = '#f1c40f'; ctx.font = 'bold 11px "Courier New", monospace';
            ctx.fillText(`E: сняться (${p.selfAttempts || 0}/3, шанс ${unhookPct()}%)`, 0, 52);
        }
    } else if (p.recoverProgress > 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.8)'; ctx.fillRect(-24, 20, 48, 6);
        ctx.fillStyle = '#2ed573'; ctx.fillRect(-23, 21, 46 * (p.recoverProgress / 100), 4);
    }
    if (hunter && p.checking) {
        const pr = Math.min(1, (Date.now() - p.checking.start) / p.checking.duration);
        ctx.fillStyle = 'rgba(0,0,0,0.8)'; ctx.fillRect(-24, 40, 48, 6);
        ctx.fillStyle = '#f1c40f'; ctx.fillRect(-23, 41, 46 * pr, 4);
        ctx.fillStyle = '#f1c40f'; ctx.font = 'bold 11px "Courier New", monospace';
        ctx.fillText('🔍 проверка шкафа', 0, 58);
    }
    ctx.restore();
}

function drawGates(m, myFloor) {
    for (const gate of S.gates) {
        if ((gate.floor || 1) !== myFloor) continue;
        const powered = S.gatesPowered;
        const glow = ctx.createRadialGradient(gate.x + gate.w / 2, gate.y + gate.h / 2, 4, gate.x + gate.w / 2, gate.y + gate.h / 2, 90);
        glow.addColorStop(0, gate.open ? 'rgba(46,213,115,0.5)' : powered ? 'rgba(255,165,2,0.35)' : 'rgba(100,116,139,0.15)');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow; ctx.fillRect(gate.x - 60, gate.y - 60, gate.w + 120, gate.h + 120);
        ctx.fillStyle = gate.open ? 'rgba(46,213,115,0.25)' : powered ? 'rgba(255,165,2,0.15)' : 'rgba(51,65,85,0.4)';
        ctx.fillRect(gate.x, gate.y, gate.w, gate.h);
        ctx.strokeStyle = gate.open ? '#2ed573' : powered ? '#ffa502' : '#64748b';
        ctx.lineWidth = 3; ctx.strokeRect(gate.x, gate.y, gate.w, gate.h);
        for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(gate.x + (gate.w / 4) * i, gate.y + 4); ctx.lineTo(gate.x + (gate.w / 4) * i, gate.y + gate.h - 4); ctx.stroke(); }
        ctx.font = 'bold 13px "Courier New", monospace'; ctx.textAlign = 'center';
        ctx.fillStyle = gate.open ? '#2ed573' : powered ? '#ffa502' : '#94a3b8';
        ctx.fillText(gate.open ? '🚪 ОТКРЫТО — БЕГИ!' : powered ? `🚪 ВОРОТА ${Math.floor(gate.progress)}%` : '🚪 ВОРОТА (нет питания)', gate.x + gate.w / 2, gate.y - 10);
        if (powered && !gate.open) {
            ctx.fillStyle = 'rgba(0,0,0,0.8)'; ctx.fillRect(gate.x, gate.y + gate.h + 6, gate.w, 6);
            ctx.fillStyle = '#ffa502'; ctx.fillRect(gate.x + 1, gate.y + gate.h + 7, (gate.w - 2) * gate.progress / 100, 4);
        }
        if (m && m.role === 'student' && powered && !gate.open) {
            const d = Math.hypot(m.x - (gate.x + gate.w / 2), m.y - (gate.y + gate.h / 2));
            if (d < GATE_RANGE) { ctx.fillStyle = '#f1c40f'; ctx.font = 'bold 14px "Courier New", monospace'; ctx.fillText('[E] ОТКРЫТЬ ВОРОТА', gate.x + gate.w / 2, gate.y + gate.h + 26); }
        }
    }
}

function drawSkillCheck() {
    const sk = S.skillPending;
    if (!sk) return;
    const pos = Math.min(1, (performance.now() - sk.start) / sk.duration);
    const W = 340, H = 22, X = S.VIEW_W / 2 - W / 2, Y = S.VIEW_H - 150;
    ctx.save();
    ctx.fillStyle = 'rgba(7,9,15,0.9)'; ctx.fillRect(X - 12, Y - 34, W + 24, H + 52);
    ctx.strokeStyle = '#f1c40f'; ctx.lineWidth = 2; ctx.strokeRect(X - 12, Y - 34, W + 24, H + 52);
    ctx.fillStyle = '#f1c40f'; ctx.font = 'bold 14px "Courier New", monospace'; ctx.textAlign = 'center';
    ctx.fillText('⚡ SKILL CHECK — жми SPACE в зоне!', S.VIEW_W / 2, Y - 12);
    ctx.fillStyle = '#1e293b'; ctx.fillRect(X, Y, W, H);
    const gx = X + sk.zoneStart * W, gw = sk.goodWidth * W;
    ctx.fillStyle = 'rgba(255,165,2,0.55)'; ctx.fillRect(gx, Y, gw, H);
    const cx = gx + gw / 2, cw = sk.greatWidth * W;
    ctx.fillStyle = 'rgba(46,213,115,0.85)'; ctx.fillRect(cx - cw / 2, Y, cw, H);
    ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1; ctx.strokeRect(X, Y, W, H);
    const nx = X + pos * W;
    ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(nx, Y - 6); ctx.lineTo(nx, Y + H + 6); ctx.stroke();
    ctx.fillStyle = '#f8fafc'; ctx.beginPath(); ctx.arc(nx, Y - 8, 4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
}

function drawCamperAura(m, myFloor, shX, shY) {
    if (!S.camping || !S.camping.active || !m || m.role !== 'student') return;
    const man = S.players[S.camping.maniacId];
    if (!man || (man.floor || 1) !== myFloor) return;
    ctx.save(); ctx.translate(-S.camera.x + shX, -S.camera.y + shY);
    const pulse = 26 + Math.sin(Date.now() / 110) * 6;
    const glow = ctx.createRadialGradient(man.x, man.y, 4, man.x, man.y, pulse + 18);
    glow.addColorStop(0, 'rgba(255,71,87,0.95)'); glow.addColorStop(0.5, 'rgba(255,165,2,0.5)'); glow.addColorStop(1, 'rgba(255,71,87,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(man.x, man.y, pulse + 18, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ff4757'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(man.x, man.y, 16, 0, Math.PI * 2); ctx.stroke();
    const label = '⚠️ КЕМПИТ КРЮК!';
    ctx.font = 'bold 13px "Courier New", monospace'; ctx.textAlign = 'center';
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(0,0,0,0.85)'; ctx.fillRect(man.x - tw / 2 - 5, man.y - 36, tw + 10, 17);
    ctx.fillStyle = '#ff6b81'; ctx.fillText(label, man.x, man.y - 23);
    ctx.restore();
}

function drawModeBanner() {
    const students = Object.values(S.players).filter(p => p.role === 'student' && !p.offline).length;
    const infection = S.mode === 'infection';
    const second = infection
        ? Object.values(S.players).filter(p => p.role === 'furry').length
        : Object.values(S.players).filter(p => p.eliminated).length;
    const W = 270, X = S.VIEW_W / 2 - W / 2;
    ctx.fillStyle = 'rgba(10,14,23,0.82)'; ctx.fillRect(X, 15, W, 30);
    ctx.strokeStyle = infection ? '#2ed573' : '#f1c40f'; ctx.lineWidth = 1.5; ctx.strokeRect(X, 15, W, 30);
    ctx.fillStyle = infection ? '#7bed9f' : '#f1c40f'; ctx.font = 'bold 13px "Courier New", monospace'; ctx.textAlign = 'center';
    ctx.fillText(infection ? `☣️ Студентов: ${students} · Фурри: ${second}` : `🎓 Живых: ${students} · Убито: ${second}`, S.VIEW_W / 2, 35);
}

function drawExecutionMeter(m) {
    const need = execNeed();
    const charges = m.execCharges || 0;
    const prog = Math.min(need, m.downProgress || 0);
    const W = 250, H = 54, X = S.VIEW_W - W - 15, Y = S.VIEW_H - H - 60;
    ctx.save();
    ctx.fillStyle = 'rgba(10,14,23,0.88)'; ctx.fillRect(X, Y, W, H);
    ctx.strokeStyle = charges > 0 ? '#ff4757' : '#475569'; ctx.lineWidth = 2; ctx.strokeRect(X, Y, W, H);
    ctx.textAlign = 'left';
    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillStyle = charges > 0 ? '#ff6b81' : '#94a3b8';
    ctx.fillText(charges > 0 ? `☠️ КАЗНЬ ГОТОВА ×${charges}  [R]` : '☠️ КАЗНЬ НЕ ЗАРЯЖЕНА', X + 10, Y + 19);
    const bx = X + 10, by = Y + 28, bw = W - 20, bh = 10;
    ctx.fillStyle = '#1e293b'; ctx.fillRect(bx, by, bw, bh);
    for (let i = 1; i < need; i++) {
        const sx = bx + (bw / need) * i;
        ctx.strokeStyle = 'rgba(148,163,184,0.45)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(sx, by); ctx.lineTo(sx, by + bh); ctx.stroke();
    }
    const fill = (prog / need) * bw;
    const grad = ctx.createLinearGradient(bx, by, bx + bw, by);
    grad.addColorStop(0, '#ff4757'); grad.addColorStop(1, '#f1c40f');
    ctx.fillStyle = grad; ctx.fillRect(bx, by, fill, bh);
    ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1; ctx.strokeRect(bx, by, bw, bh);
    ctx.font = 'bold 11px "Courier New", monospace'; ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`Повалено ${prog}/${need} до заряда`, bx, Y + 50);
    ctx.restore();
}

export function start() { requestAnimationFrame(frame); }

function frame(now) {
    if (!lastFrame) lastFrame = now;
    let dt = (now - lastFrame) / 1000;
    lastFrame = now;
    if (!(dt > 0)) dt = 0.016;
    if (dt > 0.1) dt = 0.1;

    const m = me();
    const myFloor = m ? (m.floor || 1) : 1;
    const watch = isWatcher();
    const theme = floorTheme(myFloor);
    ctx.fillStyle = '#07090f'; ctx.fillRect(0, 0, S.VIEW_W, S.VIEW_H);
    if (!S.map) {
        ctx.fillStyle = '#ff4757'; ctx.font = 'bold 24px "Courier New", monospace'; ctx.textAlign = 'center';
        ctx.fillText('ПОДКЛЮЧЕНИЕ К СЕРВЕРУ ИНСТИТУТА...', S.VIEW_W / 2, S.VIEW_H / 2);
        requestAnimationFrame(frame); return;
    }
    if (m) updateCamera(m, dt);
    const shX = S.camera.shake ? (Math.random() - 0.5) * S.camera.shake : 0;
    const shY = S.camera.shake ? (Math.random() - 0.5) * S.camera.shake : 0;
    ctx.save(); ctx.translate(-S.camera.x + shX, -S.camera.y + shY);
    ctx.fillStyle = (myFloor % 2 === 1 ? S.floor1Pattern : S.floor2Pattern) || (myFloor % 2 === 1 ? '#141824' : '#1a162b');
    ctx.fillRect(0, 0, S.MAP_W, S.MAP_H);
    for (const b of S.bloodDecals) { if (b.floor !== myFloor) continue; ctx.fillStyle = `rgba(165,22,22,${b.alpha})`; ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill(); }
    if (S.map.stairs) for (const st of S.map.stairs) {
        if ((st.floor || 1) !== myFloor) continue;
        ctx.fillStyle = 'rgba(241,196,15,0.12)'; ctx.fillRect(st.x, st.y, st.w, st.h);
        ctx.strokeStyle = '#f1c40f'; ctx.lineWidth = 2; ctx.strokeRect(st.x, st.y, st.w, st.h);
        for (let sy = st.y + 12; sy < st.y + st.h - 8; sy += 12) { ctx.beginPath(); ctx.moveTo(st.x + 8, sy); ctx.lineTo(st.x + st.w - 8, sy); ctx.stroke(); }
        ctx.fillStyle = '#f1c40f'; ctx.font = 'bold 12px "Courier New", monospace'; ctx.textAlign = 'center';
        ctx.fillText(`🪜 ${st.label}`, st.x + st.w / 2, st.y - 8);
    }
    const floorWalls = S.map.walls.filter(w => (w.floor || 1) === myFloor);
    for (const w of floorWalls) {
        ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(w.x + 7, w.y + 7, w.w, w.h);
        ctx.fillStyle = theme.wall; ctx.fillRect(w.x, w.y, w.w, w.h);
        ctx.fillStyle = theme.top; ctx.fillRect(w.x, w.y, w.w, Math.min(5, w.h));
        ctx.strokeStyle = '#111622'; ctx.lineWidth = 1.5; ctx.strokeRect(w.x, w.y, w.w, w.h);
    }
    drawGates(m, myFloor);
    for (const h of S.hooks) {
        if ((h.floor || 1) !== myFloor) continue;
        const occ = Boolean(h.victimId);
        if (m && (m.role === 'maniac' || m.role === 'furry') && m.carryingId && !occ) {
            ctx.strokeStyle = 'rgba(255,71,87,0.85)'; ctx.lineWidth = 3;
            ctx.beginPath(); ctx.arc(h.x, h.y, 26 + Math.sin(Date.now() / 140) * 5, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.fillStyle = occ ? 'rgba(255,71,87,0.35)' : 'rgba(148,163,184,0.25)';
        ctx.beginPath(); ctx.arc(h.x, h.y, 16, 0, Math.PI * 2); ctx.fill();
        ctx.font = '20px Arial'; ctx.textAlign = 'center'; ctx.fillText('🪝', h.x, h.y + 7);
    }
    for (const l of S.lockers) {
        if ((l.floor || 1) !== myFloor) continue;
        ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(l.x + 4, l.y + 4, l.w, l.h);
        ctx.fillStyle = l.occupiedBy ? '#4a3b2c' : '#334155'; ctx.fillRect(l.x, l.y, l.w, l.h);
        ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1.5; ctx.strokeRect(l.x, l.y, l.w, l.h);
        ctx.beginPath(); ctx.moveTo(l.x + l.w / 2, l.y + 2); ctx.lineTo(l.x + l.w / 2, l.y + l.h - 2); ctx.stroke();
        if (m && m.role === 'student' && !m.hiding) {
            const d = Math.hypot(m.x - (l.x + l.w / 2), m.y - (l.y + l.h / 2));
            if (d < HIDE_RANGE) {
                ctx.strokeStyle = l.occupiedBy ? '#ff4757' : '#f1c40f'; ctx.lineWidth = 2;
                ctx.strokeRect(l.x - 4, l.y - 4, l.w + 8, l.h + 8);
                ctx.fillStyle = ctx.strokeStyle; ctx.font = 'bold 12px "Courier New", monospace'; ctx.textAlign = 'center';
                ctx.fillText(l.occupiedBy ? 'ЗАНЯТО' : '[Q] СПРЯТАТЬСЯ', l.x + l.w / 2, l.y - 9);
            }
        }
        if (m && (m.role === 'maniac' || m.role === 'furry')) {
            const d = Math.hypot(m.x - (l.x + l.w / 2), m.y - (l.y + l.h / 2));
            if (d < CHECK_RANGE) {
                ctx.strokeStyle = '#ff4757'; ctx.lineWidth = 2;
                ctx.strokeRect(l.x - 4, l.y - 4, l.w + 8, l.h + 8);
                ctx.fillStyle = '#ff4757'; ctx.font = 'bold 12px "Courier New", monospace'; ctx.textAlign = 'center';
                ctx.fillText('[E] ПРОВЕРИТЬ (3с)', l.x + l.w / 2, l.y - 9);
            }
        }
    }
    for (const t of S.traps) if (t.active && (t.floor || 1) === myFloor) {
        ctx.fillStyle = 'rgba(231,76,60,0.35)'; ctx.beginPath(); ctx.arc(t.x, t.y, 18, 0, Math.PI * 2); ctx.fill();
        ctx.font = '18px Arial'; ctx.textAlign = 'center'; ctx.fillText('🪤', t.x, t.y + 6);
    }
    for (const g of S.generators) {
        if ((g.floor || 1) !== myFloor) continue;
        const pulse = g.fixed ? 65 : 45 + Math.sin(Date.now() / 200) * 8;
        const glow = ctx.createRadialGradient(g.x + 20, g.y + 20, 4, g.x + 20, g.y + 20, pulse);
        glow.addColorStop(0, g.fixed ? 'rgba(46,213,115,0.45)' : 'rgba(255,165,2,0.35)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow; ctx.fillRect(g.x - 45, g.y - 45, 130, 130);
        ctx.fillStyle = g.fixed ? '#16a34a' : '#d97706'; ctx.fillRect(g.x, g.y, g.w, g.h);
        ctx.strokeStyle = g.fixed ? '#86efac' : '#fde047'; ctx.lineWidth = 2; ctx.strokeRect(g.x, g.y, g.w, g.h);
        ctx.fillStyle = '#0f172a'; ctx.fillRect(g.x + 8, g.y + 8, g.w - 16, g.h - 16);
        ctx.fillStyle = g.fixed ? '#2ed573' : '#f59e0b'; ctx.beginPath(); ctx.arc(g.x + g.w / 2, g.y + g.h / 2, 6, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#f8fafc'; ctx.font = 'bold 11px "Courier New", monospace'; ctx.textAlign = 'center';
        ctx.fillText(g.fixed ? '⚡ ГОТОВ' : Math.floor(g.progress) + '%', g.x + g.w / 2, g.y + g.h + 15);
        if (!g.fixed) {
            ctx.fillStyle = 'rgba(0,0,0,0.8)'; ctx.fillRect(g.x - 2, g.y - 11, g.w + 4, 6);
            ctx.fillStyle = '#2ed573'; ctx.fillRect(g.x - 1, g.y - 10, (g.w + 2) * (g.progress / 100), 4);
            if (g.progress > 0 && Math.random() < 0.35) spawnSpark(g.x + 20, g.y + 20, myFloor);
        }
    }
    for (let i = S.slashes.length - 1; i >= 0; i--) {
        const s = S.slashes[i];
        if (s.floor === myFloor) {
            const a = s.life / (s.maxLife || 14);
            ctx.save(); ctx.strokeStyle = `rgba(255,71,87,${a})`; ctx.shadowColor = '#ff4757'; ctx.shadowBlur = 15; ctx.lineWidth = 8 * a;
            ctx.beginPath(); ctx.arc(s.x, s.y, 58, s.angle - 1.15, s.angle + 1.15); ctx.stroke(); ctx.restore();
        }
        s.life--; if (s.life <= 0) S.slashes.splice(i, 1);
    }
    const VIEW_RADIUS = m ? ((m.role === 'maniac' || m.role === 'furry') ? 560 : 410) : 9999;
    for (const id in S.players) {
        const p = S.players[id];
        if (!p || p.offline) continue;
        if ((p.role === 'spectator' || p.role === 'escaped') && !watch) continue;
        const hidden = p.hiding;
        if (hidden && !watch) continue;
        const pf = p.floor || 1;
        const hookedOrDying = p.role === 'student' && (p.healthState === 'hooked' || p.healthState === 'dying');
        const through = watch || S.adminWallhack || S.deanVisionActive || (hookedOrDying && pf === myFloor);
        if (pf !== myFloor && !watch && !S.adminWallhack && !S.deanVisionActive) continue;
        const d = m ? Math.hypot(p.x - m.x, p.y - m.y) : 0;
        if (id !== S.myId && !through && d > VIEW_RADIUS + 40) continue;
        if (id !== S.myId && !through && m && !hasLOS(m, p)) continue;
        if (p.role === 'student' && (p.healthState === 'injured' || p.healthState === 'dying') && p.studentClass !== 'stealth' && Math.random() < 0.1) {
            S.bloodDecals.push({ x: p.x + (Math.random() - 0.5) * 32, y: p.y + (Math.random() - 0.5) * 32, r: 2 + Math.random() * 5.5, floor: pf, alpha: 0.75 + Math.random() * 0.25 });
            if (S.bloodDecals.length > 350) S.bloodDecals.splice(0, 40);
        }
        if (hidden && watch) { ctx.globalAlpha = 0.55; drawCharacter(p, id === S.myId, m, myFloor); ctx.globalAlpha = 1; }
        else drawCharacter(p, id === S.myId, m, myFloor);
        if (watch && m && id === m.spectateTargetId) {
            ctx.strokeStyle = '#f1c40f'; ctx.setLineDash([5, 5]); ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(p.x, p.y, 24, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        }
    }
    for (let i = S.particles.length - 1; i >= 0; i--) {
        const pt = S.particles[i];
        if (pt.floor === myFloor) { ctx.fillStyle = pt.color; ctx.fillRect(pt.x, pt.y, pt.size || 3, pt.size || 3); }
        pt.x += pt.vx; pt.y += pt.vy; pt.life--; if (pt.life <= 0) S.particles.splice(i, 1);
    }
    ctx.restore();
    if (m && S.gameState === 'playing' && !S.adminWallhack && !watch) drawFog(m, floorWalls);
    drawCamperAura(m, myFloor, shX, shY);
    if (S.deanVisionActive && m && S.gameState === 'playing') {
        ctx.save(); ctx.translate(-S.camera.x + shX, -S.camera.y + shY);
        for (const id in S.players) {
            const p = S.players[id];
            if (id === S.myId || p.offline || p.role === 'maniac') continue;
            const pf = p.floor || 1;
            const pulse = 24 + Math.sin(Date.now() / 110) * 6;
            const glow = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, pulse + 16);
            glow.addColorStop(0, 'rgba(255,71,87,0.95)'); glow.addColorStop(0.5, 'rgba(255,165,2,0.55)'); glow.addColorStop(1, 'rgba(255,71,87,0)');
            ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(p.x, p.y, pulse + 16, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = '#ff4757'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(p.x, p.y, 15, 0, Math.PI * 2); ctx.stroke();
            const status = p.hiding ? ' [В ШКАФУ!]' : pf !== myFloor ? ` [${pf} ЭТ.]` : '';
            const label = `👁️ ${p.name}${status}`;
            ctx.font = 'bold 13px "Courier New", monospace'; ctx.textAlign = 'center';
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = 'rgba(0,0,0,0.85)'; ctx.fillRect(p.x - tw / 2 - 5, p.y - 34, tw + 10, 17);
            ctx.fillStyle = p.hiding ? '#f1c40f' : '#ff6b81'; ctx.fillText(label, p.x, p.y - 21);
        }
        ctx.restore();
    }
    if (m && m.role === 'student' && S.gameState === 'playing') {
        const maniac = Object.values(S.players).find(p => (p.role === 'maniac' || p.role === 'furry') && !p.offline && (p.floor || 1) === myFloor);
        if (maniac) {
            const d = Math.hypot(maniac.x - m.x, maniac.y - m.y);
            if (d < 460) {
                const hb = Math.pow(Math.sin(Date.now() / (100 + d * 0.25)), 4);
                const intensity = (1 - d / 460) * (0.3 + hb * 0.35);
                const vig = ctx.createRadialGradient(S.VIEW_W / 2, S.VIEW_H / 2, S.VIEW_W * 0.2, S.VIEW_W / 2, S.VIEW_H / 2, S.VIEW_W * 0.65);
                vig.addColorStop(0, 'rgba(255,0,0,0)'); vig.addColorStop(1, `rgba(220,20,60,${Math.max(0, intensity)})`);
                ctx.fillStyle = vig; ctx.fillRect(0, 0, S.VIEW_W, S.VIEW_H);
            }
        }
    }
    const showMini = m && S.gameState === 'playing' && m.role !== 'maniac';
    if (showMini) { minimap.style.display = 'block'; drawMinimap(m); } else minimap.style.display = 'none';
    if (m && S.gameState === 'playing') {
        ctx.fillStyle = 'rgba(10,14,23,0.8)'; ctx.fillRect(S.VIEW_W - 155, 15, 140, 36);
        ctx.strokeStyle = theme.ind; ctx.lineWidth = 1.5; ctx.strokeRect(S.VIEW_W - 155, 15, 140, 36);
        ctx.fillStyle = '#f8fafc'; ctx.font = 'bold 14px "Courier New", monospace'; ctx.textAlign = 'center';
        ctx.fillText(`🏢 ${myFloor}/${maxFloor()} ЭТАЖ`, S.VIEW_W - 85, 38);
        drawModeBanner();
        if (m.role === 'maniac' || m.role === 'furry') drawExecutionMeter(m);
    }
    if (S.gameState === 'playing') {
        ctx.fillStyle = '#94a3b8'; ctx.font = '12px "Courier New", monospace'; ctx.textAlign = 'left';
        const hunter = m && (m.role === 'maniac' || m.role === 'furry');
        if (watch) {
            const tag = m && m.eliminated ? '💀 УБИТ' : 'ЗРИТЕЛЬ';
            ctx.fillText(`${tag}: SPACE/ЛКМ — следить | C/ПКМ или WASD — полёт | 1-${maxFloor()} — этаж`, 15, S.VIEW_H - 16);
            if (S.spectateName) { ctx.fillStyle = '#f1c40f'; ctx.font = 'bold 14px "Courier New", monospace'; ctx.fillText(`👁️ Слежка: ${S.spectateName}`, 15, S.VIEW_H - 42); }
        } else if (hunter) {
            ctx.fillText('ЛКМ — удар | R — ☠️ казнь лежачего | E — крюк / шкаф (3с) | F — способность', 15, S.VIEW_H - 16);
        }
        else if (m && m.healthState === 'hooked') ctx.fillText(`🪝 E (зажать) — попытка сняться с крюка (шанс ${unhookPct()}%, 3 попытки)`, 15, S.VIEW_H - 16);
        else if (S.gatesPowered) ctx.fillText('🚪 ВОРОТА ЗАПИТАНЫ! Добеги до ворот (1 этаж) и удержи E, затем беги внутрь!', 15, S.VIEW_H - 16);
        else ctx.fillText('WASD — бег | E (зажать) — чинить / спасать | Q — шкаф | SPACE — skill check | Enter — чат', 15, S.VIEW_H - 16);
        const fixed = S.generators.filter(g => g.fixed).length;
        ctx.fillStyle = fixed === S.generators.length ? '#2ed573' : '#f1c40f';
        ctx.font = 'bold 16px "Courier New", monospace';
        ctx.fillText(`⚡ ГЕНЕРАТОРЫ: ${fixed} / ${S.generators.length}`, 15, S.VIEW_H - (watch && S.spectateName ? 66 : 42));
        if (S.camping && S.camping.active && m && m.role === 'student') {
            ctx.fillStyle = '#ff4757'; ctx.font = 'bold 15px "Courier New", monospace';
            ctx.fillText('⚠️ МАНЬЯК КЕМПИТ КРЮК — его аура видна!', 15, S.VIEW_H - (watch && S.spectateName ? 88 : 64));
        }
        if (m && m.role === 'maniac') {
            ctx.textAlign = 'right';
            if (m.abilityCooldown > 0) { ctx.fillStyle = '#ff4757'; ctx.font = 'bold 15px "Courier New", monospace'; ctx.fillText(`⏳ СПОСОБНОСТЬ [F]: ${Math.ceil(m.abilityCooldown / 1000)}с`, S.VIEW_W - 15, S.VIEW_H - 16); }
            else { ctx.fillStyle = '#2ed573'; ctx.font = 'bold 15px "Courier New", monospace'; ctx.fillText('✨ СПОСОБНОСТЬ ГОТОВА [F]', S.VIEW_W - 15, S.VIEW_H - 16); }
        }
    }
    if (!m) {
        ctx.fillStyle = 'rgba(7,9,15,0.7)'; ctx.fillRect(0, 0, S.VIEW_W, S.VIEW_H);
        ctx.fillStyle = '#f1c40f'; ctx.font = 'bold 22px "Courier New", monospace'; ctx.textAlign = 'center';
        ctx.fillText('ПЕРЕПОДКЛЮЧЕНИЕ К РАУНДУ...', S.VIEW_W / 2, S.VIEW_H / 2);
    }
    if (m && m.hiding) { ctx.fillStyle = '#2ed573'; ctx.font = 'bold 18px "Courier New", monospace'; ctx.textAlign = 'center'; ctx.fillText('🙈 ТЫ В ШКАФЧИКЕ (НАЖМИ Q ЧТОБЫ ВЫЙТИ)', S.VIEW_W / 2, 75); }
    if (m && m.eliminated && S.gameState === 'playing') {
        ctx.fillStyle = 'rgba(148,163,184,0.10)'; ctx.fillRect(0, 0, S.VIEW_W, S.VIEW_H);
        ctx.fillStyle = '#cbd5e1'; ctx.font = 'bold 20px "Courier New", monospace'; ctx.textAlign = 'center';
        ctx.fillText('💀 ТЫ УБИТ — НАБЛЮДАЕШЬ ЗА РАУНДОМ', S.VIEW_W / 2, S.VIEW_H - 96);
    }
    if (S.deanVisionActive) { ctx.fillStyle = 'rgba(255,71,87,0.25)'; ctx.fillRect(0, 0, S.VIEW_W, 48); ctx.fillStyle = '#fff'; ctx.font = 'bold 18px "Courier New", monospace'; ctx.textAlign = 'center'; ctx.fillText(`👁️ РЕНТГЕН ДЕКАНА: ${Math.ceil(S.deanVisionTimer / 1000)}с`, S.VIEW_W / 2, 32); }
    if (S.gameState === 'playing' && m && m.role === 'student' && m.healthState !== 'hooked') drawSkillCheck();
    if (S.flashT > 0) { ctx.fillStyle = `rgba(255,195,18,${Math.min(1, S.flashT / 35)})`; ctx.font = 'bold 20px "Courier New", monospace'; ctx.textAlign = 'center'; ctx.fillText(S.flashMsg, S.VIEW_W / 2, 110); S.flashT--; }
    requestAnimationFrame(frame);
}