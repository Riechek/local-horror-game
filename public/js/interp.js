import { S } from './state.js';

const PLAYER_R = 13;
const TICKS_PER_SEC = 30;
const DEAD_ZONE = 22;
const CORR_SPEED = 90;
const IDLE_CORR_SPEED = 70;
const SNAP_DIST = 180;

let lastNow = 0;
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

function moveAxes() {
    const K = S.pressed;
    let dx = 0, dy = 0;
    if (K.has('w') || K.has('arrowup')) dy -= 1;
    if (K.has('s') || K.has('arrowdown')) dy += 1;
    if (K.has('a') || K.has('arrowleft')) dx -= 1;
    if (K.has('d') || K.has('arrowright')) dx += 1;
    return { dx, dy };
}

function syncPrev(p) {
    prev.floor = p.floor;
    prev.health = p.healthState;
    prev.hiding = !!p.hiding;
    prev.carried = !!p.carriedBy;
    prev.hooked = (p.hookId != null);
    prev.role = p.role;
}

function stateChanged(p) {
    return prev.floor !== p.floor || prev.health !== p.healthState ||
        prev.hiding !== !!p.hiding || prev.carried !== !!p.carriedBy ||
        prev.hooked !== (p.hookId != null) || prev.role !== p.role;
}

function predictSelf(p, r, dt) {
    if (stateChanged(p)) {
        p.x = r.x; p.y = r.y; p.floor = r.floor;
        syncPrev(p);
        return;
    }

    const perTick = r.speed || p.speed || p.baseSpeed || 3;
    const pxPerSec = perTick * TICKS_PER_SEC;
    const { dx, dy } = moveAxes();
    const moving = dx !== 0 || dy !== 0;

    if (moving) {
        const step = pxPerSec * dt;
        const mx = dx * step, my = dy * step;
        const sub = Math.max(1, Math.ceil(Math.max(Math.abs(mx), Math.abs(my)) / 6));
        const sx = mx / sub, sy = my / sub;
        for (let i = 0; i < sub; i++) {
            if (!collidesClient(p.x + sx, p.y, p.floor)) p.x += sx;
            if (!collidesClient(p.x, p.y + sy, p.floor)) p.y += sy;
        }
    }

    const ex = r.x - p.x, ey = r.y - p.y;
    const err = Math.hypot(ex, ey);

    if (err > SNAP_DIST || r.floor !== p.floor) {
        p.x = r.x; p.y = r.y; p.floor = r.floor;
        syncPrev(p);
        return;
    }
    if (err < 0.01) return;

    const budget = (moving ? CORR_SPEED : IDLE_CORR_SPEED) * dt;
    const allowed = moving ? Math.max(0, err - DEAD_ZONE) : err;
    if (allowed <= 0) return;
    const corr = Math.min(allowed, budget);
    p.x += (ex / err) * corr;
    p.y += (ey / err) * corr;
}

export function tick(now) {
    if (!lastNow) { lastNow = now; return; }
    let dt = (now - lastNow) / 1000;
    lastNow = now;
    if (!(dt > 0)) return;
    if (dt > 0.1) dt = 0.1;

    if (S.gameState !== 'playing' || !S.raw) return;

    const k = 1 - Math.exp(-dt * 18);
    const meId = S.myId;

    for (const id in S.raw) {
        const r = S.raw[id];
        const p = S.players[id];
        if (!p) continue;

        if (id === meId && controllable(p)) {
            predictSelf(p, r, dt);
            continue;
        }

        const err = Math.hypot(r.x - p.x, r.y - p.y);
        if (err > SNAP_DIST || r.floor !== p.floor) { p.x = r.x; p.y = r.y; p.floor = r.floor; }
        else { p.x += (r.x - p.x) * k; p.y += (r.y - p.y) * k; }
        p.angle = lerpAngle(p.angle || 0, r.angle || 0, k);
        if (id === meId) syncPrev(p);
    }
}