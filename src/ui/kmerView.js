/**
 * kmerView.js —— k-mer 统计卡片与频谱柱状图（对数纵轴）
 */
export function createKmerView({ cardsEl, canvas }) {
  const ctx = canvas.getContext('2d');
  let lastStats = null;

  function fmtInt(n) {
    return Number(n).toLocaleString('en-US');
  }

  function renderCards(st) {
    const cards = [
      { label: 'A 去重 k-mer 种数', value: fmtInt(st.distinctA), cls: '' },
      { label: 'B 去重 k-mer 种数', value: fmtInt(st.distinctB), cls: '' },
      { label: '共享 k-mer 种数', value: fmtInt(st.shared), cls: 'accent' },
      { label: 'Jaccard 指数 J', value: st.jaccard.toFixed(4), cls: 'indigo' },
      { label: '包含度 A→B', value: `${(st.containmentA * 100).toFixed(1)}%`, cls: '' },
      { label: '包含度 B→A', value: `${(st.containmentB * 100).toFixed(1)}%`, cls: '' },
      { label: 'Mash 距离 D', value: Number.isFinite(st.mashDistance) ? st.mashDistance.toFixed(4) : '∞', cls: '' },
      { label: 'ANI 估计', value: `${(st.ani * 100).toFixed(2)}%`, cls: 'accent' },
    ];
    cardsEl.innerHTML = cards
      .map(
        (c) =>
          `<div class="stat ${c.cls}"><div class="stat-label">${c.label}</div><div class="stat-value sm">${c.value}</div></div>`
      )
      .join('');
  }

  function renderSpectrum(st) {
    const cssW = Math.max(320, Math.round(canvas.parentElement.clientWidth || 800));
    const cssH = 240;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#fbfdff';
    ctx.fillRect(0, 0, cssW, cssH);

    const histA = st.spectra?.A?.histogram || [];
    const histB = st.spectra?.B?.histogram || [];
    const binsMap = new Map();
    for (const h of histA) binsMap.set(h.count, { label: h.overflow ? `${h.count - 1}+` : String(h.count), a: h.distinct, b: 0, overflow: !!h.overflow });
    for (const h of histB) {
      const cur = binsMap.get(h.count) || { label: h.overflow ? `${h.count - 1}+` : String(h.count), a: 0, b: 0, overflow: !!h.overflow };
      cur.b = h.distinct;
      binsMap.set(h.count, cur);
    }
    const bins = [...binsMap.entries()].sort((x, y) => x[0] - y[0]).map(([, v]) => v);
    if (bins.length === 0) return;

    const M = { left: 52, right: 16, top: 42, bottom: 38 };
    const pw = cssW - M.left - M.right;
    const ph = cssH - M.top - M.bottom;
    const maxVal = Math.max(1, ...bins.map((b) => Math.max(b.a, b.b)));
    const maxLog = Math.max(1, Math.log10(maxVal + 1));

    // 标题 + 图例
    ctx.fillStyle = '#0f172a';
    ctx.font = '600 13px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`k-mer 频谱（k = ${st.k}${st.canonical ? '，规范化' : ''}）`, M.left - 36, 16);
    ctx.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif';
    const lx = cssW - 168;
    ctx.fillStyle = '#14b8a6';
    ctx.fillRect(lx, 11, 10, 10);
    ctx.fillStyle = '#475569';
    ctx.fillText('序列 A', lx + 15, 16);
    ctx.fillStyle = '#6366f1';
    ctx.fillRect(lx + 72, 11, 10, 10);
    ctx.fillStyle = '#475569';
    ctx.fillText('序列 B', lx + 87, 16);

    // 网格与纵轴刻度（对数）
    ctx.strokeStyle = '#e8eef6';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#64748b';
    ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const ticks = [1, 10, 100, 1000, 10000, 100000, 1000000].filter((v) => Math.log10(v) <= maxLog + 0.05);
    for (const t of ticks) {
      const y = M.top + ph - (Math.log10(t + 1) / maxLog) * ph;
      ctx.beginPath();
      ctx.moveTo(M.left, y);
      ctx.lineTo(M.left + pw, y);
      ctx.stroke();
      ctx.fillText(String(t), M.left - 8, y);
    }
    // 基线
    ctx.strokeStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(M.left, M.top + ph);
    ctx.lineTo(M.left + pw, M.top + ph);
    ctx.stroke();

    // 柱状图
    const groupW = pw / bins.length;
    const barW = Math.max(2, Math.min(12, groupW * 0.34));
    for (let i = 0; i < bins.length; i++) {
      const b = bins[i];
      const cx = M.left + groupW * (i + 0.5);
      const drawBar = (val, offset, color) => {
        if (!val) return;
        const h = (Math.log10(val + 1) / maxLog) * ph;
        ctx.fillStyle = color;
        const x = cx + offset;
        const y = M.top + ph - h;
        const r = Math.min(3, barW / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x, M.top + ph);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.lineTo(x + barW - r, y);
        ctx.quadraticCurveTo(x + barW, y, x + barW, y + r);
        ctx.lineTo(x + barW, M.top + ph);
        ctx.closePath();
        ctx.fill();
      };
      drawBar(b.a, -barW - 1, '#14b8a6');
      drawBar(b.b, 1, '#6366f1');
      // x 轴标签
      if (bins.length <= 14 || i % 2 === 0 || i === bins.length - 1) {
        ctx.fillStyle = '#64748b';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.font = '10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.fillText(b.label, cx, M.top + ph + 7);
      }
    }
    // 轴标题
    ctx.fillStyle = '#64748b';
    ctx.font = '11.5px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('k-mer 出现次数 c', M.left + pw / 2, cssH - 2);
    ctx.save();
    ctx.translate(13, M.top + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'top';
    ctx.fillText('种数（对数）', 0, 0);
    ctx.restore();
  }

  return {
    render(stats) {
      lastStats = stats;
      renderCards(stats);
      renderSpectrum(stats);
    },
    redraw() {
      if (lastStats) renderSpectrum(lastStats);
    },
  };
}
