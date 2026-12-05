function createLayerId() {
  if (crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === "x" ? r : (r & 3 | 8)).toString(16);
  });
}

window.LayerManager = {
  // 装飾プリセット一覧
  presets: [
    {
      id: "standard",
      label: "標準",
      previewText: "A",
      previewStyle: "color:#fff; text-shadow:0 0 2px #000;",
      apply(l) {
        l.color = "#ffffff";
        l.strokeColor = "#222222";
        l.strokeWidth = 2;
        l.stroke2.enabled = false;
        l.gradient.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = false;
        l.glow.enabled = false;
      }
    },
    {
      id: "gold3d",
      label: "ゴールド立体",
      previewText: "金",
      previewStyle: "background:linear-gradient(#ffee55,#ff8800); -webkit-background-clip:text; -webkit-text-fill-color:transparent; filter:drop-shadow(2px 2px 0 #663300); font-weight:900;",
      apply(l) {
        l.fontWeight = "900";
        l.gradient.enabled = true;
        l.gradient.color1 = "#ffea6c";
        l.gradient.color2 = "#e68a00";
        l.gradient.angle = 90;
        l.gradient.radial = false;
        l.strokeColor = "#441c00";
        l.strokeWidth = 3;
        l.stroke2.enabled = false;
        l.threeD.enabled = true;
        l.threeD.depth = 8;
        l.threeD.direction = "br";
        l.threeD.color = "#552200";
        l.shadow.enabled = true;
        l.shadow.distance = 10;
        l.shadow.blur = 8;
        l.shadow.direction = "br";
        l.shadow.color = "#000000";
        l.glow.enabled = false;
      }
    },
    {
      id: "neonPink",
      label: "ネオン",
      previewText: "光",
      previewStyle: "color:#ff2a85; text-shadow:0 0 6px #ff0077, 0 0 12px #ff0077; font-weight:bold;",
      apply(l) {
        l.color = "#ffffff";
        l.strokeColor = "#ff007f";
        l.strokeWidth = 3;
        l.stroke2.enabled = false;
        l.gradient.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = false;
        l.glow.enabled = true;
        l.glow.color = "#ff007f";
        l.glow.radius = 20;
      }
    },
    {
      id: "cyberCyan",
      label: "サイバー",
      previewText: "電",
      previewStyle: "color:#00ffff; text-shadow:0 0 8px #0088ff; font-weight:900;",
      apply(l) {
        l.gradient.enabled = true;
        l.gradient.color1 = "#a6ffff";
        l.gradient.color2 = "#0077ff";
        l.gradient.angle = 90;
        l.gradient.radial = false;
        l.strokeColor = "#002b55";
        l.strokeWidth = 2;
        l.stroke2.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = true;
        l.shadow.distance = 6;
        l.shadow.blur = 10;
        l.shadow.direction = "b";
        l.shadow.color = "#001133";
        l.glow.enabled = true;
        l.glow.color = "#00e5ff";
        l.glow.radius = 16;
      }
    },
    {
      id: "youtubeRed",
      label: "YouTube風",
      previewText: "爆",
      previewStyle: "color:#fff; text-shadow:1px 1px 0 #f00, -1px -1px 0 #f00, 2px 2px 0 #000; font-weight:900;",
      apply(l) {
        l.fontWeight = "900";
        l.color = "#ffffff";
        l.gradient.enabled = false;
        l.strokeColor = "#e60012";
        l.strokeWidth = 7;
        l.stroke2.enabled = true;
        l.stroke2.color = "#000000";
        l.stroke2.width = 12;
        l.threeD.enabled = false;
        l.shadow.enabled = true;
        l.shadow.distance = 6;
        l.shadow.blur = 4;
        l.shadow.direction = "br";
        l.shadow.color = "#000000";
        l.glow.enabled = false;
      }
    },
    {
      id: "popComic",
      label: "ポップ",
      previewText: "祭",
      previewStyle: "color:#ffea00; text-shadow:2px 2px 0 #000; font-weight:900;",
      apply(l) {
        l.color = "#ffdd00";
        l.gradient.enabled = false;
        l.strokeColor = "#111111";
        l.strokeWidth = 4;
        l.stroke2.enabled = false;
        l.threeD.enabled = true;
        l.threeD.depth = 6;
        l.threeD.direction = "br";
        l.threeD.color = "#111111";
        l.shadow.enabled = true;
        l.shadow.distance = 7;
        l.shadow.blur = 0;
        l.shadow.direction = "br";
        l.shadow.color = "#ff0055";
        l.glow.enabled = false;
      }
    },
    {
      id: "silver3d",
      label: "白銀立体",
      previewText: "銀",
      previewStyle: "background:linear-gradient(#ffffff,#888888); -webkit-background-clip:text; -webkit-text-fill-color:transparent; filter:drop-shadow(2px 2px 0 #333); font-weight:bold;",
      apply(l) {
        l.fontWeight = "bold";
        l.gradient.enabled = true;
        l.gradient.color1 = "#ffffff";
        l.gradient.color2 = "#a0aab8";
        l.gradient.angle = 90;
        l.gradient.radial = false;
        l.strokeColor = "#222933";
        l.strokeWidth = 2;
        l.stroke2.enabled = false;
        l.threeD.enabled = true;
        l.threeD.depth = 7;
        l.threeD.direction = "br";
        l.threeD.color = "#1d232a";
        l.shadow.enabled = true;
        l.shadow.distance = 8;
        l.shadow.blur = 6;
        l.shadow.direction = "br";
        l.shadow.color = "#000000";
        l.glow.enabled = false;
      }
    },
    {
      id: "sunset",
      label: "夕焼け",
      previewText: "夕",
      previewStyle: "background:linear-gradient(#ff6600,#9900cc); -webkit-background-clip:text; -webkit-text-fill-color:transparent; font-weight:900;",
      apply(l) {
        l.fontWeight = "900";
        l.gradient.enabled = true;
        l.gradient.color1 = "#ff7700";
        l.gradient.color2 = "#8800bb";
        l.gradient.angle = 90;
        l.gradient.radial = false;
        l.strokeColor = "#ffffff";
        l.strokeWidth = 3;
        l.stroke2.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = true;
        l.shadow.distance = 6;
        l.shadow.blur = 8;
        l.shadow.direction = "b";
        l.shadow.color = "#330033";
        l.glow.enabled = false;
      }
    },
    {
      id: "fireGlow",
      label: "炎・熱血",
      previewText: "炎",
      previewStyle: "color:#ff2200; text-shadow:0 0 6px #ff8800; font-weight:900;",
      apply(l) {
        l.fontWeight = "900";
        l.gradient.enabled = true;
        l.gradient.color1 = "#ffff33";
        l.gradient.color2 = "#ee1100";
        l.gradient.angle = 90;
        l.gradient.radial = false;
        l.strokeColor = "#330000";
        l.strokeWidth = 4;
        l.stroke2.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = false;
        l.glow.enabled = true;
        l.glow.color = "#ff5500";
        l.glow.radius = 18;
      }
    },
    {
      id: "emerald3d",
      label: "エメラルド",
      previewText: "碧",
      previewStyle: "background:linear-gradient(#00ffaa,#008855); -webkit-background-clip:text; -webkit-text-fill-color:transparent; font-weight:bold;",
      apply(l) {
        l.fontWeight = "900";
        l.gradient.enabled = true;
        l.gradient.color1 = "#55ffcc";
        l.gradient.color2 = "#008844";
        l.gradient.angle = 90;
        l.gradient.radial = false;
        l.strokeColor = "#003318";
        l.strokeWidth = 3;
        l.stroke2.enabled = false;
        l.threeD.enabled = true;
        l.threeD.depth = 6;
        l.threeD.direction = "b";
        l.threeD.color = "#002a14";
        l.shadow.enabled = true;
        l.shadow.distance = 6;
        l.shadow.blur = 6;
        l.shadow.direction = "br";
        l.shadow.color = "#000000";
        l.glow.enabled = false;
      }
    },
    {
      id: "darkCinema",
      label: "シネマ",
      previewText: "影",
      previewStyle: "color:#fff; text-shadow:4px 4px 6px #000; font-family:'Bebas Neue',sans-serif;",
      apply(l) {
        l.fontWeight = "normal";
        l.color = "#f0f0f0";
        l.gradient.enabled = false;
        l.strokeWidth = 0;
        l.stroke2.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = true;
        l.shadow.distance = 12;
        l.shadow.blur = 10;
        l.shadow.direction = "br";
        l.shadow.color = "#000000";
        l.glow.enabled = false;
      }
    },
    {
      id: "mintSweet",
      label: "パステル",
      previewText: "爽",
      previewStyle: "color:#00e5a3; text-shadow:0 0 3px #fff; font-weight:bold;",
      apply(l) {
        l.fontWeight = "normal";
        l.fontStyle = "normal";
        l.color = "#00d494";
        l.gradient.enabled = false;
        l.strokeColor = "#ffffff";
        l.strokeWidth = 6;
        l.stroke2.enabled = true;
        l.stroke2.color = "#b2f5ea";
        l.stroke2.width = 10;
        l.stroke3.enabled = false;
        l.pattern.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = true;
        l.shadow.distance = 5;
        l.shadow.blur = 6;
        l.shadow.direction = "br";
        l.shadow.color = "#004d40";
        l.glow.enabled = false;
      }
    },
    {
      id: "rainbow",
      label: "レインボー",
      previewText: "虹",
      previewStyle: "background:linear-gradient(90deg,#ff0000,#ffff00,#00e5ff,#ff00ff); -webkit-background-clip:text; -webkit-text-fill-color:transparent; font-weight:900;",
      apply(l) {
        l.fontWeight = "900";
        l.fontStyle = "normal";
        l.gradient.enabled = true;
        l.gradient.color1 = "#ff007f";
        l.gradient.color2 = "#00e5ff";
        l.gradient.color3Enabled = true;
        l.gradient.color3 = "#ffea00";
        l.gradient.angle = 0;
        l.gradient.radial = false;
        l.strokeColor = "#ffffff";
        l.strokeWidth = 3;
        l.stroke2.enabled = true;
        l.stroke2.color = "#220044";
        l.stroke2.width = 7;
        l.stroke3.enabled = false;
        l.pattern.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = true;
        l.shadow.distance = 6;
        l.shadow.blur = 8;
        l.shadow.direction = "br";
        l.shadow.color = "#000000";
        l.glow.enabled = false;
      }
    },
    {
      id: "superSale",
      label: "特売セール",
      previewText: "安",
      previewStyle: "color:#ffff00; text-shadow:1px 1px 0 #e00, -1px -1px 0 #e00, 2px 2px 0 #000; font-weight:900;",
      apply(l) {
        l.fontWeight = "900";
        l.fontStyle = "normal";
        l.letterSpacing = 2;
        l.color = "#ffff00";
        l.gradient.enabled = false;
        l.strokeColor = "#e60012";
        l.strokeWidth = 6;
        l.stroke2.enabled = true;
        l.stroke2.color = "#ffffff";
        l.stroke2.width = 11;
        l.stroke3.enabled = true;
        l.stroke3.color = "#000000";
        l.stroke3.width = 17;
        l.pattern.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = true;
        l.shadow.distance = 8;
        l.shadow.blur = 2;
        l.shadow.direction = "br";
        l.shadow.color = "#000000";
        l.glow.enabled = false;
      }
    },
    {
      id: "chromeMirror",
      label: "クローム",
      previewText: "鏡",
      previewStyle: "background:linear-gradient(#ffffff 40%,#778899 45%,#ffffff 55%,#334455); -webkit-background-clip:text; -webkit-text-fill-color:transparent; font-weight:900;",
      apply(l) {
        l.fontWeight = "900";
        l.fontStyle = "italic";
        l.gradient.enabled = true;
        l.gradient.color1 = "#ffffff";
        l.gradient.color2 = "#2c3e50";
        l.gradient.color3Enabled = true;
        l.gradient.color3 = "#a1c4fd";
        l.gradient.angle = 90;
        l.gradient.radial = false;
        l.strokeColor = "#0f172a";
        l.strokeWidth = 3;
        l.stroke2.enabled = true;
        l.stroke2.color = "#cbd5e1";
        l.stroke2.width = 6;
        l.stroke3.enabled = false;
        l.pattern.enabled = false;
        l.threeD.enabled = true;
        l.threeD.depth = 7;
        l.threeD.direction = "br";
        l.threeD.color = "#090d16";
        l.shadow.enabled = true;
        l.shadow.distance = 9;
        l.shadow.blur = 6;
        l.shadow.direction = "br";
        l.shadow.color = "#000000";
        l.glow.enabled = false;
      }
    },
    {
      id: "japanGold",
      label: "和風・漆金",
      previewText: "雅",
      previewStyle: "color:#d4af37; text-shadow:2px 2px 0 #000; font-family:'Shippori Mincho',serif; font-weight:bold;",
      apply(l) {
        l.fontWeight = "bold";
        l.fontStyle = "normal";
        l.letterSpacing = 6;
        l.gradient.enabled = true;
        l.gradient.color1 = "#ffe066";
        l.gradient.color2 = "#997300";
        l.gradient.color3Enabled = true;
        l.gradient.color3 = "#fff2a3";
        l.gradient.angle = 45;
        l.gradient.radial = false;
        l.strokeColor = "#1a1200";
        l.strokeWidth = 2;
        l.stroke2.enabled = true;
        l.stroke2.color = "#3d2b00";
        l.stroke2.width = 5;
        l.stroke3.enabled = false;
        l.pattern.enabled = false;
        l.threeD.enabled = true;
        l.threeD.depth = 4;
        l.threeD.direction = "b";
        l.threeD.color = "#110b00";
        l.shadow.enabled = true;
        l.shadow.distance = 8;
        l.shadow.blur = 8;
        l.shadow.direction = "br";
        l.shadow.color = "#000000";
        l.glow.enabled = false;
      }
    },
    {
      id: "cyberpunk",
      label: "パンク",
      previewText: "禍",
      previewStyle: "color:#fcee0a; text-shadow:0 0 6px #ff0055, 3px 3px 0 #7000ff; font-weight:900;",
      apply(l) {
        l.fontWeight = "normal";
        l.fontStyle = "italic";
        l.letterSpacing = 3;
        l.color = "#fcee0a";
        l.gradient.enabled = false;
        l.strokeColor = "#7000ff";
        l.strokeWidth = 4;
        l.stroke2.enabled = false;
        l.stroke3.enabled = false;
        l.pattern.enabled = false;
        l.threeD.enabled = true;
        l.threeD.depth = 6;
        l.threeD.direction = "br";
        l.threeD.color = "#ff0055";
        l.shadow.enabled = true;
        l.shadow.distance = 8;
        l.shadow.blur = 0;
        l.shadow.direction = "br";
        l.shadow.color = "#00ffff";
        l.glow.enabled = false;
      }
    },
    {
      id: "horrorBlood",
      label: "ホラー",
      previewText: "恐",
      previewStyle: "color:#b30000; text-shadow:0 0 8px #000; font-family:'Yuji Boku',serif;",
      apply(l) {
        l.fontWeight = "normal";
        l.fontStyle = "normal";
        l.letterSpacing = 4;
        l.gradient.enabled = true;
        l.gradient.color1 = "#ff1a1a";
        l.gradient.color2 = "#4d0000";
        l.gradient.color3Enabled = false;
        l.gradient.angle = 90;
        l.gradient.radial = false;
        l.strokeColor = "#000000";
        l.strokeWidth = 2;
        l.stroke2.enabled = false;
        l.stroke3.enabled = false;
        l.pattern.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = true;
        l.shadow.distance = 10;
        l.shadow.blur = 15;
        l.shadow.direction = "b";
        l.shadow.color = "#660000";
        l.glow.enabled = true;
        l.glow.color = "#330000";
        l.glow.radius = 20;
      }
    },
    {
      id: "comicDots",
      label: "ドット柄",
      previewText: "点",
      previewStyle: "color:#ff5500; text-shadow:2px 2px 0 #000; font-weight:900;",
      apply(l) {
        l.fontWeight = "normal";
        l.fontStyle = "normal";
        l.color = "#ff5500";
        l.gradient.enabled = true;
        l.gradient.color1 = "#ff7700";
        l.gradient.color2 = "#ff0066";
        l.gradient.color3Enabled = false;
        l.gradient.angle = 45;
        l.gradient.radial = false;
        l.strokeColor = "#000000";
        l.strokeWidth = 4;
        l.stroke2.enabled = true;
        l.stroke2.color = "#ffffff";
        l.stroke2.width = 8;
        l.stroke3.enabled = false;
        l.pattern.enabled = true;
        l.pattern.type = "dots";
        l.pattern.color = "#ffffff";
        l.pattern.opacity = 50;
        l.threeD.enabled = false;
        l.shadow.enabled = true;
        l.shadow.distance = 6;
        l.shadow.blur = 0;
        l.shadow.direction = "br";
        l.shadow.color = "#000000";
        l.glow.enabled = false;
      }
    },
    {
      id: "iceFreeze",
      label: "氷結・アイス",
      previewText: "氷",
      previewStyle: "color:#b3f0ff; text-shadow:0 0 6px #00aaff; font-weight:900;",
      apply(l) {
        l.fontWeight = "900";
        l.fontStyle = "normal";
        l.gradient.enabled = true;
        l.gradient.color1 = "#ffffff";
        l.gradient.color2 = "#00bbff";
        l.gradient.color3Enabled = true;
        l.gradient.color3 = "#80e5ff";
        l.gradient.angle = 90;
        l.gradient.radial = false;
        l.strokeColor = "#003366";
        l.strokeWidth = 3;
        l.stroke2.enabled = true;
        l.stroke2.color = "#e6f9ff";
        l.stroke2.width = 7;
        l.stroke3.enabled = false;
        l.pattern.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = false;
        l.glow.enabled = true;
        l.glow.color = "#00aaff";
        l.glow.radius = 20;
      }
    },
    {
      id: "candyPop",
      label: "キャンディ",
      previewText: "糖",
      previewStyle: "background:linear-gradient(45deg,#ff80bf,#80ffea); -webkit-background-clip:text; -webkit-text-fill-color:transparent; font-weight:900;",
      apply(l) {
        l.fontWeight = "500";
        l.fontStyle = "normal";
        l.color = "#ff66aa";
        l.gradient.enabled = true;
        l.gradient.color1 = "#ff66b2";
        l.gradient.color2 = "#66ffee";
        l.gradient.color3Enabled = true;
        l.gradient.color3 = "#ffff99";
        l.gradient.angle = 45;
        l.gradient.radial = false;
        l.strokeColor = "#ffffff";
        l.strokeWidth = 5;
        l.stroke2.enabled = true;
        l.stroke2.color = "#ffb3d9";
        l.stroke2.width = 9;
        l.stroke3.enabled = false;
        l.pattern.enabled = true;
        l.pattern.type = "stripes";
        l.pattern.color = "#ffffff";
        l.pattern.opacity = 40;
        l.threeD.enabled = false;
        l.shadow.enabled = true;
        l.shadow.distance = 5;
        l.shadow.blur = 6;
        l.shadow.direction = "br";
        l.shadow.color = "#cc0066";
        l.glow.enabled = false;
      }
    },
    {
      id: "luxuryNavy",
      label: "王室ゴールド",
      previewText: "貴",
      previewStyle: "color:#0f172a; text-shadow:0 0 2px #d4af37, 1px 1px 0 #d4af37; font-weight:bold;",
      apply(l) {
        l.fontWeight = "bold";
        l.fontStyle = "normal";
        l.letterSpacing = 4;
        l.color = "#0f172a";
        l.gradient.enabled = false;
        l.strokeColor = "#d4af37";
        l.strokeWidth = 3;
        l.stroke2.enabled = true;
        l.stroke2.color = "#fef08a";
        l.stroke2.width = 6;
        l.stroke3.enabled = false;
        l.pattern.enabled = false;
        l.threeD.enabled = false;
        l.shadow.enabled = true;
        l.shadow.distance = 6;
        l.shadow.blur = 10;
        l.shadow.direction = "br";
        l.shadow.color = "#000000";
        l.glow.enabled = false;
      }
    },
    {
      id: "retrowave",
      label: "80s レトロ",
      previewText: "波",
      previewStyle: "background:linear-gradient(#00ffff,#ff00aa); -webkit-background-clip:text; -webkit-text-fill-color:transparent; font-weight:900; font-style:italic;",
      apply(l) {
        l.fontWeight = "normal";
        l.fontStyle = "italic";
        l.letterSpacing = 2;
        l.gradient.enabled = true;
        l.gradient.color1 = "#00ffff";
        l.gradient.color2 = "#ff007f";
        l.gradient.color3Enabled = false;
        l.gradient.angle = 315;
        l.gradient.radial = false;
        l.strokeColor = "#2a0845";
        l.strokeWidth = 3;
        l.stroke2.enabled = false;
        l.stroke3.enabled = false;
        l.pattern.enabled = false;
        l.threeD.enabled = true;
        l.threeD.depth = 6;
        l.threeD.direction = "br";
        l.threeD.color = "#110022";
        l.shadow.enabled = true;
        l.shadow.distance = 8;
        l.shadow.blur = 12;
        l.shadow.direction = "b";
        l.shadow.color = "#ff007f";
        l.glow.enabled = false;
      }
    },
    {
      id: "retroGame",
      label: "8bitゲーム",
      previewText: "点",
      previewStyle: "color:#00ff66; text-shadow:2px 2px 0 #003311; font-family:'DotGothic16',sans-serif;",
      apply(l) {
        l.fontWeight = "normal";
        l.fontStyle = "normal";
        l.letterSpacing = 2;
        l.color = "#00ff66";
        l.gradient.enabled = false;
        l.strokeColor = "#003311";
        l.strokeWidth = 2;
        l.stroke2.enabled = false;
        l.stroke3.enabled = false;
        l.pattern.enabled = false;
        l.threeD.enabled = true;
        l.threeD.depth = 5;
        l.threeD.direction = "br";
        l.threeD.color = "#001a09";
        l.shadow.enabled = false;
        l.glow.enabled = true;
        l.glow.color = "#00ff66";
        l.glow.radius = 10;
      }
    }
  ],

  ensureProps(layer) {
    if (!layer) return layer;
    if (layer.scaleX === undefined) layer.scaleX = layer.scale || 1;
    if (layer.scaleY === undefined) layer.scaleY = layer.scale || 1;
    if (layer.scale === undefined) layer.scale = (layer.scaleX + layer.scaleY) / 2;
    if (layer.rotation === undefined) layer.rotation = 0;
    if (layer.skewX === undefined) layer.skewX = 0;
    if (layer.skewY === undefined) layer.skewY = 0;
    if (!layer.fontFamily) layer.fontFamily = '"Yu Gothic", "Meiryo", sans-serif';
    if (!layer.fontWeight) layer.fontWeight = 'normal';
    if (!layer.fontStyle) layer.fontStyle = 'normal';
    if (!layer.writingMode) layer.writingMode = 'horizontal';
    if (layer.letterSpacing === undefined) layer.letterSpacing = 0;

    // 吹き出しレイヤー用プロパティ
    if (layer.type === "balloon") {
      if (!layer.balloonType) layer.balloonType = "roundRect";
      if (layer.width === undefined) layer.width = 260;
      if (layer.height === undefined) layer.height = 160;
      if (!layer.fillColor) layer.fillColor = "#ffffff";
      if (!layer.strokeColor) layer.strokeColor = "#222222";
      if (layer.strokeWidth === undefined) layer.strokeWidth = 4;
      if (layer.cornerRadius === undefined) layer.cornerRadius = 24;
      if (layer.hasTail === undefined) layer.hasTail = true;
      if (!layer.tailTip) layer.tailTip = { x: 40, y: 130 };
      if (layer.tailBaseWidth === undefined) layer.tailBaseWidth = 36;
    }

    if (!layer.gradient) {
      layer.gradient = { enabled: false, color1: '#ffdd00', color2: '#ff0055', color3Enabled: false, color3: '#ff8800', angle: 90, radial: false };
    } else {
      if (layer.gradient.enabled === undefined) layer.gradient.enabled = false;
      if (!layer.gradient.color1) layer.gradient.color1 = '#ffdd00';
      if (!layer.gradient.color2) layer.gradient.color2 = '#ff0055';
      if (layer.gradient.color3Enabled === undefined) layer.gradient.color3Enabled = false;
      if (!layer.gradient.color3) layer.gradient.color3 = '#ff8800';
      if (layer.gradient.angle === undefined) {
        if (layer.gradient.direction === 'horizontal') layer.gradient.angle = 0;
        else if (layer.gradient.direction === 'horizontal-reverse') layer.gradient.angle = 180;
        else if (layer.gradient.direction === 'vertical-reverse') layer.gradient.angle = 270;
        else if (layer.gradient.direction === 'diagonal') layer.gradient.angle = 45;
        else if (layer.gradient.direction === 'diagonal-reverse') layer.gradient.angle = 225;
        else layer.gradient.angle = 90;
      }
      if (layer.gradient.radial === undefined) {
        layer.gradient.radial = (layer.gradient.direction === 'radial');
      }
    }

    if (!layer.stroke2) {
      layer.stroke2 = { enabled: false, color: '#ffffff', width: 6 };
    } else {
      if (layer.stroke2.enabled === undefined) layer.stroke2.enabled = false;
      if (!layer.stroke2.color) layer.stroke2.color = '#ffffff';
      if (layer.stroke2.width === undefined) layer.stroke2.width = 6;
    }

    if (!layer.stroke3) {
      layer.stroke3 = { enabled: false, color: '#000000', width: 12 };
    } else {
      if (layer.stroke3.enabled === undefined) layer.stroke3.enabled = false;
      if (!layer.stroke3.color) layer.stroke3.color = '#000000';
      if (layer.stroke3.width === undefined) layer.stroke3.width = 12;
    }

    if (!layer.pattern) {
      layer.pattern = { enabled: false, type: 'stripes', color: '#ffffff', opacity: 40 };
    } else {
      if (layer.pattern.enabled === undefined) layer.pattern.enabled = false;
      if (!layer.pattern.type) layer.pattern.type = 'stripes';
      if (!layer.pattern.color) layer.pattern.color = '#ffffff';
      if (layer.pattern.opacity === undefined) layer.pattern.opacity = 40;
    }

    if (!layer.threeD) {
      layer.threeD = { enabled: false, depth: 6, direction: 'br', color: '#880000' };
    } else {
      if (layer.threeD.enabled === undefined) layer.threeD.enabled = false;
      if (layer.threeD.depth === undefined) layer.threeD.depth = 6;
      if (!layer.threeD.direction) layer.threeD.direction = 'br';
      if (!layer.threeD.color) layer.threeD.color = '#880000';
    }

    if (!layer.shadow) {
      layer.shadow = { enabled: false, blur: 6, distance: 8, direction: 'br', color: '#000000' };
    } else {
      if (layer.shadow.enabled === undefined) layer.shadow.enabled = false;
      if (layer.shadow.blur === undefined) layer.shadow.blur = 6;
      if (layer.shadow.distance === undefined) layer.shadow.distance = 8;
      if (!layer.shadow.direction) layer.shadow.direction = 'br';
      if (!layer.shadow.color) layer.shadow.color = '#000000';
    }

    if (!layer.glow) {
      layer.glow = { enabled: false, radius: 15, color: '#00e5ff' };
    } else {
      if (layer.glow.enabled === undefined) layer.glow.enabled = false;
      if (layer.glow.radius === undefined) layer.glow.radius = 15;
      if (!layer.glow.color) layer.glow.color = '#00e5ff';
    }

    if (!layer.perspective) {
      layer.perspective = {
        enabled: false,
        pinMode: true,
        trapH: 0,
        trapV: 0,
        corners: null
      };
    } else {
      if (layer.perspective.enabled === undefined) layer.perspective.enabled = false;
      if (layer.perspective.pinMode === undefined) layer.perspective.pinMode = true;
      if (layer.perspective.trapH === undefined) layer.perspective.trapH = 0;
      if (layer.perspective.trapV === undefined) layer.perspective.trapV = 0;
    }
    return layer;
  },
  addText(state, text, style) {
    const layer = this.ensureProps({
      id: createLayerId(),
      type: "text",
      name: text.slice(0, 24) || "文字",
      text,
      x: 150,
      y: 150,
      scale: 1,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      skewX: 0,
      skewY: 0,
      fontFamily: style.fontFamily || '"Yu Gothic", "Meiryo", sans-serif',
      fontWeight: style.fontWeight || 'normal',
      perspective: {
        enabled: false,
        pinMode: true,
        trapH: 0,
        trapV: 0,
        corners: null
      },
      opacity: 1,
      color: style.color || "#ffffff",
      strokeColor: style.strokeColor || "#222222",
      strokeWidth: style.strokeWidth !== undefined ? style.strokeWidth : 2,
      fontSize: style.fontSize || 64,
      visible: true
    });
    state.layers.push(layer);
    state.selectedLayerId = layer.id;
    return layer;
  },
  addBalloon(state, options = {}) {
    const shapeLabels = {
      roundRect: "角丸吹き出し",
      ellipse: "丸型吹き出し",
      cloud: "雲型吹き出し",
      burst: "叫び吹き出し",
      rect: "四角吹き出し"
    };
    const bType = options.balloonType || "roundRect";
    const layer = this.ensureProps({
      id: createLayerId(),
      type: "balloon",
      name: shapeLabels[bType] || "吹き出し",
      balloonType: bType,
      x: 250,
      y: 250,
      width: 260,
      height: 160,
      scale: 1,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      skewX: 0,
      skewY: 0,
      fillColor: options.fillColor || "#ffffff",
      strokeColor: options.strokeColor || "#222222",
      strokeWidth: options.strokeWidth !== undefined ? options.strokeWidth : 4,
      cornerRadius: options.cornerRadius !== undefined ? options.cornerRadius : 24,
      hasTail: true,
      tailTip: { x: 30, y: 130 },
      tailBaseWidth: 36,
      opacity: 1,
      visible: true
    });
    state.layers.push(layer);
    state.selectedLayerId = layer.id;
    return layer;
  },
  selected(state) {
    const layer = state.layers.find(layer => layer.id === state.selectedLayerId) || null;
    return this.ensureProps(layer);
  },
  removeSelected(state) {
    state.layers = state.layers.filter(l => l.id !== state.selectedLayerId);
    state.selectedLayerId = null;
  },
  moveUp(state) {
    const idx = state.layers.findIndex(l => l.id === state.selectedLayerId);
    if (idx !== -1 && idx < state.layers.length - 1) {
      const temp = state.layers[idx];
      state.layers[idx] = state.layers[idx + 1];
      state.layers[idx + 1] = temp;
    }
  },
  moveDown(state) {
    const idx = state.layers.findIndex(l => l.id === state.selectedLayerId);
    if (idx > 0) {
      const temp = state.layers[idx];
      state.layers[idx] = state.layers[idx - 1];
      state.layers[idx - 1] = temp;
    }
  },
  moveToTop(state) {
    const idx = state.layers.findIndex(l => l.id === state.selectedLayerId);
    if (idx !== -1 && idx < state.layers.length - 1) {
      const [layer] = state.layers.splice(idx, 1);
      state.layers.push(layer);
    }
  },
  moveToBottom(state) {
    const idx = state.layers.findIndex(l => l.id === state.selectedLayerId);
    if (idx > 0) {
      const [layer] = state.layers.splice(idx, 1);
      state.layers.unshift(layer);
    }
  },
  renderList(state) {
    const list = document.getElementById("layerList");
    if (!list) return;
    list.replaceChildren();

    const idx = state.layers.findIndex(l => l.id === state.selectedLayerId);
    const hasSelection = idx !== -1;
    const canUp = hasSelection && idx < state.layers.length - 1;
    const canDown = hasSelection && idx > 0;

    const toTopBtn = document.getElementById("layerToTopBtn");
    const upBtn = document.getElementById("layerUpBtn");
    const downBtn = document.getElementById("layerDownBtn");
    const toBottomBtn = document.getElementById("layerToBottomBtn");

    if (toTopBtn) toTopBtn.disabled = !canUp;
    if (upBtn) upBtn.disabled = !canUp;
    if (downBtn) downBtn.disabled = !canDown;
    if (toBottomBtn) toBottomBtn.disabled = !canDown;

    [...state.layers].reverse().forEach(layer => {
      this.ensureProps(layer);
      const li = document.createElement("li");
      const icon = layer.type === "balloon" ? "💬 " : "📝 ";
      li.textContent = icon + layer.name;
      if (layer.id === state.selectedLayerId) li.classList.add("active");
      li.addEventListener("click", () => {
        state.selectedLayerId = layer.id;
        window.EditorApp.refresh();
      });
      list.appendChild(li);
    });
  }
};

