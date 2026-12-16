import { S, flash, unhookPct } from './state.js';
import * as ui from './ui.js';

export function init() {
    S.socket = io({ transports: ['websocket'] });
    window.__socket = S.socket;
    const s = S.socket;

    s.on('connect', () => { S.myId = s.id; if (S.joinedName) s.emit('joinGame', S.joinedName); });

    s.on('init', d => {
        S.version = d.version || S.version;
        S.mode = d.mode || 'classic';
        if (typeof d.selfUnhookChance === 'number') S.selfUnhookChance = d.selfUnhookChance;
        if (typeof d.execNeed === 'number') S.execNeed = d.execNeed;
        S.map = d.map; S.MAP_W = d.map.w; S.MAP_H = d.map.h;
        S.generators = d.map.generators; S.lockers = d.map.lockers; S.hooks = d.map.hooks || [];
        S.gates = d.gates || d.map.gates || []; S.gatesPowered = !!d.gatesPowered; S.camping = d.camping || { active: false };
        S.players = d.players; S.raw = d.players; S.gameState = d.gameState; S.hostId = d.hostId;
        S.maniacClasses = d.maniacClasses; S.studentClasses = d.studentClasses; S.currentMapKey = d.map.key;
        ui.updateRole(); ui.updateVersionBadge();
        if (S.gameState === 'lobby') ui.showLobby(); else document.getElementById('lobby').style.display = 'none';
    });

    s.on('newPlayer', p => { S.players[p.id] = p; ui.updateLobby(); });
    s.on('playerDisconnected', id => { delete S.players[id]; delete S.raw[id]; ui.updateLobby(); });

    s.on('state', d => {
        S.raw = d.players;
        if (d.mode) S.mode = d.mode;
        for (const id in d.players) {
            const r = d.players[id];
            const p = S.players[id];
            if (!p) S.players[id] = { ...r };
            else { const { x, y, angle, ...rest } = r; Object.assign(p, rest); }
        }
        for (const id in S.players) if (!d.players[id]) delete S.players[id];
        S.generators = d.generators; S.hooks = d.hooks || []; S.traps = d.traps || [];
        S.gates = d.gates || S.gates; S.gatesPowered = !!d.gatesPowered; S.camping = d.camping || { active: false };
        ui.updateRole();
    });

    s.on('lobbyUpdate', d => { S.players = d.players; S.raw = d.players; S.hostId = d.hostId; S.currentMapKey = d.mapKey; if (d.mode) S.mode = d.mode; ui.updateLobby(); });
    s.on('modeChanged', d => {
        S.mode = d.mode;
        flash(d.mode === 'classic' ? '🎓 КЛАССИКА — убитые выбывают в наблюдатели' : '☣️ ЗАРАЖЕНИЕ — убитые становятся фурри');
        ui.updateLobby();
    });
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
    s.on('floorChanged', d => {
        const p = S.players[S.myId];
        if (p) { p.floor = d.floor; if (typeof d.x === 'number') { p.x = d.x; p.y = d.y; } }
        flash(`🪜 Переход на ${d.floor}-й этаж`);
    });
    s.on('spectateFocus', d => { S.spectateName = d.name; flash(`👁️ Слежка за: ${d.name}`); });
    s.on('spectateFree', () => { S.spectateName = ''; flash('🕊️ Свободный полёт (WASD)'); });
    s.on('spectateInfo', () => { S.spectateName = ''; flash('👁️ Ты зритель: SPACE — следить, C/WASD — полёт, 1-5 — этаж'); });
    s.on('eliminatedInfo', () => { S.spectateName = ''; flash('💀 ТЫ УБИТ — теперь наблюдаешь за раундом'); });

    s.on('executionReady', d => {
        const mine = d.id === S.myId;
        flash(mine ? `☠️ КАЗНЬ ЗАРЯЖЕНА! [R] или удар по лежачему · зарядов: ${d.charges}` : `☠️ ${d.name} накопил казнь (${d.charges})`);
        if (mine) { S.camera.shake = 8; if (window.SFX) window.SFX.chime([300, 420, 620, 900], 80, 0.32); }
        else if (window.SFX) window.SFX.stinger();
    });
    s.on('executionUsed', d => {
        ui.spawnBlood(d.x, d.y, d.floor, 52);
        S.camera.shake = 22;
        flash(`☠️ ${d.name} КАЗНИЛ ${d.victim}! Осталось зарядов: ${d.charges}`);
        if (window.SFX) { window.SFX.scream(0); window.SFX.hit(0); window.SFX.lose(); }
        ui.updateLobby();
    });
    s.on('executionBlocked', d => {
        const need = d && d.need ? d.need : 4;
        const prog = d && typeof d.progress === 'number' ? d.progress : 0;
        flash(`⛔ Казнь не заряжена — повалено ${prog}/${need}`);
        if (window.SFX) window.SFX.blip();
    });
    s.on('executionNoTarget', () => flash('⚠️ Рядом нет лежачей жертвы для казни'));

    s.on('playerEliminated', d => {
        S.camera.shake = 16;
        flash(`💀 ${d.name} убит и выбыл в наблюдатели!`);
        ui.updateLobby();
    });
    s.on('converted', d => {
        S.camera.shake = 14;
        flash(`☣️ ${d.name} заражён — теперь фурри и охотится!`);
        if (window.SFX) window.SFX.converted();
        ui.updateLobby();
    });

    s.on('playerSelfUnhooked', d => { flash(`🪝 ${d.name} САМ снялся с крюка (попытка ${d.attempts})!`); if (window.SFX) window.SFX.chime([600, 900, 1200], 70, 0.3); });
    s.on('selfUnhookFail', d => { flash(`❌ Попытка сняться провалена (${d.attempts}/3, шанс ${unhookPct()}%) — таймер крюка ускорен`); S.camera.shake = 8; if (window.SFX) window.SFX.snap(0); });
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
        S.players = d.players; S.raw = d.players; S.generators = d.generators; S.hooks = d.hooks || []; S.traps = d.traps || [];
        S.gates = d.gates || []; S.gatesPowered = !!d.gatesPowered; S.camping = { active: false };
        S.mode = d.mode || S.mode;
        if (typeof d.selfUnhookChance === 'number') S.selfUnhookChance = d.selfUnhookChance;
        if (typeof d.execNeed === 'number') S.execNeed = d.execNeed;
        S.bloodDecals = []; S.particles = []; S.chatHistory = []; S.spectateName = ''; S.skillPending = null; S.scoreboard = null;
        S.gameState = 'playing';
        document.getElementById('lobby').style.display = 'none';
        document.getElementById('overlay').style.display = 'none';
        ui.updateRole();
        flash(S.mode === 'classic' ? '🎓 КЛАССИКА: сбеги через ворота, убитые выбывают' : '☣️ ЗАРАЖЕНИЕ: убитые становятся фурри');
        setTimeout(() => document.getElementById('gameCanvas').focus(), 50);
    });

    s.on('scoreboard', d => { S.scoreboard = d; });

    s.on('gameOver', d => {
        S.gameState = 'gameover';
        S.skillPending = null;
        const ov = document.getElementById('overlay');
        ov.style.display = 'flex';
        let secs = 12;
        const winText = d.winner === 'survivors'
            ? '🎉 СТУДЕНТЫ СБЕЖАЛИ!'
            : (d.mode === 'infection' ? '☣️ ВСЕ ЗАРАЖЕНЫ!' : '💀 ВСЕ УСТРАНЕНЫ!');
        const render = () => ov.innerHTML = `
            <div style="color:${d.winner === 'survivors' ? '#2ed573' : '#ff4757'}; font-size:40px; font-weight:bold;">${winText}</div>
            ${ui.buildScoreboardHTML(S.scoreboard)}
            <div style="font-size:18px; margin-top:18px; color:#f1c40f;">Возврат в лобби через ${secs} сек...</div>`;
        render();
        if (window.countdownInt) clearInterval(window.countdownInt);
        window.countdownInt = setInterval(() => { secs--; if (secs <= 0) { clearInterval(window.countdownInt); window.countdownInt = null; } else render(); }, 1000);
    });

    s.on('backToLobby', d => {
        S.players = d.players; S.raw = d.players; S.hostId = d.hostId; S.currentMapKey = d.mapKey;
        if (d.mode) S.mode = d.mode;
        S.gameState = 'lobby';
        document.getElementById('overlay').style.display = 'none';
        S.deanVisionActive = false; S.chatHistory = []; S.spectateName = ''; S.skillPending = null; S.scoreboard = null;
        S.gatesPowered = false; S.camping = { active: false };
        ui.showLobby();
    });
}