(() => {
    'use strict';
    const pages = new Map([["/", "studio_home"], ["/prompt/", "studio_prompt"], ["/prompt-list/", "prompt_list"], ["/viewer/", "studio_viewer"], ["/lora/", "studio_lora"], ["/lora-training/", "studio_lora_training"], ["/object-editor/", "object_editor"], ["/background/", "background"], ["/image-editor/", "image_editor"], ["/animation/", "animation_editor"], ["/slideshow/", "slideshow_editor"], ["/manga/", "manga_editor"]]);
    const path = location.pathname.endsWith('/') ? location.pathname : location.pathname + '/';
    if (pages.has(path)) window.name = pages.get(path);
    const opened = new Map();
    function matches(tab, url) {
        try {
            return !!tab && !tab.closed && tab.location.origin === location.origin && tab.location.pathname === url;
        } catch (_) {
            return false;
        }
    }
    function open(url) {
        const target = url;
        url = new URL(url, location.origin).pathname;
        if (!pages.has(url) || url === path) return;
        let tab = opened.get(url);
        if (matches(tab, url)) {
            tab.focus();
            return;
        }
        tab = window.open('', pages.get(url));
        if (!tab) return;
        if (matches(tab, url)) {
            opened.set(url, tab);
            tab.focus();
            return;
        }
        try {
            if (tab.location.href === 'about:blank') {
                tab.location.replace(target);
                opened.set(url, tab);
                tab.focus();
                return;
            }
            // Release the name only; do not navigate the unrelated document.
            tab.name = '';
            tab = window.open(target, pages.get(url));
        } catch (_) {
            tab = window.open(target, '_blank');
        }
        if (tab) {
            opened.set(url, tab);
            tab.focus();
        }
    }
    window.StudioTabs = { open };
    const button = document.getElementById('hamburgerButton'), menu = document.getElementById('hamburgerMenu');
    document.body.append(menu);
    function close() {
        menu.hidden = true;
        button.setAttribute('aria-expanded', 'false');
    }
    function position() {
        const r = button.getBoundingClientRect();
        menu.style.left = Math.max(4, Math.min(r.left, innerWidth - menu.offsetWidth - 4)) + 'px';
        menu.style.top = (r.bottom + 6) + 'px';
        menu.style.maxHeight = Math.max(80, innerHeight - r.bottom - 12) + 'px';
    }
    button.addEventListener('click', () => {
        if (!menu.hidden) {
            close();
            return;
        }
        menu.hidden = false;
        button.setAttribute('aria-expanded', 'true');
        position();
    });
    for (const el of document.querySelectorAll('[data-studio-page]')) {
        const url = el.dataset.studioPage || el.getAttribute('href');
        if (url === path) {
            el.setAttribute('aria-current', 'page');
        }
        el.addEventListener('click', e => {
            if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            close();
            open(url);
        });
    }
    menu.addEventListener('click', close);
    document.addEventListener('click', e => {
        if (!menu.contains(e.target) && !button.contains(e.target)) close();
    });
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') close();
    });
    window.addEventListener('resize', () => {
        if (!menu.hidden) position();
    });
})();
{
    const script = document.createElement("script");
    script.src = "/static/common/system-status.js";
    document.body.append(script);
}
