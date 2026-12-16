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
    const af = a.floor || 1;
    if (af !== (b.floor || 1)) return false;
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    if (d === 0) return true;
    const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
    const walls = [];
    for (const w of map.walls) {
        if ((w.floor || 1) !== af) continue;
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

function initMapObjects(map) {
    for (const g of map.generators) { g.progress = 0; g.fixed = false; }
    for (const l of map.lockers) l.occupiedBy = null;
    for (const h of map.hooks) h.victimId = null;
    for (const gate of (map.gates || [])) { gate.progress = 0; gate.open = false; }
}

function ensureStats(p) {
    if (!p.stats) p.stats = { gens: 0, heals: 0, unhooks: 0, escapes: 0, hooks: 0, downs: 0, skillGreat: 0, skillGood: 0, skillMiss: 0, chase: 0, selfUnhooks: 0, kills: 0, executions: 0 };
    if (p.stats.kills === undefined) p.stats.kills = 0;
    if (p.stats.executions === undefined) p.stats.executions = 0;
    return p.stats;
}

function resetStudentState(p) {
    const cls = STUDENT_CLASSES[p.studentClass] || STUDENT_CLASSES.botan;
    p.baseSpeed = cls.speed; p.speed = cls.speed;
    p.healthState = 'healthy';
    p.hookCount = 0; p.hookTimer = C.HOOK_MAX_TIME;
    p.recoverProgress = 0; p.unhookProgress = 0;
    p.selfUnhookProgress = 0; p.selfAttempts = 0;
    p.boostUntil = 0; p.slowUntil = 0;
    p.carryingId = null; p.carriedBy = null; p.hookId = null;
    p.stairCooldown = 0; p.skill = null; p.skillNext = 0; p.repairingGen = null;
    p.checking = null; p.lockerCheckCd = 0;
    p.execCharges = 0; p.downProgress = 0;
    p.botHookCd = 0; p.botPath = null; p.botPathIdx = 0; p.botPathUntil = 0;
    p.botLastSeen = null; p.botGenPick = null; p.botGenUntil = 0;
    p.lastMoveAt = 0; p.moveBudget = 0; p.moveRate = 0;
}

function applyManiacClass(p) {
    const cls = MANIAC_CLASSES[p.maniacClass] || MANIAC_CLASSES.furry;
    p.baseSpeed = cls.speed; p.speed = cls.speed;
    p.carryingId = null; p.attackCooldown = 0; p.wipeUntil = 0;
    p.checking = null; p.lockerCheckCd = 0;
    p.execCharges = 0; p.downProgress = 0;
    p.botHookCd = 0; p.botPath = null; p.botPathIdx = 0; p.botPathUntil = 0; p.botLastSeen = null;
    p.lastMoveAt = 0; p.moveBudget = 0; p.moveRate = 0;
}

function firstActive(players) {
    const c = Object.values(players).find(x => !x.offline && x.role !== 'spectator' && x.role !== 'escaped');
    return c ? c.id : null;
}

function detach(p, players, map) {
    if (p.hidingIn) { p.hidingIn.occupiedBy = null; p.hidingIn = null; }
    p.hiding = false;
    if (p.hookId !== null && p.hookId !== undefined && map.hooks[p.hookId]) map.hooks[p.hookId].victimId = null;
    p.hookId = null;
    if (p.carriedBy && players[p.carriedBy]) players[p.carriedBy].carryingId = null;
    p.carriedBy = null;
    if (p.carryingId && players[p.carryingId]) {
        const v = players[p.carryingId];
        v.carriedBy = null;
        if (v.role === 'student') v.healthState = 'dying';
    }
    p.carryingId = null; p.skill = null; p.checking = null;
}

function convertToFurry(p, currentMap, io, players) {
    detach(p, players || {}, currentMap);
    p.role = 'furry'; p.eliminated = false;
    p.color = '#e67e22'; p.healthState = 'healthy';
    p.baseSpeed = 3.8; p.speed = 3.8;
    p.execCharges = 0; p.downProgress = 0;
    io.emit('converted', { id: p.id, name: p.name });
}

function eliminateToSpectator(p, currentMap, io, players) {
    detach(p, players || {}, currentMap);
    p.role = 'spectator'; p.eliminated = true; p.wantsSpectate = false;
    p.healthState = 'healthy';
    p.spectateTargetId = firstActive(players || {});
    p.keys = {};
    io.emit('playerEliminated', { id: p.id, name: p.name });
    io.to(p.id).emit('eliminatedInfo', {});
}

function eliminate(p, currentMap, io, players, mode, killer) {
    if (killer) ensureStats(killer).kills++;
    if (mode === 'infection') convertToFurry(p, currentMap, io, players);
    else eliminateToSpectator(p, currentMap, io, players);
}

function grantDownCredit(p, io) {
    p.downProgress = (p.downProgress || 0) + 1;
    if (p.downProgress >= C.EXECUTION_DOWN_NEED) {
        p.downProgress -= C.EXECUTION_DOWN_NEED;
        p.execCharges = (p.execCharges || 0) + 1;
        io.emit('executionReady', { id: p.id, name: p.name, charges: p.execCharges });
    }
    io.emit('executionProgress', { id: p.id, charges: p.execCharges || 0, progress: p.downProgress || 0 });
}

function escapePlayer(p, io) {
    if (p.hidingIn) p.hidingIn.occupiedBy = null;
    if (p.hookId !== null) p.hookId = null;
    p.hiding = false; p.hidingIn = null; p.carriedBy = null;
    p.role = 'escaped'; p.spectateTargetId = null;
    ensureStats(p).escapes++;
    io.emit('playerEscaped', { id: p.id, name: p.name });
}

function assignSpawns(players, map) {
    const spawns = map.spawns || [];
    if (!spawns.length) return;
    const pick = () => spawns[Math.floor(Math.random() * spawns.length)];
    const maniac = Object.values(players).find(p => p.role === 'maniac' && !p.offline);
    if (maniac) { const s = pick(); maniac.x = s.x; maniac.y = s.y; maniac.floor = s.floor || 1; maniac.lastMoveAt = 0; maniac.moveBudget = 0; }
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
        p.lastMoveAt = 0; p.moveBudget = 0;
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
            p.hiding = true; p.hidingIn = locker; locker.occupiedBy = p.id; p.keys = {}; p.skill = null;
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

function performAttack(p, players, map, io, now, mode) {
    if (p.role !== 'maniac' && p.role !== 'furry') return false;
    if (p.checking) return false;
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
        if (d > C.ATTACK_RANGE) continue;
        const a2t = Math.atan2(t.y - p.y, t.x - p.x);
        let diff = Math.abs(a2t - p.angle);
        if (diff > Math.PI) diff = 2 * Math.PI - diff;
        if (diff > 1.25) continue;

        if (t.healthState === 'dying') {
            if ((p.execCharges || 0) <= 0) {
                p.attackCooldown = now + 450;
                io.to(p.id).emit('executionBlocked', { need: C.EXECUTION_DOWN_NEED, progress: p.downProgress || 0 });
                return false;
            }
            p.execCharges--;
            p.wipeUntil = now + 2200; p.attackCooldown = now + 2400;
            ensureStats(p).executions++;
            io.emit('executionUsed', { id: p.id, name: p.name, victimId: t.id, victim: t.name, x: t.x, y: t.y, floor: t.floor, charges: p.execCharges, progress: p.downProgress || 0 });
            eliminate(t, map, io, players, mode, p);
            return true;
        }

        p.wipeUntil = now + 2000; p.attackCooldown = now + 2200;
        if (t.healthState === 'healthy') {
            t.healthState = 'injured'; t.boostUntil = now + 2200;
            io.emit('playerHit', { id: t.id, state: 'injured', x: t.x, y: t.y, floor: t.floor });
        } else {
            t.healthState = 'dying'; t.recoverProgress = 0; t.skill = null;
            ensureStats(p).downs++;
            io.emit('playerHit', { id: t.id, state: 'dying', x: t.x, y: t.y, floor: t.floor });
            grantDownCredit(p, io);
        }
        return true;
    }
    return false;
}

function executeVictim(p, players, map, io, mode) {
    if (p.role !== 'maniac' && p.role !== 'furry') return false;
    if (p.checking || p.carryingId) return false;
    if ((p.execCharges || 0) <= 0) { io.to(p.id).emit('executionBlocked', { need: C.EXECUTION_DOWN_NEED, progress: p.downProgress || 0 }); return false; }
    let best = null, bestD = Infinity;
    for (const id in players) {
        const t = players[id];
        if (t.offline || t.role !== 'student' || t.healthState !== 'dying') continue;
        if (t.hiding || t.floor !== p.floor) continue;
        const d = Math.hypot(t.x - p.x, t.y - p.y);
        if (d > C.EXECUTION_RANGE) continue;
        if (!lineOfSight(map, p, t)) continue;
        if (d < bestD) { bestD = d; best = t; }
    }
    if (!best) { io.to(p.id).emit('executionNoTarget', {}); return false; }
    const now = Date.now();
    p.execCharges--;
    p.angle = Math.atan2(best.y - p.y, best.x - p.x);
    p.wipeUntil = now + 2200; p.attackCooldown = now + 2400;
    ensureStats(p).executions++;
    io.emit('maniacSlash', { id: p.id, x: p.x, y: p.y, floor: p.floor, angle: p.angle });
    io.emit('executionUsed', { id: p.id, name: p.name, victimId: best.id, victim: best.name, x: best.x, y: best.y, floor: best.floor, charges: p.execCharges, progress: p.downProgress || 0 });
    eliminate(best, map, io, players, mode, p);
    return true;
}

function finishLockerCheck(p, players, map, io, now) {
    const locker = p.checking.locker;
    p.checking = null;
    p.lockerCheckCd = now + C.LOCKER_CHECK_COOLDOWN;
    if (locker.occupiedBy) {
        const other = players[locker.occupiedBy];
        if (other && other.role === 'student') {
            other.hiding = false; other.hidingIn = null; locker.occupiedBy = null;
            p.carryingId = other.id; other.healthState = 'carried'; other.carriedBy = p.id; other.skill = null;
            io.emit('lockerFound', { id: other.id, name: other.name });
            io.emit('playerUnhide', { id: other.id });
        }
    }
    io.to(p.id).emit('lockerCheckDone', {});
}

function maniacInteract(p, players, map, io, mode) {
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
                    victim.selfUnhookProgress = 0; victim.selfAttempts = 0; victim.skill = null;
                    ensureStats(p).hooks++;
                    if (victim.hookCount === 2) victim.hookTimer = Math.min(victim.hookTimer, C.HOOK_MAX_TIME / 2);
                    if (victim.hookCount >= 3) eliminate(victim, map, io, players, mode, p);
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
            p.carryingId = t.id; t.healthState = 'carried'; t.carriedBy = p.id; t.skill = null;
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

module.exports = { collides, lineOfSight, initMapObjects, ensureStats, resetStudentState, applyManiacClass, firstActive, detach, convertToFurry, eliminateToSpectator, eliminate, grantDownCredit, escapePlayer, assignSpawns, applySkillCheck, hideInLocker, unhideLocker, performAttack, executeVictim, maniacInteract, finishLockerCheck, checkWin };