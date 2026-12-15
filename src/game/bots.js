const C = require('../config/constants');
const { ensureStats, resetStudentState, applyManiacClass, performAttack, maniacInteract, collides, lineOfSight, applySkillCheck, hideInLocker, unhideLocker } = require('./logic');

let botCounter = 0;
const COLORS = ['#2ecc71', '#3498db', '#f1c40f', '#9b59b6', '#1abc9c', '#e84393', '#ff7f50', '#00cec9'];
const CELL = 40;
const gridCache = new Map();
const MANIAC_VIEW = 520;
const CONE_DOT = 0.25;
const CLOSE_DIST = 80;

function clearGridCache() { gridCache.clear(); }

function addBot(players, role, maniacClass, studentClass) {
    if (Object.keys(players).length >= C.BOT_MAX_PLAYERS) return null;
    const n = ++botCounter;
    const id = 'bot_' + n;
    const p = {
        id, isBot: true, wantsSpectate: false, infected: false,
        x: 150, y: 150, floor: 1, angle: 0,
        role: role === 'maniac' ? 'maniac' : 'student',
        name: (role === 'maniac' ? '🤖 Бот-маньяк ' : '🤖 Бот-студент ') + n,
        color: COLORS[n % COLORS.length],
        keys: {}, alive: true, offline: false, hiding: false, hidingIn: null,
        maniacClass: maniacClass || 'furry', studentClass: studentClass || 'botan',
        abilityCooldown: 0, spectateTargetId: null,
        botPath: null, botPathIdx: 0, botPathGoal: null, botPathUntil: 0,
        botHookCd: 0, botWp: 0, botWpUntil: 0, botIdle: 0, botLastSeen: null,
        botGenPick: null, botGenUntil: 0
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

function getGrid(map, key) {
    const ck = key + ':' + map.w + 'x' + map.h + ':' + (map.floors || 2);
    if (gridCache.has(ck)) return gridCache.get(ck);
    const cols = Math.ceil(map.w / CELL), rows = Math.ceil(map.h / CELL);
    const blocked = {};
    for (let f = 1; f <= (map.floors || 2); f++) {
        const arr = new Uint8Array(cols * rows);
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
            arr[r * cols + c] = collides(c * CELL + CELL / 2, r * CELL + CELL / 2, f, map) ? 1 : 0;
        }
        blocked[f] = arr;
    }
    const g = { cols, rows, blocked };
    gridCache.set(ck, g);
    return g;
}

function cellOf(x, y) { return { c: Math.floor(x / CELL), r: Math.floor(y / CELL) }; }

function nearestOpen(g, blocked, cell) {
    const c = Math.max(0, Math.min(g.cols - 1, cell.c)), r = Math.max(0, Math.min(g.rows - 1, cell.r));
    if (!blocked[r * g.cols + c]) return { c, r };
    for (let rad = 1; rad <= 5; rad++) {
        for (let dr = -rad; dr <= rad; dr++) for (let dc = -rad; dc <= rad; dc++) {
            if (Math.max(Math.abs(dr), Math.abs(dc)) !== rad) continue;
            const nc = c + dc, nr = r + dr;
            if (nc < 0 || nr < 0 || nc >= g.cols || nr >= g.rows) continue;
            if (!blocked[nr * g.cols + nc]) return { c: nc, r: nr };
        }
    }
    return null;
}

function bfs(g, blocked, s, e) {
    const N = g.cols * g.rows;
    const prev = new Int32Array(N).fill(-1);
    const si = s.r * g.cols + s.c, goal = e.r * g.cols + e.c;
    if (si === goal) return [];
    const q = [si]; prev[si] = si;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    let head = 0;
    while (head < q.length) {
        const cur = q[head++];
        if (cur === goal) break;
        const cc = cur % g.cols, cr = (cur - cc) / g.cols;
        for (const [dc, dr] of dirs) {
            const nc = cc + dc, nr = cr + dr;
            if (nc < 0 || nr < 0 || nc >= g.cols || nr >= g.rows) continue;
            const ni = nr * g.cols + nc;
            if (blocked[ni] || prev[ni] !== -1) continue;
            if (dc && dr && (blocked[cr * g.cols + nc] || blocked[nr * g.cols + cc])) continue;
            prev[ni] = cur; q.push(ni);
        }
    }
    if (prev[goal] === -1) return null;
    const path = [];
    let cur = goal;
    while (cur !== si) {
        path.push({ x: (cur % g.cols) * CELL + CELL / 2, y: Math.floor(cur / g.cols) * CELL + CELL / 2 });
        cur = prev[cur];
    }
    path.reverse();
    return path;
}

function findPath(map, key, f, fx, fy, tx, ty) {
    const g = getGrid(map, key);
    const blocked = g.blocked[f] || g.blocked[1];
    const s = nearestOpen(g, blocked, cellOf(fx, fy));
    const e = nearestOpen(g, blocked, cellOf(tx, ty));
    if (!s || !e) return null;
    return bfs(g, blocked, s, e);
}

function farCellFrom(map, key, f, mx, my) {
    const g = getGrid(map, key);
    const blocked = g.blocked[f] || g.blocked[1];
    let best = null, bestD = -1;
    for (let r = 0; r < g.rows; r += 2) for (let c = 0; c < g.cols; c += 2) {
        if (blocked[r * g.cols + c]) continue;
        const x = c * CELL + CELL / 2, y = r * CELL + CELL / 2;
        const d = Math.hypot(x - mx, y - my);
        if (d > bestD) { bestD = d; best = { x, y }; }
    }
    return best;
}

function patrolPoints(map) {
    return [
        ...map.generators.map(g => ({ x: g.x + g.w / 2, y: g.y + g.h / 2, floor: g.floor || 1 })),
        ...map.hooks.map(h => ({ x: h.x, y: h.y, floor: h.floor || 1 })),
        ...map.lockers.map(l => ({ x: l.x + l.w / 2, y: l.y + l.h / 2, floor: l.floor || 1 }))
    ];
}

function inRect(p, r) { return p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h; }

function nav(p, tx, ty, tf, map, key, now, io) {
    if ((p.floor || 1) !== (tf || 1)) {
        const dir = (tf || 1) > (p.floor || 1) ? 1 : -1;
        const stair = (map.stairs || []).find(s => (s.floor || 1) === (p.floor || 1) && s.targetFloor === (p.floor || 1) + dir);
        if (stair) {
            if (inRect(p, stair)) {
                p.floor = stair.targetFloor; p.x = stair.targetX; p.y = stair.targetY;
                p.stairCooldown = 1500; p.botPath = null; p.botPathIdx = 0; p.keys = {};
                if (io) io.to(p.id).emit('floorChanged', { floor: p.floor });
                return;
            }
            tx = stair.x + stair.w / 2; ty = stair.y + stair.h / 2; tf = p.floor;
        }
    }
    const goalKey = Math.round(tx / CELL) + ',' + Math.round(ty / CELL) + ',' + (tf || 1);
    if (!p.botPath || p.botPathGoal !== goalKey || now > p.botPathUntil || p.botPathIdx >= p.botPath.length) {
        p.botPath = findPath(map, key, p.floor || 1, p.x, p.y, tx, ty) || [];
        p.botPathIdx = 0; p.botPathGoal = goalKey; p.botPathUntil = now + 800;
    }
    let wp = p.botPath[p.botPathIdx];
    if (!wp) wp = { x: tx, y: ty };
    if (Math.hypot(p.x - wp.x, p.y - wp.y) < CELL * 0.5) {
        p.botPathIdx++;
        wp = p.botPath[p.botPathIdx] || { x: tx, y: ty };
    }
    const dx = wp.x - p.x, dy = wp.y - p.y;
    p.keys = {};
    if (Math.abs(dx) > 4) p.keys[dx > 0 ? 'd' : 'a'] = true;
    if (Math.abs(dy) > 4) p.keys[dy > 0 ? 's' : 'w'] = true;
    if (dx || dy) p.angle = Math.atan2(dy, dx);

    if (!p.keys.w && !p.keys.a && !p.keys.s && !p.keys.d) {
        p.botIdle = (p.botIdle || 0) + 33;
        if (p.botIdle > 400) { p.botIdle = 0; p.botPath = null; p.botPathUntil = 0; }
    } else p.botIdle = 0;
}
const dist = (a, x, y) => Math.hypot(a.x - x, a.y - y);

function patrol(p, players, map, key, now, io, mode) {
    const pts = patrolPoints(map);
    if (!pts.length) return;
    if (p.botWp >= pts.length) p.botWp = 0;
    let wp = pts[p.botWp];
    if (now > (p.botWpUntil || 0) || dist(p, wp.x, wp.y) < 50) {
        p.botWp = (p.botWp + 1) % pts.length;
        p.botWpUntil = now + 6000;
        wp = pts[p.botWp];
    }
    nav(p, wp.x, wp.y, wp.floor, map, key, now, io);
    const nearOcc = map.lockers.find(l => l.occupiedBy && (l.floor || 1) === (p.floor || 1) && dist(p, l.x + l.w / 2, l.y + l.h / 2) < C.CHECK_RANGE);
    if (nearOcc) maniacInteract(p, players, map, io, mode);
}

function canSee(p, t, map) {
    if ((t.floor || 1) !== (p.floor || 1)) return false;
    const d = dist(p, t.x, t.y);
    if (d < CLOSE_DIST) return true;
    if (d > MANIAC_VIEW) return false;
    if (!lineOfSight(map, p, t)) return false;
    const dx = (t.x - p.x) / d, dy = (t.y - p.y) / d;
    const fx = Math.cos(p.angle || 0), fy = Math.sin(p.angle || 0);
    return (dx * fx + dy * fy) > CONE_DOT;
}

function pickGen(p, gens, now) {
    if (p.botGenPick !== null && now < (p.botGenUntil || 0) && gens.some(g => g.id === p.botGenPick)) {
        return gens.find(g => g.id === p.botGenPick);
    }
    let best = null, bestScore = Infinity;
    for (const g of gens) {
        const floorPenalty = ((g.floor || 1) === (p.floor || 1)) ? 0 : 10000;
        const score = floorPenalty + dist(p, g.x, g.y) + Math.random() * 450;
        if (score < bestScore) { bestScore = score; best = g; }
    }
    p.botGenPick = best ? best.id : null;
    p.botGenUntil = now + 4000;
    return best;
}

function botThink(p, players, state, io, now) {
    const map = state.currentMap;
    const key = state.currentMapKey;
    const mode = state.mode || C.DEFAULT_MODE;
    p.keys = {};
    if (p.role === 'student') {
        if (p.healthState === 'hooked') { p.keys = { e: true }; return; }
        if (p.healthState === 'carried') return;
        const maniac = Object.values(players).find(o => o.role === 'maniac' && !o.offline);
        const maniacNear = maniac && (maniac.floor || 1) === (p.floor || 1) && dist(p, maniac.x, maniac.y) < 240;
        if (p.hiding) { if (!maniacNear) unhideLocker(p, io); return; }
        if (p.skill) applySkillCheck(p, map, io, 'great');
        if (state.gatesPowered) {
            const open = (state.gates || []).find(g => g.open);
            if (open) { nav(p, open.x + open.w / 2, open.y + open.h / 2, open.floor || 1, map, key, now, io); return; }
            const g = (state.gates || [])[0];
            if (g) {
                nav(p, g.x + g.w / 2, g.y + g.h / 2, g.floor || 1, map, key, now, io);
                if ((g.floor || 1) === (p.floor || 1) && dist(p, g.x + g.w / 2, g.y + g.h / 2) < C.GATE_RANGE) p.keys.e = true;
            }
            return;
        }
        if (maniacNear) {
            if (hideInLocker(p, map, io)) return;
            const far = farCellFrom(map, key, p.floor || 1, maniac.x, maniac.y);
            if (far) nav(p, far.x, far.y, p.floor || 1, map, key, now, io);
            return;
        }
        const mates = Object.values(players).filter(o => o.id !== p.id && !o.offline && o.role === 'student');
        const hooked = mates.find(o => o.healthState === 'hooked');
        if (hooked) {
            nav(p, hooked.x, hooked.y, hooked.floor || 1, map, key, now, io);
            if ((hooked.floor || 1) === (p.floor || 1) && dist(p, hooked.x, hooked.y) < C.INTERACT_RANGE) p.keys.e = true;
            return;
        }
        const hurt = mates.find(o => o.healthState === 'injured' || o.healthState === 'dying');
        if (hurt) {
            nav(p, hurt.x, hurt.y, hurt.floor || 1, map, key, now, io);
            if ((hurt.floor || 1) === (p.floor || 1) && dist(p, hurt.x, hurt.y) < C.INTERACT_RANGE) p.keys.e = true;
            return;
        }
        const gens = map.generators.filter(g => !g.fixed);
        const g = gens.length ? pickGen(p, gens, now) : null;
        if (g) {
            nav(p, g.x + g.w / 2, g.y + g.h / 2, g.floor || 1, map, key, now, io);
            if ((g.floor || 1) === (p.floor || 1) && dist(p, g.x + g.w / 2, g.y + g.h / 2) < C.REPAIR_RANGE) p.keys.e = true;
        } else patrol(p, players, map, key, now, io, mode);
        return;
    }
    if (p.role === 'maniac') {
        if (p.checking) {
            const l = p.checking.locker;
            nav(p, l.x + l.w / 2, l.y + l.h / 2, p.floor, map, key, now, io);
            return;
        }
        if (p.carryingId) {
            const hook = map.hooks.find(h => !h.victimId && (h.floor || 1) === (p.floor || 1));
            if (hook) {
                nav(p, hook.x, hook.y, p.floor, map, key, now, io);
                if (dist(p, hook.x, hook.y) < C.INTERACT_RANGE) { maniacInteract(p, players, map, io, mode); if (!p.carryingId) p.botHookCd = now + 5000; }
            }
            return;
        }
        if (p.botHookCd && now < p.botHookCd) { patrol(p, players, map, key, now, io, mode); return; }
        const dying = Object.values(players).find(o => o.role === 'student' && o.healthState === 'dying' && !o.offline && (o.floor || 1) === (p.floor || 1));
        if (dying && dist(p, dying.x, dying.y) < C.INTERACT_RANGE) {
            if (mode === 'infection') {
                p.angle = Math.atan2(dying.y - p.y, dying.x - p.x);
                performAttack(p, players, map, io, now, mode);
            } else {
                maniacInteract(p, players, map, io, mode);
            }
            return;
        }
        const targets = Object.values(players).filter(o => o.role === 'student' && !o.offline && o.healthState !== 'hooked' && o.healthState !== 'carried' && !o.hiding && canSee(p, o, map));
        targets.sort((a, b) => dist(p, a.x, a.y) - dist(p, b.x, b.y));
        const t = targets[0];
        if (t) {
            p.botLastSeen = { x: t.x, y: t.y, floor: t.floor || 1, until: now + 3000 };
            nav(p, t.x, t.y, t.floor || 1, map, key, now, io);
            p.angle = Math.atan2(t.y - p.y, t.x - p.x);
            if (dist(p, t.x, t.y) < C.ATTACK_RANGE * 0.95) performAttack(p, players, map, io, now, mode);
            return;
        }
        if (p.botLastSeen && now < p.botLastSeen.until) {
            nav(p, p.botLastSeen.x, p.botLastSeen.y, p.botLastSeen.floor, map, key, now, io);
            if (dist(p, p.botLastSeen.x, p.botLastSeen.y) < 40) p.botLastSeen = null;
            return;
        }
        p.botLastSeen = null;
        patrol(p, players, map, key, now, io, mode);
    }
}

module.exports = { addBot, removeBot, botThink, clearGridCache };