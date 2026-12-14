const C = require('../config/constants');
const { ensureStats, resetStudentState, applyManiacClass, performAttack, maniacInteract } = require('./logic');

let botCounter = 0;
const COLORS = ['#2ecc71', '#3498db', '#f1c40f', '#9b59b6', '#1abc9c', '#e84393', '#ff7f50', '#00cec9'];

function addBot(players, role, maniacClass, studentClass) {
    if (Object.keys(players).length >= C.BOT_MAX_PLAYERS) return null;
    const n = ++botCounter;
    const id = 'bot_' + n;
    const p = {
        id, isBot: true,
        x: 150, y: 150, floor: 1, angle: 0,
        role: role === 'maniac' ? 'maniac' : 'student',
        name: (role === 'maniac' ? '🤖 Бот-маньяк ' : '🤖 Бот-студент ') + n,
        color: COLORS[n % COLORS.length],
        keys: {}, alive: true, offline: false, hiding: false, hidingIn: null,
        maniacClass: maniacClass || 'furry', studentClass: studentClass || 'botan',
        abilityCooldown: 0, spectateTargetId: null
    };
    ensureStats(p);
    if (p.role === 'maniac') applyManiacClass(p); else resetStudentState(p);
    players[id] = p;
    return p;
}

function removeBot(players, id) {
    const p = players[id];
    if (!p || !p.isBot) return false;
    if (p.hidingIn) p.hidingIn.occupiedBy = null;
    delete players[id];
    return true;
}

function setMove(p, tx, ty) {
    const dx = tx - p.x, dy = ty - p.y;
    p.keys = {};
    if (Math.abs(dx) > 6) p.keys[dx > 0 ? 'd' : 'a'] = true;
    if (Math.abs(dy) > 6) p.keys[dy > 0 ? 's' : 'w'] = true;
    if (dx || dy) p.angle = Math.atan2(dy, dx);
}

function navTo(p, tx, ty, tf, map) {
    if ((p.floor || 1) !== (tf || 1)) {
        const dir = (tf || 1) > (p.floor || 1) ? 1 : -1;
        const st = (map.stairs || []).find(s => (s.floor || 1) === (p.floor || 1) && s.targetFloor === (p.floor || 1) + dir);
        if (st) { setMove(p, st.x + st.w / 2, st.y + st.h / 2); return false; }
    }
    setMove(p, tx, ty);
    return true;
}
const dist = (a, x, y) => Math.hypot(a.x - x, a.y - y);

function botThink(p, players, state, io, now) {
    const map = state.currentMap;
    p.keys = {};
    if (p.role === 'student') {
        if (p.healthState === 'hooked') { p.keys = { e: true }; return; }
        if (p.healthState === 'carried' || p.hiding) return;
        const maniac = Object.values(players).find(o => o.role === 'maniac' && !o.offline);
        const mates = Object.values(players).filter(o => o.id !== p.id && !o.offline && o.role === 'student');
        if (state.gatesPowered) {
            const open = (state.gates || []).find(g => g.open);
            if (open) { navTo(p, open.x + open.w / 2, open.y + open.h / 2, open.floor || 1, map); return; }
            const g = (state.gates || [])[0];
            if (g) {
                const arrived = navTo(p, g.x + g.w / 2, g.y + g.h / 2, g.floor || 1, map);
                if (arrived && dist(p, g.x + g.w / 2, g.y + g.h / 2) < C.GATE_RANGE) p.keys.e = true;
            }
            return;
        }
        if (maniac && (maniac.floor || 1) === (p.floor || 1) && dist(p, maniac.x, maniac.y) < 260) {
            setMove(p, p.x * 2 - maniac.x, p.y * 2 - maniac.y);
            return;
        }
        const hooked = mates.find(o => o.healthState === 'hooked');
        if (hooked) {
            const arrived = navTo(p, hooked.x, hooked.y, hooked.floor || 1, map);
            if (arrived && dist(p, hooked.x, hooked.y) < C.INTERACT_RANGE) p.keys.e = true;
            return;
        }
        const hurt = mates.find(o => o.healthState === 'injured' || o.healthState === 'dying');
        if (hurt) {
            const arrived = navTo(p, hurt.x, hurt.y, hurt.floor || 1, map);
            if (arrived && dist(p, hurt.x, hurt.y) < C.INTERACT_RANGE) p.keys.e = true;
            return;
        }
        const gens = map.generators.filter(g => !g.fixed);
        gens.sort((a, b) => (((a.floor || 1) === (p.floor || 1) ? 0 : 10000) + dist(p, a.x, a.y)) - (((b.floor || 1) === (p.floor || 1) ? 0 : 10000) + dist(p, b.x, b.y)));
        const g = gens[0];
        if (g) {
            const arrived = navTo(p, g.x + g.w / 2, g.y + g.h / 2, g.floor || 1, map);
            if (arrived && dist(p, g.x + g.w / 2, g.y + g.h / 2) < C.REPAIR_RANGE) p.keys.e = true;
        } else setMove(p, p.x + Math.cos(now / 900) * 60, p.y + Math.sin(now / 900) * 60);
        return;
    }
    if (p.role === 'maniac') {
        if (p.carryingId) {
            const hook = map.hooks.find(h => !h.victimId && (h.floor || 1) === (p.floor || 1));
            if (hook) {
                const arrived = navTo(p, hook.x, hook.y, p.floor, map);
                if (arrived && dist(p, hook.x, hook.y) < C.INTERACT_RANGE) maniacInteract(p, players, map, io);
            }
            return;
        }
        const dying = Object.values(players).find(o => o.role === 'student' && o.healthState === 'dying' && !o.offline && (o.floor || 1) === (p.floor || 1));
        if (dying && dist(p, dying.x, dying.y) < C.INTERACT_RANGE) { maniacInteract(p, players, map, io); return; }
        const targets = Object.values(players).filter(o => o.role === 'student' && !o.offline && o.healthState !== 'hooked' && o.healthState !== 'carried' && !o.hiding);
        targets.sort((a, b) => (((a.floor || 1) === (p.floor || 1) ? 0 : 10000) + dist(p, a.x, a.y)) - (((b.floor || 1) === (p.floor || 1) ? 0 : 10000) + dist(p, b.x, b.y)));
        const t = targets[0];
        if (!t) {
            const locker = map.lockers.find(l => l.occupiedBy && (l.floor || 1) === (p.floor || 1) && dist(p, l.x, l.y) < C.CHECK_RANGE);
            if (locker) maniacInteract(p, players, map, io);
            else setMove(p, p.x + Math.cos(now / 1100) * 80, p.y + Math.sin(now / 1100) * 80);
            return;
        }
        navTo(p, t.x, t.y, t.floor || 1, map);
        p.angle = Math.atan2(t.y - p.y, t.x - p.x);
        if ((t.floor || 1) === (p.floor || 1) && dist(p, t.x, t.y) < C.ATTACK_RANGE * 0.9) performAttack(p, players, io, now);
    }
}

module.exports = { addBot, removeBot, botThink };