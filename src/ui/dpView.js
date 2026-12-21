/**
 * dpView.js —— DP 矩阵热力图 + 回溯路径动画播放
 */
const STOPS = [
  [0, [248, 250, 252]],
  [0.25, [219, 234, 254]],
  [0.5, [147, 197, 253]],
  [0.75, [59, 130, 246]],
  [1, [30, 58, 138]],
];

function colorAt(t) {
  const x = Math.max(0, Math.min(1, t));
  for (let k = 0; k < STOPS.length - 1; k++) {
    const [p0, c0] = STOPS[k];
    const [p1, c1] = STOPS[k + 1];
    if (x >= p0 && x <= p1) {
      const u = p1 === p0 ? 0 : (x - p0) / (p1 - p0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * u),
        Math.round(c0[1] + (c1[1] - c0[1]) * u),
        Math.round(c0[2] + (c1[2] - c0[2]) * u),
      ];
    }
  }
  return STOPS[STOPS.length - 1][1];
}

export function createDpView(opts) {
  const { canvas, legendCanvas, playBtn, prevBtn, nextBtn, slider, stepLabel, noteEl, infoEl, minLabel, maxLabel, bodyEl, controlsEl } = opts;
  const ctx = canvas.getContext('2d');
  const state = {
    result: null,
    base: null, // 离屏热力图
    rows: 0,
    cols: 0,
    min: 0,
    max: 1,
    dispW: 560,
    dispH: 560,
    step: 0,
    maxStep: 0,
    playing: false,
    raf: 0,
    lastTs: 0,
  };

  // 图例渐变
  function drawLegend() {
    const lc = legendCanvas.getContext('2d');
    const w = legendCanvas.width;
    const h = legendCanvas.height;
    const g = lc.createLinearGradient(0, 0, w, 0);
    for (const [p, c] of STOPS) g.addColorStop(p, `rgb(${c[0]},${c[1]},${c[2]})`);
    lc.fillStyle = g;
    lc.fillRect(0, 0, w, h);
  }
  drawLegend();

  function setControls(enabled) {
    for (const el of [playBtn, prevBtn, nextBtn, slider]) el.disabled = !enabled;
  }

  function draw() {
    const r = state.result;
    if (!r || !state.base) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = state.dispW;
    const H = state.dispH;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(state.base, 0, 0, W, H);

    const path = r.path || [];
    if (path.length > 1) {
      const sx = W / state.cols;
      const sy = H / state.rows;
      const toXY = ([i, j]) => [(j + 0.5) * sx, (i + 0.5) * sy];
      const n = Math.min(state.step, path.length - 1);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      const lw = Math.max(1.6, Math.min(W, H) / 110);
      // 白色描边 + 橙色主线
      for (let pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        for (let k = 0; k <= n; k++) {
          const [x, y] = toXY(path[k]);
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = pass === 0 ? 'rgba(255,255,255,0.9)' : '#f97316';
        ctx.lineWidth = pass === 0 ? lw + 2.4 : lw;
        ctx.stroke();
      }
      // 起点
      const [x0, y0] = toXY(path[0]);
      ctx.beginPath();
      ctx.arc(x0, y0, lw * 1.15, 0, Math.PI * 2);
      ctx.fillStyle = '#0d9488';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      // 当前终点
      const [xn, yn] = toXY(path[n]);
      ctx.beginPath();
      ctx.arc(xn, yn, lw * 1.35, 0, Math.PI * 2);
      ctx.fillStyle = '#ea580c';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }

  function syncStepUI() {
    slider.max = String(state.maxStep);
    slider.value = String(state.step);
    stepLabel.textContent = `${state.step} / ${state.maxStep}`;
  }

  function stopPlay() {
    state.playing = false;
    playBtn.textContent = '▶ 播放回溯';
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = 0;
  }

  function tick(ts) {
    if (!state.playing) return;
    if (!state.lastTs) state.lastTs = ts;
    const dt = ts - state.lastTs;
    state.lastTs = ts;
    const perStep = 18; // ms / 步
    const adv = Math.max(1, Math.floor(dt / perStep));
    state.step = Math.min(state.maxStep, state.step + adv);
    syncStepUI();
    draw();
    if (state.step >= state.maxStep) {
      stopPlay();
      return;
    }
    state.raf = requestAnimationFrame(tick);
  }

  playBtn.addEventListener('click', () => {
    if (!state.result || state.maxStep === 0) return;
    if (state.playing) {
      stopPlay();
      return;
    }
    if (state.step >= state.maxStep) state.step = 0;
    state.playing = true;
    state.lastTs = 0;
    playBtn.textContent = '⏸ 暂停';
    state.raf = requestAnimationFrame(tick);
  });
  prevBtn.addEventListener('click', () => {
    stopPlay();
    state.step = Math.max(0, state.step - 1);
    syncStepUI();
    draw();
  });
  nextBtn.addEventListener('click', () => {
    stopPlay();
    state.step = Math.min(state.maxStep, state.step + 1);
    syncStepUI();
    draw();
  });
  slider.addEventListener('input', () => {
    stopPlay();
    state.step = Number(slider.value);
    syncStepUI();
    draw();
  });

  function showNoMatrix(message) {
    stopPlay();
    state.result = null;
    state.base = null;
    canvas.hidden = true;
    bodyEl.hidden = true;
    noteEl.hidden = false;
    noteEl.textContent = message;
    if (controlsEl) controlsEl.hidden = true;
  }

  return {
    render(result, scheme) {
      stopPlay();
      if (!result.dp || !result.dpRows || !result.dpCols) {
        if (result.algorithm === 'hirschberg') {
          showNoMatrix('Hirschberg 为线性空间算法，仅保留 O(min(m,n)) 的两行评分，不保存完整 DP 矩阵，因此不提供矩阵热力图；其正确性可与 NW 的得分对照验证。');
        } else if (result.algorithm === 'seeded') {
          showNoMatrix('种子-链化算法只计算锚点引导带内的单元，没有全长 DP 矩阵；请在「点阵图」中查看种子锚点链，或改用 NW / Gotoh 观察完整矩阵。');
        } else {
          showNoMatrix('当前比对未保留 DP 矩阵（序列规模超出可视化上限或算法不支持），可查看比对色带与点阵图。');
        }
        return;
      }
      const rows = result.dpRows;
      const cols = result.dpCols;
      const dp = result.dp;
      let min = Infinity;
      let max = -Infinity;
      for (let k = 0; k < dp.length; k++) {
        const v = dp[k];
        if (v < -1e8) continue;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      if (!isFinite(min)) {
        min = 0;
        max = 1;
      }
      if (max === min) max = min + 1;

      // 构造离屏热力图（每格 1 像素）
      const off = document.createElement('canvas');
      off.width = cols;
      off.height = rows;
      const octx = off.getContext('2d');
      const img = octx.createImageData(cols, rows);
      const data = img.data;
      for (let i = 0; i < rows; i++) {
        for (let j = 0; j < cols; j++) {
          const v = dp[i * cols + j];
          const t = v < -1e8 ? 0 : (v - min) / (max - min);
          const [r, g, b] = colorAt(t);
          const p = (i * cols + j) * 4;
          data[p] = r;
          data[p + 1] = g;
          data[p + 2] = b;
          data[p + 3] = 255;
        }
      }
      octx.putImageData(img, 0, 0);

      // 显示尺寸：长边不超过 560px（小屏自适应）
      const avail = Math.max(260, Math.min(580, (bodyEl.clientWidth || 800) - 250, window.innerWidth - 76));
      const scale = avail / Math.max(rows, cols);
      state.dispW = Math.max(120, Math.round(cols * scale));
      state.dispH = Math.max(120, Math.round(rows * scale));
      state.base = off;
      state.result = result;
      state.rows = rows;
      state.cols = cols;
      state.min = min;
      state.max = max;
      state.maxStep = Math.max(0, (result.path ? result.path.length : 1) - 1);
      state.step = state.maxStep; // 默认展示完整最优路径
      state.playing = false;

      canvas.hidden = false;
      bodyEl.hidden = false;
      noteEl.hidden = true;
      if (controlsEl) controlsEl.hidden = false;
      setControls(true);
      minLabel.textContent = String(min);
      maxLabel.textContent = String(max);
      infoEl.textContent = `矩阵规模 ${rows} × ${cols}，有效 DP 单元 ${(result.meta?.cells ?? (rows - 1) * (cols - 1)).toLocaleString()}，回溯路径长度 ${result.path ? result.path.length : 0} 格点。`;
      syncStepUI();
      draw();
    },
    clear() {
      stopPlay();
      state.result = null;
      state.base = null;
    },
  };
}
