import { S } from './state.js';

const PLAYER_R = 13;
let last = 0;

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

export function tick(now) {
    const dt = Math.min(50, Math.max(0, now - last)) / 1000;
    last = now;
    if (S.gameState !== 'playing' || !S.raw) return;
    const k = 1 - Math.exp(-dt * 14);

    for (const id in S.raw) {
        const r = S.raw[id];
        const p = S.players[id];
        if (!p) continue;
        const isMe = id === S.myId;
        const controllable = isMe && !p.isBot &&
            (p.role === 'student' || p.role === 'maniac' || p.role === 'furry') &&
            (p.healthState === 'healthy' || p.healthState === 'injured' || p.healthState === 'dying') &&
            !p.hiding && !p.carriedBy && p.hookId == null;

        if (controllable) {
            const sp = p.speed || p.baseSpeed || 3;
            let dx = 0, dy = 0;
            const K = S.pressed;
            if (K.has('w') || K.has('arrowup')) dy -= sp;
            if (K.has('s') || K.has('arrowdown')) dy += sp;
            if (K.has('a') || K.has('arrowleft')) dx -= sp;
            if (K.has('d') || K.has('arrowright')) dx += sp;
            if (dx || dy) {
                if (!collidesClient(p.x + dx, p.y, p.floor)) p.x += dx;
                if (!collidesClient(p.x, p.y + dy, p.floor)) p.y += dy;
            }
            const err = Math.hypot(r.x - p.x, r.y - p.y);
            if (err > 70 || r.floor !== p.floor) { p.x = r.x; p.y = r.y; p.floor = r.floor; }
            else { p.x += (r.x - p.x) * 0.12; p.y += (r.y - p.y) * 0.12; }
        } else {
            const err = Math.hypot(r.x - p.x, r.y - p.y);
            if (err > 160 || r.floor !== p.floor) { p.x = r.x; p.y = r.y; p.floor = r.floor; }
            else { p.x += (r.x - p.x) * k; p.y += (r.y - p.y) * k; }
        }
        p.angle = lerpAngle(p.angle || 0, r.angle || 0, controllable ? 0.5 : k);
    }
}