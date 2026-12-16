const { STUDENT_CLASSES } = require('./classes');
const { collides, checkWin, ensureStats, escapePlayer, finishLockerCheck, eliminate } = require('./logic');
const { botThink } = require('./bots');
const C = require('../config/constants');

const SPEC_SPEED = 6.5;
const R = (a, b) => a + Math.random() * (b - a);

function applySkill(p, gen, quality, io) {
    const st = ensureStats(p);
    if (quality === 'great') { gen.progress = Math.min(100, gen.progress + C.SKILL_GREAT_BONUS); st.skillGreat++; io.to(p.id).emit('skillCheckFeedback', { quality }); }
    else if (quality === 'good') { gen.progress = Math.min(100, gen.progress + C.SKILL_GOOD_BONUS); st.skillGood++; io.to(p.id).emit('skillCheckFeedback', { quality }); }
    else {
        gen.progress = Math.max(0, gen.progress - C.SKILL_MISS_PENALTY); st.skillMiss++;
        io.to(p.id).emit('skillCheckFeedback', { quality });
        io.emit('skillCheckFail', { id: p.id, name: p.name, x: p.x, y: p.y, floor: p.floor });
    }
    if (gen.progress >= 100 && !gen.fixed) { gen.fixed = true; st.gens++; io.emit('genFixed', { name: gen.name }); }
    p.skill = null;
}

function slimPlayer(p) {
    return {
        id: p.id, name: p.name, color: p.color, role: p.role,
        isBot: !!p.isBot, isHost: !!p.isHost, eliminated: !!p.eliminated,
        x: p.x, y: p.y, floor: p.floor, angle: p.angle,
        healthState: p.healthState, hiding: !!p.hiding,
        hookId: p.hookId === undefined ? null : p.hookId,
        carriedBy: p.carriedBy || null, carryingId: p.carryingId || null,
        speed: p.speed, baseSpeed: p.baseSpeed,
        hookTimer: p.hookTimer, selfUnhookProgress: p.selfUnhookProgress || 0, selfAttempts: p.selfAttempts || 0,
        unhookProgress: p.unhookProgress || 0, recoverProgress: p.recoverProgress || 0,
        execCharges: p.execCharges || 0, downProgress: p.downProgress || 0,
        spectateTargetId: p.spectateTargetId || null,
        maniacClass: p.maniacClass, studentClass: p.studentClass,
        checking: p.checking ? { start: p.checking.start, duration: p.checking.duration } : null
    };
}

function gameTick(players, traps, state, io, endGame) {
    const now = Date.now();
    const map = state.currentMap;
    const mode = state.mode || C.DEFAULT_MODE;
    const maniac = Object.values(players).find(p => p.role === 'maniac' && !p.offline);

    for (const id in players) {
        const p = players[id];
        if (p.offline) continue;
        ensureStats(p);
        if (p.isBot && (p.role === 'student' || p.role === 'maniac' || p.role === 'furry')) botThink(p, players, state, io, now);
        if (p.abilityCooldown > 0) p.abilityCooldown -= 33;
        if (p.stairCooldown > 0) p.stairCooldown -= 33;

        if ((p.role === 'maniac' || p.role === 'furry') && p.checking) {
            const locker = p.checking.locker;
            const lx = locker.x + locker.w / 2, ly = locker.y + locker.h / 2;
            if ((locker.floor || 1) !== p.floor || Math.hypot(p.x - lx, p.y - ly) > C.CHECK_RANGE + 30) {
                p.checking = null; io.to(id).emit('lockerCheckCancel', {});
            } else if (now >= p.checking.start + p.checking.duration) {
                finishLockerCheck(p, players, map, io, now);
            }
        }

        if (p.role === 'spectator' || p.role === 'escaped') {
            const k = p.keys;
            const moving = k['w'] || k['a'] || k['s'] || k['d'] || k['arrowup'] || k['arrowdown'] || k['arrowleft'] || k['arrowright'];
            if (p.spectateTargetId && moving) { p.spectateTargetId = null; io.to(id).emit('spectateFree', {}); }
            if (p.spectateTargetId) {
                const t = players[p.spectateTargetId];
                if (t && !t.offline && t.role !== 'spectator' && t.role !== 'escaped') { p.x = t.x; p.y = t.y; p.floor = t.floor || 1; }
                else p.spectateTargetId = null;
            } else {
                let dx = 0, dy = 0;
                if (k['w'] || k['arrowup']) dy -= SPEC_SPEED;
                if (k['s'] || k['arrowdown']) dy += SPEC_SPEED;
                if (k['a'] || k['arrowleft']) dx -= SPEC_SPEED;
                if (k['d'] || k['arrowright']) dx += SPEC_SPEED;
                p.x = Math.max(20, Math.min(map.w - 20, p.x + dx));
                p.y = Math.max(20, Math.min(map.h - 20, p.y + dy));
            }
            continue;
        }

        if (p.role === 'student' && p.healthState === 'hooked') {
            p.hookTimer -= 33;
            if (p.keys && p.keys['e'] && p.selfAttempts < C.SELF_UNHOOK_MAX) {
                p.selfUnhookProgress = (p.selfUnhookProgress || 0) + C.SELF_UNHOOK_RATE;
                if (p.selfUnhookProgress >= 100) {
                    p.selfUnhookProgress = 0; p.selfAttempts++;
                    if (Math.random() < C.SELF_UNHOOK_CHANCE) {
                        if (p.hookId !== null && map.hooks[p.hookId]) map.hooks[p.hookId].victimId = null;
                        p.hookId = null; p.healthState = 'injured'; p.boostUntil = now + 2000;
                        ensureStats(p).selfUnhooks++;
                        io.emit('playerSelfUnhooked', { id: p.id, name: p.name, attempts: p.selfAttempts });
                    } else {
                        p.hookTimer = Math.max(1000, p.hookTimer - C.SELF_UNHOOK_FAIL_PENALTY);
                        io.to(p.id).emit('selfUnhookFail', { attempts: p.selfAttempts });
                        io.emit('selfUnhookFailGlobal', { id: p.id, name: p.name });
                    }
                }
            } else if (!p.keys || !p.keys['e']) p.selfUnhookProgress = Math.max(0, (p.selfUnhookProgress || 0) - 0.8);
            if (p.hookTimer <= 0) eliminate(p, map, io, players, mode, maniac);
            continue;
        }
        if (p.role === 'student' && p.healthState === 'carried') {
            const carrier = players[p.carriedBy];
            if (carrier && !carrier.offline) { p.x = carrier.x; p.y = carrier.y - 12; p.floor = carrier.floor; }
            else { p.healthState = 'dying'; p.carriedBy = null; }
            continue;
        }
        if (p.hiding) { p.skill = null; p.repairingGen = null; continue; }

        let curSpeed = p.baseSpeed;
        if (p.adminSpeed) curSpeed *= 2;
        if (p.role === 'maniac' || p.role === 'furry') {
            if (p.wipeUntil > now) curSpeed *= 0.45;
            else if (p.carryingId) curSpeed *= 0.82;
            if (p.checking) curSpeed *= 0.35;
        } else if (p.role === 'student') {
            if (p.boostUntil > now) curSpeed *= 1.55;
            else if (p.healthState === 'dying') curSpeed = 1.1;
            else if (p.slowUntil > now) curSpeed = 1.4;
        }
        p.speed = curSpeed;

        const k = p.keys;
        if (p.isBot) {
            let dx = 0, dy = 0;
            if (k['w'] || k['arrowup']) dy -= curSpeed;
            if (k['s'] || k['arrowdown']) dy += curSpeed;
            if (k['a'] || k['arrowleft']) dx -= curSpeed;
            if (k['d'] || k['arrowright']) dx += curSpeed;
            if (dx || dy) {
                if (!collides(p.x + dx, p.y, p.floor, map)) p.x += dx;
                if (!collides(p.x, p.y + dy, p.floor, map)) p.y += dy;
            }
        }

        if (!p.isBot && p.stairCooldown <= 0 && map.stairs) {
            for (const st of map.stairs) {
                if ((st.floor || 1) === p.floor && p.x > st.x && p.x < st.x + st.w && p.y > st.y && p.y < st.y + st.h) {
                    p.floor = st.targetFloor; p.x = st.targetX; p.y = st.targetY; p.stairCooldown = 1500;
                    p.moveBudget = 0; p.lastMoveAt = 0;
                    io.to(id).emit('floorChanged', { floor: p.floor, x: p.x, y: p.y });
                    break;
                }
            }
        }

        for (const trap of traps) {
            if (trap.active && (trap.floor || 1) === p.floor && p.role === 'student' && Math.hypot(p.x - trap.x, p.y - trap.y) < 22) {
                trap.active = false; p.slowUntil = now + 3500;
                io.emit('trapTriggered', { id, trap });
            }
        }

        if (maniac && p.role === 'student' && (p.floor || 1) === (maniac.floor || 1)) {
            const d = Math.hypot(maniac.x - p.x, maniac.y - p.y);
            if (d < 220) { p.stats.chase += 33; maniac.stats.chase += 33; }
        }

        p.repairingGen = null;
        if (p.role === 'student' && k['e'] && (p.healthState === 'healthy' || p.healthState === 'injured')) {
            let didAction = false;
            for (const oid in players) {
                const o = players[oid];
                if (oid !== id && o.role === 'student' && o.healthState === 'hooked' && o.floor === p.floor && Math.hypot(p.x - o.x, p.y - o.y) < C.INTERACT_RANGE) {
                    o.unhookProgress += 2.2; didAction = true;
                    if (o.unhookProgress >= 100) {
                        o.unhookProgress = 0; o.healthState = 'injured';
                        if (o.hookId !== null && map.hooks[o.hookId]) map.hooks[o.hookId].victimId = null;
                        o.hookId = null; p.stats.unhooks++;
                        io.emit('playerUnhooked', { id: o.id, name: o.name, rescuer: p.name });
                    }
                    break;
                }
            }
            if (!didAction) for (const oid in players) {
                const o = players[oid];
                if (oid !== id && o.role === 'student' && (o.healthState === 'injured' || o.healthState === 'dying') && o.floor === p.floor && Math.hypot(p.x - o.x, p.y - o.y) < C.INTERACT_RANGE) {
                    o.recoverProgress += 1.4; didAction = true;
                    if (o.recoverProgress >= 100) {
                        o.recoverProgress = 0;
                        o.healthState = o.healthState === 'dying' ? 'injured' : 'healthy';
                        p.stats.heals++;
                        io.emit('playerHealed', { id: o.id, name: o.name });
                    }
                    break;
                }
            }
            if (!didAction && state.gatesPowered) {
                for (const gate of (state.gates || [])) {
                    if ((gate.floor || 1) !== p.floor || gate.open) continue;
                    const gx = gate.x + gate.w / 2, gy = gate.y + gate.h / 2;
                    if (Math.hypot(p.x - gx, p.y - gy) < C.GATE_RANGE) {
                        gate.progress = Math.min(100, gate.progress + C.GATE_RATE);
                        didAction = true;
                        if (gate.progress >= 100 && !gate.open) { gate.open = true; io.emit('gateOpened', { id: gate.id }); }
                        break;
                    }
                }
            }
            if (!didAction) {
                const cls = STUDENT_CLASSES[p.studentClass] || STUDENT_CLASSES.botan;
                const rate = C.REPAIR_RATE * (cls.repairBonus || 1.0);
                for (const g of map.generators) {
                    if (!g.fixed && (g.floor || 1) === p.floor && Math.hypot(p.x - (g.x + g.w / 2), p.y - (g.y + g.h / 2)) < C.REPAIR_RANGE) {
                        g.progress = Math.min(100, g.progress + rate);
                        p.repairingGen = g.id;
                        if (g.progress >= 100) { g.fixed = true; p.stats.gens++; io.emit('genFixed', { name: g.name }); }
                        break;
                    }
                }
            }
        }

        if (p.role === 'student') {
            if (p.repairingGen !== null && !p.skill && now > (p.skillNext || 0)) {
                const zoneStart = R(0.15, 0.8);
                p.skill = { id: now + Math.random(), genId: p.repairingGen, start: now, deadline: now + C.SKILL_DURATION, zoneStart, goodWidth: C.SKILL_GOOD_WIDTH, greatWidth: C.SKILL_GREAT_WIDTH };
                p.skillNext = now + R(C.SKILL_MIN_INTERVAL, C.SKILL_MAX_INTERVAL);
                io.to(id).emit('skillCheck', { id: p.skill.id, duration: C.SKILL_DURATION, zoneStart, goodWidth: C.SKILL_GOOD_WIDTH, greatWidth: C.SKILL_GREAT_WIDTH });
            }
            if (p.skill && p.repairingGen !== p.skill.genId) { p.skill = null; io.to(id).emit('skillCheckCancel', {}); }
            if (p.skill && now > p.skill.deadline) {
                const gen = map.generators.find(g => g.id === p.skill.genId);
                if (gen) applySkill(p, gen, 'miss', io); else p.skill = null;
            }
            if (state.gatesPowered) {
                for (const gate of (state.gates || [])) {
                    if (!gate.open || (gate.floor || 1) !== p.floor) continue;
                    if (p.x > gate.x - 6 && p.x < gate.x + gate.w + 6 && p.y > gate.y - 6 && p.y < gate.y + gate.h + 6) { escapePlayer(p, io); break; }
                }
            }
        }
    }

    if (!state.gatesPowered && map.generators.every(g => g.fixed)) { state.gatesPowered = true; io.emit('gatesPowered', {}); }

    let camping = { active: false };
    if (maniac) {
        for (const h of Object.values(players)) {
            if (h.role === 'student' && h.healthState === 'hooked' && !h.offline && (h.floor || 1) === (maniac.floor || 1) && Math.hypot(maniac.x - h.x, maniac.y - h.y) < C.CAMP_RADIUS) {
                camping = { active: true, maniacId: maniac.id, hookId: h.hookId };
                break;
            }
        }
    }
    state.camping = camping;

    const snap = {};
    for (const id in players) snap[id] = slimPlayer(players[id]);
    io.volatile.emit('state', { players: snap, generators: map.generators, hooks: map.hooks, traps, gates: state.gates, gatesPowered: state.gatesPowered, camping, mode });
    checkWin(state.gameState, state, players, endGame);
}

module.exports = gameTick;