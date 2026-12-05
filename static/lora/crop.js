export class CropTool {
    constructor(canvas, update) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.update = update;

        this.scale = 1;
        this.x = 0;
        this.y = 0;

        this.rect = null;
        this.ratio = 1;
        this.enabled = false;

        // 固定トリミングサイズ
        this.fixedSize = null;

        new ResizeObserver(() => this.draw()).observe(canvas);

        canvas.addEventListener('wheel', e => {
            if (!this.im) return;

            e.preventDefault();

            const p = this.point(e);

            const s = Math.max(
                this.fitScale / 10,
                Math.min(
                    this.fitScale * 40,
                    this.scale * Math.exp(-e.deltaY * .0015)
                )
            );

            this.x = p.x - (p.x - this.x) * s / this.scale;
            this.y = p.y - (p.y - this.y) * s / this.scale;

            this.scale = s;

            this.draw();
        }, { passive: false });

        canvas.addEventListener('pointerdown', e => this.down(e));
        canvas.addEventListener('pointermove', e => this.move(e));

        for (const type of [
            'pointerup',
            'pointercancel',
            'lostpointercapture'
        ]) {
            canvas.addEventListener(type, () => {
                this.drag = null;
                canvas.classList.remove('panning');
            });
        }

        canvas.addEventListener('auxclick', e => e.preventDefault());
        canvas.addEventListener('contextmenu', e => e.preventDefault());
    }

    point(e) {
        const b = this.canvas.getBoundingClientRect();

        return {
            x: e.clientX - b.left,
            y: e.clientY - b.top
        };
    }

    imagePoint(p) {
        return {
            x: Math.max(
                0,
                Math.min(
                    this.im.width,
                    (p.x - this.x) / this.scale
                )
            ),

            y: Math.max(
                0,
                Math.min(
                    this.im.height,
                    (p.y - this.y) / this.scale
                )
            )
        };
    }

    // 元画像の設定
    setImage(im) {
        this.im = im;
        this.rect = null;
        this.drag = null;

        // 元画像より大きい固定サイズは解除
        if (
            this.fixedSize &&
            !this.canUseSize(
                this.fixedSize.w,
                this.fixedSize.h
            )
        ) {
            this.fixedSize = null;
        }

        this.reset();
    }

    // 全体表示
    reset() {
        if (this.im) {
            this.fitScale = Math.min(
                this.canvas.clientWidth / this.im.width,
                this.canvas.clientHeight / this.im.height
            ) || 1;

            this.scale = this.fitScale;

            this.x = (
                this.canvas.clientWidth -
                this.im.width * this.scale
            ) / 2;

            this.y = (
                this.canvas.clientHeight -
                this.im.height * this.scale
            ) / 2;
        }

        this.draw();
    }

    // 選択解除
    clear() {
        this.rect = null;
        this.drag = null;

        this.draw();
    }

    // 固定サイズが元画像内に収まるか確認
    canUseSize(w, h) {
        return Boolean(
            this.im &&
            Number.isInteger(w) &&
            Number.isInteger(h) &&
            w > 0 &&
            h > 0 &&
            w <= this.im.width &&
            h <= this.im.height
        );
    }

    // 固定サイズの設定
    setFixedSize(w, h) {
        this.drag = null;

        // 自由サイズ
        if (!w || !h) {
            this.fixedSize = null;
            this.draw();

            return true;
        }

        if (!this.canUseSize(w, h)) {
            return false;
        }

        // 現在の枠の中心を維持する
        const center = this.rect
            ? {
                x: this.rect.x + this.rect.w / 2,
                y: this.rect.y + this.rect.h / 2
            }
            : {
                x: this.im.width / 2,
                y: this.im.height / 2
            };

        this.fixedSize = { w, h };
        this.ratio = 0;

        this.placeFixedRect(center);

        this.draw();

        return true;
    }

    // 固定サイズの枠を指定位置に配置
    placeFixedRect(center) {
        if (!this.im || !this.fixedSize) return;

        const { w, h } = this.fixedSize;

        this.rect = {
            x: Math.max(
                0,
                Math.min(
                    this.im.width - w,
                    Math.round(center.x - w / 2)
                )
            ),

            y: Math.max(
                0,
                Math.min(
                    this.im.height - h,
                    Math.round(center.y - h / 2)
                )
            ),

            w,
            h
        };
    }

    // ポインター押下
    down(e) {
        const pan = e.button === 1 || e.button === 2;

        if (
            !this.im ||
            !(pan || e.button === 0 && this.enabled)
        ) {
            return;
        }

        e.preventDefault();

        this.canvas.setPointerCapture(e.pointerId);

        const p = this.point(e);
        const q = this.imagePoint(p);
        const r = this.rect;

        this.drag = {
            p,
            q,
            x: this.x,
            y: this.y,
            mode: pan ? 'pan' : 'new'
        };

        // 右・中ボタンによる画像移動
        if (pan) {
            this.canvas.classList.add('panning');
            return;
        }

        // 固定サイズモード
        if (this.fixedSize) {
            const inside = r &&
                q.x >= r.x &&
                q.x <= r.x + r.w &&
                q.y >= r.y &&
                q.y <= r.y + r.h;

            // 枠外をクリックした場合は枠を移動
            if (!inside) {
                this.placeFixedRect(q);
            }

            this.drag.mode = 'move';
            this.drag.r = { ...this.rect };

            this.draw();

            return;
        }

        // 従来の自由サイズモード
        if (r) {
            const t = 8 / this.scale;

            const l = Math.abs(q.x - r.x) < t;

            const rr = Math.abs(
                q.x - r.x - r.w
            ) < t;

            const top = Math.abs(q.y - r.y) < t;

            const b = Math.abs(
                q.y - r.y - r.h
            ) < t;

            const insideX =
                q.x >= r.x - t &&
                q.x <= r.x + r.w + t;

            const insideY =
                q.y >= r.y - t &&
                q.y <= r.y + r.h + t;

            // 枠のサイズ変更
            if (
                insideX &&
                insideY &&
                (l || rr || top || b)
            ) {
                this.drag.mode = 'resize';
                this.drag.r = { ...r };
                this.drag.h = l ? -1 : rr ? 1 : 0;
                this.drag.v = top ? -1 : b ? 1 : 0;

                return;
            }

            // 枠の移動
            if (insideX && insideY) {
                this.drag.mode = 'move';
                this.drag.r = { ...r };

                return;
            }
        }

        this.rect = null;

        this.draw();
    }

    // 自由サイズの選択範囲を計算
    selection(a, b, ratio) {
        let dx = b.x - a.x;
        let dy = b.y - a.y;

        if (ratio) {
            const sx = dx < 0 ? -1 : 1;
            const sy = dy < 0 ? -1 : 1;

            let w = Math.max(
                Math.abs(dx),
                Math.abs(dy) * ratio
            );

            w = Math.min(
                w,
                sx > 0
                    ? this.im.width - a.x
                    : a.x,

                (sy > 0
                    ? this.im.height - a.y
                    : a.y) * ratio
            );

            dx = sx * w;
            dy = sy * w / ratio;
        }

        return {
            x: Math.min(a.x, a.x + dx),
            y: Math.min(a.y, a.y + dy),
            w: Math.abs(dx),
            h: Math.abs(dy)
        };
    }

    // ポインター移動
    move(e) {
        const d = this.drag;

        if (!d || !this.im) return;

        const p = this.point(e);

        // 画像の移動
        if (d.mode === 'pan') {
            this.x = d.x + p.x - d.p.x;
            this.y = d.y + p.y - d.p.y;
        } else {
            const q = this.imagePoint(p);

            // 新規選択
            if (d.mode === 'new') {
                if (this.fixedSize) {
                    this.placeFixedRect(q);
                } else {
                    this.rect = this.selection(
                        d.q,
                        q,
                        this.ratio
                    );
                }
            }

            // 選択枠の移動
            else if (d.mode === 'move') {
                const r = d.r;

                let x = Math.max(
                    0,
                    Math.min(
                        this.im.width - r.w,
                        r.x + q.x - d.q.x
                    )
                );

                let y = Math.max(
                    0,
                    Math.min(
                        this.im.height - r.h,
                        r.y + q.y - d.q.y
                    )
                );

                // 固定サイズでは整数ピクセル単位で移動
                if (this.fixedSize) {
                    x = Math.round(x);
                    y = Math.round(y);
                }

                this.rect = {
                    ...r,
                    x,
                    y
                };
            }

            // 選択枠のサイズ変更
            else if (
                d.mode === 'resize' &&
                !this.fixedSize
            ) {
                const r = d.r;

                const a = {
                    x: d.h < 0
                        ? r.x + r.w
                        : r.x,

                    y: d.v < 0
                        ? r.y + r.h
                        : r.y
                };

                const b = {
                    x: d.h
                        ? q.x
                        : r.x + r.w,

                    y: d.v
                        ? q.y
                        : r.y + r.h
                };

                this.rect = this.selection(
                    a,
                    b,
                    this.ratio
                );
            }
        }

        this.draw();
    }

    // トリミング範囲を取得
    getRect() {
        if (!this.rect || !this.im) return null;

        const r = this.rect;

        const ratios = [
            [1, 1],
            [1, 2],
            [2, 1],
            [3, 4],
            [4, 3]
        ];

        const pair = ratios.find(
            ([a, b]) =>
                Math.abs(a / b - this.ratio) < 0.000001
        );

        if (!pair) return null;

        const [a, b] = pair;

        // 整数ピクセルでも比率を厳守する
        const units = Math.floor(
            Math.min(r.w / a, r.h / b) + 0.000001
        );

        if (units < 1) return null;

        const w = units * a;
        const h = units * b;

        const x = Math.max(
            0,
            Math.min(
                this.im.width - w,
                Math.round(r.x + (r.w - w) / 2)
            )
        );

        const y = Math.max(
            0,
            Math.min(
                this.im.height - h,
                Math.round(r.y + (r.h - h) / 2)
            )
        );

        return { x, y, w, h };
    }

    // キャンバス描画
    draw() {
        const c = this.canvas;
        const dpr = devicePixelRatio || 1;

        const w = c.clientWidth;
        const h = c.clientHeight;

        if (!w || !h) return;

        const pw = Math.round(w * dpr);
        const ph = Math.round(h * dpr);

        if (c.width !== pw || c.height !== ph) {
            c.width = pw;
            c.height = ph;
        }

        const ctx = this.ctx;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        if (this.im) {
            ctx.drawImage(
                this.im,
                this.x,
                this.y,
                this.im.width * this.scale,
                this.im.height * this.scale
            );

            if (this.rect) {
                const r = this.rect;

                const x = this.x + r.x * this.scale;
                const y = this.y + r.y * this.scale;

                const rw = r.w * this.scale;
                const rh = r.h * this.scale;

                ctx.strokeStyle = '#55aaff';
                ctx.lineWidth = 2;

                ctx.strokeRect(x, y, rw, rh);

                // 自由サイズの場合のみ
                // サイズ変更用ハンドルを表示
                if (!this.fixedSize) {
                    ctx.fillStyle = '#55aaff';

                    for (const xx of [
                        x,
                        x + rw / 2,
                        x + rw
                    ]) {
                        for (const yy of [
                            y,
                            y + rh / 2,
                            y + rh
                        ]) {
                            if (
                                xx !== x + rw / 2 ||
                                yy !== y + rh / 2
                            ) {
                                ctx.fillRect(
                                    xx - 3,
                                    yy - 3,
                                    6,
                                    6
                                );
                            }
                        }
                    }
                }
            }
        }

        this.update(
            this.getRect(),
            this.im ? this.scale : 0
        );
    }
}