/**
 * alignmentView.js —— 比对色带视图（Canvas 渲染 + 悬停提示 + 缩略导航条）
 */
import { pairScore } from '../core/matrix.js';

const COLORS = {
  match: { bg: '#ccfbf1', fg: '#115e59' },
  pos: { bg: '#fef3c7', fg: '#92400e' },
  mismatch: { bg: '#fee2e2', fg: '#b91c1c' },
  gap: { bg: '#f1f5f9', fg: '#94a3b8' },
};

const MONO = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';

export function createAlignmentView({ canvas, scrollEl, minimap, tooltip }) {
  const ctx = canvas.getContext('2d');
  const mctx = minimap.getContext('2d');
  const state = {
    result: null,
    scheme: null,
    fontSize: 14,
    classes: null, // Uint8Array 每列类别
    posA: null,
    posB: null,
    layout: { padX: 10, padY: 8, charW: 8.4, rowH: 22, midH: 16, H: 96, W: 0 },
    dragging: false,
  };

  function classify(a, b, scheme) {
    if (a === '-' || b === '-') return 3;
    if (a === b) return 0;
    if (scheme.kind === 'protein' && pairScore(a, b, scheme) > 0) return 1;
    return 2;
  }

  function computeLayout() {
    const cols = state.result ? state.result.alignedA.length : 0;
    const padX = 10;
    const padY = 8;
    let fs = state.fontSize;
    // 浏览器画布最大宽度约 32767 px，超长比对按实际可用宽度收缩字号
    if (cols > 0 && cols * fs * 0.62 > 30000) {
      fs = Math.max(5, (30000 - padX * 2) / cols / 0.62);
    }
    const font = `${fs}px ${MONO}`;
    ctx.font = font;
    const charW = ctx.measureText('M').width;
    const rowH = Math.round(fs * 1.65);
    const midH = Math.round(fs * 1.15);
    const H = padY * 2 + rowH * 2 + midH;
    const W = Math.ceil(padX * 2 + cols * charW);
    state.layout = { padX, padY, charW, rowH, midH, H, W, font, fs, cols };
    return state.layout;
  }

  function renderCanvas() {
    if (!state.result) return;
    const r = state.result;
    const cols = r.alignedA.length;
    const L = computeLayout();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(L.W * dpr);
    canvas.height = Math.round(L.H * dpr);
    canvas.style.width = `${L.W}px`;
    canvas.style.height = `${L.H}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 背景
    ctx.fillStyle = '#fbfdff';
    ctx.fillRect(0, 0, L.W, L.H);
    const yA = L.padY;
    const yMid = yA + L.rowH;
    const yB = yMid + L.midH;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, yMid, L.W, L.midH);

    // 预计算列类别与坐标
    const classes = new Uint8Array(cols);
    const posA = new Int32Array(cols);
    const posB = new Int32Array(cols);
    let pa = 0;
    let pb = 0;
    const a = r.alignedA;
    const b = r.alignedB;
    for (let c = 0; c < cols; c++) {
      const ca = a[c];
      const cb = b[c];
      if (ca !== '-') pa++;
      if (cb !== '-') pb++;
      posA[c] = ca === '-' ? 0 : pa;
      posB[c] = cb === '-' ? 0 : pb;
      classes[c] = classify(ca, cb, state.scheme);
    }
    state.classes = classes;
    state.posA = posA;
    state.posB = posB;

    ctx.font = L.font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // 逐列绘制色块与字符
    for (let c = 0; c < cols; c++) {
      const cls = classes[c];
      const x0 = Math.round(L.padX + c * L.charW);
      const x1 = Math.round(L.padX + (c + 1) * L.charW);
      const w = Math.max(1, x1 - x0);
      const xc = (x0 + x1) / 2;
      const ca = a[c];
      const cb = b[c];
      const col = COLORS[cls === 0 ? 'match' : cls === 1 ? 'pos' : cls === 2 ? 'mismatch' : 'gap'];

      // A 行
      ctx.fillStyle = col.bg;
      ctx.fillRect(x0, yA, w + 0.5, L.rowH);
      ctx.fillStyle = col.fg;
      if (w >= L.fs * 0.45) ctx.fillText(ca, xc, yA + L.rowH / 2 + 0.5);

      // B 行
      ctx.fillStyle = col.bg;
      ctx.fillRect(x0, yB, w + 0.5, L.rowH);
      ctx.fillStyle = col.fg;
      if (w >= L.fs * 0.45) ctx.fillText(cb, xc, yB + L.rowH / 2 + 0.5);

      // 中间一致性行
      if (cls === 0) {
        ctx.fillStyle = '#0d9488';
        ctx.fillText('|', xc, yMid + L.midH / 2 + 0.5);
      } else if (cls === 1) {
        ctx.fillStyle = '#d97706';
        ctx.fillText(':', xc, yMid + L.midH / 2 + 0.5);
      }
    }

    // 左右轻微内边框
    ctx.strokeStyle = 'rgba(15,23,42,0.06)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, L.W - 1, L.H - 1);

    drawMinimap();
  }

  function drawMinimap() {
    if (!state.result) return;
    const r = state.result;
    const cols = r.alignedA.length;
    const classes = state.classes;
    const cssW = Math.max(160, minimap.clientWidth || 600);
    const cssH = 30;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    minimap.width = Math.round(cssW * dpr);
    minimap.height = Math.round(cssH * dpr);
    minimap.style.height = `${cssH}px`;
    mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    mctx.fillStyle = '#eef2f7';
    mctx.fillRect(0, 0, cssW, cssH);

    const innerH = cssH - 4;
    if (cols <= cssW) {
      const w = cssW / cols;
      for (let c = 0; c < cols; c++) {
        const cls = classes[c];
        mctx.fillStyle = cls === 0 ? '#5eead4' : cls === 1 ? '#fcd34d' : cls === 2 ? '#f87171' : '#cbd5e1';
        mctx.fillRect(c * w, 2, Math.max(1, w + 0.4), innerH);
      }
    } else {
      for (let x = 0; x < cssW; x++) {
        const c0 = Math.floor((x / cssW) * cols);
        const c1 = Math.max(c0 + 1, Math.floor(((x + 1) / cssW) * cols));
        let bad = 0;
        let gap = 0;
        const span = c1 - c0;
        for (let c = c0; c < c1; c++) {
          if (classes[c] === 2) bad++;
          else if (classes[c] === 3) gap++;
        }
        const ratio = (bad + gap) / span;
        let color = '#2dd4bf';
        if (gap / span > 0.5) color = '#cbd5e1';
        else if (ratio > 0.35) color = '#f87171';
        else if (ratio > 0.08) color = '#fbbf24';
        mctx.fillStyle = color;
        mctx.fillRect(x, 2, 1, innerH);
      }
    }
    // 视口范围
    const maxScroll = Math.max(1, scrollEl.scrollWidth - scrollEl.clientWidth);
    const vx = (scrollEl.scrollLeft / maxScroll) * cssW;
    const vw = Math.max(6, (scrollEl.clientWidth / Math.max(1, scrollEl.scrollWidth)) * cssW);
    mctx.fillStyle = 'rgba(15, 23, 42, 0.10)';
    mctx.fillRect(vx, 0, Math.min(vw, cssW - vx), cssH);
    mctx.strokeStyle = 'rgba(15, 118, 110, 0.9)';
    mctx.lineWidth = 1.5;
    mctx.strokeRect(vx + 0.75, 0.75, Math.max(1, Math.min(vw, cssW - vx) - 1.5), cssH - 1.5);
  }

  function jumpFromMinimap(clientX) {
    const rect = minimap.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const maxScroll = scrollEl.scrollWidth - scrollEl.clientWidth;
    scrollEl.scrollLeft = Math.round(t * maxScroll);
  }

  function showTip(e) {
    if (!state.result || !state.classes) return;
    const L = state.layout;
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (L.W / rect.width);
    const col = Math.floor((x - L.padX) / L.charW);
    if (col < 0 || col >= L.cols) {
      tooltip.hidden = true;
      return;
    }
    const cls = state.classes[col];
    const a = state.result.alignedA[col];
    const b = state.result.alignedB[col];
    const pa = state.posA[col];
    const pb = state.posB[col];
    const labels = ['匹配', '相似替换（得分为正）', '错配', '空位'];
    let scoreText = '';
    if (cls !== 3) {
      const sc = pairScore(a, b, state.scheme);
      scoreText = `列得分 <b>${sc > 0 ? '+' + sc : sc}</b>`;
    } else {
      scoreText = state.scheme.linear ? `空位罚分 <b>${state.scheme.gap}</b>` : `空位：开启 ${state.scheme.gapOpen}，延伸 ${state.scheme.gapExtend}`;
    }
    tooltip.innerHTML =
      `<div><span class="k">列</span> ${col + 1} / ${L.cols} · ${labels[cls]}</div>` +
      `<div><span class="k">A</span> ${pa ? `#${pa}` : '空位'} <span class="mono">${a}</span>　` +
      `<span class="k">B</span> ${pb ? `#${pb}` : '空位'} <span class="mono">${b}</span></div>` +
      `<div>${scoreText}</div>`;
    tooltip.hidden = false;
    const tw = tooltip.offsetWidth;
    const th = tooltip.offsetHeight;
    let left = e.clientX + 14;
    let top = e.clientY + 14;
    if (left + tw > window.innerWidth - 8) left = e.clientX - tw - 12;
    if (top + th > window.innerHeight - 8) top = e.clientY - th - 12;
    tooltip.style.left = `${Math.max(6, left)}px`;
    tooltip.style.top = `${Math.max(6, top)}px`;
  }

  canvas.addEventListener('mousemove', showTip);
  canvas.addEventListener('mouseleave', () => {
    tooltip.hidden = true;
  });
  scrollEl.addEventListener('scroll', () => {
    drawMinimap();
  });
  minimap.addEventListener('mousedown', (e) => {
    state.dragging = true;
    jumpFromMinimap(e.clientX);
  });
  window.addEventListener('mousemove', (e) => {
    if (state.dragging) jumpFromMinimap(e.clientX);
  });
  window.addEventListener('mouseup', () => {
    state.dragging = false;
  });
  window.addEventListener('resize', () => {
    if (state.result) drawMinimap();
  });

  return {
    render(result, scheme) {
      state.result = result;
      state.scheme = scheme;
      tooltip.hidden = true;
      renderCanvas();
    },
    setFontSize(px) {
      state.fontSize = Math.max(7, Math.min(20, px));
      renderCanvas();
    },
    getFontSize() {
      return state.fontSize;
    },
    getCanvas() {
      return canvas;
    },
    getLayout() {
      return state.layout;
    },
    redraw() {
      renderCanvas();
    },
  };
}
