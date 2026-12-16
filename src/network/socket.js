const fs = require('fs');
const path = require('path');
const { MANIAC_CLASSES, STUDENT_CLASSES } = require('../game/classes');
const { initMapObjects, resetStudentState, applyManiacClass, collides, convertToFurry, eliminateToSpectator, ensureStats, performAttack, executeVictim, maniacInteract, assignSpawns, firstActive, detach } = require('../game/logic');
const { addBot, removeBot, clearGridCache } = require('../game/bots');
const C = require('../config/constants');

const PASSWORD_FILE = path.join(__dirname, '..', '..', 'admin_password.txt');
function readAdminPassword() { try { return fs.readFileSync(PASSWORD_FILE, 'utf8').trim(); } catch (e) { return 'ILoveMLP'; } }
const MODES = ['classic', 'infection'];
const MOVE_MIN_MS = 12;
const BUDGET_CAP_SEC = 0.35;
const SEGMENT_STEP = 6;

function segmentEnd(map, x0, y0, x1, y1, floor) {
    const d = Math.hypot(x1 - x0, y1 - y0);
    if (d < 0.001) return { x: x0, y: y0, ok: true };
    const steps = Math.max(1, Math.ceil(d / SEGMENT_STEP));
    let lastX = x0, lastY = y0;
    for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
        if (collides(x, y, floor, map)) return { x: lastX, y: lastY, ok: false };
        lastX = x; lastY = y;
    }
    return { x: x1, y: y1, ok: true };
}

function setupSocketHandlers(io, players, traps, state) {
    function maxFloor() { return state.currentMap.floors || 2; }
    function activeId() { return firstActive(players); }
    function lobby() { io.emit('lobbyUpdate', { players, hostId: state.hostId, mapKey: state.currentMapKey, mode: state.mode }); }

    function removePlayerCompletely(targetId) {
        const p = players[targetId];
        if (!p) return;
        detach(p, players, state.currentMap);
        delete players[targetId];
        if (state.hostId === targetId) {
            const remaining = Object.keys(players).filter(k => !players[k].isBot);
            state.hostId = remaining.length > 0 ? remaining[0] : null;
            if (state.hostId && players[state.hostId]) players[state.hostId].isHost = true;
        }
        io.emit('playerDisconnected', targetId);
        lobby();
    }
    function transferHostTo(newHostId) {
        if (!players[newHostId] || players[newHostId].isBot) return;
        for (const id in players) players[id].isHost = (id === newHostId);
        state.hostId = newHostId;
        lobby();
    }
    function cycleSpectateTarget(p) {
        const cands = Object.values(players).filter(x => !x.offline && x.role !== 'spectator' && x.role !== 'escaped');
        if (!cands.length) { p.spectateTargetId = null; return; }
        const idx = cands.findIndex(x => x.id === p.spectateTargetId);
        const next = cands[(idx + 1) % cands.length];
        p.spectateTargetId = next.id;
        io.to(p.id).emit('spectateFocus', { name: next.name });
    }

    io.on('connection', (socket) => {
        socket.isAdmin = false;

        socket.on('joinGame', (name) => {
            const colors = ['#2ecc71', '#3498db', '#f1c40f', '#9b59b6', '#1abc9c', '#e84393'];
            const isSpectator = state.gameState === 'playing';
            players[socket.id] = {
                id: socket.id, x: 150, y: 150, floor: 1, angle: 0,
                role: isSpectator ? 'spectator' : 'student', wantsSpectate: false, eliminated: false,
                name: (name || 'Студент').slice(0, 15),
                color: colors[Object.keys(players).length % colors.length],
                keys: {}, alive: true, offline: false, hiding: false, hidingIn: null,
                maniacClass: 'furry', studentClass: 'botan', abilityCooldown: 0, spectateTargetId: null,
                execCharges: 0, downProgress: 0,
                lastMoveAt: 0, moveBudget: 0, moveRate: 0
            };
            ensureStats(players[socket.id]);
            if (isSpectator) { players[socket.id].spectateTargetId = activeId(); socket.emit('spectateInfo', {}); }
            else resetStudentState(players[socket.id]);
            if (!state.hostId) { state.hostId = socket.id; players[socket.id].isHost = true; }
            socket.emit('init', {
                version: C.VERSION, mode: state.mode, selfUnhookChance: C.SELF_UNHOOK_CHANCE, execNeed: C.EXECUTION_DOWN_NEED,
                map: { key: state.currentMapKey, ...state.currentMap },
                players, gameState: state.gameState, hostId: state.hostId,
                gates: state.gates, gatesPowered: state.gatesPowered, camping: state.camping,
                maniacClasses: MANIAC_CLASSES, studentClasses: STUDENT_CLASSES
            });
            socket.broadcast.emit('newPlayer', players[socket.id]);
            lobby();
        });

        socket.on('move', (d) => {
            const p = players[socket.id];
            if (!p || p.isBot || state.gameState !== 'playing') return;
            if (!d || typeof d.x !== 'number' || typeof d.y !== 'number' || !isFinite(d.x) || !isFinite(d.y)) return;
            if (p.role === 'spectator' || p.role === 'escaped') return;
            if (p.hiding || p.carriedBy || p.hookId !== null) return;
            if (p.healthState === 'hooked' || p.healthState === 'carried') return;
            if ((d.floor || p.floor) !== p.floor) return;

            const now = Date.now();
            if (p.moveRate && now - p.moveRate < MOVE_MIN_MS) return;
            const dt = p.lastMoveAt ? Math.min(0.25, (now - p.lastMoveAt) / 1000) : 1 / C.TICK_RATE;
            p.moveRate = now;
            p.lastMoveAt = now;

            const map = state.currentMap;
            const perSec = (p.speed || 3) * C.TICK_RATE;
            const cap = perSec * BUDGET_CAP_SEC;
            p.moveBudget = Math.min(cap, (p.moveBudget || 0) + perSec * dt * C.MOVE_TOLERANCE);

            let tx = Math.max(C.PLAYER_R, Math.min(map.w - C.PLAYER_R, d.x));
            let ty = Math.max(C.PLAYER_R, Math.min(map.h - C.PLAYER_R, d.y));
            let vx = tx - p.x, vy = ty - p.y;
            let want = Math.hypot(vx, vy);
            if (want > p.moveBudget && want > 0) {
                const k = p.moveBudget / want;
                tx = p.x + vx * k; ty = p.y + vy * k;
                want = p.moveBudget;
            }
            if (want < 0.001) {
                if (typeof d.angle === 'number' && isFinite(d.angle)) p.angle = d.angle;
                return;
            }

            let res = segmentEnd(map, p.x, p.y, tx, ty, p.floor);
            if (!res.ok) {
                const rx = segmentEnd(map, p.x, p.y, tx, p.y, p.floor);
                const ry = segmentEnd(map, p.x, p.y, p.x, ty, p.floor);
                const dxr = Math.hypot(rx.x - p.x, rx.y - p.y);
                const dyr = Math.hypot(ry.x - p.x, ry.y - p.y);
                if (dxr >= dyr && dxr > 0.001) res = { x: rx.x, y: p.y, ok: true };
                else if (dyr > 0.001) res = { x: p.x, y: ry.y, ok: true };
            }

            const moved = Math.hypot(res.x - p.x, res.y - p.y);
            p.x = res.x; p.y = res.y;
            p.moveBudget = Math.max(0, p.moveBudget - moved);
            if (typeof d.angle === 'number' && isFinite(d.angle)) p.angle = d.angle;
        });

        socket.on('setMode', (mode) => {
            if (socket.id !== state.hostId || state.gameState !== 'lobby') return;
            if (!MODES.includes(mode)) return;
            state.mode = mode;
            io.emit('modeChanged', { mode });
            lobby();
        });

        socket.on('addBot', ({ role, maniacClass, studentClass } = {}) => {
            if (socket.id !== state.hostId || state.gameState !== 'lobby') return;
            const p = addBot(players, role === 'maniac' ? 'maniac' : 'student', maniacClass, studentClass);
            if (p) { io.emit('botAdded', { name: p.name, role: p.role }); lobby(); }
            else socket.emit('adminNotify', '⚠️ Лобби заполнено');
        });
        socket.on('removeBot', (id) => {
            if (socket.id !== state.hostId) return;
            if (removeBot(players, id)) { io.emit('botRemoved', { id }); lobby(); }
        });

        socket.on('selectMap', (mapKey) => {
            if (socket.id !== state.hostId || state.gameState !== 'lobby') return;
            if (state.MAPS[mapKey]) {
                state.currentMapKey = mapKey;
                state.currentMap = JSON.parse(JSON.stringify(state.MAPS[mapKey]));
                initMapObjects(state.currentMap);
                state.gates = state.currentMap.gates;
                state.gatesPowered = false;
                clearGridCache();
                io.emit('mapChanged', { mapKey, map: state.currentMap });
                lobby();
            }
        });

        socket.on('setManiacClass', ({ targetId, maniacClass }) => {
            if (socket.id !== state.hostId || state.gameState !== 'lobby') return;
            if (players[targetId] && MANIAC_CLASSES[maniacClass]) { players[targetId].maniacClass = maniacClass; lobby(); }
        });
        socket.on('setStudentClass', ({ studentClass }) => {
            if (players[socket.id] && STUDENT_CLASSES[studentClass]) { players[socket.id].studentClass = studentClass; lobby(); }
        });
        socket.on('assignRole', ({ targetId, role }) => {
            if (socket.id !== state.hostId || state.gameState !== 'lobby') return;
            if (players[targetId] && ['maniac', 'student', 'spectator'].includes(role)) {
                const t = players[targetId];
                detach(t, players, state.currentMap);
                t.eliminated = false;
                t.role = role;
                t.wantsSpectate = (role === 'spectator');
                t.spectateTargetId = (role === 'spectator') ? activeId() : null;
                t.moveBudget = 0; t.lastMoveAt = 0;
                if (role === 'maniac') applyManiacClass(t);
                else if (role === 'student') resetStudentState(t);
                lobby();
            }
        });
        socket.on('transferHost', (targetId) => {
            if (socket.id !== state.hostId && !socket.isAdmin) return;
            if (!players[targetId]) return;
            transferHostTo(targetId);
            io.emit('hostTransferred', { name: players[targetId].name });
        });
        socket.on('kickPlayer', (targetId) => {
            if (socket.id !== state.hostId && !socket.isAdmin) return;
            if (!players[targetId] || targetId === socket.id) return;
            const kickedName = players[targetId].name;
            const ts = io.sockets.sockets.get(targetId);
            if (ts) { ts.emit('kicked', 'Вы были кикнуты хостом из комнаты.'); ts.disconnect(true); }
            removePlayerCompletely(targetId);
            io.emit('playerKickedMsg', { name: kickedName });
        });
        socket.on('adminAuth', (password) => {
            if (password === readAdminPassword()) { socket.isAdmin = true; socket.emit('adminAuthResult', { ok: true }); }
            else socket.emit('adminAuthResult', { ok: false });
        });

        socket.on('adminAction', ({ action, targetId, value }) => {
            if (!socket.isAdmin) return;
            const me = players[socket.id];
            const target = targetId ? players[targetId] : null;
            switch (action) {
                case 'takeHost': transferHostTo(socket.id); break;
                case 'transferHost': if (target) transferHostTo(target.id); break;
                case 'setMode': if (MODES.includes(value) && state.gameState === 'lobby') { state.mode = value; io.emit('modeChanged', { mode: value }); lobby(); } break;
                case 'giveExecution':
                    if (me && (me.role === 'maniac' || me.role === 'furry')) {
                        me.execCharges = (me.execCharges || 0) + 1;
                        io.emit('executionReady', { id: me.id, name: me.name, charges: me.execCharges });
                        socket.emit('adminNotify', '☠️ Заряд казни выдан');
                    }
                    break;
                case 'kick':
                    if (target && target.id !== socket.id) {
                        const ts = io.sockets.sockets.get(target.id);
                        if (ts) { ts.emit('kicked', 'Вы были исключены администратором.'); ts.disconnect(true); }
                        removePlayerCompletely(target.id);
                    }
                    break;
                case 'speedBoost': if (me) { me.adminSpeed = !me.adminSpeed; me.moveBudget = 0; socket.emit('adminNotify', me.adminSpeed ? '⚡ Супер-скорость ВКЛ' : '🐢 Скорость нормальная'); } break;
                case 'resetCooldown': if (me) { me.abilityCooldown = 0; me.attackCooldown = 0; me.lockerCheckCd = 0; socket.emit('adminNotify', '❄️ Кулдауны сброшены'); } break;
                case 'setFloor': if (me && Number.isInteger(value) && value >= 1 && value <= maxFloor()) { me.floor = value; me.lastMoveAt = 0; me.moveBudget = 0; socket.emit('adminNotify', `🪜 Переход на ${value}-й этаж`); } break;
                case 'tpToPlayer': if (me && target) { me.x = target.x; me.y = target.y; me.floor = target.floor || 1; me.lastMoveAt = 0; me.moveBudget = 0; socket.emit('adminNotify', `🌀 Телепорт к ${target.name}`); } break;
                case 'tpPlayerToMe': if (me && target) { target.x = me.x; target.y = me.y; target.floor = me.floor || 1; target.lastMoveAt = 0; target.moveBudget = 0; socket.emit('adminNotify', `🧲 ${target.name} притянут к вам`); } break;
                case 'fixAllGens': if (state.currentMap) { for (const g of state.currentMap.generators) { g.progress = 100; g.fixed = true; } io.emit('genFixed', { name: 'Все генераторы (Админ)' }); } break;
                case 'healPlayer':
                    if (target) {
                        detach(target, players, state.currentMap);
                        target.healthState = 'healthy'; target.recoverProgress = 0; target.unhookProgress = 0; target.hookTimer = C.HOOK_MAX_TIME;
                        io.emit('playerHealed', { id: target.id, name: target.name });
                    }
                    break;
                case 'downPlayer':
                    if (target && target.role === 'student') {
                        if (target.hidingIn) target.hidingIn.occupiedBy = null;
                        target.hiding = false; target.hidingIn = null; target.skill = null;
                        target.healthState = 'dying'; target.recoverProgress = 0;
                        io.emit('playerHit', { id: target.id, state: 'dying', x: target.x, y: target.y, floor: target.floor });
                    }
                    break;
                case 'convertPlayer':
                    if (target && target.role === 'student') {
                        if (state.mode === 'infection') convertToFurry(target, state.currentMap, io, players);
                        else eliminateToSpectator(target, state.currentMap, io, players);
                    }
                    break;
                case 'setRoleNow':
                    if (target && ['maniac', 'student', 'furry', 'spectator'].includes(value)) {
                        detach(target, players, state.currentMap);
                        target.eliminated = false;
                        target.role = value; target.wantsSpectate = (value === 'spectator');
                        target.spectateTargetId = (value === 'spectator') ? activeId() : null;
                        target.moveBudget = 0; target.lastMoveAt = 0;
                        if (value === 'maniac') applyManiacClass(target);
                        else if (value === 'furry') convertToFurry(target, state.currentMap, io, players);
                        else if (value === 'student') resetStudentState(target);
                        lobby();
                    }
                    break;
                case 'forceWin':
                    if (state.gameState === 'playing' && (value === 'survivors' || value === 'maniac')) { state.gameState = 'gameover'; io.emit('gameOver', { winner: value, mode: state.mode }); setTimeout(() => { state.gameState = 'lobby'; io.emit('backToLobby', { players, hostId: state.hostId, mapKey: state.currentMapKey, mode: state.mode }); }, 10000); }
                    break;
                case 'backToLobby': state.gameState = 'lobby'; io.emit('backToLobby', { players, hostId: state.hostId, mapKey: state.currentMapKey, mode: state.mode }); break;
            }
        });

        socket.on('startGame', () => {
            if (socket.id !== state.hostId || state.gameState !== 'lobby') return;
            traps.length = 0;
            initMapObjects(state.currentMap);
            clearGridCache();
            state.gates = state.currentMap.gates;
            state.gatesPowered = false;
            state.camping = { active: false };
            for (const id in players) {
                const p = players[id];
                if (p.wantsSpectate) p.role = 'spectator';
                else if (p.role === 'spectator' || p.role === 'escaped' || p.role === 'furry') p.role = 'student';
                p.eliminated = false;
                p.hiding = false; p.hidingIn = null; p.keys = {}; p.abilityCooldown = 0;
                p.adminSpeed = false; p.checking = null; p.lockerCheckCd = 0;
                p.execCharges = 0; p.downProgress = 0;
                p.moveBudget = 0; p.lastMoveAt = 0; p.moveRate = 0;
                p.stats = { gens: 0, heals: 0, unhooks: 0, escapes: 0, hooks: 0, downs: 0, skillGreat: 0, skillGood: 0, skillMiss: 0, chase: 0, selfUnhooks: 0, kills: 0, executions: 0 };
                if (p.role === 'maniac') applyManiacClass(p);
                else if (p.role === 'student') resetStudentState(p);
            }
            assignSpawns(players, state.currentMap);
            for (const id in players) if (players[id].role === 'spectator') players[id].spectateTargetId = activeId();
            state.gameState = 'playing';
            io.emit('gameStart', { players, generators: state.currentMap.generators, hooks: state.currentMap.hooks, traps, gates: state.gates, gatesPowered: false, mode: state.mode, selfUnhookChance: C.SELF_UNHOOK_CHANCE, execNeed: C.EXECUTION_DOWN_NEED });
        });

        socket.on('mouseMove', (angle) => {
            const p = players[socket.id];
            if (!p || p.isBot) return;
            if (typeof angle !== 'number' || !isFinite(angle)) return;
            p.angle = angle;
        });

        socket.on('skillCheckResult', ({ id } = {}) => {
            const p = players[socket.id];
            if (!p || !p.skill || p.skill.id !== id) return;
            const gen = state.currentMap.generators.find(g => g.id === p.skill.genId);
            if (!gen) { p.skill = null; return; }
            const now = Date.now();
            const pos = Math.max(0, Math.min(1, (now - p.skill.start) / p.skill.duration));
            const center = p.skill.zoneStart + p.skill.goodWidth / 2;
            const diff = Math.abs(pos - center);
            let q;
            if (now > p.skill.deadline + 250) q = 'miss';
            else if (diff <= p.skill.greatWidth / 2) q = 'great';
            else if (diff <= p.skill.goodWidth / 2) q = 'good';
            else q = 'miss';
            const st = ensureStats(p);
            if (q === 'great') { gen.progress = Math.min(100, gen.progress + C.SKILL_GREAT_BONUS); st.skillGreat++; }
            else if (q === 'good') { gen.progress = Math.min(100, gen.progress + C.SKILL_GOOD_BONUS); st.skillGood++; }
            else { gen.progress = Math.max(0, gen.progress - C.SKILL_MISS_PENALTY); st.skillMiss++; io.emit('skillCheckFail', { id: p.id, name: p.name, x: p.x, y: p.y, floor: p.floor }); }
            io.to(p.id).emit('skillCheckFeedback', { quality: q });
            if (gen.progress >= 100 && !gen.fixed) { gen.fixed = true; st.gens++; io.emit('genFixed', { name: gen.name }); }
            p.skill = null;
        });

        socket.on('attack', () => {
            const p = players[socket.id];
            if (!p || state.gameState !== 'playing' || p.isBot) return;
            performAttack(p, players, state.currentMap, io, Date.now(), state.mode);
        });

        socket.on('execute', () => {
            const p = players[socket.id];
            if (!p || state.gameState !== 'playing' || p.isBot) return;
            executeVictim(p, players, state.currentMap, io, state.mode);
        });

        socket.on('keyDown', (k) => {
            if (!players[socket.id]) return;
            const p = players[socket.id];
            if (p.isBot || typeof k !== 'string') return;
            if (p.role === 'spectator' || p.role === 'escaped') {
                if (/^[1-5]$/.test(k) && +k <= maxFloor()) { p.floor = +k; p.spectateTargetId = null; }
                else if (k === 'space') cycleSpectateTarget(p);
                else if (k === 'c') { p.spectateTargetId = null; io.to(socket.id).emit('spectateFree', {}); }
                else p.keys[k] = true;
                return;
            }
            if (k === 'r' && (p.role === 'maniac' || p.role === 'furry')) {
                if (state.gameState === 'playing') executeVictim(p, players, state.currentMap, io, state.mode);
                return;
            }
            if (k === 'q' && p.role === 'student' && (p.healthState === 'healthy' || p.healthState === 'injured')) {
                if (p.hiding) {
                    if (p.hidingIn) p.hidingIn.occupiedBy = null;
                    p.hiding = false; p.hidingIn = null; p.keys = {};
                    io.emit('playerUnhide', { id: socket.id });
                } else {
                    let found = false;
                    for (const locker of state.currentMap.lockers) {
                        if ((locker.floor || 1) !== p.floor) continue;
                        const lx = locker.x + locker.w / 2, ly = locker.y + locker.h / 2;
                        if (Math.hypot(p.x - lx, p.y - ly) < C.HIDE_RANGE) {
                            if (locker.occupiedBy && locker.occupiedBy !== socket.id) { io.to(socket.id).emit('lockerBusy'); found = true; break; }
                            p.hiding = true; p.hidingIn = locker; locker.occupiedBy = socket.id; p.keys = {}; p.skill = null;
                            io.emit('playerHide', { id: socket.id, locker }); found = true; break;
                        }
                    }
                    if (!found) io.to(socket.id).emit('noLockerNearby');
                }
                return;
            }
            if (k === 'e' && (p.role === 'maniac' || p.role === 'furry')) { maniacInteract(p, players, state.currentMap, io, state.mode); return; }
            if (k === 'f' && p.role === 'maniac' && p.abilityCooldown <= 0) {
                const cls = MANIAC_CLASSES[p.maniacClass] || MANIAC_CLASSES.furry;
                if (p.maniacClass === 'dean') { io.emit('deanVision', { duration: 3000 }); p.abilityCooldown = cls.cooldown; io.to(socket.id).emit('abilityUsed', { name: 'Рентген Декана' }); }
                else if (p.maniacClass === 'pe_teacher') {
                    const dx = Math.cos(p.angle), dy = Math.sin(p.angle);
                    for (let step = 0; step < 200; step += 20) {
                        const nx = p.x + dx * 20, ny = p.y + dy * 20;
                        if (!collides(nx, ny, p.floor, state.currentMap)) { p.x = nx; p.y = ny; } else break;
                    }
                    p.lastMoveAt = 0; p.moveBudget = 0;
                    p.abilityCooldown = cls.cooldown; io.to(socket.id).emit('abilityUsed', { name: 'Рывок Физрука' });
                } else if (p.maniacClass === 'professor') {
                    traps.push({ x: p.x, y: p.y, floor: p.floor, active: true }); p.abilityCooldown = cls.cooldown;
                    io.emit('trapPlaced', { x: p.x, y: p.y, floor: p.floor }); io.to(socket.id).emit('abilityUsed', { name: 'Ловушка Профессора' });
                }
                return;
            }
            p.keys[k] = true;
        });

        socket.on('keyUp', (k) => { if (players[socket.id] && !players[socket.id].isBot) players[socket.id].keys[k] = false; });

        socket.on('chatMessage', (data) => {
            if (!players[socket.id] || state.gameState !== 'playing') return;
            const text = String((data && data.text) || '').slice(0, 100);
            if (!text.trim()) return;
            const now = Date.now();
            if (players[socket.id].lastChat && now - players[socket.id].lastChat < 700) return;
            players[socket.id].lastChat = now;
            const sender = players[socket.id];
            const message = { id: socket.id, name: sender.name, color: sender.color, text, x: sender.x, y: sender.y, floor: sender.floor, timestamp: now };
            for (const id in players) {
                const p = players[id];
                if (p.offline || p.hiding || p.isBot) continue;
                if (sender.role === 'spectator' || sender.role === 'escaped') { if (p.role === 'spectator' || p.role === 'escaped') io.to(id).emit('chatMessage', message); continue; }
                if (p.role === 'spectator' || p.role === 'escaped') continue;
                if (p.floor !== sender.floor) continue;
                if (id === socket.id) socket.emit('chatMessage', message);
                else if (Math.hypot(p.x - sender.x, p.y - sender.y) <= C.CHAT_RADIUS) io.to(id).emit('chatMessage', message);
            }
        });

        socket.on('disconnect', () => {
            const p = players[socket.id];
            if (p) {
                detach(p, players, state.currentMap);
                p.offline = true;
                setTimeout(() => { if (players[socket.id] && players[socket.id].offline) removePlayerCompletely(socket.id); }, 15000);
            }
        });
    });
}

module.exports = setupSocketHandlers;