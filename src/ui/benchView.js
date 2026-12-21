/**
 * benchView.js —— 本机算法性能对比：表格 + 横向柱状图
 */
const COLORS = {
  nw: '#64748b',
  gotoh: '#0d9488',
  hirschberg: '#6366f1',
  banded: '#f59e0b',
  seeded: '#ec4899',
};
const SHORT = {
  nw: 'NW（线性）',
  gotoh: 'Gotoh（仿射）',
  hirschberg: 'Hirschberg',
  banded: '带状 DP (w=16)',
  seeded: '种子链化',
};

export function createBenchView({ tbody, canvas, statusEl }) {
  const ctx = canvas.getContext('2d');

  function drawChart(rows) {
    const cssW = Math.max(280, Math.round(canvas.parentElement.clientWidth || 440));
    // 取实际可用宽度，但不超过 460
    const W = Math.min(460, cssW);
    const H = 250;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#fbfdff';
    ctx.fillRect(0, 0, W, H);

    const M = { left: 104, right: 58, top: 34, bottom: 22 };
    const pw = W - M.left - M.right;
    const ph = H - M.top - M.bottom;
    const maxMs = Math.max(0.001, ...rows.map((r) => r.ms));
    const rowH = ph / rows.length;

    ctx.fillStyle = '#0f172a';
    ctx.font = '600 13px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('实测耗时对比（ms，中位数）', 14, 16);

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const cy = M.top + rowH * (i + 0.5);
      const barH = Math.min(18, rowH * 0.52);
      const bw = Math.max(2, (r.ms / maxMs) * pw);
      // 轨道
      ctx.fillStyle = '#eef2f7';
      roundRect(ctx, M.left, cy - barH / 2, pw, barH, 5);
      ctx.fill();
      // 实际条
      ctx.fillStyle = COLORS[r.id] || '#0d9488';
      roundRect(ctx, M.left, cy - barH / 2, bw, barH, 5);
      ctx.fill();
      // 标签 & 数值
      ctx.fillStyle = '#334155';
      ctx.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(SHORT[r.id] || r.label, M.left - 8, cy);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = '600 11.5px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillText(formatMs(r.ms), M.left + Math.min(bw, pw) + 6, cy);
    }
    // 底部基线
    ctx.strokeStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(M.left, M.top + ph);
    ctx.lineTo(M.left + pw, M.top + ph);
    ctx.stroke();
  }

  function formatMs(v) {
    if (v >= 100) return v.toFixed(0);
    if (v >= 10) return v.toFixed(1);
    return v.toFixed(2);
  }

  function roundRect(c, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
  }

  return {
    render(data) {
      const { rows, n, consistency } = data;
      const full = n * n;
      tbody.innerHTML = rows
        .map((r) => {
          const ratio = full > 0 ? (r.cells / full) * 100 : 0;
          const extra = [];
          if (r.id === 'banded' && r.extra?.touchedEdge) extra.push('触边');
          if (r.id === 'seeded') extra.push(`带宽 ${r.extra?.bandWidth ?? '-'}`);
          return `<tr>
            <td>${r.label}${extra.length ? `<span class="muted small">（${extra.join('，')}）</span>` : ''}</td>
            <td>${formatMs(r.ms)}</td>
            <td>${Number(r.cells).toLocaleString('en-US')}</td>
            <td>${r.score}</td>
            <td>${ratio < 1 ? ratio.toFixed(2) : ratio.toFixed(1)}%</td>
          </tr>`;
        })
        .join('');
      const checks = [
        `NW = Hirschberg：${consistency.nwVsHirschberg ? '一致' : '不一致'}`,
        `NW = 带状 DP：${consistency.nwVsBanded ? '一致' : '不一致（可能窄带截断）'}`,
        `Gotoh = 种子链化：${consistency.gotohVsSeeded ? '一致' : '不一致'}`,
      ];
      statusEl.textContent = `基准完成（前缀长度 N = ${n}）。得分一致性校验：${checks.join('；')}。`;
      drawChart(rows);
    },
  };
}
