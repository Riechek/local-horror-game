import { S, me, isWatcher } from './state.js';
import { canvas, el } from './dom.js';
import { CODE_TO_KEY } from './config.js';
import * as ui from './ui.js';

let aimPending = false;
let aimLastSent = 0;
let aimValue = 0;

function flushAim(now) {
    if (!aimPending) return;
    if (now - aimLastSent < 33) return;
    aimPending = false;
    aimLastSent = now;
    if (S.socket && S.socket.connected) S.socket.emit('mouseMove', aimValue);
}

export function init() {
    window.addEventListener('keydown', e => {
        if (e.code === 'Backquote' || e.code === 'F9') { e.preventDefault(); ui.toggleAdminPanel(); return; }
        if (document.activeElement === el.adminPassInput) { if (e.code === 'Enter') window.submitAdminPass(); return; }
        if (document.activeElement === el.chatInput) {
            if (e.code === 'Enter') {
                const text = el.chatInput.value.trim();
                if (text) S.socket.emit('chatMessage', { text });
                el.chatInput.value = ''; el.chatInput.style.display = 'none'; canvas.focus();
            } else if (e.code === 'Escape') { el.chatInput.value = ''; el.chatInput.style.display = 'none'; canvas.focus(); }
            return;
        }
        if (e.code === 'Enter' && document.activeElement !== el.nameInput && S.gameState === 'playing') {
            e.preventDefault(); el.chatInput.style.display = 'block'; el.chatInput.focus(); return;
        }
        if (e.code === 'Space') {
            const m = me();
            if (S.skillPending && m && m.role === 'student') {
                e.preventDefault();
                S.socket.emit('skillCheckResult', { id: S.skillPending.id });
                S.skillPending = null;
                return;
            }
        }
        handleKey(e, true);
    });

    window.addEventListener('keyup', e => handleKey(e, false));

    window.addEventListener('blur', releaseAll);
    canvas.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

    window.addEventListener('mousemove', e => {
        S.mousePos.x = e.clientX; S.mousePos.y = e.clientY;
        const m = me();
        if (!m || S.gameState !== 'playing' || isWatcher()) return;
        if (document.activeElement === el.chatInput || document.activeElement === el.adminPassInput) return;
        const angle = Math.atan2(S.mousePos.y + S.camera.y - m.y, S.mousePos.x + S.camera.x - m.x);
        m.angle = angle;
        aimValue = angle;
        aimPending = true;
    }, { passive: true });

    canvas.addEventListener('mousedown', e => {
        canvas.focus();
        if (e.button === 0 && S.gameState === 'playing') {
            if (isWatcher()) { S.socket.emit('keyDown', 'space'); S.socket.emit('keyUp', 'space'); }
            else S.socket.emit('attack');
        }
    });

    canvas.addEventListener('contextmenu', e => {
        e.preventDefault();
        if (isWatcher()) { S.socket.emit('keyDown', 'c'); S.socket.emit('keyUp', 'c'); }
    });

    function pump(now) {
        flushAim(now);
        requestAnimationFrame(pump);
    }
    requestAnimationFrame(pump);
}

function releaseAll() {
    if (!S.socket) return;
    S.pressed.forEach(k => S.socket.emit('keyUp', k));
    S.pressed.clear();
}

function handleKey(e, isDown) {
    if (document.activeElement === el.nameInput) return;
    if (document.activeElement === el.adminPassInput) return;
    const k = CODE_TO_KEY[e.code];
    if (!k) return;
    e.preventDefault();
    if (!S.socket || !S.socket.connected) return;
    if (isDown) {
        if (S.pressed.has(k)) return;
        S.pressed.add(k);
        S.socket.emit('keyDown', k);
    } else {
        if (!S.pressed.has(k)) return;
        S.pressed.delete(k);
        S.socket.emit('keyUp', k);
    }
}