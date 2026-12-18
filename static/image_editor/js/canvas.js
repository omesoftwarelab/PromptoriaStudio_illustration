window.EditorCanvas = (() => {
  const canvas = document.getElementById("editorCanvas") || document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  let background = null;

  function setBackground(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        background = img;
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        resolve();
      };
      img.onerror = reject;
      img.src = dataUrl;
    });
  }

  function backgroundData() {
    return background ? canvasToData(background) : null;
  }

  function canvasToData(img) {
    const c = document.createElement("canvas");
    c.width = img.naturalWidth || img.width;
    c.height = img.naturalHeight || img.height;
    c.getContext("2d").drawImage(img, 0, 0);
    return c.toDataURL("image/png");
  }

  // 方向コードから (dx, dy) 単位ベクトルを返す
  function getDirectionVector(dir) {
    const invSqrt2 = 0.70710678;
    switch (dir) {
      case "tl": return { x: -invSqrt2, y: -invSqrt2 };
      case "t":  return { x: 0, y: -1 };
      case "tr": return { x: invSqrt2, y: -invSqrt2 };
      case "l":  return { x: -1, y: 0 };
      case "c":  return { x: 0, y: 0 };
      case "r":  return { x: 1, y: 0 };
      case "bl": return { x: -invSqrt2, y: invSqrt2 };
      case "b":  return { x: 0, y: 1 };
      case "br":
      default:   return { x: invSqrt2, y: invSqrt2 };
    }
  }

  // テクスチャパターン生成
  function createTextPattern(patternType, color) {
    const pcan = document.createElement("canvas");
    const pctx = pcan.getContext("2d");
    if (patternType === "dots") {
      pcan.width = 10;
      pcan.height = 10;
      pctx.fillStyle = color || "#ffffff";
      pctx.beginPath();
      pctx.arc(5, 5, 2.5, 0, Math.PI * 2);
      pctx.fill();
    } else if (patternType === "grid") {
      pcan.width = 12;
      pcan.height = 12;
      pctx.strokeStyle = color || "#ffffff";
      pctx.lineWidth = 1;
      pctx.strokeRect(0, 0, 12, 12);
    } else {
      // stripes
      pcan.width = 12;
      pcan.height = 12;
      pctx.strokeStyle = color || "#ffffff";
      pctx.lineWidth = 2.5;
      pctx.beginPath();
      pctx.moveTo(0, 12);
      pctx.lineTo(12, 0);
      pctx.moveTo(-6, 6);
      pctx.lineTo(6, -6);
      pctx.moveTo(6, 18);
      pctx.lineTo(18, 6);
      pctx.stroke();
    }
    return pcan;
  }

  // 角度（0°〜360°）または放射状に対応したグラデーション生成
  function createGradient(octx, angle, isRadial, ox, oy, textW, textH, color1, color2, color3Enabled, color3) {
    let grad;
    const cx = ox + textW / 2;
    const cy = oy + textH / 2;

    if (isRadial) {
      const r = Math.max(textW, textH) * 0.7;
      grad = octx.createRadialGradient(cx, cy, 0, cx, cy, r);
    } else {
      // 0度: 左→右, 90度: 上→下, 180度: 右→左, 270度: 下→上
      const deg = angle !== undefined ? Number(angle) : 90;
      const rad = (deg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);

      const r = (
        Math.abs(cos) * textW +
        Math.abs(sin) * textH
      ) / 2;

      const dx = cos * r;
      const dy = sin * r;
      grad = octx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    }

    if (color3Enabled) {
      grad.addColorStop(0, color1);
      grad.addColorStop(0.5, color3 || "#ff8800");
      grad.addColorStop(1, color2);
    } else {
      grad.addColorStop(0, color1);
      grad.addColorStop(1, color2);
    }
    return grad;
  }

  // テキストレイヤーをオフスクリーンキャンバスに装飾付きで描画
  function renderTextOffscreen(layer) {
    const probe = document.createElement("canvas");
    const pctx = probe.getContext("2d");
    const style = layer.fontStyle || "normal";
    const weight = layer.fontWeight || "normal";
    const family = layer.fontFamily || '"Yu Gothic", "Meiryo", sans-serif';
    const fontStr = `${style} ${weight} ${layer.fontSize}px ${family}`;
    pctx.font = fontStr;

    const letterSpacing = layer.letterSpacing !== undefined ? Number(layer.letterSpacing) : 0;
    if ("letterSpacing" in pctx && letterSpacing !== 0) {
      pctx.letterSpacing = `${letterSpacing}px`;
    }

    const isVertical = layer.writingMode === "vertical";
    const rawText = layer.text !== undefined ? String(layer.text) : "";
    const lines = rawText.split(/\r?\n/);
    if (lines.length === 0) lines.push("");

    let textW = 4;
    let textH = 4;
    let lineHeight = Math.max(8, Math.ceil(layer.fontSize * 1.25));
    let colWidth = Math.max(8, Math.ceil(layer.fontSize * 1.3));
    let charHeight = Math.max(8, Math.ceil(layer.fontSize * 1.15 + letterSpacing));

    if (isVertical) {
      // 縦書き時の幅と高さ計算
      textW = Math.max(4, lines.length * colWidth);
      let maxChars = 1;
      for (const line of lines) {
        if (line.length > maxChars) maxChars = line.length;
      }
      textH = Math.max(4, maxChars * charHeight);
    } else {
      // 横書き時の幅と高さ計算
      let maxLineW = 4;
      for (const line of lines) {
        const metrics = pctx.measureText(line || " ");
        if (metrics.width > maxLineW) maxLineW = metrics.width;
      }
      textW = Math.max(4, Math.ceil(maxLineW));
      textH = Math.max(4, lines.length * lineHeight);
    }

    // 装飾によるオフセット・マージン幅の計算
    const stroke1 = Math.max(0, layer.strokeWidth || 0);
    const hasStroke2 = !!(layer.stroke2 && layer.stroke2.enabled && layer.stroke2.width > 0);
    const stroke2 = hasStroke2 ? Math.max(0, layer.stroke2.width) : 0;
    const hasStroke3 = !!(layer.stroke3 && layer.stroke3.enabled && layer.stroke3.width > 0);
    const stroke3 = hasStroke3 ? Math.max(0, layer.stroke3.width) : 0;
    const maxStroke = Math.max(stroke1, stroke2, stroke3);

    const has3D = !!(layer.threeD && layer.threeD.enabled && layer.threeD.depth > 0);
    const depth3D = has3D ? layer.threeD.depth : 0;

    const hasShadow = !!(layer.shadow && layer.shadow.enabled);
    const shadowDist = hasShadow ? (layer.shadow.distance || 0) + (layer.shadow.blur || 0) : 0;

    const hasGlow = !!(layer.glow && layer.glow.enabled && layer.glow.radius > 0);
    const glowRadius = hasGlow ? layer.glow.radius : 0;

    const pad = maxStroke + depth3D + shadowDist + glowRadius + 24;

    const w = textW + pad * 2;
    const h = textH + pad * 2;

    const off = document.createElement("canvas");
    off.width = Math.max(1, w);
    off.height = Math.max(1, h);
    const octx = off.getContext("2d");

    octx.font = fontStr;
    octx.textBaseline = "top";
    octx.lineJoin = "round";
    if ("letterSpacing" in octx && letterSpacing !== 0) {
      octx.letterSpacing = `${letterSpacing}px`;
    }

    const ox = pad;
    const oy = pad;

    // 縦書き記号の変換マッピング
    const vertCharMap = {
      "ー": "丨", "―": "丨", "—": "丨", "-": "丨",
      "（": "︵", "）": "︶", "(": "︵", ")": "︶",
      "「": "﹁", "」": "﹂", "『": "acc", "』": "﹂",
      "【": "︻", "】": "︼", "［": "﹇", "］": "﹈",
      "…": "⋮", "‥": "︰"
    };

    
    // 文字ごとのゆらぎ設定
    const wobbleAmount = Math.max(
      0,
      Math.min(10, Number(layer.textWobbleAmount ?? 5))
    );
    const wobbleActive = !!layer.textWobbleEnabled && wobbleAmount > 0;
    const wobbleScale = wobbleAmount / 5;

    // レイヤーと文字列から固定シードを生成
    let wobbleSeed = 2166136261;
    const wobbleSeedText = String(layer.id || "") + rawText;

    for (let i = 0; i < wobbleSeedText.length; i++) {
      wobbleSeed ^= wobbleSeedText.charCodeAt(i);
      wobbleSeed = Math.imul(wobbleSeed, 16777619);
    }

    // 文字位置ごとに再現性のある乱数を生成
    function getWobble(lineIndex, charIndex) {
      let seed = (
        wobbleSeed +
        Math.imul(lineIndex + 1, 73856093) +
        Math.imul(charIndex + 1, 19349663)
      ) | 0;

      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;

      const random1 = (seed >>> 0) / 4294967295;

      seed = Math.imul(seed ^ 0x9e3779b9, 1664525) + 1013904223;
      const random2 = (seed >>> 0) / 4294967295;

      seed = Math.imul(seed ^ 0x85ebca6b, 1664525) + 1013904223;
      const random3 = (seed >>> 0) / 4294967295;

      return {
        x: (random1 * 2 - 1) * 2 * wobbleScale,
        y: (random2 * 2 - 1) * 2 * wobbleScale,
        angle: (random3 * 2 - 1) * 3 * wobbleScale
      };
    }

    // 横書き・縦書き両対応の描画ディスパッチャー
    function drawLines(drawMethod, ...args) {
      const target = drawMethod === "mask" ? args[0] : octx;
      const isOffset = drawMethod === "offset";
      const [sxOffset = 0, syOffset = 0] = args;
      const actualMethod = isOffset ? args[2] : drawMethod;

      function drawCharacter(ch, x, y, lineIndex, charIndex, advance) {
        const wobble = wobbleActive
          ? getWobble(lineIndex, charIndex)
          : { x: 0, y: 0, angle: 0 };

        const drawX = x + (isOffset ? sxOffset : 0) + wobble.x;
        const drawY = y + (isOffset ? syOffset : 0) + wobble.y;

        if (wobble.angle === 0) {
          if (actualMethod === "stroke") {
            target.strokeText(ch, drawX, drawY);
          } else {
            target.fillText(ch, drawX, drawY);
          }
          return;
        }

        // 文字の中心を基準に回転
        const centerX = drawX + advance / 2;
        const centerY = drawY + layer.fontSize / 2;

        target.save();
        target.translate(centerX, centerY);
        target.rotate(wobble.angle * Math.PI / 180);

        if (actualMethod === "stroke") {
          target.strokeText(ch, -advance / 2, -layer.fontSize / 2);
        } else {
          target.fillText(ch, -advance / 2, -layer.fontSize / 2);
        }

        target.restore();
      }

      if (isVertical) {
        // 縦書き：各行（カラム）は右から左へ
        for (let j = 0; j < lines.length; j++) {
          const colX = ox + (lines.length - 1 - j) * colWidth + colWidth * 0.1;
          const chars = Array.from(lines[j]);

          for (let i = 0; i < chars.length; i++) {
            let ch = chars[i];

            if (vertCharMap[ch]) ch = vertCharMap[ch];

            const chY = oy + i * charHeight;
            const advance = Math.max(1, pctx.measureText(ch).width);

            drawCharacter(ch, colX, chY, j, i, advance);
          }
        }
      } else {
        // 横書き：各行は上から下へ
        for (let j = 0; j < lines.length; j++) {
          const line = lines[j];
          const ly = oy + j * lineHeight;

          if (!wobbleActive) {
            // ゆらぎOFF：従来どおり行単位で描画
            if (actualMethod === "stroke") {
              target.strokeText(
                line,
                ox + (isOffset ? sxOffset : 0),
                ly + (isOffset ? syOffset : 0)
              );
            } else {
              target.fillText(
                line,
                ox + (isOffset ? sxOffset : 0),
                ly + (isOffset ? syOffset : 0)
              );
            }
            continue;
          }

          // ゆらぎON：一文字ずつ描画
          const chars = Array.from(line);
          let charX = ox;

          for (let i = 0; i < chars.length; i++) {
            const ch = chars[i];
            // measureText() に含まれる文字間隔を除き、下で一度だけ加算する。
            const measuredSpacing = "letterSpacing" in pctx
              ? (parseFloat(pctx.letterSpacing) || 0) : 0;
            const advance = pctx.measureText(ch).width - measuredSpacing;

            drawCharacter(ch, charX, ly, j, i, advance);

            charX += advance + letterSpacing;
          }
        }
      }
    }


    // 1. シャドウ (影) の描画
    if (hasShadow) {
      const sDir = getDirectionVector(layer.shadow.direction || "br");
      const dist = layer.shadow.distance !== undefined ? layer.shadow.distance : 8;
      const blur = layer.shadow.blur !== undefined ? layer.shadow.blur : 6;
      const sxOffset = sDir.x * dist;
      const syOffset = sDir.y * dist;

      octx.save();
      octx.shadowColor = layer.shadow.color || "#000000";
      octx.shadowBlur = blur;
      octx.shadowOffsetX = 0;
      octx.shadowOffsetY = 0;

      if (hasStroke3) {
        octx.lineWidth = stroke3 * 2;
        octx.strokeStyle = layer.shadow.color || "#000000";
        drawLines("offset", sxOffset, syOffset, "stroke");
      } else if (hasStroke2) {
        octx.lineWidth = stroke2 * 2;
        octx.strokeStyle = layer.shadow.color || "#000000";
        drawLines("offset", sxOffset, syOffset, "stroke");
      } else if (stroke1 > 0) {
        octx.lineWidth = stroke1 * 2;
        octx.strokeStyle = layer.shadow.color || "#000000";
        drawLines("offset", sxOffset, syOffset, "stroke");
      }
      octx.fillStyle = layer.shadow.color || "#000000";
      drawLines("offset", sxOffset, syOffset, "fill");
      octx.restore();
    }

    // 2. ネオン・光彩 (Glow) の描画
    if (hasGlow) {
      octx.save();
      octx.shadowColor = layer.glow.color || "#00e5ff";
      octx.shadowBlur = layer.glow.radius || 15;
      octx.shadowOffsetX = 0;
      octx.shadowOffsetY = 0;

      octx.fillStyle = layer.glow.color || "#00e5ff";
      drawLines("fill");
      if (stroke1 > 0) {
        octx.lineWidth = stroke1 * 2;
        octx.strokeStyle = layer.glow.color || "#00e5ff";
        drawLines("stroke");
      }
      octx.restore();
    }

    // 3. 3D立体押出の描画
    if (has3D) {
      const tDir = getDirectionVector(layer.threeD.direction || "br");
      const depth = layer.threeD.depth || 6;
      octx.save();
      octx.fillStyle = layer.threeD.color || "#441c00";

      for (let step = depth; step >= 1; step--) {
        const stepXOffset = tDir.x * step;
        const stepYOffset = tDir.y * step;

        if (hasStroke3) {
          octx.lineWidth = stroke3 * 2;
          octx.strokeStyle = layer.threeD.color || "#441c00";
          drawLines("offset", stepXOffset, stepYOffset, "stroke");
        } else if (hasStroke2) {
          octx.lineWidth = stroke2 * 2;
          octx.strokeStyle = layer.threeD.color || "#441c00";
          drawLines("offset", stepXOffset, stepYOffset, "stroke");
        } else if (stroke1 > 0) {
          octx.lineWidth = stroke1 * 2;
          octx.strokeStyle = layer.threeD.color || "#441c00";
          drawLines("offset", stepXOffset, stepYOffset, "stroke");
        }
        drawLines("offset", stepXOffset, stepYOffset, "fill");
      }
      octx.restore();
    }

    // 4. 第3外側縁取り (3重袋文字・極太枠) の描画
    if (hasStroke3) {
      octx.save();
      octx.lineWidth = stroke3 * 2;
      octx.strokeStyle = layer.stroke3.color || "#000000";
      drawLines("stroke");
      octx.restore();
    }

    // 5. 第2外側縁取り (2重袋文字) の描画
    if (hasStroke2) {
      octx.save();
      octx.lineWidth = stroke2 * 2;
      octx.strokeStyle = layer.stroke2.color || "#ffffff";
      drawLines("stroke");
      octx.restore();
    }

    // 6. 第1縁取りの描画
    if (stroke1 > 0) {
      octx.save();
      octx.lineWidth = stroke1 * 2;
      octx.strokeStyle = layer.strokeColor || "#222222";
      drawLines("stroke");
      octx.restore();
    }

    // 7. 前面文字本体（模様またはゆらぎ付きグラデーションは独立合成）
    const hasGradient = !!(layer.gradient && layer.gradient.enabled);
    const hasPattern = !!(layer.pattern && layer.pattern.enabled);
    const isolateFace = hasPattern || (hasGradient && wobbleActive);
    let face = off;
    let fctx = octx;
    if (isolateFace) {
      face = document.createElement("canvas");
      face.width = off.width;
      face.height = off.height;
      fctx = face.getContext("2d");
      fctx.font = fontStr;
      fctx.textBaseline = "top";
      if ("letterSpacing" in fctx && letterSpacing !== 0) {
        fctx.letterSpacing = `${letterSpacing}px`;
      }
    }
    fctx.save();
    if (hasGradient) {
      const g = layer.gradient;
      const gradient = createGradient(
        fctx,
        g.angle !== undefined ? g.angle : 90,
        !!g.radial, ox, oy, textW, textH,
        g.color1 || "#ffdd00", g.color2 || "#ff0055",
        !!g.color3Enabled, g.color3 || "#ff8800"
      );
      if (wobbleActive) {
        fctx.fillStyle = "#ffffff";
        drawLines("mask", fctx);
        fctx.globalCompositeOperation = "source-in";
        fctx.fillStyle = gradient;
        fctx.fillRect(0, 0, face.width, face.height);
      } else {
        fctx.fillStyle = gradient;
        drawLines("mask", fctx);
      }
    } else {
      fctx.fillStyle = layer.color || "#ffffff";
      drawLines("mask", fctx);
    }
    fctx.restore();

    // 8. 模様は文字本体のアルファだけを対象とする。
    if (hasPattern) {
      const patCanvas = createTextPattern(layer.pattern.type || "stripes", layer.pattern.color || "#ffffff");
      const pattern = fctx.createPattern(patCanvas, "repeat");
      fctx.save();
      fctx.globalCompositeOperation = "source-atop";
      fctx.globalAlpha = (layer.pattern.opacity !== undefined ? layer.pattern.opacity : 40) / 100;
      fctx.fillStyle = pattern;
      fctx.fillRect(0, 0, face.width, face.height);
      fctx.restore();
    }
    if (isolateFace) octx.drawImage(face, 0, 0);

    return { canvas: off, w, h, pad };
  }

  // 吹き出しレイヤーのオフスクリーン描画
  function renderBalloonOffscreen(layer) {
    const bw = Math.max(20, Math.round(layer.width || 260));
    const bh = Math.max(20, Math.round(layer.height || 160));
    const strokeW = Math.max(0, Number(layer.strokeWidth !== undefined ? layer.strokeWidth : 4));
    const hasTail = layer.hasTail !== false;
    const tailTip = layer.tailTip || { x: 30, y: 130 };
    const tailBaseW = Math.max(
      10,
      Math.min(Math.min(bw, bh) * 0.8, Number(layer.tailBaseWidth || 36))
    );

    // しっぽ先端が本体外に飛び出している分も収まるようパディングを確保
    const padX = Math.max(strokeW + 24, Math.abs(tailTip.x) - bw / 2 + strokeW + 30);
    const padY = Math.max(strokeW + 24, Math.abs(tailTip.y) - bh / 2 + strokeW + 30);
    const pad = Math.max(padX, padY, 40);

    const w = bw + pad * 2;
    const h = bh + pad * 2;

    const off = document.createElement("canvas");
    off.width = Math.max(1, w);
    off.height = Math.max(1, h);

    const octx = off.getContext("2d");

    const cx = w / 2;
    const cy = h / 2;
    const left = cx - bw / 2;
    const top = cy - bh / 2;
    const right = left + bw;
    const bottom = top + bh;

    const radius = Math.max(
      0,
      Math.min(
        layer.cornerRadius !== undefined ? layer.cornerRadius : 24,
        bw / 2,
        bh / 2
      )
    );

  const tipAbsX = cx + tailTip.x;
  const tipAbsY = cy + tailTip.y;
  const bType = layer.balloonType || "roundRect";

  const fillColor = layer.fillColor || "#ffffff";
  const strokeColor = layer.strokeColor || "#222222";

  octx.save();
  octx.lineJoin = "round";
  octx.lineCap = "round";

    // 本体のみのパスを作成
  function traceBodyPath() {
    octx.beginPath();

    if (bType === "ellipse") {
      octx.ellipse(cx, cy, bw / 2, bh / 2, 0, 0, Math.PI * 2);

    } else if (bType === "cloud") {
      const bumps = 10;

      for (let i = 0; i < bumps; i++) {
        const theta1 = (i / bumps) * Math.PI * 2;
        const theta2 = ((i + 1) / bumps) * Math.PI * 2;
        const midTheta = (theta1 + theta2) / 2;

        const bx = cx + (Math.cos(midTheta) * bw) / 2;
        const by = cy + (Math.sin(midTheta) * bh) / 2;
        const r = (Math.PI * (bw + bh)) / (bumps * 4);

        octx.arc(bx, by, r, theta1 - 0.2, theta2 + 0.2);
      }

    } else if (bType === "burst") {
      const points = 16;

      for (let i = 0; i < points * 2; i++) {
        const angle = (i / (points * 2)) * Math.PI * 2;
        const isSpike = i % 2 === 1;

        const rx = isSpike ? (bw / 2) * 1.15 : (bw / 2) * 0.85;
        const ry = isSpike ? (bh / 2) * 1.15 : (bh / 2) * 0.85;

        const px = cx + Math.cos(angle) * rx;
        const py = cy + Math.sin(angle) * ry;

        if (i === 0) octx.moveTo(px, py);
        else octx.lineTo(px, py);
      }

      octx.closePath();

    } else if (bType === "rect") {
      octx.rect(left, top, bw, bh);

    } else {
      if (octx.roundRect) {
        octx.roundRect(left, top, bw, bh, radius);
      } else {
        octx.rect(left, top, bw, bh);
      }
    }
  }

  // 楕円・雲・トゲの外周点を生成
  function getOrganicBodyPoints() {
    const points = [];

    if (bType === "ellipse") {
      const count = 720;

      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;

        points.push({
          x: cx + Math.cos(angle) * bw / 2,
          y: cy + Math.sin(angle) * bh / 2
        });
      }

        } else if (bType === "cloud") {
      const bumps = 8;
      const count = 720;
      const amplitude = 0.08;

      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;

        // 周期的に膨らみを作り、雲の輪郭を形成
        const scale = 1 + amplitude * Math.cos(bumps * angle);

        points.push({
          x: cx + Math.cos(angle) * (bw / 2) * scale,
          y: cy + Math.sin(angle) * (bh / 2) * scale
        });
      }
      

    } else if (bType === "burst") {
      const spikeCount = 16;
      const vertexCount = spikeCount * 2;
      const samplesPerEdge = 24;

      const vertices = [];

      for (let i = 0; i < vertexCount; i++) {
        const angle = (i / vertexCount) * Math.PI * 2;
        const isSpike = i % 2 === 1;

        const rx = (bw / 2) * (isSpike ? 1.15 : 0.85);
        const ry = (bh / 2) * (isSpike ? 1.15 : 0.85);

        vertices.push({
          x: cx + Math.cos(angle) * rx,
          y: cy + Math.sin(angle) * ry
        });
      }

      for (let i = 0; i < vertexCount; i++) {
        const a = vertices[i];
        const b = vertices[(i + 1) % vertexCount];

        for (let j = 0; j < samplesPerEdge; j++) {
          const t = j / samplesPerEdge;

          points.push({
            x: a.x + (b.x - a.x) * t,
            y: a.y + (b.y - a.y) * t
          });
        }
      }
    }

    return points;
  }

  // 外周をほぼ等間隔に再サンプリング
  function resampleBodyPoints(points) {
    if (points.length < 3) return points;

    let totalLength = 0;
    const lengths = [];

    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];

      const length = Math.hypot(b.x - a.x, b.y - a.y);

      lengths.push(length);
      totalLength += length;
    }

    const count = Math.max(64, Math.ceil(totalLength));
    const step = totalLength / count;
    const result = [];

    let segment = 0;
    let accumulated = 0;

    for (let i = 0; i < count; i++) {
      const target = i * step;

      while (
        segment < lengths.length - 1 &&
        accumulated + lengths[segment] < target
      ) {
        accumulated += lengths[segment];
        segment++;
      }

      const a = points[segment];
      const b = points[(segment + 1) % points.length];
      const length = lengths[segment];

      const t = length > 0
        ? (target - accumulated) / length
        : 0;

      result.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t
      });
    }

    return result;
  }

  // 楕円・雲・トゲの本体としっぽを一体化
  function traceOrganicBalloonWithTail() {
    const bodyPoints = getOrganicBodyPoints();
    const points = resampleBodyPoints(bodyPoints);

    if (points.length < 3) {
      traceBodyPath();
      return;
    }

    // しっぽの方向
    const directionX = tailTip.x;
    const directionY = tailTip.y;
    const directionLength = Math.hypot(directionX, directionY) || 1;

    const dirX = directionX / directionLength;
    const dirY = directionY / directionLength;

    // しっぽを出す位置に最も近い外周点を探す
    let rootIndex = 0;
    let bestScore = -Infinity;

    for (let i = 0; i < points.length; i++) {
      const dx = points[i].x - cx;
      const dy = points[i].y - cy;
      const length = Math.hypot(dx, dy) || 1;

      const score = (dx / length) * dirX + (dy / length) * dirY;

      if (score > bestScore) {
        bestScore = score;
        rootIndex = i;
      }
    }

    // 付け根の幅
    const totalLength = points.length;
    const halfWidth = Math.min(
      tailBaseW / 2,
      (totalLength * 0.2) / 2
    );

    // 再サンプリング後の点はほぼ1px間隔
    const halfCount = Math.max(
      1,
      Math.round(halfWidth)
    );

    const beforeIndex =
      (rootIndex - halfCount + totalLength) % totalLength;

    const afterIndex =
      (rootIndex + halfCount) % totalLength;

    // 付け根の一部を省略して外周を描く
    octx.beginPath();

    octx.moveTo(
      points[afterIndex].x,
      points[afterIndex].y
    );

    let index = afterIndex;

    while (index !== beforeIndex) {
      index = (index + 1) % totalLength;

      octx.lineTo(
        points[index].x,
        points[index].y
      );
    }

    // 先端につなげて閉じる
    octx.lineTo(tipAbsX, tipAbsY);
    octx.closePath();
  }

  // 思考吹き出し（雲形＋丸2つ）
  function traceThoughtBalloon() {
    const count = 720;
    const bumps = 8;
    const amplitude = 0.08;

    const rx = bw / 2;
    const ry = bh / 2;

    // 雲形の輪郭を生成
    const bodyPoints = [];

    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const scale = 1 + amplitude * Math.cos(bumps * a);

      bodyPoints.push({
        x: cx + Math.cos(a) * rx * scale,
        y: cy + Math.sin(a) * ry * scale
      });
    }

    function traceCloudPath() {
      octx.beginPath();

      bodyPoints.forEach((p, i) => {
        if (i === 0) octx.moveTo(p.x, p.y);
        else octx.lineTo(p.x, p.y);
      });

      octx.closePath();
    }

    // しっぽの方向と雲形外周までの距離
    const angle = Math.atan2(tailTip.y, tailTip.x);
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);

    function getRayDistance(ux, uy) {
      let maxDistance = 0;

      for (let i = 0; i < bodyPoints.length; i++) {
        const p1 = bodyPoints[i];
        const p2 = bodyPoints[(i + 1) % bodyPoints.length];

        const x1 = p1.x - cx;
        const y1 = p1.y - cy;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;

        const denominator = ux * dy - uy * dx;

        if (Math.abs(denominator) < 0.000001) continue;

        const t = (x1 * dy - y1 * dx) / denominator;
        const s = (x1 * uy - y1 * ux) / denominator;

        if (t >= 0 && s >= 0 && s <= 1) {
          maxDistance = Math.max(maxDistance, t);
        }
      }

      return maxDistance;
    }

    const circles = [];

    if (hasTail) {
      const bodyDistance = getRayDistance(dirX, dirY);
      const outerRadius = Math.max(5, Math.min(bw, bh) * 0.075);
      const innerRadius = outerRadius * 0.65;

      const outerDistance = bodyDistance + outerRadius * 2.3;
      const innerDistance = outerDistance + outerRadius * 3.2;

      circles.push(
        {
          x: cx + dirX * outerDistance,
          y: cy + dirY * outerDistance,
          r: outerRadius
        },
        {
          x: cx + dirX * innerDistance,
          y: cy + dirY * innerDistance,
          r: innerRadius
        }
      );
    }

    function traceCircle(circle) {
      octx.beginPath();
      octx.arc(circle.x, circle.y, circle.r, 0, Math.PI * 2);
      octx.closePath();
    }

    // まず全形状を塗りつぶす
    octx.fillStyle = fillColor;

    traceCloudPath();
    octx.fill();

    for (const circle of circles) {
      traceCircle(circle);
      octx.fill();
    }

    if (strokeW <= 0) return;

    octx.lineWidth = strokeW * 2;
    octx.strokeStyle = strokeColor;
    octx.lineJoin = "round";

    // 雲形の輪郭を、丸と重なる部分を除いて描画
    octx.save();

    if (circles.length > 0) {
      octx.beginPath();
      octx.rect(-w, -h, w * 3, h * 3);

      for (const circle of circles) {
        octx.moveTo(circle.x + circle.r, circle.y);
        octx.arc(circle.x, circle.y, circle.r, 0, Math.PI * 2);
      }

      octx.clip("evenodd");
    }

    traceCloudPath();
    octx.stroke();
    octx.restore();

    // 丸2つの輪郭を個別に描画
    circles.forEach((circle) => {
      octx.beginPath();
      octx.arc(circle.x, circle.y, circle.r, 0, Math.PI * 2);
      octx.lineWidth = strokeW * 2;
      octx.strokeStyle = strokeColor;
      octx.stroke();
    });
  }

  // 四角形・角丸長方形としっぽを一体化したパス
  function traceBalloonWithTail() {
    const r = bType === "rect" ? 0 : radius;

    // しっぽを出す辺を先端方向から決定
    const nx = Math.abs(tailTip.x) / (bw / 2);
    const ny = Math.abs(tailTip.y) / (bh / 2);

    let side;

    if (nx > ny) {
      side = tailTip.x >= 0 ? "right" : "left";
    } else {
      side = tailTip.y >= 0 ? "bottom" : "top";
    }

    const halfW = Math.min(tailBaseW / 2, Math.max(1, (
      side === "top" || side === "bottom"
        ? bw - r * 2
        : bh - r * 2
    ) / 2 - 1));

    // しっぽの付け根中心を辺の直線部分に収める
    let rootX = cx;
    let rootY = cy;

    if (side === "top" || side === "bottom") {
      rootX = Math.max(left + r + halfW, Math.min(right - r - halfW, tipAbsX));
      rootY = side === "top" ? top : bottom;
    } else {
      rootY = Math.max(top + r + halfW, Math.min(bottom - r - halfW, tipAbsY));
      rootX = side === "left" ? left : right;
    }

    // 辺の進行方向に沿って、しっぽの付け根を挿入する
    function traceEdge(x1, y1, x2, y2, tailSide) {
      if (side !== tailSide || !hasTail) {
        octx.lineTo(x2, y2);
        return;
      }

      const horizontal = Math.abs(x2 - x1) > Math.abs(y2 - y1);
      const direction = horizontal
        ? Math.sign(x2 - x1)
        : Math.sign(y2 - y1);

      const root = horizontal ? rootX : rootY;
      const half = halfW;

      const before = root - direction * half;
      const after = root + direction * half;

      if (horizontal) {
        octx.lineTo(before, y1);
        octx.lineTo(tipAbsX, tipAbsY);
        octx.lineTo(after, y1);
      } else {
        octx.lineTo(x1, before);
        octx.lineTo(tipAbsX, tipAbsY);
        octx.lineTo(x1, after);
      }

      octx.lineTo(x2, y2);
    }

    // 左上の角から時計回りに外周を描く
    octx.beginPath();
    octx.moveTo(left + r, top);

    // 上辺
    traceEdge(left + r, top, right - r, top, "top");

    // 右上の角
    if (r > 0) octx.quadraticCurveTo(right, top, right, top + r);
    else octx.lineTo(right, top);

    // 右辺
    traceEdge(right, top + r, right, bottom - r, "right");

    // 右下の角
    if (r > 0) octx.quadraticCurveTo(right, bottom, right - r, bottom);
    else octx.lineTo(right, bottom);

    // 下辺（右から左へ）
    traceEdge(right - r, bottom, left + r, bottom, "bottom");

    // 左下の角
    if (r > 0) octx.quadraticCurveTo(left, bottom, left, bottom - r);
    else octx.lineTo(left, bottom);

    // 左辺（下から上へ）
    traceEdge(left, bottom - r, left, top + r, "left");

    // 左上の角
    if (r > 0) octx.quadraticCurveTo(left, top, left + r, top);
    else octx.lineTo(left, top);

    octx.closePath();
  }

  const isRectShape = bType === "rect" || bType === "roundRect";

   if (bType === "thought") {
    // 思考吹き出し
    traceThoughtBalloon();

    octx.fillStyle = fillColor;
    octx.fill();

    if (strokeW > 0) {
      octx.lineWidth = strokeW * 2;
      octx.strokeStyle = strokeColor;
      octx.stroke();
    }

  } else if (isRectShape && hasTail) {
    // 四角形・角丸長方形：既存の一体化処理を維持
    traceBalloonWithTail();

    octx.fillStyle = fillColor;
    octx.fill();

    if (strokeW > 0) {
      octx.lineWidth = strokeW * 2;
      octx.strokeStyle = strokeColor;
      octx.stroke();
    }

  } else if (hasTail && !isRectShape) {
    // 楕円・雲・トゲ：本体としっぽを一体化
    traceOrganicBalloonWithTail();

    octx.fillStyle = fillColor;
    octx.fill();

    if (strokeW > 0) {
      octx.lineWidth = strokeW * 2;
      octx.strokeStyle = strokeColor;
      octx.stroke();
    }

  } else {
    // しっぽなしの場合
    traceBodyPath();

    octx.fillStyle = fillColor;
    octx.fill();

    if (strokeW > 0) {
      octx.lineWidth = strokeW * 2;
      octx.strokeStyle = strokeColor;
      octx.stroke();
    }
  }

  octx.restore();

  return { canvas: off, w, h, pad, cx, cy };
}
  


  // 台形補正スライダー値 (trapH, trapV) からローカル4隅座標を算出
  function getLocalCornersFromTrapezoid(w, h, trapH, trapV) {
    const th = (trapH || 0) / 100;
    const tv = (trapV || 0) / 100;

    let topW = w, botW = w;
    if (th > 0) {
      topW = w * (1 - th * 0.85);
    } else if (th < 0) {
      botW = w * (1 + th * 0.85);
    }

    let leftH = h, rightH = h;
    if (tv > 0) {
      rightH = h * (1 - tv * 0.85);
    } else if (tv < 0) {
      leftH = h * (1 + tv * 0.85);
    }

    const topInset = (w - topW) / 2;
    const botInset = (w - botW) / 2;
    const leftInset = (h - leftH) / 2;
    const rightInset = (h - rightH) / 2;

    return [
      { x: topInset, y: leftInset },                 // TL
      { x: w - topInset, y: rightInset },            // TR
      { x: w - botInset, y: h - rightInset },        // BR
      { x: botInset, y: h - leftInset }              // BL
    ];
  }

  // レイヤーのローカル点 (lx, ly) をワールド座標に変換
  function localToWorldPoint(layer, lx, ly, w, h) {
    const cx = w / 2;
    const cy = h / 2;
    const dx = lx - cx;
    const dy = ly - cy;

    // Skew (傾き)
    const radSkewX = ((layer.skewX || 0) * Math.PI) / 180;
    const radSkewY = ((layer.skewY || 0) * Math.PI) / 180;
    const dx_s = dx + dy * Math.tan(radSkewX);
    const dy_s = dy + dx * Math.tan(radSkewY);

    // Scale (拡大縮小)
    const sx = layer.scaleX !== undefined ? layer.scaleX : (layer.scale || 1);
    const sy = layer.scaleY !== undefined ? layer.scaleY : (layer.scale || 1);
    const dx_sc = dx_s * sx;
    const dy_sc = dy_s * sy;

    // Rotate (回転)
    const rad = ((layer.rotation || 0) * Math.PI) / 180;
    const rx = dx_sc * Math.cos(rad) - dy_sc * Math.sin(rad);
    const ry = dx_sc * Math.sin(rad) + dy_sc * Math.cos(rad);

    return {
      x: layer.x + rx,
      y: layer.y + ry
    };
  }

  // ワールド点 (wx, wy) をレイヤーのローカル点に逆変換（アフィン逆行列）
  function worldToLocalPoint(layer, wx, wy, w, h) {
    const dx = wx - layer.x;
    const dy = wy - layer.y;

    // 逆回転
    const rad = -((layer.rotation || 0) * Math.PI) / 180;
    const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ry = dx * Math.sin(rad) + dy * Math.cos(rad);

    // 逆スケール
    const sx = layer.scaleX !== undefined ? layer.scaleX : (layer.scale || 1);
    const sy = layer.scaleY !== undefined ? layer.scaleY : (layer.scale || 1);
    const dx_sc = sx !== 0 ? rx / sx : 0;
    const dy_sc = sy !== 0 ? ry / sy : 0;

    // 逆シアー
    const radSkewX = ((layer.skewX || 0) * Math.PI) / 180;
    const radSkewY = ((layer.skewY || 0) * Math.PI) / 180;
    const tanX = Math.tan(radSkewX);
    const tanY = Math.tan(radSkewY);
    const det = 1 - tanX * tanY;

    let dx_s = dx_sc, dy_s = dy_sc;
    if (Math.abs(det) > 1e-6) {
      dx_s = (dx_sc - tanX * dy_sc) / det;
      dy_s = (dy_sc - tanY * dx_sc) / det;
    }

    const cx = w / 2;
    const cy = h / 2;
    return {
      x: dx_s + cx,
      y: dy_s + cy
    };
  }

  // レイヤーの詳細幾何メトリクス（4隅、ハンドル座標等）を取得
  function getLayerMetrics(layer) {
    const isBalloon = layer.type === "balloon";
    const off = isBalloon ? renderBalloonOffscreen(layer) : renderTextOffscreen(layer);
    const w = off.w;
    const h = off.h;

    let localCorners;
    const p = layer.perspective;
    if (p && p.enabled) {
      if (p.corners && p.corners.length === 4) {
        // 保存済みの個別4点 (ローカル座標)
        localCorners = p.corners.map(c => ({ x: c.x, y: c.y }));
      } else {
        localCorners = getLocalCornersFromTrapezoid(w, h, p.trapH, p.trapV);
      }
    } else {
      localCorners = [
        { x: 0, y: 0 },
        { x: w, y: 0 },
        { x: w, y: h },
        { x: 0, y: h }
      ];
    }

    // ワールド4頂点
    const worldCorners = localCorners.map(c => localToWorldPoint(layer, c.x, c.y, w, h));

    // バウンディングボックスの四隅（アフィン変形のみの通常4頂点）
    const standardCorners = [
      localToWorldPoint(layer, 0, 0, w, h),
      localToWorldPoint(layer, w, 0, w, h),
      localToWorldPoint(layer, w, h, w, h),
      localToWorldPoint(layer, 0, h, w, h)
    ];

    // 中心
    const center = {
      x: (worldCorners[0].x + worldCorners[1].x + worldCorners[2].x + worldCorners[3].x) / 4,
      y: (worldCorners[0].y + worldCorners[1].y + worldCorners[2].y + worldCorners[3].y) / 4
    };

    // 上辺の中点と回転ハンドル位置
    const topMid = {
      x: (worldCorners[0].x + worldCorners[1].x) / 2,
      y: (worldCorners[0].y + worldCorners[1].y) / 2
    };

    const rad = ((layer.rotation || 0) * Math.PI) / 180;
    const rotDist = 32;
    const rotHandle = {
      x: topMid.x - Math.sin(rad) * rotDist,
      y: topMid.y - Math.cos(rad) * rotDist
    };

    // 辺の中点（拡大縮小用）
    const edgeMids = [
      topMid, // T
      { x: (worldCorners[1].x + worldCorners[2].x) / 2, y: (worldCorners[1].y + worldCorners[2].y) / 2 }, // R
      { x: (worldCorners[2].x + worldCorners[3].x) / 2, y: (worldCorners[2].y + worldCorners[3].y) / 2 }, // B
      { x: (worldCorners[3].x + worldCorners[0].x) / 2, y: (worldCorners[3].y + worldCorners[0].y) / 2 }  // L
    ];

    // 吹き出し用しっぽ先端のワールド座標
    let tailHandle = null;
    if (isBalloon && layer.hasTail !== false && layer.tailTip) {
      const tipLocX = (w / 2) + layer.tailTip.x;
      const tipLocY = (h / 2) + layer.tailTip.y;
      tailHandle = localToWorldPoint(layer, tipLocX, tipLocY, w, h);
    }

    return {
      off,
      w,
      h,
      localCorners,
      worldCorners,
      standardCorners,
      center,
      topMid,
      rotHandle,
      edgeMids,
      tailHandle
    };
  }

  // 射影写像行列（単位正方形から任意四角形へ）
  function getSquareToQuadTransform(q) {
    const x0 = q[0].x, y0 = q[0].y;
    const x1 = q[1].x, y1 = q[1].y;
    const x2 = q[2].x, y2 = q[2].y;
    const x3 = q[3].x, y3 = q[3].y;

    const dx1 = x1 - x2, dx2 = x3 - x2;
    const dy1 = y1 - y2, dy2 = y3 - y2;
    const dx3 = x0 - x1 + x2 - x3;
    const dy3 = y0 - y1 + y2 - y3;

    if (Math.abs(dx3) < 1e-6 && Math.abs(dy3) < 1e-6) {
      // アフィン変換
      return (u, v) => ({
        x: x0 + (x1 - x0) * u + (x3 - x0) * v,
        y: y0 + (y1 - y0) * u + (y3 - y0) * v
      });
    }

    const d = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(d) < 1e-8) {
      return (u, v) => ({
        x: x0 + (x1 - x0) * u + (x3 - x0) * v,
        y: y0 + (y1 - y0) * u + (y3 - y0) * v
      });
    }

    const a13 = (dx3 * dy2 - dx2 * dy3) / d;
    const a23 = (dx1 * dy3 - dx3 * dy1) / d;
    const a11 = x1 - x0 + a13 * x1;
    const a12 = x3 - x0 + a23 * x3;
    const a21 = y1 - y0 + a13 * y1;
    const a22 = y3 - y0 + a23 * y3;

    return (u, v) => {
      const den = a13 * u + a23 * v + 1;
      return {
        x: (a11 * u + a12 * v + x0) / den,
        y: (a21 * u + a22 * v + y0) / den
      };
    };
  }

  // 3点テクスチャアフィン変換描画
  function drawTexturedTriangle(targetCtx, img, s0, s1, s2, d0, d1, d2) {
    const u0 = s0.x, v0 = s0.y;
    const u1 = s1.x, v1 = s1.y;
    const u2 = s2.x, v2 = s2.y;

    const x0 = d0.x, y0 = d0.y;
    const x1 = d1.x, y1 = d1.y;
    const x2 = d2.x, y2 = d2.y;

    const delta = (u0 - u2) * (v1 - v2) - (u1 - u2) * (v0 - v2);
    if (Math.abs(delta) < 1e-6) return;

    const a = ((x0 - x2) * (v1 - v2) - (x1 - x2) * (v0 - v2)) / delta;
    const b = ((y0 - y2) * (v1 - v2) - (y1 - y2) * (v0 - v2)) / delta;
    const c = ((u0 - u2) * (x1 - x2) - (u1 - u2) * (x0 - x2)) / delta;
    const d = ((u0 - u2) * (y1 - y2) - (u1 - u2) * (y0 - y2)) / delta;
    const e = x0 - a * u0 - c * v0;
    const f = y0 - b * u0 - d * v0;

    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.moveTo(x0, y0);
    targetCtx.lineTo(x1, y1);
    targetCtx.lineTo(x2, y2);
    targetCtx.closePath();
    targetCtx.clip();

    targetCtx.transform(a, b, c, d, e, f);
    targetCtx.drawImage(img, 0, 0);
    targetCtx.restore();
  }

  // 台形補正メッシュ描画（細分割トライアングル）
  function renderPerspectiveWarp(targetCtx, offCanvas, worldCorners, opacity) {
    const W = offCanvas.width;
    const H = offCanvas.height;

    const mapFn = getSquareToQuadTransform(worldCorners);

    // 分割数 (12x6分割で非常に滑らかかつ高速)
    const nx = 12;
    const ny = 6;

    targetCtx.save();
    targetCtx.globalAlpha = opacity;

    // 各格子点のワールド座標を事前計算
    const grid = [];
    for (let j = 0; j <= ny; j++) {
      grid[j] = [];
      const v = j / ny;
      for (let i = 0; i <= nx; i++) {
        const u = i / nx;
        grid[j][i] = {
          src: { x: u * W, y: v * H },
          dst: mapFn(u, v)
        };
      }
    }

    // 三角形描画
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const p00 = grid[j][i];
        const p10 = grid[j][i + 1];
        const p11 = grid[j + 1][i + 1];
        const p01 = grid[j + 1][i];

        // 三角形1
        drawTexturedTriangle(targetCtx, offCanvas, p00.src, p10.src, p01.src, p00.dst, p10.dst, p01.dst);
        // 三角形2
        drawTexturedTriangle(targetCtx, offCanvas, p10.src, p11.src, p01.src, p10.dst, p11.dst, p01.dst);
      }
    }

    targetCtx.restore();
  }

  // 単一レイヤーの描画
  function drawLayer(targetCtx, layer) {
    if (layer.visible === false) return;
    const metrics = getLayerMetrics(layer);
    const { off, worldCorners } = metrics;
    const p = layer.perspective;

    if (p && p.enabled) {
      // 台形補正（射影変換メッシュ描画）
      renderPerspectiveWarp(targetCtx, off.canvas, worldCorners, layer.opacity ?? 1);
    } else {
      // 標準アフィン変形（回転・拡大縮小・傾き）
      const sx = layer.scaleX !== undefined ? layer.scaleX : (layer.scale || 1);
      const sy = layer.scaleY !== undefined ? layer.scaleY : (layer.scale || 1);
      const radSkewX = ((layer.skewX || 0) * Math.PI) / 180;
      const radSkewY = ((layer.skewY || 0) * Math.PI) / 180;
      const rad = ((layer.rotation || 0) * Math.PI) / 180;

      targetCtx.save();
      targetCtx.globalAlpha = layer.opacity ?? 1;
      targetCtx.translate(layer.x, layer.y);
      targetCtx.rotate(rad);
      targetCtx.scale(sx, sy);
      targetCtx.transform(1, Math.tan(radSkewY), Math.tan(radSkewX), 1, 0, 0);
      targetCtx.drawImage(off.canvas, -off.w / 2, -off.h / 2);
      targetCtx.restore();
    }
  }

  // 選択オーバーレイ（枠線、拡大縮小ハンドル、回転ハンドル、台形ピン）を描画
  function drawSelectionOverlay(targetCtx, layer) {
    const metrics = getLayerMetrics(layer);
    const { worldCorners, rotHandle, edgeMids } = metrics;
    const p = layer.perspective;
    const isPerspectiveMode = p && p.enabled && p.pinMode;

    targetCtx.save();

    // 1. 境界枠線
    targetCtx.beginPath();
    targetCtx.moveTo(worldCorners[0].x, worldCorners[0].y);
    targetCtx.lineTo(worldCorners[1].x, worldCorners[1].y);
    targetCtx.lineTo(worldCorners[2].x, worldCorners[2].y);
    targetCtx.lineTo(worldCorners[3].x, worldCorners[3].y);
    targetCtx.closePath();
    targetCtx.strokeStyle = isPerspectiveMode ? "#f59e0b" : "#3b82f6";
    targetCtx.lineWidth = 1.5;
    targetCtx.setLineDash([5, 4]);
    targetCtx.stroke();
    targetCtx.setLineDash([]);

    // 2. 回転ハンドル（上部）
    targetCtx.beginPath();
    targetCtx.moveTo(metrics.topMid.x, metrics.topMid.y);
    targetCtx.lineTo(rotHandle.x, rotHandle.y);
    targetCtx.strokeStyle = "#3b82f6";
    targetCtx.lineWidth = 1.5;
    targetCtx.stroke();

    targetCtx.beginPath();
    targetCtx.arc(rotHandle.x, rotHandle.y, 6, 0, Math.PI * 2);
    targetCtx.fillStyle = "#3b82f6";
    targetCtx.fill();
    targetCtx.strokeStyle = "#ffffff";
    targetCtx.lineWidth = 2;
    targetCtx.stroke();

    if (isPerspectiveMode) {
      // 3. 台形補正モード：4隅に目立つ台形ピンを描画
      worldCorners.forEach((corner, idx) => {
        targetCtx.beginPath();
        targetCtx.arc(corner.x, corner.y, 8, 0, Math.PI * 2);
        targetCtx.fillStyle = "#f59e0b";
        targetCtx.fill();
        targetCtx.strokeStyle = "#ffffff";
        targetCtx.lineWidth = 2.5;
        targetCtx.stroke();

        // 頂点インデックスの視覚表示
        targetCtx.fillStyle = "#ffffff";
        targetCtx.font = "bold 9px sans-serif";
        targetCtx.textAlign = "center";
        targetCtx.textBaseline = "middle";
        targetCtx.fillText((idx + 1).toString(), corner.x, corner.y);
      });
    } else {
      // 4. 通常モード：4隅と4辺に拡大縮小ハンドルを描画
      worldCorners.forEach(corner => {
        const size = 9;
        targetCtx.fillStyle = "#ffffff";
        targetCtx.fillRect(corner.x - size / 2, corner.y - size / 2, size, size);
        targetCtx.strokeStyle = "#3b82f6";
        targetCtx.lineWidth = 2;
        targetCtx.strokeRect(corner.x - size / 2, corner.y - size / 2, size, size);
      });

      // 4辺の中点ハンドル
      edgeMids.forEach(mid => {
        const size = 7;
        targetCtx.fillStyle = "#3b82f6";
        targetCtx.fillRect(mid.x - size / 2, mid.y - size / 2, size, size);
        targetCtx.strokeStyle = "#ffffff";
        targetCtx.lineWidth = 1.5;
        targetCtx.strokeRect(mid.x - size / 2, mid.y - size / 2, size, size);
      });

      // 5. 吹き出しレイヤー専用：しっぽ先端ハンドル (オレンジ色 ●)
      if (layer.type === "balloon" && metrics.tailHandle) {
        targetCtx.beginPath();
        targetCtx.arc(metrics.tailHandle.x, metrics.tailHandle.y, 8, 0, Math.PI * 2);
        targetCtx.fillStyle = "#f97316";
        targetCtx.fill();
        targetCtx.strokeStyle = "#ffffff";
        targetCtx.lineWidth = 2.5;
        targetCtx.stroke();
      }
    }

    targetCtx.restore();
  }

  // キャンバスの全描画
  function draw(state, renderOverlays = true) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (background) {
      ctx.drawImage(background, 0, 0);
    }

    // 全レイヤー描画 (背面から前面へ順番通り)
    state.layers.forEach(layer => {
      drawLayer(ctx, layer);
    });

    // 選択レイヤーの操作オーバーレイ
    if (renderOverlays && state.selectedLayerId) {
      const selected = state.layers.find(l => l.id === state.selectedLayerId);
      if (selected && selected.visible !== false) {
        drawSelectionOverlay(ctx, selected);
      }
    }
  }

  // 点が多角形（四角形）内部にあるか判定（Point in Polygon）
  function isPointInQuad(p, quad) {
    let inside = false;
    for (let i = 0, j = quad.length - 1; i < quad.length; j = i++) {
      const xi = quad[i].x, yi = quad[i].y;
      const xj = quad[j].x, yj = quad[j].y;
      const intersect = ((yi > p.y) !== (yj > p.y)) &&
        (p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  // 距離計算
  function dist(p1, p2) {
    const dx = p1.x - p2.x, dy = p1.y - p2.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  // マウスカーソル位置のヒットテスト
  function hitTest(state, p) {
    const selected = state.layers.find(l => l.id === state.selectedLayerId);
    if (selected && selected.visible !== false) {
      const metrics = getLayerMetrics(selected);
      const { worldCorners, rotHandle, edgeMids, tailHandle } = metrics;
      const isPerspective = selected.perspective && selected.perspective.enabled && selected.perspective.pinMode;

      // 1. 回転ハンドル
      if (dist(p, rotHandle) <= 12) {
        return { type: "rotate", layer: selected };
      }

      // 2. 吹き出しのしっぽ先端ハンドル
      if (selected.type === "balloon" && tailHandle && dist(p, tailHandle) <= 14) {
        return { type: "balloon_tail", layer: selected };
      }

      // 3. 台形補正ピン（台形補正モード時）
      if (isPerspective) {
        for (let i = 0; i < worldCorners.length; i++) {
          if (dist(p, worldCorners[i]) <= 14) {
            return { type: `pin_${i}`, cornerIndex: i, layer: selected };
          }
        }
      } else {
        // 4. スケールハンドル（4隅）
        const cornerNames = ["tl", "tr", "br", "bl"];
        for (let i = 0; i < worldCorners.length; i++) {
          if (dist(p, worldCorners[i]) <= 10) {
            return { type: `scale_${cornerNames[i]}`, corner: cornerNames[i], cornerIndex: i, layer: selected };
          }
        }
        // スケールハンドル（4辺）
        const edgeNames = ["t", "r", "b", "l"];
        for (let i = 0; i < edgeMids.length; i++) {
          if (dist(p, edgeMids[i]) <= 9) {
            return { type: `scale_${edgeNames[i]}`, edge: edgeNames[i], layer: selected };
          }
        }
      }

      // 5. 選択レイヤー本体内部
      if (isPointInQuad(p, worldCorners)) {
        return { type: "move", layer: selected };
      }
    }

    // 6. 他のレイヤーのクリック選択（最前面レイヤーから判定）
    for (let i = state.layers.length - 1; i >= 0; i--) {
      const layer = state.layers[i];
      if (layer.visible === false) continue;
      const metrics = getLayerMetrics(layer);
      if (isPointInQuad(p, metrics.worldCorners)) {
        return { type: "select", layer };
      }
    }

    return null;
  }

  
  // プロジェクト保存用サムネイル生成
  function createThumbnail(state, maxSize = 128) {
    const thumbnailCanvas = document.createElement("canvas");

    const scale = Math.min(
      maxSize / canvas.width,
      maxSize / canvas.height,
      1
    );

    thumbnailCanvas.width = Math.max(
      1,
      Math.round(canvas.width * scale)
    );

    thumbnailCanvas.height = Math.max(
      1,
      Math.round(canvas.height * scale)
    );

    const tctx = thumbnailCanvas.getContext("2d");

    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = "high";

    tctx.scale(
      thumbnailCanvas.width / canvas.width,
      thumbnailCanvas.height / canvas.height
    );

    if (background) {
      tctx.drawImage(background, 0, 0);
    }

    state.layers.forEach(layer => {
      drawLayer(tctx, layer);
    });

    return thumbnailCanvas.toDataURL("image/png");
  }



  // PNGエクスポート（オーバーレイなしで最高解像度でレンダリング）
  function exportPNG() {
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = canvas.width;
    exportCanvas.height = canvas.height;
    const ectx = exportCanvas.getContext("2d");

    if (background) {
      ectx.drawImage(background, 0, 0);
    }
    window.EditorApp.state.layers.forEach(layer => {
      drawLayer(ectx, layer);
    });

    const a = document.createElement("a");
    a.download = (window.EditorApp.state.name || "image-edit").replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') + '_text_' + localExportTimestamp_static_image_editor_js_canvas_js() + '.png';
    a.href = exportCanvas.toDataURL("image/png");
    a.click();
  }

  return {
    canvas,
    drawLayer,
    setBackground,
    backgroundData,
    draw,
    exportPNG,
    createThumbnail,
    getLayerMetrics,
    worldToLocalPoint,
    localToWorldPoint,
    hitTest
  };
})();

function localExportTimestamp_static_image_editor_js_canvas_js() {
    const now = new Date();
    const pad = (value, width = 2) => String(value).padStart(width, '0');
    return `${pad(now.getFullYear(), 4)}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}_${pad(now.getMilliseconds(), 3)}`;
}
