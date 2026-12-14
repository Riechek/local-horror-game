const fs = require('fs');
const path = require('path');
const { MANIAC_CLASSES, STUDENT_CLASSES } = require('../game/classes');
const { initMapObjects, resetStudentState, applyManiacClass, collides, convertToFurry, ensureStats, performAttack, maniacInteract, assignSpawns } = require('../game/logic');
const { addBot, removeBot } = require('../game/bots');
const C = require('../config/constants');

const PASSWORD_FILE = path.join(__dirname, '..', '..', 'admin_password.txt');
function readAdminPassword() { try { return fs.readFileSync(PASSWORD_FILE, 'utf8').trim(); } catch (e) { return 'ILoveMLP'; } }

function setupSocketHandlers(io, players, traps, state) {
    function maxFloor() { return state.currentMap.floors || 2; }
    function firstActive() {
        const c = Object.values(players).find(x => !x.offline && x.role !== 'spectator' && x.role !== 'escaped');
        return c ? c.id : null;
    }
    function removePlayerCompletely(targetId) {
        const p = players[targetId];
        if (!p) return;
        if (p.hidingIn) p.hidingIn.occupiedBy = null;
        if (p.hookId !== null && state.currentMap.hooks[p.hookId]) state.currentMap.hooks[p.hookId].victimId = null;
        delete players[targetId];
        if (state.hostId === targetId) {
            const remaining = Object.keys(players).filter(k => !players[k].isBot);
            state.hostId = remaining.length > 0 ? remaining[0] : null;
            if (state.hostId && players[state.hostId]) players[state.hostId].isHost = true;
        }
        io.emit('playerDisconnected', targetId);
        io.emit('lobbyUpdate', { players, hostId: state.hostId, mapKey: state.currentMapKey });
    }
    function transferHostTo(newHostId) {
        if (!players[newHostId] || players[newHostId].isBot) return;
        for (const id in players) players[id].isHost = (id === newHostId);
        state.hostId = newHostId;
        io.emit('lobbyUpdate', { players, hostId: state.hostId, mapKey: state.currentMapKey });
    }
    function cycleSpectateTarget(p) {
        const cands = Object.values(players).filter(x => !x.offline && x.role !== 'spectator' && x.role !== 'escaped');
        if (!cands.length) { p.spectateTargetId = null; return; }
        const idx = cands.findIndex(x => x.id === p.spectateTargetId);
        const next = cands[(idx + 1) % cands.length];
        p.spectateTargetId = next.id;
        io.to(p.id).emit('spectateFocus', { name: next.name });
    }
    function lobby() { io.emit('lobbyUpdate', { players, hostId: state.hostId, mapKey: state.currentMapKey }); }

    io.on('connection', (socket) => {
        socket.isAdmin = false;

        socket.on('joinGame', (name) => {
            const colors = ['#2ecc71', '#3498db', '#f1c40f', '#9b59b6', '#1abc9c', '#e84393'];
            const isSpectator = state.gameState === 'playing';
            players[socket.id] = {
                id: socket.id, x: 150, y: 150, floor: 1, angle: 0,
                role: isSpectator ? 'spectator' : 'student', wantsSpectate: false,
                name: (name || 'Студент').slice(0, 15),
                color: colors[Object.keys(players).length % colors.length],
                keys: {}, alive: true, offline: false, hiding: false, hidingIn: null,
                maniacClass: 'furry', studentClass: 'botan', abilityCooldown: 0, spectateTargetId: null
            };
            ensureStats(players[socket.id]);
            if (isSpectator) {
                players[socket.id].spectateTargetId = firstActive();
                socket.emit('spectateInfo', {});
            } else resetStudentState(players[socket.id]);
            if (!state.hostId) { state.hostId = socket.id; players[socket.id].isHost = true; }
            socket.emit('init', {
                version: C.VERSION,
                map: { key: state.currentMapKey, ...state.currentMap },
                players, gameState: state.gameState, hostId: state.hostId,
                gates: state.gates, gatesPowered: state.gatesPowered, camping: state.camping,
                maniacClasses: MANIAC_CLASSES, studentClasses: STUDENT_CLASSES
            });
            socket.broadcast.emit('newPlayer', players[socket.id]);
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
                players[targetId].role = role;
                players[targetId].wantsSpectate = (role === 'spectator');
                players[targetId].spectateTargetId = (role === 'spectator') ? firstActive() : null;
                if (role === 'maniac') applyManiacClass(players[targetId]);
                else if (role === 'student') resetStudentState(players[targetId]);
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
                case 'kick':
                    if (target && target.id !== socket.id) {
                        const ts = io.sockets.sockets.get(target.id);
                        if (ts) { ts.emit('kicked', 'Вы были исключены администратором.'); ts.disconnect(true); }
                        removePlayerCompletely(target.id);
                    }
                    break;
                case 'speedBoost': if (me) { me.adminSpeed = !me.adminSpeed; me.speed = me.adminSpeed ? me.baseSpeed * 2 : me.baseSpeed; socket.emit('adminNotify', me.adminSpeed ? '⚡ Супер-скорость ВКЛ' : '🐢 Скорость нормальная'); } break;
                case 'resetCooldown': if (me) { me.abilityCooldown = 0; me.attackCooldown = 0; me.lockerCheckCd = 0; socket.emit('adminNotify', '❄️ Кулдауны сброшены'); } break;
                case 'setFloor': if (me && Number.isInteger(value) && value >= 1 && value <= maxFloor()) { me.floor = value; socket.emit('adminNotify', `🪜 Переход на ${value}-й этаж`); } break;
                case 'tpToPlayer': if (me && target) { me.x = target.x; me.y = target.y; me.floor = target.floor || 1; socket.emit('adminNotify', `🌀 Телепорт к ${target.name}`); } break;
                case 'tpPlayerToMe': if (me && target) { target.x = me.x; target.y = me.y; target.floor = me.floor || 1; socket.emit('adminNotify', `🧲 ${target.name} притянут к вам`); } break;
                case 'fixAllGens': if (state.currentMap) { for (const g of state.currentMap.generators) { g.progress = 100; g.fixed = true; } io.emit('genFixed', { name: 'Все генераторы (Админ)' }); } break;
                case 'healPlayer':
                    if (target) {
                        if (target.hookId !== null && state.currentMap.hooks[target.hookId]) state.currentMap.hooks[target.hookId].victimId = null;
                        target.hookId = null; target.carriedBy = null; target.hiding = false;
                        target.healthState = 'healthy'; target.recoverProgress = 0; target.unhookProgress = 0; target.hookTimer = C.HOOK_MAX_TIME;
                        io.emit('playerHealed', { id: target.id, name: target.name });
                    }
                    break;
                case 'downPlayer': if (target && target.role === 'student') { target.healthState = 'dying'; target.recoverProgress = 0; io.emit('playerHit', { id: target.id, state: 'dying', x: target.x, y: target.y, floor: target.floor }); } break;
                case 'convertPlayer': if (target && target.role === 'student') convertToFurry(target, state.currentMap, io); break;
                case 'setRoleNow':
                    if (target && ['maniac', 'student', 'furry', 'spectator'].includes(value)) {
                        target.role = value; target.wantsSpectate = (value === 'spectator');
                        target.spectateTargetId = (value === 'spectator') ? firstActive() : null;
                        if (value === 'maniac') applyManiacClass(target);
                        else if (value === 'furry') convertToFurry(target, state.currentMap, io);
                        else if (value === 'student') resetStudentState(target);
                        lobby();
                    }
                    break;
                case 'forceWin':
                    if (state.gameState === 'playing' && (value === 'survivors' || value === 'maniac')) { state.gameState = 'gameover'; io.emit('gameOver', { winner: value }); setTimeout(() => { state.gameState = 'lobby'; io.emit('backToLobby', { players, hostId: state.hostId, mapKey: state.currentMapKey }); }, 10000); }
                    break;
                case 'backToLobby': state.gameState = 'lobby'; io.emit('backToLobby', { players, hostId: state.hostId, mapKey: state.currentMapKey }); break;
            }
        });

        socket.on('startGame', () => {
            if (socket.id !== state.hostId || state.gameState !== 'lobby') return;
            traps.length = 0;
            initMapObjects(state.currentMap);
            state.gates = state.currentMap.gates;
            state.gatesPowered = false;
            state.camping = { active: false };
            for (const id in players) {
                const p = players[id];
                if (p.wantsSpectate) p.role = 'spectator';
                else if (p.role === 'spectator' || p.role === 'escaped') p.role = 'student';
                p.hiding = false; p.hidingIn = null; p.keys = {}; p.abilityCooldown = 0;
                p.adminSpeed = false; p.checking = null; p.lockerCheckCd = 0;
                p.stats = { gens: 0, heals: 0, unhooks: 0, escapes: 0, hooks: 0, downs: 0, skillGreat: 0, skillGood: 0, skillMiss: 0, chase: 0, selfUnhooks: 0 };
                if (p.role === 'maniac') applyManiacClass(p);
                else if (p.role === 'student') resetStudentState(p);
            }
            assignSpawns(players, state.currentMap);
            for (const id in players) if (players[id].role === 'spectator') players[id].spectateTargetId = firstActive();
            state.gameState = 'playing';
            io.emit('gameStart', { players, generators: state.currentMap.generators, hooks: state.currentMap.hooks, traps, gates: state.gates, gatesPowered: false });
        });

        socket.on('mouseMove', (angle) => { if (players[socket.id] && !players[socket.id].isBot) players[socket.id].angle = angle; });

        socket.on('skillCheckResult', ({ id, quality }) => {
            const p = players[socket.id];
            if (!p || !p.skill || p.skill.id !== id) return;
            const gen = state.currentMap.generators.find(g => g.id === p.skill.genId);
            if (!gen) { p.skill = null; return; }
            const q = ['great', 'good', 'miss'].includes(quality) ? quality : 'miss';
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
            performAttack(p, players, state.currentMap, io, Date.now());
        });

        socket.on('keyDown', (k) => {
            if (!players[socket.id]) return;
            const p = players[socket.id];
            if (p.isBot) return;
            if (p.role === 'spectator' || p.role === 'escaped') {
                if (/^[1-5]$/.test(k) && +k <= maxFloor()) { p.floor = +k; p.spectateTargetId = null; }
                else if (k === 'space') cycleSpectateTarget(p);
                else if (k === 'c') { p.spectateTargetId = null; io.to(socket.id).emit('spectateFree', {}); }
                else p.keys[k] = true;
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
                            p.hiding = true; p.hidingIn = locker; locker.occupiedBy = socket.id; p.keys = {};
                            io.emit('playerHide', { id: socket.id, locker }); found = true; break;
                        }
                    }
                    if (!found) io.to(socket.id).emit('noLockerNearby');
                }
                return;
            }
            if (k === 'e' && p.role === 'maniac') { maniacInteract(p, players, state.currentMap, io); return; }
            if (k === 'f' && p.role === 'maniac' && p.abilityCooldown <= 0) {
                const cls = MANIAC_CLASSES[p.maniacClass] || MANIAC_CLASSES.furry;
                if (p.maniacClass === 'dean') { io.emit('deanVision', { duration: 3000 }); p.abilityCooldown = cls.cooldown; io.to(socket.id).emit('abilityUsed', { name: 'Рентген Декана' }); }
                else if (p.maniacClass === 'pe_teacher') {
                    const dx = Math.cos(p.angle), dy = Math.sin(p.angle);
                    for (let step = 0; step < 200; step += 20) {
                        const nx = p.x + dx * 20, ny = p.y + dy * 20;
                        if (!collides(nx, ny, p.floor, state.currentMap)) { p.x = nx; p.y = ny; } else break;
                    }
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
            const text = (data.text || '').slice(0, 100);
            if (!text) return;
            const sender = players[socket.id];
            const message = { id: socket.id, name: sender.name, color: sender.color, text, x: sender.x, y: sender.y, floor: sender.floor, timestamp: Date.now() };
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
                if (p.hidingIn) p.hidingIn.occupiedBy = null;
                if (p.hookId !== null && state.currentMap.hooks[p.hookId]) state.currentMap.hooks[p.hookId].victimId = null;
                p.offline = true;
                setTimeout(() => { if (players[socket.id] && players[socket.id].offline) removePlayerCompletely(socket.id); }, 15000);
            }
        });
    });
}

module.exports = setupSocketHandlers;