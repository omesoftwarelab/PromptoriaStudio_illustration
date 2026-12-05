const timers = new WeakMap();
const svg = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="13" height="13" rx="2"></rect><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"></path></svg>';
export function decorateCopy(button) {
    button.classList.add('copy-icon-button');
    button.innerHTML = svg;
    button.title = 'コピー';
    button.setAttribute('aria-label', 'コピー');
    return button;
}
export async function copyText(text, button) {
    await navigator.clipboard.writeText(text);
    if (!button) return;
    clearTimeout(timers.get(button));
    button.classList.add('copied');
    button.title = 'コピーしました';
    timers.set(button, setTimeout(() => {button.classList.remove('copied'); button.title = 'コピー';}, 1200));
}
