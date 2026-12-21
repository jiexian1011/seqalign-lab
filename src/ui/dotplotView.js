/**
 * dotplotView.js —— 序列点阵图（k-mer 匹配点 + 比对路径 / 种子锚点链）
 */
export function createDotplotView({ canvas, infoEl }) {
  const ctx = canvas.getContext('2d');
  const S = 640; // 逻辑尺寸
  const M = { left: 46, right: 12, top: 12, bottom: 30 };
  const state = { data: null };

  function render(data) {
    state.data = data;
    const { seqA, seqB, result, matches, k } = data;
    const nA = seqA.length;
    const nB = seqB.length;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(S * dpr);
    canvas.height = Math.round(S * dpr);
    canvas.style.aspectRatio = '1 / 1';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pw = S - M.left - M.right;
    const ph = S - M.top - M.bottom;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, S, S);

    // 背景网格
    ctx.strokeStyle = '#eef2f7';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#64748b';
    ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
    for (let t = 0; t <= 4; t++) {
      const gx = M.left + (pw * t) / 4;
      const gy = M.top + (ph * t) / 4;
      ctx.beginPath();
      ctx.moveTo(gx, M.top);
      ctx.lineTo(gx, M.top + ph);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(M.left, gy);
      ctx.lineTo(M.left + pw, gy);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(String(Math.round((nA * t) / 4)), gx, M.top + ph + 6);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.round((nB * t) / 4)), M.left - 6, gy);
    }

    // 绘图区边框
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(M.left + 0.5, M.top + 0.5, pw - 1, ph - 1);

    // 坐标轴标题
    ctx.fillStyle = '#475569';
    ctx.font = '11.5px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`序列 A 位置 (${nA} nt/aa)`, M.left + pw / 2, S - 1);
    ctx.save();
    ctx.translate(12, M.top + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'top';
    ctx.fillText(`序列 B 位置 (${nB})`, 0, 0);
    ctx.restore();

    // k-mer 匹配点
    const pts = matches?.points || [];
    const sx = (i) => M.left + (i / Math.max(1, nA)) * pw;
    const sy = (j) => M.top + (j / Math.max(1, nB)) * ph;

    ctx.save();
    ctx.beginPath();
    ctx.rect(M.left, M.top, pw, ph);
    ctx.clip();

    const dotSize = pts.length > 12000 ? 1.2 : pts.length > 4000 ? 1.6 : 2.1;
    ctx.fillStyle = 'rgba(51, 65, 85, 0.55)';
    for (let p = 0; p < pts.length; p++) {
      const [i, j] = pts[p];
      ctx.fillRect(sx(i), sy(j), dotSize, dotSize);
    }

    // 种子链锚点（seeded 算法）
    const chain = result?.meta?.chain;
    if (Array.isArray(chain) && chain.length > 0) {
      ctx.strokeStyle = 'rgba(249, 115, 22, 0.9)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (const a of chain) {
        ctx.beginPath();
        ctx.moveTo(sx(a.j), sy(a.i));
        ctx.lineTo(sx(a.j + a.k), sy(a.i + a.k));
        ctx.stroke();
      }
    }

    // 比对回溯路径（全长 DP 算法）
    const path = result?.path;
    if (Array.isArray(path) && path.length > 1 && result.algorithm !== 'seeded') {
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.85)';
      ctx.lineWidth = 1.8;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let p = 0; p < path.length; p++) {
        const [i, j] = path[p]; // i: A 前缀长度（行）, j: B 前缀长度（列）
        const x = sx(j);
        const y = sy(i);
        if (p === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // 说明文字
    const parts = [`共享 k-mer 匹配点 ${pts.length.toLocaleString()} 个（k = ${k}${matches?.truncated ? '，已截断' : ''}）`];
    if (Array.isArray(path) && result.algorithm !== 'seeded') parts.push('蓝线：最优回溯路径');
    if (Array.isArray(chain) && chain.length) parts.push(`橙线：${chain.length} 个链化锚点`);
    if (Array.isArray(path) && result.algorithm === 'seeded') parts.push('种子链化模式仅展示锚点链');
    infoEl.textContent = parts.join(' · ');
  }

  function onMove(e) {
    if (!state.data) return;
    const { seqA, seqB, matches } = state.data;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * S;
    const y = ((e.clientY - rect.top) / rect.height) * S;
    const pw = S - M.left - M.right;
    const ph = S - M.top - M.bottom;
    if (x < M.left || x > M.left + pw || y < M.top || y > M.top + ph) return;
    const iA = Math.min(seqA.length, Math.floor(((x - M.left) / pw) * seqA.length) + 1);
    const iB = Math.min(seqB.length, Math.floor(((y - M.top) / ph) * seqB.length) + 1);
    // 若附近存在匹配点，给出最近点
    let near = null;
    let bestD = 1e9;
    const pts = matches?.points || [];
    if (pts.length && pts.length <= 30000) {
      for (let p = 0; p < pts.length; p++) {
        const [pi, pj] = pts[p];
        const px = ((pi / Math.max(1, seqA.length)) * pw);
        const py = ((pj / Math.max(1, seqB.length)) * ph);
        const d = (px - (x - M.left)) ** 2 + (py - (y - M.top)) ** 2;
        if (d < bestD) {
          bestD = d;
          near = [pi, pj];
        }
      }
    }
    if (near && Math.sqrt(bestD) < 8) {
      infoEl.textContent = `光标：A #${iA} · B #${iB}　最近匹配点：A #${near[0] + 1} ↔ B #${near[1] + 1}`;
    } else {
      infoEl.textContent = `光标：A #${iA} · B #${iB}`;
    }
  }
  canvas.addEventListener('mousemove', onMove);
  canvas.addEventListener('mouseleave', () => {
    if (state.data) renderInfoOnly();
  });
  function renderInfoOnly() {
    const d = state.data;
    if (!d) return;
    const pts = d.matches?.points || [];
    infoEl.textContent = `共享 k-mer 匹配点 ${pts.length.toLocaleString()} 个（k = ${d.k}${d.matches?.truncated ? '，已截断' : ''}）`;
  }

  return { render };
}
