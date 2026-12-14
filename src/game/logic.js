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

function lineOfSight(map, a, b) {
    if (!map || !a || !b) return false;
    if ((a.floor || 1) !== (b.floor || 1)) return false;
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.ceil(d / 10);
    for (let i = 1; i < steps; i++) {
        const t = i / steps, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
        for (const w of map.walls) {
            if ((w.floor || 1) !== (a.floor || 1)) continue;
            if (x > w.x && x < w.x + w.w && y > w.y && y < w.y + w.h) return false;
        }
    }
    return true;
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
    p.checking = null;
    p.lockerCheckCd = 0;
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

function assignSpawns(players, map) {
    const spawns = map.spawns || [];
    if (!spawns.length) return;
    const pick = () => spawns[Math.floor(Math.random() * spawns.length)];
    const maniac = Object.values(players).find(p => p.role === 'maniac' && !p.offline);
    if (maniac) { const s = pick(); maniac.x = s.x; maniac.y = s.y; maniac.floor = s.floor || 1; }
    for (const p of Object.values(players)) {
        if (p === maniac) continue;
        let best = null, bestD = -1;
        for (let i = 0; i < 32; i++) {
            const s = pick();
            const d = maniac ? (((s.floor || 1) === (maniac.floor || 1)) ? Math.hypot(s.x - maniac.x, s.y - maniac.y) : 1e9) : 1e9;
            if (d >= C.SAFE_SPAWN_DIST) { best = s; break; }
            if (d > bestD) { bestD = d; best = s; }
        }
        if (!best) best = pick();
        p.x = best.x; p.y = best.y; p.floor = best.floor || 1;
    }
}

function applySkillCheck(p, map, io, quality) {
    const gen = map.generators.find(g => g.id === (p.skill && p.skill.genId));
    if (!gen) { p.skill = null; return; }
    const q = ['great', 'good', 'miss'].includes(quality) ? quality : 'miss';
    const st = ensureStats(p);
    if (q === 'great') { gen.progress = Math.min(100, gen.progress + C.SKILL_GREAT_BONUS); st.skillGreat++; }
    else if (q === 'good') { gen.progress = Math.min(100, gen.progress + C.SKILL_GOOD_BONUS); st.skillGood++; }
    else { gen.progress = Math.max(0, gen.progress - C.SKILL_MISS_PENALTY); st.skillMiss++; io.emit('skillCheckFail', { id: p.id, name: p.name, x: p.x, y: p.y, floor: p.floor }); }
    io.to(p.id).emit('skillCheckFeedback', { quality: q });
    if (gen.progress >= 100 && !gen.fixed) { gen.fixed = true; st.gens++; io.emit('genFixed', { name: gen.name }); }
    p.skill = null;
}

function hideInLocker(p, map, io) {
    if (p.hiding) return true;
    for (const locker of map.lockers) {
        if ((locker.floor || 1) !== p.floor) continue;
        const lx = locker.x + locker.w / 2, ly = locker.y + locker.h / 2;
        if (Math.hypot(p.x - lx, p.y - ly) < C.HIDE_RANGE) {
            if (locker.occupiedBy) continue;
            p.hiding = true; p.hidingIn = locker; locker.occupiedBy = p.id; p.keys = {};
            io.emit('playerHide', { id: p.id, locker });
            return true;
        }
    }
    return false;
}

function unhideLocker(p, io) {
    if (!p.hiding) return;
    if (p.hidingIn) p.hidingIn.occupiedBy = null;
    p.hiding = false; p.hidingIn = null; p.keys = {};
    io.emit('playerUnhide', { id: p.id });
}

function performAttack(p, players, map, io, now) {
    if (p.role !== 'maniac' && p.role !== 'furry') return false;
    if (p.attackCooldown > now) return false;
    p.attackCooldown = now + 900;
    io.emit('maniacSlash', { id: p.id, x: p.x, y: p.y, floor: p.floor, angle: p.angle });
    for (const id in players) {
        const t = players[id];
        if (id === p.id || t.offline || t.role !== 'student') continue;
        if (t.hiding || t.healthState === 'hooked' || t.healthState === 'carried') continue;
        if (t.floor !== p.floor) continue;
        if (!lineOfSight(map, p, t)) continue;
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

function finishLockerCheck(p, players, map, io, now) {
    const locker = p.checking.locker;
    p.checking = null;
    p.lockerCheckCd = now + C.LOCKER_CHECK_COOLDOWN;
    if (locker.occupiedBy) {
        const other = players[locker.occupiedBy];
        if (other && other.role === 'student') {
            other.hiding = false; other.hidingIn = null; locker.occupiedBy = null;
            p.carryingId = other.id; other.healthState = 'carried'; other.carriedBy = p.id;
            io.emit('lockerFound', { id: other.id, name: other.name });
            io.emit('playerUnhide', { id: other.id });
        }
    }
    io.to(p.id).emit('lockerCheckDone', {});
}

function maniacInteract(p, players, map, io) {
    const now = Date.now();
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
            if (p.checking) return;
            if (p.lockerCheckCd && p.lockerCheckCd > now) { io.to(p.id).emit('lockerCheckCooldown', {}); return; }
            p.checking = { locker, start: now, duration: C.LOCKER_CHECK_MIN + Math.random() * (C.LOCKER_CHECK_MAX - C.LOCKER_CHECK_MIN) };
            io.to(p.id).emit('lockerCheckStart', { duration: p.checking.duration });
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

module.exports = { collides, lineOfSight, initMapObjects, ensureStats, resetStudentState, applyManiacClass, convertToFurry, escapePlayer, assignSpawns, applySkillCheck, hideInLocker, unhideLocker, performAttack, maniacInteract, finishLockerCheck, checkWin };