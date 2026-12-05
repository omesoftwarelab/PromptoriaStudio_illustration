export function setupTranslationDirection(input, output, button) {
    const label = document.querySelector('label[for="inputText"]');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'translation-direction';
    toggle.setAttribute('aria-label', '翻訳方向（英訳・和訳）');
    toggle.innerHTML = '<span>英訳</span><span>和訳</span>';
    label.before(toggle);
    let direction = 'ja_to_en';
    function set(value) {
        direction = value === 'en_to_ja' ? value : 'ja_to_en';
        const reverse = direction === 'en_to_ja';
        toggle.setAttribute('aria-pressed', String(reverse));
        label.textContent = reverse ? '英語' : '日本語';
        input.placeholder = reverse ? '英語の文章を入力してください。' : '日本語の文章を入力してください。';
        output.placeholder = reverse ? 'ここに和訳結果が表示されます。' : 'ここに英訳結果が表示されます。';
        button.textContent = reverse ? '和訳' : '英訳';
    }
    toggle.onclick = () => { if (!toggle.disabled) set(direction === 'ja_to_en' ? 'en_to_ja' : 'ja_to_en'); };
    set(direction);
    return {get: () => direction, set, toggle};
}
