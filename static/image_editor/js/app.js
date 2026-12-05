window.EditorApp = (() => {
  const state = { name: "", layers: [], selectedLayerId: null, background: null };
  const $ = id => document.getElementById(id);
  const c = EditorCanvas.canvas;

    // カスタムフォントの自動登録
  async function loadCustomFonts() {
    const fonts = window.CUSTOM_FONTS || [];

    const fontOptions = fonts.map(font => ({
      name: font.name,
      family: `"${font.name.replace(/["\\]/g, "")}"`,
      url: font.url
    }));

    for (const font of fontOptions) {
      try {
        const face = new FontFace(
          font.name,
          `url("${font.url}")`
        );

        await face.load();
        document.fonts.add(face);
      } catch (error) {
        console.warn(
          `フォントの読み込みに失敗しました: ${font.name}`,
          error
        );
      }
    }

    const selectors = [
      $("fontFamilyInput"),
      $("selectedFontFamilyInput")
    ];

    for (const selector of selectors) {
      if (!selector) continue;

      fontOptions.forEach(font => {
        const option = document.createElement("option");
        option.value = font.family;
        option.textContent = `${font.name} (カスタム)`;
        selector.appendChild(option);
      });
    }
  }

  let dragging = false;
  let dragMode = null;
  let dragStart = null;
  let lastSnapshot = null;

  function snapshot() {
    return JSON.parse(JSON.stringify(state));
  }

function commit() {
  if (lastSnapshot) EditorHistory.push(lastSnapshot);
  lastSnapshot = snapshot();

  refresh();
  scheduleAutosave();
}

  function refresh() {
    LayerManager.renderList(state);
    EditorCanvas.draw(state, true);
    syncControls();
  }

  function syncControls() {
    const layer = LayerManager.selected(state);
    const noSel = $("noSelectionMessage");
    const selControls = $("selectionControls");

    $("deleteLayerButton").disabled = !layer;
    if (!layer) {
      if (noSel) noSel.style.display = "block";
      if (selControls) selControls.style.display = "none";
      return;
    }

    if (noSel) noSel.style.display = "none";
    if (selControls) selControls.style.display = "block";

    $("posXInput").value = Math.round(layer.x || 0);
    $("posYInput").value = Math.round(layer.y || 0);

    const isBalloon = layer.type === "balloon";
    $("balloonLayerControls").style.display = isBalloon ? "block" : "none";
    $("textLayerControls").style.display = isBalloon ? "none" : "block";

    if (isBalloon) {
      // 吹き出しレイヤー用同期
      $("selectedBalloonTypeInput").value = layer.balloonType || "roundRect";
      $("balloonWidthInput").value = Math.round(layer.width || 260);
      $("balloonHeightInput").value = Math.round(layer.height || 160);
      $("selectedBalloonFillColorInput").value = layer.fillColor || "#ffffff";
      $("selectedBalloonStrokeColorInput").value = layer.strokeColor || "#222222";
      $("selectedBalloonStrokeWidthInput").value = layer.strokeWidth !== undefined ? layer.strokeWidth : 4;
      $("selectedBalloonRadiusInput").value = layer.cornerRadius !== undefined ? layer.cornerRadius : 24;
      const hasTail = layer.hasTail !== false;
      $("balloonHasTailInput").checked = hasTail;
      $("balloonTailWidthWrap").style.display = hasTail ? "block" : "none";
      const tailW = layer.tailBaseWidth !== undefined ? layer.tailBaseWidth : 36;
      $("balloonTailWidthInput").value = tailW;
      $("balloonTailWidthDisplay").textContent = `${tailW}px`;
    } else {
      // テキストレイヤー用同期
      $("selectedTextInput").value = layer.text || "";
      $("selectedWritingModeInput").value = layer.writingMode || "horizontal";
      $("selectedFontFamilyInput").value = layer.fontFamily || '"Yu Gothic", "Meiryo", sans-serif';
      $("selectedFontWeightInput").value = layer.fontWeight || 'normal';
      $("fontItalicInput").checked = layer.fontStyle === 'italic';
      $("letterSpacingInput").value = layer.letterSpacing !== undefined ? layer.letterSpacing : 0;
      $("letterSpacingDisplay").textContent = `${layer.letterSpacing !== undefined ? layer.letterSpacing : 0}px`;
      $("selectedFontSizeInput").value = layer.fontSize || 64;

      // 文字のゆらぎ
      const wobbleEnabled = !!layer.textWobbleEnabled;
      const wobbleAmount = layer.textWobbleAmount !== undefined
        ? layer.textWobbleAmount
        : 5;

      $("textWobbleEnableInput").checked = wobbleEnabled;
      $("textWobbleAmountInput").value = wobbleAmount;
      $("textWobbleAmountDisplay").textContent = wobbleAmount;
      $("textWobbleControls").style.display = wobbleEnabled ? "block" : "none";

      // カラー・グラデーション
      const g = layer.gradient || {};
      $("gradientEnable").checked = !!g.enabled;
      $("gradientControls").style.display = g.enabled ? "block" : "none";
      $("solidColorPanel").style.display = g.enabled ? "none" : "flex";
      $("selectedColorInput").value = layer.color || "#ffffff";
      $("gradientColor1Input").value = g.color1 || "#ffdd00";
      $("gradientColor2Input").value = g.color2 || "#ff0055";
      $("gradientColor3Enable").checked = !!g.color3Enabled;
      $("gradientColor3Wrap").style.display = g.color3Enabled ? "block" : "none";
      $("gradientColor3Input").value = g.color3 || "#ff8800";

      const isRadial = !!g.radial;
      $("gradientRadialEnable").checked = isRadial;
      $("gradientAngleWrap").style.display = isRadial ? "none" : "block";
      const angle = g.angle !== undefined ? g.angle : 90;
      $("gradientAngleInput").value = angle;
      $("gradientAngleDisplay").textContent = `${angle}°`;

      // 縁取り 1 & 2 & 3
      $("selectedStrokeColorInput").value = layer.strokeColor || "#222222";
      $("selectedStrokeWidthInput").value = layer.strokeWidth !== undefined ? layer.strokeWidth : 2;
      const s2 = layer.stroke2 || {};
      $("stroke2Enable").checked = !!s2.enabled;
      $("stroke2Controls").style.display = s2.enabled ? "flex" : "none";
      $("selectedStroke2ColorInput").value = s2.color || "#ffffff";
      $("selectedStroke2WidthInput").value = s2.width !== undefined ? s2.width : 6;
      const s3 = layer.stroke3 || {};
      $("stroke3Enable").checked = !!s3.enabled;
      $("stroke3Controls").style.display = s3.enabled ? "flex" : "none";
      $("selectedStroke3ColorInput").value = s3.color || "#000000";
      $("selectedStroke3WidthInput").value = s3.width !== undefined ? s3.width : 12;

      // テクスチャ・パターン
      const pat = layer.pattern || {};
      $("patternEnable").checked = !!pat.enabled;
      $("patternControls").style.display = pat.enabled ? "block" : "none";
      $("patternTypeInput").value = pat.type || "stripes";
      $("patternColorInput").value = pat.color || "#ffffff";
      $("patternOpacityInput").value = pat.opacity !== undefined ? pat.opacity : 40;
      $("patternOpacityDisplay").textContent = `${pat.opacity !== undefined ? pat.opacity : 40}%`;


    }

    const s = Number(layer.scale || 1);
    $("scaleInput").value = s;
    $("scaleDisplay").textContent = s.toFixed(2);
    $("scaleXInput").value = Number(layer.scaleX !== undefined ? layer.scaleX : s).toFixed(2);
    $("scaleYInput").value = Number(layer.scaleY !== undefined ? layer.scaleY : s).toFixed(2);

    const rot = Math.round(layer.rotation || 0);
    $("rotationInput").value = rot;
    $("rotationDisplay").textContent = `${rot}°`;

    const sx = Math.round(layer.skewX || 0);
    $("skewXInput").value = sx;
    $("skewXDisplay").textContent = `${sx}°`;

    const sy = Math.round(layer.skewY || 0);
    $("skewYInput").value = sy;
    $("skewYDisplay").textContent = `${sy}°`;

    const op = Math.round((layer.opacity ?? 1) * 100);
    $("opacityInput").value = op;
    $("opacityDisplay").textContent = `${op}%`;
    
    // 3D立体
    const td = layer.threeD || {};
    $("threeDEnable").checked = !!td.enabled;
    $("threeDControls").style.display = td.enabled ? "block" : "none";
    $("threeDDepthInput").value = td.depth || 6;
    $("threeDDepthDisplay").textContent = `${td.depth || 6}px`;
    $("threeDColorInput").value = td.color || "#880000";
    $("threeDDirectionInput").value = td.direction || "br";

    // 影 (シャドウ)
    const sh = layer.shadow || {};
    $("shadowEnable").checked = !!sh.enabled;
    $("shadowControls").style.display = sh.enabled ? "block" : "none";
    $("shadowColorInput").value = sh.color || "#000000";
    $("shadowDistInput").value = sh.distance !== undefined ? sh.distance : 8;
    $("shadowDistDisplay").textContent = `${sh.distance !== undefined ? sh.distance : 8}px`;
    $("shadowBlurInput").value = sh.blur !== undefined ? sh.blur : 6;
    $("shadowBlurDisplay").textContent = `${sh.blur !== undefined ? sh.blur : 6}px`;
    document.querySelectorAll(".dir-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.dir === (sh.direction || "br"));
    });

    // ネオン・光彩
    const gl = layer.glow || {};
    $("glowEnable").checked = !!gl.enabled;
    $("glowControls").style.display = gl.enabled ? "flex" : "none";
    $("glowColorInput").value = gl.color || "#00e5ff";
    $("glowRadiusInput").value = gl.radius || 15;
    $("glowRadiusDisplay").textContent = `${gl.radius || 15}px`;

    const p = layer.perspective || {};
    $("perspectiveEnable").checked = !!p.enabled;
    $("perspectiveControls").style.display = p.enabled ? "block" : "none";
    $("perspectivePinMode").checked = p.pinMode !== false;

    const th = Math.round(p.trapH || 0);
    $("trapHInput").value = th;
    $("trapHDisplay").textContent = `${th}%`;

    const tv = Math.round(p.trapV || 0);
    $("trapVInput").value = tv;
    $("trapVDisplay").textContent = `${tv}%`;
  }

  function restore(next) {
    Object.keys(state).forEach(k => delete state[k]);
    Object.assign(state, next);
    lastSnapshot = snapshot();
    refresh();
  }

  function scheduleAutosave() {
    clearTimeout(scheduleAutosave.timer);
    scheduleAutosave.timer = setTimeout(async () => {
      try {
        const project = { ...state, background: EditorCanvas.backgroundData(), history: EditorHistory.snapshot() };
        await fetch("/api/project/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "_autosave", project })
        });
      } catch (error) {
        console.warn("自動保存に失敗しました:", error);
      }
    }, 1500);
  }

  // 追加ツールの切り替え
  const toolFlyout = $("toolFlyout");
  const toolButtons = [...document.querySelectorAll("[data-tool]")];
  const toolPanels = [...toolFlyout.querySelectorAll("[data-tool-panel]")];
  let activeTool = null;
  function setTool(tool) {
    activeTool = tool;
    toolFlyout.hidden = !tool;
    toolButtons.forEach(btn => {
      const active = btn.dataset.tool === tool;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-expanded", String(active));
    });
    toolPanels.forEach(panel => { panel.hidden = panel.dataset.toolPanel !== tool; });
  }
  toolButtons.forEach(btn => btn.addEventListener("click", () => {
    setTool(activeTool === btn.dataset.tool ? null : btn.dataset.tool);
  }));
  document.addEventListener("pointerdown", e => {
    if (activeTool && !toolFlyout.contains(e.target) && !e.target.closest(".tool-rail")) setTool(null);
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && activeTool) setTool(null);
  });

  // 背景画像読み込み
  $("imageInput").addEventListener("change", async e => {
    const file = e.target.files[0];
    if (!file) return;
    const data = await readFile(file);
    await EditorCanvas.setBackground(data);
    state.background = data;
    commit();
    $("statusText").textContent = `${file.name} (${EditorCanvas.canvas.width} × ${EditorCanvas.canvas.height})`;
  });

  // テキスト追加
  $("addTextButton").addEventListener("click", () => {
    const text = $("textInput").value;
    if (!text.trim()) return;
    const l = LayerManager.addText(state, text, {
      fontFamily: $("fontFamilyInput").value,
      fontSize: Number($("fontSizeInput").value),
      color: $("textColorInput").value,
      strokeColor: $("strokeColorInput").value,
      strokeWidth: Number($("strokeWidthInput").value),
      textWobbleEnabled: false,
      textWobbleAmount: 5
    });
    // キャンバス中央付近に配置
    l.x = Math.round(EditorCanvas.canvas.width / 2);
    l.y = Math.round(EditorCanvas.canvas.height / 2);
    commit();
  });

  // 吹き出し追加
  if ($("addBalloonButton")) {
    $("addBalloonButton").addEventListener("click", () => {
      const bType = $("balloonTypeInput").value;
      const fillColor = $("balloonFillColorInput").value;
      const strokeColor = $("balloonStrokeColorInput").value;
      const l = LayerManager.addBalloon(state, {
        balloonType: bType,
        fillColor: fillColor,
        strokeColor: strokeColor
      });
      l.x = Math.round(EditorCanvas.canvas.width / 2);
      l.y = Math.round(EditorCanvas.canvas.height / 2);
      commit();
    });
  }

  // レイヤー順序変更ボタン
  if ($("layerToTopBtn")) {
    $("layerToTopBtn").addEventListener("click", () => {
      LayerManager.moveToTop(state);
      commit();
    });
  }
  if ($("layerUpBtn")) {
    $("layerUpBtn").addEventListener("click", () => {
      LayerManager.moveUp(state);
      commit();
    });
  }
  if ($("layerDownBtn")) {
    $("layerDownBtn").addEventListener("click", () => {
      LayerManager.moveDown(state);
      commit();
    });
  }
  if ($("layerToBottomBtn")) {
    $("layerToBottomBtn").addEventListener("click", () => {
      LayerManager.moveToBottom(state);
      commit();
    });
  }

  // 縦書き/横書き切り替え
  if ($("selectedWritingModeInput")) {
    $("selectedWritingModeInput").addEventListener("change", e => {
      const l = LayerManager.selected(state);
      if (!l) return;
      l.writingMode = e.target.value;
      commit();
    });
  }

  // 吹き出しプロパティリスナー群
  if ($("selectedBalloonTypeInput")) {
    $("selectedBalloonTypeInput").addEventListener("change", e => {
      const l = LayerManager.selected(state);
      if (!l || l.type !== "balloon") return;
      l.balloonType = e.target.value;
      const shapeNames = {
        roundRect: "角丸吹き出し",
        ellipse: "丸型吹き出し",
        cloud: "雲型吹き出し",
        burst: "叫び吹き出し",
        rect: "四角吹き出し"
      };
      l.name = shapeNames[l.balloonType] || "吹き出し";
      commit();
    });
  }

  if ($("balloonWidthInput")) {
    $("balloonWidthInput").addEventListener("input", e => {
      const l = LayerManager.selected(state);
      if (!l || l.type !== "balloon") return;
      l.width = Math.max(30, Number(e.target.value));
      EditorCanvas.draw(state);
    });
    $("balloonWidthInput").addEventListener("change", () => commit());
  }

  if ($("balloonHeightInput")) {
    $("balloonHeightInput").addEventListener("input", e => {
      const l = LayerManager.selected(state);
      if (!l || l.type !== "balloon") return;
      l.height = Math.max(30, Number(e.target.value));
      EditorCanvas.draw(state);
    });
    $("balloonHeightInput").addEventListener("change", () => commit());
  }

  if ($("selectedBalloonFillColorInput")) {
    $("selectedBalloonFillColorInput").addEventListener("input", e => {
      const l = LayerManager.selected(state);
      if (!l || l.type !== "balloon") return;
      l.fillColor = e.target.value;
      EditorCanvas.draw(state);
    });
    $("selectedBalloonFillColorInput").addEventListener("change", () => commit());
  }

  if ($("selectedBalloonStrokeColorInput")) {
    $("selectedBalloonStrokeColorInput").addEventListener("input", e => {
      const l = LayerManager.selected(state);
      if (!l || l.type !== "balloon") return;
      l.strokeColor = e.target.value;
      EditorCanvas.draw(state);
    });
    $("selectedBalloonStrokeColorInput").addEventListener("change", () => commit());
  }

  if ($("selectedBalloonStrokeWidthInput")) {
    $("selectedBalloonStrokeWidthInput").addEventListener("input", e => {
      const l = LayerManager.selected(state);
      if (!l || l.type !== "balloon") return;
      l.strokeWidth = Math.max(0, Number(e.target.value));
      EditorCanvas.draw(state);
    });
    $("selectedBalloonStrokeWidthInput").addEventListener("change", () => commit());
  }

  if ($("selectedBalloonRadiusInput")) {
    $("selectedBalloonRadiusInput").addEventListener("input", e => {
      const l = LayerManager.selected(state);
      if (!l || l.type !== "balloon") return;
      l.cornerRadius = Math.max(0, Number(e.target.value));
      EditorCanvas.draw(state);
    });
    $("selectedBalloonRadiusInput").addEventListener("change", () => commit());
  }

  if ($("balloonHasTailInput")) {
    $("balloonHasTailInput").addEventListener("change", e => {
      const l = LayerManager.selected(state);
      if (!l || l.type !== "balloon") return;
      l.hasTail = e.target.checked;
      $("balloonTailWidthWrap").style.display = l.hasTail ? "block" : "none";
      commit();
    });
  }

  if ($("balloonTailWidthInput")) {
    $("balloonTailWidthInput").addEventListener("input", e => {
      const l = LayerManager.selected(state);
      if (!l || l.type !== "balloon") return;
      const val = Number(e.target.value);
      l.tailBaseWidth = val;
      $("balloonTailWidthDisplay").textContent = `${val}px`;
      EditorCanvas.draw(state);
    });
    $("balloonTailWidthInput").addEventListener("change", () => commit());
  }

  // 選択レイヤーのプロパティ変更イベント
  $("selectedTextInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.text = e.target.value;
    l.name = (l.text.replace(/\r?\n/g, " ").slice(0, 24) || "文字");
    EditorCanvas.draw(state);
    LayerManager.renderList(state);
  });
  $("selectedTextInput").addEventListener("change", () => commit());

  $("posXInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.x = Number(e.target.value);
    EditorCanvas.draw(state);
  });
  $("posXInput").addEventListener("change", () => commit());

  $("posYInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.y = Number(e.target.value);
    EditorCanvas.draw(state);
  });
  $("posYInput").addEventListener("change", () => commit());

  $("scaleInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.scale = val;
    l.scaleX = val;
    l.scaleY = val;
    $("scaleDisplay").textContent = val.toFixed(2);
    $("scaleXInput").value = val.toFixed(2);
    $("scaleYInput").value = val.toFixed(2);
    EditorCanvas.draw(state);
  });
  $("scaleInput").addEventListener("change", () => commit());

  $("scaleXInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.scaleX = Number(e.target.value);
    EditorCanvas.draw(state);
  });
  $("scaleXInput").addEventListener("change", () => commit());

  $("scaleYInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.scaleY = Number(e.target.value);
    EditorCanvas.draw(state);
  });
  $("scaleYInput").addEventListener("change", () => commit());

  $("rotationInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.rotation = val;
    $("rotationDisplay").textContent = `${val}°`;
    EditorCanvas.draw(state);
  });
  $("rotationInput").addEventListener("change", () => commit());

  $("skewXInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.skewX = val;
    $("skewXDisplay").textContent = `${val}°`;
    EditorCanvas.draw(state);
  });
  $("skewXInput").addEventListener("change", () => commit());

  $("skewYInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.skewY = val;
    $("skewYDisplay").textContent = `${val}°`;
    EditorCanvas.draw(state);
  });
  $("skewYInput").addEventListener("change", () => commit());

  // 台形補正コントロール
  $("perspectiveEnable").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.perspective.enabled = e.target.checked;
    $("perspectiveControls").style.display = l.perspective.enabled ? "block" : "none";
    commit();
  });

  $("perspectivePinMode").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.perspective.pinMode = e.target.checked;
    EditorCanvas.draw(state);
  });

  $("trapHInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.perspective.trapH = val;
    l.perspective.corners = null; // スライダー操作時は個別ピン指定をクリアして台形計算を優先
    $("trapHDisplay").textContent = `${val}%`;
    EditorCanvas.draw(state);
  });
  $("trapHInput").addEventListener("change", () => commit());

  $("trapVInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.perspective.trapV = val;
    l.perspective.corners = null;
    $("trapVDisplay").textContent = `${val}%`;
    EditorCanvas.draw(state);
  });
  $("trapVInput").addEventListener("change", () => commit());

  $("resetPerspectiveButton").addEventListener("click", () => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.perspective.trapH = 0;
    l.perspective.trapV = 0;
    l.perspective.corners = null;
    $("trapHInput").value = 0;
    $("trapHDisplay").textContent = "0%";
    $("trapVInput").value = 0;
    $("trapVDisplay").textContent = "0%";
    commit();
  });

  $("opacityInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.opacity = val / 100;
    $("opacityDisplay").textContent = `${val}%`;
    EditorCanvas.draw(state);
  });
  $("opacityInput").addEventListener("change", () => commit());

  $("selectedColorInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.color = e.target.value;
    EditorCanvas.draw(state);
  });
  $("selectedColorInput").addEventListener("change", () => commit());

  $("selectedStrokeColorInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.strokeColor = e.target.value;
    EditorCanvas.draw(state);
  });
  $("selectedStrokeColorInput").addEventListener("change", () => commit());

  $("selectedFontSizeInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.fontSize = Math.max(8, Number(e.target.value));
    EditorCanvas.draw(state);
  });
  $("selectedFontSizeInput").addEventListener("change", () => commit());

  $("selectedStrokeWidthInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.strokeWidth = Math.max(0, Number(e.target.value));
    EditorCanvas.draw(state);
  });
  $("selectedStrokeWidthInput").addEventListener("change", () => commit());

  // フォント変更イベント
  $("selectedFontFamilyInput").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.fontFamily = e.target.value;
    commit();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => EditorCanvas.draw(state));
    }
  });

  $("selectedFontWeightInput").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.fontWeight = e.target.value;
    commit();
  });

  $("fontItalicInput").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.fontStyle = e.target.checked ? "italic" : "normal";
    commit();
  });

  $("letterSpacingInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.letterSpacing = val;
    $("letterSpacingDisplay").textContent = `${val}px`;
    EditorCanvas.draw(state);
  });
  $("letterSpacingInput").addEventListener("change", () => commit());

  // 文字のゆらぎ設定
  $("textWobbleEnableInput").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l || l.type !== "text") return;

    l.textWobbleEnabled = e.target.checked;
    $("textWobbleControls").style.display = e.target.checked ? "block" : "none";
    commit();
  });

  $("textWobbleAmountInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l || l.type !== "text") return;

    const val = Number(e.target.value);
    l.textWobbleAmount = val;
    $("textWobbleAmountDisplay").textContent = val;
    EditorCanvas.draw(state);
  });

  $("textWobbleAmountInput").addEventListener("change", () => commit());

  // グラデーションイベント
  $("gradientEnable").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.gradient.enabled = e.target.checked;
    $("gradientControls").style.display = l.gradient.enabled ? "block" : "none";
    $("solidColorPanel").style.display = l.gradient.enabled ? "none" : "flex";
    commit();
  });

  $("gradientColor1Input").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.gradient.color1 = e.target.value;
    EditorCanvas.draw(state);
  });
  $("gradientColor1Input").addEventListener("change", () => commit());

  $("gradientColor2Input").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.gradient.color2 = e.target.value;
    EditorCanvas.draw(state);
  });
  $("gradientColor2Input").addEventListener("change", () => commit());

  $("gradientColor3Enable").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.gradient.color3Enabled = e.target.checked;
    $("gradientColor3Wrap").style.display = l.gradient.color3Enabled ? "block" : "none";
    commit();
  });

  $("gradientColor3Input").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.gradient.color3 = e.target.value;
    EditorCanvas.draw(state);
  });
  $("gradientColor3Input").addEventListener("change", () => commit());

  $("gradientRadialEnable").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.gradient.radial = e.target.checked;
    $("gradientAngleWrap").style.display = l.gradient.radial ? "none" : "block";
    commit();
  });

  $("gradientAngleInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.gradient.angle = val;
    $("gradientAngleDisplay").textContent = `${val}°`;
    EditorCanvas.draw(state);
  });
  $("gradientAngleInput").addEventListener("change", () => commit());

  function setGradientAngle(deg) {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.gradient.radial = false;
    l.gradient.angle = deg;
    $("gradientRadialEnable").checked = false;
    $("gradientAngleWrap").style.display = "block";
    $("gradientAngleInput").value = deg;
    $("gradientAngleDisplay").textContent = `${deg}°`;
    commit();
  }

  if ($("gradAngleTopBtn")) $("gradAngleTopBtn").addEventListener("click", () => setGradientAngle(90));
  if ($("gradAngleBottomBtn")) $("gradAngleBottomBtn").addEventListener("click", () => setGradientAngle(270));
  if ($("gradAngleRightBtn")) $("gradAngleRightBtn").addEventListener("click", () => setGradientAngle(0));
  if ($("gradAngleLeftBtn")) $("gradAngleLeftBtn").addEventListener("click", () => setGradientAngle(180));
  if ($("gradAngleDiagBtn")) $("gradAngleDiagBtn").addEventListener("click", () => setGradientAngle(45));

  // グラデーション配色プリセットボタン
  document.querySelectorAll(".grad-quick-palettes .palette-btn[data-c1][data-c2]").forEach(pbtn => {
    pbtn.addEventListener("click", () => {
      const l = LayerManager.selected(state);
      if (!l) return;
      l.gradient.enabled = true;
      l.gradient.color1 = pbtn.dataset.c1;
      l.gradient.color2 = pbtn.dataset.c2;
      l.gradient.color3Enabled = !!pbtn.dataset.c3;

      if (pbtn.dataset.c3) {
        l.gradient.color3 = pbtn.dataset.c3;
      }
      commit();
    });
  });

  // 外側縁取り (2重袋文字)
  $("stroke2Enable").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.stroke2.enabled = e.target.checked;
    $("stroke2Controls").style.display = l.stroke2.enabled ? "flex" : "none";
    commit();
  });

  $("selectedStroke2ColorInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.stroke2.color = e.target.value;
    EditorCanvas.draw(state);
  });
  $("selectedStroke2ColorInput").addEventListener("change", () => commit());

  $("selectedStroke2WidthInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.stroke2.width = Math.max(0, Number(e.target.value));
    EditorCanvas.draw(state);
  });
  $("selectedStroke2WidthInput").addEventListener("change", () => commit());

  // 第3外側縁取り (3重袋文字)
  $("stroke3Enable").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.stroke3.enabled = e.target.checked;
    $("stroke3Controls").style.display = l.stroke3.enabled ? "flex" : "none";
    commit();
  });

  $("selectedStroke3ColorInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.stroke3.color = e.target.value;
    EditorCanvas.draw(state);
  });
  $("selectedStroke3ColorInput").addEventListener("change", () => commit());

  $("selectedStroke3WidthInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.stroke3.width = Math.max(0, Number(e.target.value));
    EditorCanvas.draw(state);
  });
  $("selectedStroke3WidthInput").addEventListener("change", () => commit());

  // テクスチャ・パターンイベント
  $("patternEnable").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.pattern.enabled = e.target.checked;
    $("patternControls").style.display = l.pattern.enabled ? "block" : "none";
    commit();
  });

  $("patternTypeInput").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.pattern.type = e.target.value;
    commit();
  });

  $("patternColorInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.pattern.color = e.target.value;
    EditorCanvas.draw(state);
  });
  $("patternColorInput").addEventListener("change", () => commit());

  $("patternOpacityInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.pattern.opacity = val;
    $("patternOpacityDisplay").textContent = `${val}%`;
    EditorCanvas.draw(state);
  });
  $("patternOpacityInput").addEventListener("change", () => commit());

  // 立体 (3D) イベント
  $("threeDEnable").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.threeD.enabled = e.target.checked;
    $("threeDControls").style.display = l.threeD.enabled ? "block" : "none";
    commit();
  });

  $("threeDDepthInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.threeD.depth = val;
    $("threeDDepthDisplay").textContent = `${val}px`;
    EditorCanvas.draw(state);
  });
  $("threeDDepthInput").addEventListener("change", () => commit());

  $("threeDColorInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.threeD.color = e.target.value;
    EditorCanvas.draw(state);
  });
  $("threeDColorInput").addEventListener("change", () => commit());

  $("threeDDirectionInput").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.threeD.direction = e.target.value;
    commit();
  });

  // 影 (シャドウ) イベント
  $("shadowEnable").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.shadow.enabled = e.target.checked;
    $("shadowControls").style.display = l.shadow.enabled ? "block" : "none";
    commit();
  });

  $("shadowColorInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.shadow.color = e.target.value;
    EditorCanvas.draw(state);
  });
  $("shadowColorInput").addEventListener("change", () => commit());

  $("shadowDistInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.shadow.distance = val;
    $("shadowDistDisplay").textContent = `${val}px`;
    EditorCanvas.draw(state);
  });
  $("shadowDistInput").addEventListener("change", () => commit());

  $("shadowBlurInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.shadow.blur = val;
    $("shadowBlurDisplay").textContent = `${val}px`;
    EditorCanvas.draw(state);
  });
  $("shadowBlurInput").addEventListener("change", () => commit());

  // 影の8方向選択ボタン
  document.querySelectorAll(".dir-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const l = LayerManager.selected(state);
      if (!l) return;
      const dir = btn.dataset.dir;
      l.shadow.direction = dir;
      document.querySelectorAll(".dir-btn").forEach(b => b.classList.toggle("active", b === btn));
      commit();
    });
  });

  // ネオン・光彩イベント
  $("glowEnable").addEventListener("change", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.glow.enabled = e.target.checked;
    $("glowControls").style.display = l.glow.enabled ? "flex" : "none";
    commit();
  });

  $("glowColorInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    l.glow.color = e.target.value;
    EditorCanvas.draw(state);
  });
  $("glowColorInput").addEventListener("change", () => commit());

  $("glowRadiusInput").addEventListener("input", e => {
    const l = LayerManager.selected(state);
    if (!l) return;
    const val = Number(e.target.value);
    l.glow.radius = val;
    $("glowRadiusDisplay").textContent = `${val}px`;
    EditorCanvas.draw(state);
  });
  $("glowRadiusInput").addEventListener("change", () => commit());

  // 装飾プリセットギャラリーの初期化
  function initPresetsGallery() {
    const gallery = $("stylePresetsGallery");
    if (!gallery) return;
    gallery.replaceChildren();

    LayerManager.presets.forEach(p => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-btn";
      btn.title = p.label;

      const preview = document.createElement("div");
      preview.className = "preset-preview";
      preview.textContent = p.previewText || "A";
      if (p.previewStyle) {
        preview.style.cssText = p.previewStyle;
      }

      const label = document.createElement("div");
      label.className = "preset-label";
      label.textContent = p.label;

      btn.append(preview, label);
      btn.addEventListener("click", () => {
        const l = LayerManager.selected(state);
        if (!l) return;
        p.apply(l);
        commit();
      });

      gallery.appendChild(btn);
    });
  }
  initPresetsGallery();

  $("deleteLayerButton").addEventListener("click", () => {
    if (!LayerManager.selected(state)) return;
    LayerManager.removeSelected(state);
    commit();
  });

  // Topbar ボタン
  $("undoButton").addEventListener("click", () => {
    const s = EditorHistory.undo(snapshot());
    if (s) restore(s);
  });
  $("redoButton").addEventListener("click", () => {
    const s = EditorHistory.redo(snapshot());
    if (s) restore(s);
  });
  $("newProjectButton").addEventListener("click", () => {
    if (!confirm("現在の編集状態を破棄して新規作成しますか？")) return;
    restore({ name: "", layers: [], selectedLayerId: null, background: null });
    EditorCanvas.setBackground(blankImage());
    EditorHistory.restore([], []);
  });
  $("exportButton").addEventListener("click", () => EditorCanvas.exportPNG());

  // キャンバスマウス座標変換
  function canvasPoint(e) {
    const r = c.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * c.width / r.width,
      y: (e.clientY - r.top) * c.height/ r.height
    };
  }

  // キャンバス上の直接インライン文字編集
  const inlineEditor = $("inlineTextEditor");
  let activeEditingLayer = null;

  function openInlineEditor(layer) {
    if (!layer || layer.type !== "text") return;
    activeEditingLayer = layer;
    const wrap = $("canvasWrap");
    const wrapRect = wrap.getBoundingClientRect();
    const cRect = c.getBoundingClientRect();

    const scaleX = cRect.width / c.width;
    const scaleY = cRect.height / c.height;

    const screenX = (cRect.left - wrapRect.left) + layer.x * scaleX;
    const screenY = (cRect.top - wrapRect.top) + layer.y * scaleY;

    inlineEditor.value = layer.text || "";
    inlineEditor.style.left = `${Math.round(screenX)}px`;
    inlineEditor.style.top = `${Math.round(screenY)}px`;
    inlineEditor.style.transform = "translate(-50%, -50%)";
    inlineEditor.style.display = "block";
    inlineEditor.style.fontFamily = layer.fontFamily || "sans-serif";
    inlineEditor.style.fontStyle = layer.fontStyle || "normal";
    inlineEditor.style.fontWeight = layer.fontWeight || "normal";
    inlineEditor.style.letterSpacing = `${layer.letterSpacing || 0}px`;
    inlineEditor.style.fontSize = `${Math.max(14, Math.min(36, Math.round(layer.fontSize * scaleY * (layer.scale || 1))))}px`;

    inlineEditor.focus();
    inlineEditor.select();
  }

  function closeInlineEditor(saveChanges = true) {
    if (!activeEditingLayer) return;
    if (saveChanges) {
      activeEditingLayer.text = inlineEditor.value;
      activeEditingLayer.name = (activeEditingLayer.text.replace(/\r?\n/g, " ").slice(0, 24) || "文字");
      refresh();
      commit();
    }
    inlineEditor.style.display = "none";
    activeEditingLayer = null;
  }

  if (inlineEditor) {
    inlineEditor.addEventListener("input", () => {
      if (!activeEditingLayer) return;
      activeEditingLayer.text = inlineEditor.value;
      activeEditingLayer.name = (activeEditingLayer.text.replace(/\r?\n/g, " ").slice(0, 24) || "文字");
      $("selectedTextInput").value = activeEditingLayer.text;
      EditorCanvas.draw(state);
      LayerManager.renderList(state);
    });

    inlineEditor.addEventListener("keydown", e => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        closeInlineEditor(true);
      } else if (e.key === "Escape") {
        closeInlineEditor(false);
      }
    });

    inlineEditor.addEventListener("blur", () => {
      closeInlineEditor(true);
    });
  }

  c.addEventListener("dblclick", e => {
    const p = canvasPoint(e);
    const hit = EditorCanvas.hitTest(state, p);
    if (hit && hit.layer && hit.layer.type === "text") {
      state.selectedLayerId = hit.layer.id;
      refresh();
      openInlineEditor(hit.layer);
    }
  });

  // マウスホバー時のカーソル変更
  c.addEventListener("pointermove", e => {
    if (dragging) return;
    const p = canvasPoint(e);
    const hit = EditorCanvas.hitTest(state, p);
    if (!hit) {
      c.style.cursor = "default";
      return;
    }
    if (hit.type === "rotate") {
      c.style.cursor = "grab";
    } else if (hit.type === "balloon_tail") {
      c.style.cursor = "crosshair";
    } else if (hit.type.startsWith("pin_")) {
      c.style.cursor = "crosshair";
    } else if (hit.type === "scale_tl" || hit.type === "scale_br") {
      c.style.cursor = "nwse-resize";
    } else if (hit.type === "scale_tr" || hit.type === "scale_bl") {
      c.style.cursor = "nesw-resize";
    } else if (hit.type === "scale_t" || hit.type === "scale_b") {
      c.style.cursor = "ns-resize";
    } else if (hit.type === "scale_r" || hit.type === "scale_l") {
      c.style.cursor = "ew-resize";
    } else if (hit.type === "move") {
      c.style.cursor = "move";
    } else if (hit.type === "select") {
      c.style.cursor = "pointer";
    } else {
      c.style.cursor = "default";
    }
  });

  // ポインターダウン（ドラッグ開始）
  c.addEventListener("pointerdown", e => {
    closeInlineEditor(true);
    const p = canvasPoint(e);
    const hit = EditorCanvas.hitTest(state, p);

    if (!hit) {
      // 背景クリックで選択解除
      if (state.selectedLayerId !== null) {
        state.selectedLayerId = null;
        refresh();
      }
      return;
    }

    if (hit.type === "select") {
      state.selectedLayerId = hit.layer.id;
      refresh();
      // そのまま移動ドラッグを開始
      dragging = true;
      dragMode = "move";
      dragStart = {
        p,
        lx: hit.layer.x,
        ly: hit.layer.y
      };
      c.setPointerCapture(e.pointerId);
      return;
    }

    const l = hit.layer;
    state.selectedLayerId = l.id;
    dragging = true;
    dragMode = hit.type;
    c.setPointerCapture(e.pointerId);

    const metrics = EditorCanvas.getLayerMetrics(l);

    if (dragMode === "move") {
      dragStart = {
        p,
        lx: l.x,
        ly: l.y
      };
    } else if (dragMode === "rotate") {
      const center = metrics.center;
      const startAngle = Math.atan2(p.y - center.y, p.x - center.x) * 180 / Math.PI;
      dragStart = {
        p,
        center,
        startAngle,
        startRot: l.rotation || 0
      };
      c.style.cursor = "grabbing";
    } else if (dragMode.startsWith("scale_")) {
      const center = metrics.center;
      const startDist = Math.max(10, Math.sqrt((p.x - center.x) ** 2 + (p.y - center.y) ** 2));
      dragStart = {
        p,
        center,
        startDist,
        startScale: l.scale || 1,
        startScaleX: l.scaleX !== undefined ? l.scaleX : (l.scale || 1),
        startScaleY: l.scaleY !== undefined ? l.scaleY : (l.scale || 1),
        corner: hit.corner,
        edge: hit.edge
      };
    } else if (dragMode.startsWith("pin_")) {
      const idx = hit.cornerIndex;
      // 現在のローカルコーナーがなければ確定
      if (!l.perspective.corners || l.perspective.corners.length !== 4) {
        l.perspective.corners = metrics.localCorners.map(c => ({ x: c.x, y: c.y }));
      }
      dragStart = {
        p,
        cornerIndex: idx,
        w: metrics.w,
        h: metrics.h
      };
    } else if (dragMode === "balloon_tail") {
      dragStart = {
        p,
        w: metrics.w,
        h: metrics.h
      };
      c.style.cursor = "crosshair";
    }
  });

  // ポインター移動（ドラッグ中）
  c.addEventListener("pointermove", e => {
    if (!dragging || !dragMode) return;
    const p = canvasPoint(e);
    const l = LayerManager.selected(state);
    if (!l) return;

    if (dragMode === "move") {
      l.x = Math.round(dragStart.lx + (p.x - dragStart.p.x));
      l.y = Math.round(dragStart.ly + (p.y - dragStart.p.y));
      EditorCanvas.draw(state);
      syncControls();
    } else if (dragMode === "balloon_tail") {
      const loc = EditorCanvas.worldToLocalPoint(l, p.x, p.y, dragStart.w, dragStart.h);
      l.tailTip = {
        x: Math.round(loc.x - dragStart.w / 2),
        y: Math.round(loc.y - dragStart.h / 2)
      };
      EditorCanvas.draw(state);
      syncControls();
    } else if (dragMode === "rotate") {
      const currentAngle = Math.atan2(p.y - dragStart.center.y, p.x - dragStart.center.x) * 180 / Math.PI;
      let diff = currentAngle - dragStart.startAngle;
      let newRot = dragStart.startRot + diff;

      // -180 〜 180 に正規化
      newRot = ((newRot + 180) % 360 + 360) % 360 - 180;
      if (e.shiftKey) {
        // Shiftキーで15度スナップ
        newRot = Math.round(newRot / 15) * 15;
      }
      l.rotation = Math.round(newRot);
      EditorCanvas.draw(state);
      syncControls();
    } else if (dragMode.startsWith("scale_")) {
      const center = dragStart.center;
      const currentDist = Math.max(10, Math.sqrt((p.x - center.x) ** 2 + (p.y - center.y) ** 2));
      const ratio = currentDist / dragStart.startDist;

      if (dragStart.corner) {
        // 四隅ドラッグ：アスペクト比維持の拡大縮小
        const newScale = Math.max(0.1, Math.min(10, dragStart.startScale * ratio));
        l.scale = Number(newScale.toFixed(2));
        l.scaleX = Number((dragStart.startScaleX * ratio).toFixed(2));
        l.scaleY = Number((dragStart.startScaleY * ratio).toFixed(2));
      } else if (dragStart.edge === "t" || dragStart.edge === "b") {
        // 上下辺ドラッグ：Y方向スケーリング
        const newSy = Math.max(0.1, Math.min(10, dragStart.startScaleY * ratio));
        l.scaleY = Number(newSy.toFixed(2));
        l.scale = Number(((l.scaleX + l.scaleY) / 2).toFixed(2));
      } else if (dragStart.edge === "l" || dragStart.edge === "r") {
        // 左右辺ドラッグ：X方向スケーリング
        const newSx = Math.max(0.1, Math.min(10, dragStart.startScaleX * ratio));
        l.scaleX = Number(newSx.toFixed(2));
        l.scale = Number(((l.scaleX + l.scaleY) / 2).toFixed(2));
      }
      EditorCanvas.draw(state);
      syncControls();
    } else if (dragMode.startsWith("pin_")) {
      // 台形補正ピンのドラッグ
      const idx = dragStart.cornerIndex;
      const loc = EditorCanvas.worldToLocalPoint(l, p.x, p.y, dragStart.w, dragStart.h);
      l.perspective.corners[idx] = { x: Math.round(loc.x), y: Math.round(loc.y) };
      l.perspective.enabled = true;
      EditorCanvas.draw(state);
      syncControls();
    }
  });

  // ポインターアップ（ドラッグ終了）
  c.addEventListener("pointerup", e => {
    if (dragging) {
      dragging = false;
      dragMode = null;
      dragStart = null;
      commit();
    }
  });

  c.addEventListener("pointercancel", () => {
    dragging = false;
    dragMode = null;
    dragStart = null;
  });

  function readFile(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  async function loadImageFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const imageUrl = params.get("image");
    if (!imageUrl) return false;

    const response = await fetch(imageUrl);
    if (!response.ok) {
      throw new Error("画像の取得に失敗しました。");
    }

    const blob = await response.blob();
    const fileName = imageUrl.split("/").pop().split("?")[0] || "image";
    const file = new File([blob], fileName, {
      type: blob.type || "image/png"
    });

    const data = await readFile(file);
    await EditorCanvas.setBackground(data);

    state.background = data;
    commit();

    $("statusText").textContent =
      `${file.name} (${EditorCanvas.canvas.width} × ${EditorCanvas.canvas.height})`;

    return true;
  }

  function blankImage() {
    const bc = document.createElement("canvas");
    bc.width = 1000;
    bc.height = 700;
    const bctx = bc.getContext("2d");
    bctx.fillStyle = "#ffffff";
    bctx.fillRect(0, 0, bc.width, bc.height);
    return bc.toDataURL();
  }


  // 初期化処理
  lastSnapshot = snapshot();

  loadCustomFonts().then(() => {
    refresh();
  });

  refresh();

  (async () => {
    try {
      const loaded = await loadImageFromUrl();

      if (!loaded) {
        await EditorCanvas.setBackground(blankImage());
        refresh();
      }
    } catch (error) {
      console.error("画像読み込みに失敗しました:", error);
      alert("画像を読み込めませんでした。");

      await EditorCanvas.setBackground(blankImage());
      refresh();
    }
  })();

  // ページ離脱時の確認ダイアログ
  window.addEventListener("beforeunload", event => {
    event.preventDefault();
    event.returnValue = true;
  });

  // Webフォント読み込み遅延対策（ダウンロード完了時に再描画）
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      refresh();
    });
  }

  return { refresh, restore, state };
})();

