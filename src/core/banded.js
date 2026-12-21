/**
 * banded.js —— 带状动态规划（线性空位 / 仿射空位）
 *
 * 核心思想：只计算主对角（或由外部 centerFn 给出的引导路径）两侧宽度为 width 的
 * 带状区域，把 O(m·n) 的时空复杂度降为 O(m·(2·width+1))。
 * 若回溯路径触碰带边界，返回 touchedEdge=true，供上层（种子链化算法）自动加倍带宽重算。
 */

const NEG = -1000000000;

function makeBand(m, n, width, centerFn) {
  const lo = new Int32Array(m + 1);
  const hi = new Int32Array(m + 1);
  const W = 2 * width + 1;
  for (let i = 0; i <= m; i++) {
    const c = centerFn ? centerFn(i) : (m === 0 ? 0 : (i * n) / m);
    let l = Math.round(c) - width;
    let h = Math.round(c) + width;
    if (l < 0) l = 0;
    if (h > n) h = n;
    if (h < l) h = l;
    lo[i] = l;
    hi[i] = h;
  }
  return { lo, hi, W };
}

/* ------------------------------------------------------------------ */
/* 1. 带状线性空位 DP（全局）                                            */
/* ------------------------------------------------------------------ */

export function bandedLinearDP(a, b, scheme, { width = 16, centerFn = null, keepPath = true } = {}) {
  const m = a.length;
  const n = b.length;
  const gap = scheme.gap;
  const { lo, hi, W } = makeBand(m, n, width, centerFn);
  const trace = new Uint8Array((m + 1) * W); // 0=diag 1=up 2=left
  let prev = new Int32Array(W).fill(NEG);
  let cur = new Int32Array(W).fill(NEG);

  // 第 0 行
  const rowLen0 = hi[0] - lo[0] + 1;
  for (let k = 0; k < rowLen0; k++) {
    const j = lo[0] + k;
    prev[k] = j * gap;
    trace[k] = 2;
  }
  let bandCells = rowLen0;

  for (let i = 1; i <= m; i++) {
    cur.fill(NEG);
    const loI = lo[i];
    const hiI = hi[i];
    const loP = lo[i - 1];
    const hiP = hi[i - 1];
    const rowLen = hiI - loI + 1;
    bandCells += rowLen;
    for (let k = 0; k < rowLen; k++) {
      const j = loI + k;
      const idx = i * W + k;
      if (j === 0) {
        // 第 0 列
        cur[k] = i * gap;
        trace[idx] = 1;
        continue;
      }
      let diag = NEG;
      let up = NEG;
      let left = NEG;
      if (j - 1 >= loP && j - 1 <= hiP) diag = prev[j - 1 - loP] + pairScoreLocal(a[i - 1], b[j - 1], scheme);
      if (j >= loP && j <= hiP) up = prev[j - loP] + gap;
      if (k > 0) left = cur[k - 1] + gap;
      let v;
      let t;
      if (diag >= up && diag >= left) {
        v = diag;
        t = 0;
      } else if (up >= left) {
        v = up;
        t = 1;
      } else {
        v = left;
        t = 2;
      }
      cur[k] = v;
      trace[idx] = t;
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }

  // 检查终点 (m,n) 是否在带内
  const nInBand = n >= lo[m] && n <= hi[m];
  if (!nInBand) {
    return {
      alignedA: a,
      alignedB: b,
      score: NEG,
      coords: { startA: 0, endA: m, startB: 0, endB: n },
      path: null,
      cells: bandCells,
      bandWidth: width,
      bandCells,
      touchedEdge: true,
      failed: true,
    };
  }

  // 回溯
  const outA = [];
  const outB = [];
  const path = keepPath ? [[m, n]] : null;
  let touchedEdge = false;
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    const loI = lo[i];
    const hiI = hi[i];
    if (i > 0 && j > 0 && i < m) {
      const k = j - loI;
      if (k === 0 || j === hiI) touchedEdge = true;
    }
    if (i === 0) {
      outA.push('-');
      outB.push(b[j - 1]);
      j--;
    } else if (j === 0) {
      outA.push(a[i - 1]);
      outB.push('-');
      i--;
    } else {
      const k = j - lo[i];
      const t = trace[i * W + k];
      if (t === 0) {
        outA.push(a[i - 1]);
        outB.push(b[j - 1]);
        i--;
        j--;
      } else if (t === 1) {
        outA.push(a[i - 1]);
        outB.push('-');
        i--;
      } else {
        outA.push('-');
        outB.push(b[j - 1]);
        j--;
      }
    }
    if (path) path.push([i, j]);
  }
  outA.reverse();
  outB.reverse();
  if (path) path.reverse();

  // 重新累计得分（避免带状截断带来的不一致）
  let score = 0;
  for (let t = 0; t < outA.length; t++) {
    if (outA[t] === '-' || outB[t] === '-') score += gap;
    else score += pairScoreLocal(outA[t], outB[t], scheme);
  }

  return {
    alignedA: outA.join(''),
    alignedB: outB.join(''),
    score,
    coords: { startA: 0, endA: m, startB: 0, endB: n },
    path,
    cells: bandCells,
    bandWidth: width,
    bandCells,
    touchedEdge,
    failed: false,
  };
}

/* ------------------------------------------------------------------ */
/* 2. 带状仿射空位 DP（全局，三状态 Gotoh）                              */
/* ------------------------------------------------------------------ */

export function bandedAffineDP(a, b, scheme, { width = 16, centerFn = null, keepPath = true } = {}) {
  const m = a.length;
  const n = b.length;
  const go = scheme.gapOpen;
  const ge = scheme.gapExtend;
  const { lo, hi, W } = makeBand(m, n, width, centerFn);
  const total = (m + 1) * W;

  const M = new Int32Array(total).fill(NEG);
  const X = new Int32Array(total).fill(NEG);
  const Y = new Int32Array(total).fill(NEG);
  const tM = new Uint8Array(total);
  const tX = new Uint8Array(total);
  const tY = new Uint8Array(total);

  // 第 0 行：M(0,0)=0；沿行方向为横向空位 Y
  const lo0 = lo[0];
  if (lo0 === 0 && hi[0] >= 0) {
    M[0] = 0;
    let prevJ = 0;
    for (let k = 1; k <= hi[0] - lo0; k++) {
      const j = lo0 + k;
      if (j - 1 === prevJ && j - 1 >= lo0 && j - 1 <= hi[0]) {
        const pidx = 0 * W + (j - 1 - lo0);
        if (j === 1) {
          Y[k] = M[pidx] + go + ge;
          tY[k] = 0;
        } else {
          Y[k] = Y[pidx] + ge;
          tY[k] = 1;
        }
        prevJ = j;
      }
    }
  }

  let bandCells = hi[0] - lo[0] + 1;

  for (let i = 1; i <= m; i++) {
    const loI = lo[i];
    const hiI = hi[i];
    const loP = lo[i - 1];
    const hiP = hi[i - 1];
    const rowLen = hiI - loI + 1;
    bandCells += rowLen;
    const rowBase = i * W;
    const prevBase = (i - 1) * W;
    const ai = a[i - 1];

    // 第 0 列（若在带内）：纵向空位 X
    if (loI === 0) {
      const idx = rowBase;
      if (i === 1) {
        X[idx] = M[prevBase] + go + ge;
        tX[idx] = 0;
      } else if (loP === 0) {
        X[idx] = X[prevBase] + ge;
        tX[idx] = 1;
      }
    }

    const startK = loI === 0 ? 1 : 0;
    for (let k = startK; k < rowLen; k++) {
      const j = loI + k;
      const idx = rowBase + k;
      const bj = b[j - 1];

      // 前驱在上一行带内的列索引
      const dk = j - 1 - loP;
      const uk = j - loP;
      const hasD = dk >= 0 && j - 1 <= hiP;
      const hasU = uk >= 0 && j <= hiP;

      // M
      let pv = NEG;
      let ps = 0;
      if (hasD) {
        const pd = prevBase + dk;
        pv = M[pd];
        ps = 0;
        if (X[pd] > pv) {
          pv = X[pd];
          ps = 1;
        }
        if (Y[pd] > pv) {
          pv = Y[pd];
          ps = 2;
        }
      }
      M[idx] = pv + pairScoreLocal(ai, bj, scheme);
      tM[idx] = ps;

      // X：来自上一行同列（M 或 X）
      let xv = NEG;
      let xs = 0;
      if (hasU) {
        const pu = prevBase + uk;
        const a1 = M[pu] + go + ge;
        const a2 = X[pu] + ge;
        if (a1 >= a2) {
          xv = a1;
          xs = 0;
        } else {
          xv = a2;
          xs = 1;
        }
      }
      X[idx] = xv;
      tX[idx] = xs;

      // Y：来自本行左侧（M 或 Y）
      let yv = NEG;
      let ys = 0;
      if (k > 0) {
        const pl = idx - 1;
        const b1 = M[pl] + go + ge;
        const b2 = Y[pl] + ge;
        if (b1 >= b2) {
          yv = b1;
          ys = 0;
        } else {
          yv = b2;
          ys = 1;
        }
      }
      Y[idx] = yv;
      tY[idx] = ys;
    }
  }

  const nInBand = n >= lo[m] && n <= hi[m];
  if (!nInBand) {
    return {
      alignedA: a,
      alignedB: b,
      score: NEG,
      coords: { startA: 0, endA: m, startB: 0, endB: n },
      path: null,
      cells: bandCells,
      bandWidth: width,
      bandCells,
      touchedEdge: true,
      failed: true,
    };
  }

  // 终点三状态取最大
  const endIdx = m * W + (n - lo[m]);
  let state = 0;
  let best = M[endIdx];
  if (X[endIdx] > best) {
    best = X[endIdx];
    state = 1;
  }
  if (Y[endIdx] > best) {
    best = Y[endIdx];
    state = 2;
  }

  const outA = [];
  const outB = [];
  const path = keepPath ? [[m, n]] : null;
  let touchedEdge = false;
  let i = m;
  let j = n;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && i < m) {
      const k = j - lo[i];
      if (k === 0 || j === hi[i]) touchedEdge = true;
    }
    const idx = i * W + (j - lo[i]);
    if (state === 0) {
      const s = tM[idx];
      outA.push(a[i - 1]);
      outB.push(b[j - 1]);
      i--;
      j--;
      state = s;
    } else if (state === 1) {
      const s = tX[idx];
      outA.push(a[i - 1]);
      outB.push('-');
      i--;
      state = s === 0 ? 0 : 1;
    } else {
      const s = tY[idx];
      outA.push('-');
      outB.push(b[j - 1]);
      j--;
      state = s === 0 ? 0 : 2;
    }
    if (path) path.push([i, j]);
  }
  outA.reverse();
  outB.reverse();
  if (path) path.reverse();

  return {
    alignedA: outA.join(''),
    alignedB: outB.join(''),
    score: best,
    coords: { startA: 0, endA: m, startB: 0, endB: n },
    path,
    cells: bandCells,
    bandWidth: width,
    bandCells,
    touchedEdge,
    failed: false,
  };
}

/* 本地引用矩阵打分，避免循环内走 ESM 命名空间开销 */
import { pairScore } from './matrix.js';
function pairScoreLocal(a, b, scheme) {
  return pairScore(a, b, scheme);
}
