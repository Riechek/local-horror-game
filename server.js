const { createServer, getIPs } = require('./src/network/server');
const setupSocketHandlers = require('./src/network/socket');
const gameTick = require('./src/game/loop');
const { initMapObjects, resetStudentState, assignSpawns } = require('./src/game/logic');
const MAPS = require('./src/config/maps');
const C = require('./src/config/constants');

const { app, server, io } = createServer();

const players = {};
const traps = [];
const state = {
    gameState: 'lobby', hostId: null, gameOverTimer: null,
    currentMapKey: 'campus',
    currentMap: JSON.parse(JSON.stringify(MAPS.campus)),
    MAPS,
    gates: [], gatesPowered: false, camping: { active: false }
};

initMapObjects(state.currentMap);
state.gates = state.currentMap.gates;
setupSocketHandlers(io, players, traps, state);

function firstActive() {
    const c = Object.values(players).find(x => !x.offline && x.role !== 'spectator' && x.role !== 'escaped');
    return c ? c.id : null;
}

function buildScoreboard(winner) {
    const rows = Object.values(players).filter(p => p.role !== 'spectator').map(p => {
        const s = p.stats || {};
        const isBad = p.role === 'maniac' || p.role === 'furry';
        const score = isBad
            ? (s.hooks || 0) * 100 + (s.downs || 0) * 60 + Math.round((s.chase || 0) / 1000) * 2
            : (s.gens || 0) * 100 + (s.heals || 0) * 60 + (s.unhooks || 0) * 80 + (s.selfUnhooks || 0) * 120 + (s.escapes || 0) * 150 + (s.skillGreat || 0) * 20 + (s.skillGood || 0) * 8 - (s.skillMiss || 0) * 10;
        return { name: p.name, color: p.color, role: p.role, isBot: !!p.isBot, stats: s, score };
    }).sort((a, b) => b.score - a.score);
    return { winner, mvp: rows.length ? rows[0].name : null, rows };
}

function endGame(winner) {
    state.gameState = 'gameover';
    io.emit('scoreboard', buildScoreboard(winner));
    io.emit('gameOver', { winner });
    if (state.gameOverTimer) clearTimeout(state.gameOverTimer);
    state.gameOverTimer = setTimeout(resetToLobby, 12000);
}

function resetToLobby() {
    traps.length = 0;
    initMapObjects(state.currentMap);
    state.gates = state.currentMap.gates;
    state.gatesPowered = false;
    state.camping = { active: false };
    for (const id in players) {
        const p = players[id];
        if (p.wantsSpectate) p.role = 'spectator';
        else if (p.role === 'furry' || p.role === 'spectator' || p.role === 'escaped') p.role = 'student';
        p.checking = null; p.lockerCheckCd = 0;
        if (p.role !== 'spectator') resetStudentState(p);
        p.offline = false; p.alive = true; p.keys = {};
        p.hiding = false; p.hidingIn = null; p.abilityCooldown = 0; p.attackCooldown = 0;
    }
    assignSpawns(players, state.currentMap);
    for (const id in players) if (players[id].role === 'spectator') players[id].spectateTargetId = firstActive();
    state.gameState = 'lobby';
    io.emit('backToLobby', { players, hostId: state.hostId, mapKey: state.currentMapKey });
}

setInterval(() => {
    if (state.gameState === 'playing') gameTick(players, traps, state, io, endGame);
}, 1000 / C.TICK_RATE);

server.listen(C.PORT, () => {
    console.log('\n========================================');
    console.log(`✅ СЕРВЕР v${C.VERSION} ЗАПУЩЕН`);
    console.log(`🌐 Локально:        http://localhost:${C.PORT}`);
    getIPs().forEach(ip => console.log(`📱 Для друзей:      http://${ip}:${C.PORT}`));
    console.log('========================================\n');
});