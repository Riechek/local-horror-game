import { S, me, flash, unhookPct, execNeed } from './state.js';
import { el } from './dom.js';
import { MAPS_META, CHAT_LIFETIME, VERSION, MODES_META } from './config.js';

let versionBadge = null;
let botBar = null;
let modeBar = null;

export function init() {
    el.joinBtn.addEventListener('click', join);
    el.nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') join(); });
    el.startBtn.addEventListener('click', () => S.socket.emit('startGame'));

    versionBadge = document.createElement('div');
    versionBadge.id = 'versionBadge';
    versionBadge.style.cssText = 'position:fixed; bottom:8px; right:15px; z-index:11; font:bold 11px "Courier New",monospace; color:#64748b; background:rgba(10,14,23,0.7); padding:3px 8px; border-radius:5px; border:1px solid rgba(148,163,184,0.2); pointer-events:none;';
    document.body.appendChild(versionBadge);
    updateVersionBadge();

    modeBar = document.createElement('div');
    modeBar.style.cssText = 'display:flex; gap:10px; justify-content:center; flex-wrap:wrap; align-items:center; margin:10px 0 4px;';
    el.lobby.insertBefore(modeBar, el.mapSelect);

    botBar = document.createElement('div');
    botBar.style.cssText = 'display:flex; gap:8px; justify-content:center; flex-wrap:wrap; margin:10px 0;';
    el.lobby.insertBefore(botBar, el.playerList);

    window.setRole = (t, r) => S.socket.emit('assignRole', { targetId: t, role: r });
    window.setManiacClass = (t, c) => S.socket.emit('setManiacClass', { targetId: t, maniacClass: c });
    window.setStudentClass = c => S.socket.emit('setStudentClass', { studentClass: c });
    window.setMode = m => S.socket.emit('setMode', m);
    window.transferHost = t => { if (confirm('Передать права хоста этому игроку?')) S.socket.emit('transferHost', t); };
    window.kickPlayer = t => { if (confirm('Кикнуть этого игрока из комнаты?')) S.socket.emit('kickPlayer', t); };
    window.removeBot = id => S.socket.emit('removeBot', id);
    window.addBot = role => S.socket.emit('addBot', { role });
    window.toggleAdminPanel = toggleAdminPanel;
    window.submitAdminPass = () => S.socket.emit('adminAuth', el.adminPassInput.value);
    window.adminCmd = (a, t = null, v = null) => { S.socket.emit('adminAction', { action: a, targetId: t, value: v }); setTimeout(renderAdminPlayers, 150); };
    window.toggleWallhack = () => { S.adminWallhack = !S.adminWallhack; flash(S.adminWallhack ? '👁️ Валлхак ВКЛ' : '🌑 Валлхак ВЫКЛ'); };
}

export function updateVersionBadge() {
    if (versionBadge) versionBadge.textContent = `🐾 v${S.version || VERSION}`;
}

function join() {
    const name = el.nameInput.value.trim() || 'Студент';
    S.joinedName = name;
    el.ui.style.display = 'none';
    S.socket.emit('joinGame', name);
    setTimeout(() => document.getElementById('gameCanvas').focus(), 100);
}

export function showLobby() { el.lobby.style.display = 'block'; updateMapSelect(); updateLobby(); }

export function updateMapSelect() {
    el.mapSelect.innerHTML = '';
    for (const [key, name] of Object.entries(MAPS_META)) {
        const btn = document.createElement('button');
        btn.className = 'map-btn' + (S.currentMapKey === key ? ' selected' : '');
        btn.innerText = name;
        btn.onclick = () => S.socket.emit('selectMap', key);
        if (S.myId !== S.hostId) { btn.style.opacity = '0.5'; btn.style.cursor = 'not-allowed'; }
        el.mapSelect.appendChild(btn);
    }
}

function roleLabel(p) {
    const r = typeof p === 'string' ? p : p.role;
    const dead = typeof p === 'object' && p.eliminated;
    if (dead) return '💀 УБИТ';
    return r === 'maniac' ? '🐺 МАНЬЯК' : r === 'furry' ? '🐾 ФУРРИ' : r === 'spectator' ? '👁️ ЗРИТЕЛЬ' : r === 'escaped' ? '🏃 СБЕЖАЛ' : '🎒 Студент';
}

function updateModeBar(iAmHost) {
    if (!modeBar) return;
    modeBar.innerHTML = '';
    const title = document.createElement('div');
    title.style.cssText = 'width:100%; text-align:center; font-size:13px; color:#94a3b8; text-transform:uppercase; letter-spacing:1px; margin-bottom:2px;';
    title.textContent = '🎮 Режим раунда';
    modeBar.appendChild(title);
    for (const [key, meta] of Object.entries(MODES_META)) {
        const btn = document.createElement('button');
        const active = S.mode === key;
        btn.textContent = meta.label;
        btn.title = meta.hint;
        btn.style.cssText = `padding:10px 18px; font-size:15px; border-radius:8px; border:2px solid ${active ? (key === 'infection' ? '#2ed573' : '#f1c40f') : 'transparent'}; background:${active ? (key === 'infection' ? 'rgba(46,213,115,0.18)' : 'rgba(241,196,15,0.18)') : '#1e293b'}; color:#f8fafc; cursor:${iAmHost ? 'pointer' : 'not-allowed'}; opacity:${iAmHost ? 1 : 0.55};`;
        if (iAmHost) btn.onclick = () => window.setMode(key);
        modeBar.appendChild(btn);
    }
    const hint = document.createElement('div');
    hint.style.cssText = 'width:100%; text-align:center; font-size:12px; color:#64748b; margin-top:4px;';
    hint.textContent = (MODES_META[S.mode] || MODES_META.classic).hint + ` · Само-снятие: ${unhookPct()}% · Казнь: ${execNeed()} поваленных`;
    modeBar.appendChild(hint);
}

export function updateLobby() {
    el.playerList.innerHTML = '';
    const iAmHost = S.myId === S.hostId;
    updateModeBar(iAmHost);
    if (botBar) {
        botBar.innerHTML = '';
        if (iAmHost) {
            const b1 = document.createElement('button'); b1.textContent = '🤖 + Бот-студент'; b1.onclick = () => window.addBot('student');
            const b2 = document.createElement('button'); b2.textContent = '🤖 + Бот-маньяк'; b2.style.background = '#7f1d1d'; b2.onclick = () => window.addBot('maniac');
            botBar.append(b1, b2);
        }
    }
    for (const id in S.players) {
        const p = S.players[id];
        const row = document.createElement('div');
        row.className = 'player-row';
        const isMe = id === S.myId;
        row.style.background = p.eliminated ? 'rgba(148,163,184,0.14)' : p.role === 'maniac' ? 'rgba(255,71,87,0.16)' : p.role === 'furry' ? 'rgba(255,165,2,0.16)' : (p.role === 'spectator' || p.role === 'escaped') ? 'rgba(148,163,184,0.12)' : 'rgba(30,41,59,0.65)';
        let html = `<div><span class="name" style="color:${p.color}">${p.name}${isMe ? ' (ты)' : ''}${p.isHost ? ' 👑' : ''}</span> <span class="role">${roleLabel(p)}</span></div><div>`;
        if (p.role === 'maniac') {
            html += '<div class="class-select">';
            for (const [key, cls] of Object.entries(S.maniacClasses)) html += `<button class="class-btn${p.maniacClass === key ? ' selected' : ''}" onclick="setManiacClass('${id}','${key}')" title="${cls.desc}">${cls.name}</button>`;
            html += '</div>';
        } else if (p.role === 'student' && isMe) {
            html += '<div class="class-select">';
            for (const [key, cls] of Object.entries(S.studentClasses)) html += `<button class="class-btn${p.studentClass === key ? ' selected' : ''}" onclick="setStudentClass('${key}')" title="${cls.desc}">${cls.name}</button>`;
            html += '</div>';
        }
        if (iAmHost) {
            if (p.isBot) {
                html += `<button style="background:#b91c1c;" onclick="removeBot('${id}')">🗑 Убрать бота</button>`;
            } else {
                html += `<button class="blue" onclick="setRole('${id}','maniac')">🐺 Маньяк</button> <button onclick="setRole('${id}','student')">🎒 Студент</button> <button style="background:#64748b;" onclick="setRole('${id}','spectator')">👁️ Зритель</button>`;
                if (!isMe) {
                    html += ` <button style="background:#d97706;" onclick="transferHost('${id}')">👑 Хост</button>`;
                    html += ` <button style="background:#b91c1c;" onclick="kickPlayer('${id}')">🚫 Кик</button>`;
                }
            }
        }
        html += '</div>';
        row.innerHTML = html;
        el.playerList.appendChild(row);
    }
    el.startBtn.style.display = iAmHost ? 'inline-block' : 'none';
    el.hostHint.innerText = !S.hostId ? 'Нет хоста' : iAmHost ? 'Ты хост — выбери режим, карту, роли и жми Старт' : 'Ждём хоста...';
    updateMapSelect();
}

export function updateRole() {
    const p = me(); if (!p) return;
    let label = roleLabel(p);
    if (p.role === 'maniac' && S.maniacClasses[p.maniacClass]) label += ' (' + S.maniacClasses[p.maniacClass].name + ')';
    if (p.role === 'student' && S.studentClasses[p.studentClass]) label += ' (' + S.studentClasses[p.studentClass].name + ')';
    if ((p.role === 'maniac' || p.role === 'furry') && (p.execCharges || 0) > 0) label += ` · ☠️×${p.execCharges}`;
    const modeTag = S.mode === 'infection' ? '☣️' : '🎓';
    el.roleDisplay.innerText = `${modeTag} ${p.name} | ${label}`;
    el.roleDisplay.style.color = p.eliminated ? '#94a3b8' : p.role === 'maniac' ? '#ff4757' : p.role === 'furry' ? '#ffa502' : (p.role === 'spectator' || p.role === 'escaped') ? '#94a3b8' : '#2ed573';
}

export function renderChat() {
    const now = Date.now();
    S.chatHistory = S.chatHistory.filter(m => now - m.timestamp < CHAT_LIFETIME);
    el.chatMessages.innerHTML = S.chatHistory.map(m => {
        const opacity = 1 - (now - m.timestamp) / CHAT_LIFETIME;
        const mine = m.id === S.myId ? ' (ты)' : '';
        return `<div style="opacity:${opacity}; margin:3px 0; font-size:13px; color:${m.color}; background:rgba(0,0,0,0.65); padding:3px 8px; border-radius:4px; border-left:2px solid ${m.color};"><b>${m.name}${mine}</b>: ${escapeHtml(m.text)}</div>`;
    }).join('');
}
function escapeHtml(t) { const d = document.createElement('div'); d.textContent = t; return d.innerHTML; }

export function toggleAdminPanel() {
    const hidden = el.adminPanel.style.display === 'none' || !el.adminPanel.style.display;
    el.adminPanel.style.display = hidden ? 'block' : 'none';
    if (hidden) { if (S.isAdmin) renderAdminPlayers(); else el.adminPassInput.focus(); }
    else document.getElementById('gameCanvas').focus();
}

export function renderAdminPlayers() {
    const list = el.adminPlayerList; if (!list) return;
    list.innerHTML = '';
    for (const id in S.players) {
        const p = S.players[id];
        const row = document.createElement('div');
        row.style.cssText = 'background:#1e293b; padding:8px 10px; border-radius:6px; display:flex; flex-direction:column; gap:6px;';
        row.innerHTML = `
            <div style="display:flex; justify-content:space-between; font-size:13px;">
                <b style="color:${p.color}">${p.name} ${id === S.myId ? '(ты)' : ''} ${p.isHost ? '👑' : ''}</b>
                <span>${roleLabel(p)} | ${p.floor || 1} эт. | ${p.healthState || 'ok'}</span>
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:5px;">
                <button style="padding:4px 8px; font-size:11px;" onclick="adminCmd('tpToPlayer','${id}')">🌀 К нему</button>
                <button style="padding:4px 8px; font-size:11px;" onclick="adminCmd('tpPlayerToMe','${id}')">🧲 Ко мне</button>
                <button style="padding:4px 8px; font-size:11px;" onclick="adminCmd('healPlayer','${id}')">🩹 Вылечить</button>
                <button style="padding:4px 8px; font-size:11px;" onclick="adminCmd('downPlayer','${id}')">💀 Повалить</button>
                <button style="padding:4px 8px; font-size:11px;" onclick="adminCmd('convertPlayer','${id}')">${S.mode === 'infection' ? '☣️ Заразить' : '💀 Устранить'}</button>
                <button style="padding:4px 8px; font-size:11px; background:#7f1d1d;" onclick="adminCmd('giveExecution')">☠️ +Казнь</button>
                <button style="padding:4px 8px; font-size:11px; background:#64748b;" onclick="adminCmd('setRoleNow','${id}','spectator')">👁️ Зритель</button>
                <button style="padding:4px 8px; font-size:11px; background:#d97706;" onclick="adminCmd('transferHost','${id}')">👑 Хост</button>
                ${id !== S.myId ? `<button style="padding:4px 8px; font-size:11px; background:#b91c1c;" onclick="adminCmd('kick','${id}')">🚫 Кик</button>` : ''}
            </div>`;
        list.appendChild(row);
    }
}

export function buildScoreboardHTML(sb) {
    if (!sb || !sb.rows || !sb.rows.length) return '';
    const infection = sb.mode === 'infection';
    const head = `<tr style="color:#94a3b8; font-size:11px; text-transform:uppercase;">
        <th style="text-align:left; padding:4px 8px;">Игрок</th><th style="padding:4px 6px;">Роль</th>
        <th style="padding:4px 6px;">Гены</th><th style="padding:4px 6px;">Леч</th><th style="padding:4px 6px;">Снят</th>
        <th style="padding:4px 6px;">Сам-снят</th><th style="padding:4px 6px;">Побег</th><th style="padding:4px 6px;">Крюки</th>
        <th style="padding:4px 6px;">Повалено</th><th style="padding:4px 6px;">☠️ Казнил</th>
        <th style="padding:4px 6px;">${infection ? 'Заразил' : 'Устранил'}</th>
        <th style="padding:4px 6px;">QTE 🎯/💥</th><th style="padding:4px 6px;">Очки</th></tr>`;
    const body = sb.rows.map(r => {
        const s = r.stats || {};
        const mvp = r.name === sb.mvp;
        return `<tr style="${mvp ? 'background:rgba(241,196,15,0.15);' : ''} border-top:1px solid rgba(148,163,184,0.15);">
            <td style="text-align:left; padding:5px 8px; color:${r.color}; font-weight:bold;">${mvp ? '👑 ' : ''}${escapeHtml(r.name)}</td>
            <td style="padding:5px 6px; font-size:11px;">${roleLabel(r)}</td>
            <td style="padding:5px 6px;">${s.gens || 0}</td><td style="padding:5px 6px;">${s.heals || 0}</td>
            <td style="padding:5px 6px;">${s.unhooks || 0}</td><td style="padding:5px 6px;">${s.selfUnhooks || 0}</td>
            <td style="padding:5px 6px;">${s.escapes || 0}</td><td style="padding:5px 6px;">${s.hooks || 0}</td>
            <td style="padding:5px 6px;">${s.downs || 0}</td>
            <td style="padding:5px 6px; color:#ff6b81; font-weight:bold;">${s.executions || 0}</td>
            <td style="padding:5px 6px;">${s.kills || 0}</td>
            <td style="padding:5px 6px;">${s.skillGreat || 0}/${s.skillMiss || 0}</td>
            <td style="padding:5px 6px; color:#f1c40f; font-weight:bold;">${r.score}</td></tr>`;
    }).join('');
    return `<div style="margin-top:20px; max-width:980px; width:96%; overflow-x:auto;">
        <div style="color:#f1c40f; font-size:14px; letter-spacing:2px; margin-bottom:6px;">📊 ИТОГИ РАУНДА · ${infection ? '☣️ ЗАРАЖЕНИЕ' : '🎓 КЛАССИКА'} ${sb.mvp ? `· MVP: ${escapeHtml(sb.mvp)}` : ''}</div>
        <table style="width:100%; border-collapse:collapse; background:rgba(10,14,23,0.85); border:1px solid rgba(148,163,184,0.25); border-radius:8px; font-size:13px; text-align:center;">${head}${body}</table>
    </div>`;
}

export function spawnBlood(x, y, floor, count = 8) {
    for (let i = 0; i < count; i++) S.bloodDecals.push({ x: x + (Math.random() - 0.5) * 32, y: y + (Math.random() - 0.5) * 32, r: 2 + Math.random() * 5.5, floor, alpha: 0.75 + Math.random() * 0.25 });
    if (S.bloodDecals.length > 350) S.bloodDecals.splice(0, 40);
}
export function spawnSpark(x, y, floor) {
    S.particles.push({ x, y, floor, vx: (Math.random() - 0.5) * 5, vy: (Math.random() - 0.5) * 5, life: 16 + Math.random() * 10, color: Math.random() < 0.5 ? '#feca57' : '#ff9f43', size: 2 + Math.random() * 2 });
}