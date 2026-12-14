import { S, flash } from './state.js';
import * as ui from './ui.js';

export function init() {
    S.socket = io();
    window.__socket = S.socket;
    const s = S.socket;

    s.on('connect', () => { S.myId = s.id; if (S.joinedName) s.emit('joinGame', S.joinedName); });

    s.on('init', d => {
        S.version = d.version || S.version;
        S.map = d.map; S.MAP_W = d.map.w; S.MAP_H = d.map.h;
        S.generators = d.map.generators; S.lockers = d.map.lockers; S.hooks = d.map.hooks || [];
        S.gates = d.gates || d.map.gates || []; S.gatesPowered = !!d.gatesPowered; S.camping = d.camping || { active: false };
        S.players = d.players; S.gameState = d.gameState; S.hostId = d.hostId;
        S.maniacClasses = d.maniacClasses; S.studentClasses = d.studentClasses; S.currentMapKey = d.map.key;
        ui.updateRole(); ui.updateVersionBadge();
        if (S.gameState === 'lobby') ui.showLobby(); else document.getElementById('lobby').style.display = 'none';
    });

    s.on('newPlayer', p => { S.players[p.id] = p; ui.updateLobby(); });
    s.on('playerDisconnected', id => { delete S.players[id]; ui.updateLobby(); });
    s.on('state', d => {
        S.players = d.players; S.generators = d.generators; S.hooks = d.hooks || []; S.traps = d.traps || [];
        S.gates = d.gates || S.gates; S.gatesPowered = !!d.gatesPowered; S.camping = d.camping || { active: false };
    });
    s.on('lobbyUpdate', d => { S.players = d.players; S.hostId = d.hostId; S.currentMapKey = d.mapKey; ui.updateLobby(); });
    s.on('mapChanged', d => {
        S.map = d.map; S.MAP_W = d.map.w; S.MAP_H = d.map.h;
        S.generators = d.map.generators; S.lockers = d.map.lockers; S.hooks = d.map.hooks || [];
        S.gates = d.map.gates || []; S.gatesPowered = false;
        S.currentMapKey = d.mapKey; ui.updateLobby();
    });

    s.on('botAdded', d => { flash(`🤖 Добавлен ${d.name}`); ui.updateLobby(); });
    s.on('botRemoved', () => ui.updateLobby());

    s.on('playerHide', d => { if (S.players[d.id]) S.players[d.id].hiding = true; });
    s.on('playerUnhide', d => { if (S.players[d.id]) S.players[d.id].hiding = false; });
    s.on('lockerFound', d => { S.camera.shake = 10; flash(`🔍 Маньяк вытащил ${d.name} из шкафа!`); });
    s.on('lockerBusy', () => flash('⚠️ Шкафчик занят!'));
    s.on('noLockerNearby', () => flash('⚠️ Нет шкафчика рядом!'));
    s.on('lockerCheckStart', d => flash(`🔍 Проверка шкафа ${(d.duration / 1000).toFixed(1)}с — стой рядом!`));
    s.on('lockerCheckCancel', () => flash('⚠️ Проверка шкафа прервана (отошёл)'));
    s.on('lockerCheckCooldown', () => flash('⏳ Кулдаун проверки шкафа'));
    s.on('trapPlaced', d => S.traps.push(d));
    s.on('trapTriggered', d => { S.camera.shake = 12; flash(`⚠️ ${S.players[d.id]?.name || 'Студент'} попал в капкан!`); });
    s.on('deanVision', d => { S.deanVisionActive = true; S.deanVisionTimer = d.duration; S.camera.shake = 6; });
    s.on('abilityUsed', d => flash(`✨ ${d.name}`));
    s.on('floorChanged', d => flash(`🪜 Переход на ${d.floor}-й этаж`));
    s.on('spectateFocus', d => { S.spectateName = d.name; flash(`👁️ Слежка за: ${d.name}`); });
    s.on('spectateFree', () => { S.spectateName = ''; flash('🕊️ Свободный полёт (WASD)'); });
    s.on('spectateInfo', () => { S.spectateName = ''; flash('👁️ Ты зритель: SPACE — следить, C/WASD — полёт, 1-5 — этаж'); });

    s.on('playerSelfUnhooked', d => { flash(`🪝 ${d.name} САМ снялся с крюка (попытка ${d.attempts})!`); if (window.SFX) window.SFX.chime([600, 900, 1200], 70, 0.3); });
    s.on('selfUnhookFail', d => { flash(`❌ Попытка сняться провалена (${d.attempts}/3) — таймер крюка ускорен`); S.camera.shake = 8; if (window.SFX) window.SFX.snap(0); });
    s.on('selfUnhookFailGlobal', d => { flash(`🔊 ${d.name} шумит, пытаясь сняться с крюка!`); });

    s.on('skillCheck', d => { S.skillPending = { ...d, start: performance.now() }; if (window.SFX) window.SFX.blip(); });
    s.on('skillCheckCancel', () => { S.skillPending = null; });
    s.on('skillCheckFeedback', d => {
        S.skillPending = null;
        if (d.quality === 'great') { flash('🎯 ОТЛИЧНО! +бонус'); if (window.SFX) window.SFX.chime([700, 1000, 1400], 60, 0.25); }
        else if (d.quality === 'good') { flash('✅ НОРМАЛЬНО'); if (window.SFX) window.SFX.chime([600, 800], 70, 0.2); }
        else { flash('💥 ПРОМАХ! Генератор зашумел'); S.camera.shake = 14; if (window.SFX) { window.SFX.snap(0); window.SFX.stinger(); } }
    });
    s.on('skillCheckFail', d => { S.camera.shake = Math.max(S.camera.shake, 10); flash(`🔊 ${d.name} промахнулся по генератору!`); if (window.SFX) window.SFX.hit(0); });

    s.on('gatesPowered', () => { flash('🚪 ВОРОТА ЗАПИТАНЫ! Беги открывать (E)'); if (window.SFX) window.SFX.chime([400, 600, 800, 1000], 90, 0.3); });
    s.on('gateOpened', d => { flash(`🚪 Ворота ${d.id + 1} ОТКРЫТЫ! Беги внутрь!`); if (window.SFX) window.SFX.chime([600, 900, 1200], 80, 0.3); });
    s.on('playerEscaped', d => { flash(`🏃 ${d.name} СБЕЖАЛ!`); if (window.SFX) window.SFX.chime([800, 1000, 1300, 1600], 70, 0.28); });

    s.on('maniacSlash', d => {
        S.slashes.push({ x: d.x, y: d.y, floor: d.floor, angle: d.angle, life: 14, maxLife: 14 });
        const m = S.players[S.myId];
        if (m && (m.floor || 1) === d.floor && Math.hypot(m.x - d.x, m.y - d.y) < 250) S.camera.shake = Math.max(S.camera.shake, 8);
    });
    s.on('playerHit', d => {
        ui.spawnBlood(d.x, d.y, d.floor, 26);
        S.camera.shake = 16;
        if (d.state === 'injured') flash(`🩸 ${S.players[d.id]?.name || 'Студент'} ранен и ускорился!`);
        if (d.state === 'dying') flash(`💀 ${S.players[d.id]?.name || 'Студент'} при смерти!`);
    });
    s.on('playerCarried', d => flash(`🐺 Маньяк несёт ${d.name} на крюк!`));
    s.on('playerHooked', d => { S.camera.shake = 12; flash(`🪝 ${d.name} повешен на крюк (${d.hookCount}/3)!`); });
    s.on('playerUnhooked', d => flash(`❤️ ${d.rescuer} снял ${d.name} с крюка!`));
    s.on('playerHealed', d => flash(`🩹 ${d.name} вылечен!`));
    s.on('genFixed', d => { S.camera.shake = 10; flash(`⚡ Починено: ${d.name}!`); });
    s.on('converted', d => { S.camera.shake = 14; flash(`🐾 ${d.name} обратился в фурри!`); });

    s.on('hostTransferred', d => flash(`👑 Новый хост: ${d.name}`));
    s.on('playerKickedMsg', d => flash(`🚫 Игрок ${d.name} кикнут из комнаты`));
    s.on('kicked', reason => { alert(reason); location.reload(); });
    s.on('adminAuthResult', d => {
        if (d.ok) {
            S.isAdmin = true;
            document.getElementById('adminAuthBox').style.display = 'none';
            document.getElementById('adminControls').style.display = 'flex';
            ui.renderAdminPlayers();
            flash('🛡️ Доступ администратора разрешён');
        } else flash('❌ Неверный пароль!');
    });
    s.on('adminNotify', msg => flash(msg));

    s.on('chatMessage', data => {
        const now = Date.now();
        S.chatHistory.push({ ...data, timestamp: now });
        S.chatHistory = S.chatHistory.filter(m => now - m.timestamp < 8000);
        ui.renderChat();
    });

    s.on('gameStart', d => {
        S.players = d.players; S.generators = d.generators; S.hooks = d.hooks || []; S.traps = d.traps || [];
        S.gates = d.gates || []; S.gatesPowered = !!d.gatesPowered; S.camping = { active: false };
        S.bloodDecals = []; S.particles = []; S.chatHistory = []; S.spectateName = ''; S.skillPending = null; S.scoreboard = null;
        S.gameState = 'playing';
        document.getElementById('lobby').style.display = 'none';
        document.getElementById('overlay').style.display = 'none';
        ui.updateRole();
        setTimeout(() => document.getElementById('gameCanvas').focus(), 50);
    });

    s.on('scoreboard', d => { S.scoreboard = d; });

    s.on('gameOver', d => {
        S.gameState = 'gameover';
        S.skillPending = null;
        const ov = document.getElementById('overlay');
        ov.style.display = 'flex';
        let secs = 12;
        const render = () => ov.innerHTML = `
            <div style="color:${d.winner === 'survivors' ? '#2ed573' : '#ff4757'}; font-size:40px; font-weight:bold;">${d.winner === 'survivors' ? '🎉 СТУДЕНТЫ СБЕЖАЛИ!' : '💀 ВСЕ ОБРАЩЕНЫ В ФУРРИ!'}</div>
            ${ui.buildScoreboardHTML(S.scoreboard)}
            <div style="font-size:18px; margin-top:18px; color:#f1c40f;">Возврат в лобби через ${secs} сек...</div>`;
        render();
        if (window.countdownInt) clearInterval(window.countdownInt);
        window.countdownInt = setInterval(() => { secs--; if (secs <= 0) { clearInterval(window.countdownInt); window.countdownInt = null; } else render(); }, 1000);
    });

    s.on('backToLobby', d => {
        S.players = d.players; S.hostId = d.hostId; S.currentMapKey = d.mapKey;
        S.gameState = 'lobby';
        document.getElementById('overlay').style.display = 'none';
        S.deanVisionActive = false; S.chatHistory = []; S.spectateName = ''; S.skillPending = null; S.scoreboard = null;
        S.gatesPowered = false; S.camping = { active: false };
        ui.showLobby();
    });
}