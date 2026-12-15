import { S } from './state.js';

const PLAYER_R = 13;
const TICK_MS = 1000 / 30;
const DEAD_ZONE = 26;
const MAX_CORR = 3.0;
const SNAP_DIST = 170;

let lastNow = 0;
let acc = 0;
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

function moveKeys() {
    const K = S.pressed;
    let dx = 0, dy = 0;
    if (K.has('w') || K.has('arrowup')) dy -= 1;
    if (K.has('s') || K.has('arrowdown')) dy += 1;
    if (K.has('a') || K.has('arrowleft')) dx -= 1;
    if (K.has('d') || K.has('arrowright')) dx += 1;
    return { dx, dy };
}

function stepSelf(p, r) {
    const stateChanged =
        prev.floor !== p.floor || prev.health !== p.healthState ||
        prev.hiding !== !!p.hiding || prev.carried !== !!p.carriedBy ||
        prev.hooked !== (p.hookId != null) || prev.role !== p.role;

    if (stateChanged) {
        p.x = r.x; p.y = r.y; p.floor = r.floor;
        prev.floor = p.floor; prev.health = p.healthState;
        prev.hiding = !!p.hiding; prev.carried = !!p.carriedBy;
        prev.hooked = (p.hookId != null); prev.role = p.role;
        return;
    }

    const sp = r.speed || p.speed || p.baseSpeed || 3;
    const { dx, dy } = moveKeys();
    const moving = dx !== 0 || dy !== 0;

    if (moving) {
        const mx = dx * sp, my = dy * sp;
        if (!collidesClient(p.x + mx, p.y, p.floor)) p.x += mx;
        if (!collidesClient(p.x, p.y + my, p.floor)) p.y += my;
    }

    const ex = r.x - p.x, ey = r.y - p.y;
    const err = Math.hypot(ex, ey);

    if (err > SNAP_DIST || r.floor !== p.floor) {
        p.x = r.x; p.y = r.y; p.floor = r.floor;
        prev.floor = p.floor;
        return;
    }
    if (err < 0.001) return;

    const allowed = moving ? Math.max(0, err - DEAD_ZONE) : err;
    if (allowed <= 0) return;
    const corr = Math.min(allowed, moving ? MAX_CORR : 2.0);
    p.x += (ex / err) * corr;
    p.y += (ey / err) * corr;
}

export function tick(now) {
    if (!lastNow) lastNow = now;
    let frame = now - lastNow;
    lastNow = now;
    if (frame < 0) frame = 0;
    if (frame > 250) frame = 250;

    if (S.gameState !== 'playing' || !S.raw) { acc = 0; return; }

    const k = 1 - Math.exp(-(frame / 1000) * 16);
    const meId = S.myId;
    let selfPair = null;

    for (const id in S.raw) {
        const r = S.raw[id];
        const p = S.players[id];
        if (!p) continue;

        if (id === meId && controllable(p)) { selfPair = { p, r }; continue; }

        const err = Math.hypot(r.x - p.x, r.y - p.y);
        if (err > SNAP_DIST || r.floor !== p.floor) { p.x = r.x; p.y = r.y; p.floor = r.floor; }
        else { p.x += (r.x - p.x) * k; p.y += (r.y - p.y) * k; }
        p.angle = lerpAngle(p.angle || 0, r.angle || 0, k);
    }

    if (!selfPair) { acc = 0; return; }

    acc += frame;
    let guard = 0;
    while (acc >= TICK_MS && guard < 8) {
        acc -= TICK_MS;
        guard++;
        stepSelf(selfPair.p, selfPair.r);
    }
    if (acc > TICK_MS * 8) acc = 0;

    const { p, r } = selfPair;
    const { dx, dy } = moveKeys();
    const targetAngle = (dx || dy) ? Math.atan2(dy, dx) : (r.angle || p.angle || 0);
    p.angle = lerpAngle(p.angle || 0, targetAngle, 1 - Math.exp(-(frame / 1000) * 22));
}