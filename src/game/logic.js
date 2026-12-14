const { STUDENT_CLASSES, MANIAC_CLASSES } = require('./classes');
const C = require('../config/constants');

function collides(x, y, floor, currentMap) {
    const W = currentMap.walls;
    if (!W) return false;
    const l = x - C.PLAYER_R, r = x + C.PLAYER_R, t = y - C.PLAYER_R, b = y + C.PLAYER_R;
    for (const w of W) {
        if ((w.floor || 1) !== floor) continue;
        if (r > w.x && l < w.x + w.w && b > w.y && t < w.y + w.h) return true;
    }
    return false;
}

function initMapObjects(map) {
    for (const g of map.generators) { g.progress = 0; g.fixed = false; }
    for (const l of map.lockers) l.occupiedBy = null;
    for (const h of map.hooks) h.victimId = null;
    for (const gate of (map.gates || [])) { gate.progress = 0; gate.open = false; }
}

function ensureStats(p) {
    if (!p.stats) p.stats = { gens: 0, heals: 0, unhooks: 0, escapes: 0, hooks: 0, downs: 0, skillGreat: 0, skillGood: 0, skillMiss: 0, chase: 0, selfUnhooks: 0 };
    return p.stats;
}

function resetStudentState(p) {
    const cls = STUDENT_CLASSES[p.studentClass] || STUDENT_CLASSES.botan;
    p.baseSpeed = cls.speed;
    p.speed = cls.speed;
    p.healthState = 'healthy';
    p.hookCount = 0;
    p.hookTimer = C.HOOK_MAX_TIME;
    p.recoverProgress = 0;
    p.unhookProgress = 0;
    p.selfUnhookProgress = 0;
    p.selfAttempts = 0;
    p.boostUntil = 0;
    p.carryingId = null;
    p.carriedBy = null;
    p.hookId = null;
    p.stairCooldown = 0;
    p.skill = null;
    p.skillNext = 0;
    p.repairingGen = null;
}

function applyManiacClass(p) {
    const cls = MANIAC_CLASSES[p.maniacClass] || MANIAC_CLASSES.furry;
    p.baseSpeed = cls.speed;
    p.speed = cls.speed;
    p.carryingId = null;
    p.attackCooldown = 0;
    p.wipeUntil = 0;
}

function convertToFurry(p, currentMap, io) {
    if (p.hookId !== null && currentMap.hooks[p.hookId]) currentMap.hooks[p.hookId].victimId = null;
    p.role = 'furry';
    p.color = '#e67e22';
    p.healthState = 'healthy';
    p.hookId = null;
    p.carriedBy = null;
    p.baseSpeed = 3.8;
    p.speed = 3.8;
    io.emit('converted', { id: p.id, name: p.name });
}

function escapePlayer(p, io) {
    if (p.hidingIn) p.hidingIn.occupiedBy = null;
    if (p.hookId !== null) p.hookId = null;
    p.hiding = false; p.hidingIn = null; p.carriedBy = null;
    p.role = 'escaped';
    p.spectateTargetId = null;
    ensureStats(p).escapes++;
    io.emit('playerEscaped', { id: p.id, name: p.name });
}

function performAttack(p, players, io, now) {
    if (p.role !== 'maniac' && p.role !== 'furry') return false;
    if (p.attackCooldown > now) return false;
    p.attackCooldown = now + 900;
    io.emit('maniacSlash', { id: p.id, x: p.x, y: p.y, floor: p.floor, angle: p.angle });
    for (const id in players) {
        const t = players[id];
        if (id === p.id || t.offline || t.role !== 'student') continue;
        if (t.hiding || t.healthState === 'hooked' || t.healthState === 'carried') continue;
        if (t.floor !== p.floor) continue;
        const d = Math.hypot(t.x - p.x, t.y - p.y);
        if (d <= C.ATTACK_RANGE) {
            const a2t = Math.atan2(t.y - p.y, t.x - p.x);
            let diff = Math.abs(a2t - p.angle);
            if (diff > Math.PI) diff = 2 * Math.PI - diff;
            if (diff <= 1.25) {
                p.wipeUntil = now + 2000; p.attackCooldown = now + 2200;
                if (t.healthState === 'healthy') {
                    t.healthState = 'injured'; t.boostUntil = now + 2200;
                    io.emit('playerHit', { id: t.id, state: 'injured', x: t.x, y: t.y, floor: t.floor });
                } else if (t.healthState === 'injured') {
                    t.healthState = 'dying'; t.recoverProgress = 0; ensureStats(p).downs++;
                    io.emit('playerHit', { id: t.id, state: 'dying', x: t.x, y: t.y, floor: t.floor });
                }
                return true;
            }
        }
    }
    return false;
}

function maniacInteract(p, players, map, io) {
    if (p.carryingId) {
        const victim = players[p.carryingId];
        let hooked = false;
        for (const hook of map.hooks) {
            if ((hook.floor || 1) !== p.floor || hook.victimId) continue;
            if (Math.hypot(p.x - hook.x, p.y - hook.y) < C.INTERACT_RANGE) {
                if (victim) {
                    hook.victimId = victim.id; victim.healthState = 'hooked'; victim.carriedBy = null;
                    victim.hookId = hook.id; victim.x = hook.x; victim.y = hook.y + 10; victim.hookCount += 1;
                    victim.selfUnhookProgress = 0; victim.selfAttempts = 0;
                    ensureStats(p).hooks++;
                    if (victim.hookCount === 2) victim.hookTimer = Math.min(victim.hookTimer, C.HOOK_MAX_TIME / 2);
                    if (victim.hookCount >= 3) convertToFurry(victim, map, io);
                    else io.emit('playerHooked', { id: victim.id, name: victim.name, hookCount: victim.hookCount });
                }
                p.carryingId = null; hooked = true; break;
            }
        }
        if (!hooked && victim) { victim.healthState = 'dying'; victim.carriedBy = null; victim.x = p.x; victim.y = p.y; }
        p.carryingId = null;
        return;
    }
    for (const id in players) {
        const t = players[id];
        if (t.role === 'student' && t.healthState === 'dying' && t.floor === p.floor && Math.hypot(p.x - t.x, p.y - t.y) < C.INTERACT_RANGE) {
            p.carryingId = t.id; t.healthState = 'carried'; t.carriedBy = p.id;
            io.emit('playerCarried', { id: t.id, name: t.name });
            return;
        }
    }
    for (const locker of map.lockers) {
        if ((locker.floor || 1) !== p.floor) continue;
        const lx = locker.x + locker.w / 2, ly = locker.y + locker.h / 2;
        if (Math.hypot(p.x - lx, p.y - ly) < C.CHECK_RANGE) {
            if (locker.occupiedBy) {
                const other = players[locker.occupiedBy];
                if (other && other.role === 'student') {
                    other.hiding = false; other.hidingIn = null; locker.occupiedBy = null;
                    p.carryingId = other.id; other.healthState = 'carried'; other.carriedBy = p.id;
                    io.emit('lockerFound', { id: other.id, name: other.name });
                    io.emit('playerUnhide', { id: other.id });
                }
            }
            return;
        }
    }
}

function checkWin(gameState, state, players, endGame) {
    if (gameState !== 'playing') return;
    const active = Object.values(players).filter(p => p.role === 'student' && !p.offline);
    const escaped = Object.values(players).filter(p => p.role === 'escaped' && !p.offline);
    if (active.length === 0) endGame(escaped.length > 0 ? 'survivors' : 'maniac');
}

module.exports = { collides, initMapObjects, ensureStats, resetStudentState, applyManiacClass, convertToFurry, escapePlayer, performAttack, maniacInteract, checkWin };