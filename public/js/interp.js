import { S } from './state.js';
import { TICK_RATE, MOVE_SEND_MS } from './config.js';

const PLAYER_R = 13;
const HARD_SNAP = 150;
const SOFT_SNAP = 60;
const SOFT_RATE = 40;

let last = 0;
let sendAcc = 0;
const prev = { floor: null, health: null, hiding: false, carried: false, hooked: false, role: null };

function collidesClient(x, y, floor) {
    if (!S.map || !S.map.walls) return false;
    const l = x - PLAYER_R, r = x + PLAYER_R, t = y - PLAYER_R, b = y + PLAYER_R;
    for (const w of S.map.walls) {
        if ((w.floor || 1) !== floor) continue;
        if (r > w.x && l < w.x + w.w && b > w.y && t < w.y + w.h) return true;
    }
    return false;
}

function lerpAngle(a, b, k) {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + d * k;
}

function controllable(p) {
    return !!p && !p.isBot &&
        (p.role === 'student' || p.role === 'maniac' || p.role === 'furry') &&
        (p.healthState === 'healthy' || p.healthState === 'injured' || p.healthState === 'dying') &&
        !p.hiding && !p.carriedBy && p.hookId == null;
}

function axes() {
    const K = S.pressed;
    let dx = 0, dy = 0;
    if (K.has('w') || K.has('arrowup')) dy -= 1;
    if (K.has('s') || K.has('arrowdown')) dy += 1;
    if (K.has('a') || K.has('arrowleft')) dx -= 1;
    if (K.has('d') || K.has('arrowright')) dx += 1;
    return { dx, dy };
}

function syncPrev(p) {
    prev.floor = p.floor; prev.health = p.healthState;
    prev.hiding = !!p.hiding; prev.carried = !!p.carriedBy;
    prev.hooked = (p.hookId != null); prev.role = p.role;
}

function changed(p) {
    return prev.floor !== p.floor || prev.health !== p.healthState ||
        prev.hiding !== !!p.hiding || prev.carried !== !!p.carriedBy ||
        prev.hooked !== (p.hookId != null) || prev.role !== p.role;
}

export function tick(now) {
    if (!last) { last = now; return; }
    let dt = (now - last) / 1000;
    last = now;
    if (!(dt > 0)) return;
    if (dt > 0.1) dt = 0.1;

    if (S.gameState !== 'playing' || !S.raw) return;

    const kRemote = 1 - Math.exp(-dt * 20);
    const kSelfFollow = 1 - Math.exp(-dt * 26);
    const meId = S.myId;

    for (const id in S.raw) {
        if (id === meId) continue;
        const r = S.raw[id], p = S.players[id];
        if (!p) continue;
        const err = Math.hypot(r.x - p.x, r.y - p.y);
        if (err > HARD_SNAP || r.floor !== p.floor) { p.x = r.x; p.y = r.y; p.floor = r.floor; }
        else { p.x += (r.x - p.x) * kRemote; p.y += (r.y - p.y) * kRemote; }
        p.angle = lerpAngle(p.angle || 0, r.angle || 0, kRemote);
    }

    const p = S.players[meId], r = S.raw[meId];
    if (!p || !r) return;

    if (!controllable(p)) {
        const err = Math.hypot(r.x - p.x, r.y - p.y);
        if (err > HARD_SNAP || r.floor !== p.floor || changed(p)) { p.x = r.x; p.y = r.y; p.floor = r.floor; }
        else { p.x += (r.x - p.x) * kSelfFollow; p.y += (r.y - p.y) * kSelfFollow; }
        syncPrev(p);
        sendAcc = 0;
        return;
    }

    if (changed(p) || r.floor !== p.floor) {
        p.x = r.x; p.y = r.y; p.floor = r.floor;
        syncPrev(p);
    } else {
        const sp = (r.speed || p.speed || p.baseSpeed || 3) * TICK_RATE;
        const { dx, dy } = axes();
        if (dx || dy) {
            const step = sp * dt;
            const mx = dx * step, my = dy * step;
            const sub = Math.max(1, Math.ceil(Math.max(Math.abs(mx), Math.abs(my)) / 5));
            const sx = mx / sub, sy = my / sub;
            for (let i = 0; i < sub; i++) {
                if (!collidesClient(p.x + sx, p.y, p.floor)) p.x += sx;
                if (!collidesClient(p.x, p.y + sy, p.floor)) p.y += sy;
            }
            p.x = Math.max(PLAYER_R, Math.min(S.MAP_W - PLAYER_R, p.x));
            p.y = Math.max(PLAYER_R, Math.min(S.MAP_H - PLAYER_R, p.y));
        }
        const ex = r.x - p.x, ey = r.y - p.y;
        const err = Math.hypot(ex, ey);
        if (err > HARD_SNAP) { p.x = r.x; p.y = r.y; p.floor = r.floor; }
        else if (err > SOFT_SNAP) {
            const corr = Math.min(err - SOFT_SNAP, SOFT_RATE * dt);
            p.x += (ex / err) * corr; p.y += (ey / err) * corr;
        }
    }

    sendAcc += dt * 1000;
    if (sendAcc >= MOVE_SEND_MS) {
        sendAcc = 0;
        if (S.socket && S.socket.connected) S.socket.emit('move', { x: p.x, y: p.y, floor: p.floor, angle: p.angle || 0 });
    }
}