'use strict';
window.ForgeImageSize = (() => {
    function plan(w,h) {
        const width=Math.ceil(w/64)*64, height=Math.ceil(h/64)*64;
        if (!Number.isInteger(w)||!Number.isInteger(h)||w<64||h<64||w>4096||h>4096||width*height>16000000) throw Error('画像サイズは64～4096、余白追加後も最大1600万画素です。');
        return {width,height,needed:width!==w||height!==h};
    }
    function approve(w,h) {
        const p=plan(w,h);
        return !p.needed || window.confirm(`現在の画像サイズはForge Neoの対応サイズではありません。\n現在のサイズ：${w} × ${h} px\n送信時のサイズ：${p.width} × ${p.height} px\n\n余白を追加してForge Neoに送信しますか？\n生成後は余白を取り除き、元の画像サイズに戻します。元画像は変更されません。`);
    }
    return {plan,approve};
})();
