export const VERSION = '1.1.0';
export const MINI_W = 200, MINI_H = 150;
export const HIDE_RANGE = 90, CHECK_RANGE = 80, GATE_RANGE = 90;
export const CHAT_LIFETIME = 8000;
export const SELF_UNHOOK_CHANCE = 0.10;

export const CODE_TO_KEY = {
    'KeyW': 'w', 'KeyA': 'a', 'KeyS': 's', 'KeyD': 'd',
    'ArrowUp': 'arrowup', 'ArrowDown': 'arrowdown', 'ArrowLeft': 'arrowleft', 'ArrowRight': 'arrowright',
    'KeyE': 'e', 'KeyQ': 'q', 'KeyF': 'f', 'KeyC': 'c',
    'Space': 'space', 'Digit1': '1', 'Digit2': '2', 'Digit3': '3', 'Digit4': '4', 'Digit5': '5'
};

export const MAPS_META = {
    campus: '🏛️ Институт МИТУ-МАСИ',
    dorm: '🛏️ Общежитие (5 эт.)',
    test: '🧪 Тестовая карта'
};

export const MODES_META = {
    classic: { label: '🐾 Классика', hint: 'Жертва крюка становится фурри и охотится вместе с маньяком.' },
    infection: { label: '☣️ Заражение', hint: 'Убитый студент выбывает в наблюдатели. Маньяк может добить лежачего ударом.' }
};