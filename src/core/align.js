/**
 * align.js —— 双序列比对核心算法
 *
 * 覆盖：
 *   1. linearDP   : 线性空位罚分动态规划（全局 global / 局部 local / 半全局 semi）
 *   2. affineDP   : Gotoh 三状态仿射空位罚分动态规划（global / local / semi）
 *   3. hirschberg : 线性空间全局比对（O(min(m,n)) 空间）
 *   4. scoreAlignment / buildResult：统一结果结构与统计
 *
 * 约定：空位段长度为 L 时，线性罚分为 L * gap；
 *       仿射罚分为 gapOpen + L * gapExtend（gapOpen / gapExtend 均为负值或 0）。
 */
import { pairScore } from './matrix.js';
import { alignmentStats, identityNoGaps } from './format.js';

const NEG = -1000000000;

/* ------------------------------------------------------------------ */
/* 结果封装                                                             */
/* ------------------------------------------------------------------ */

export function scoreAlignment(alignedA, alignedB, scheme, linear = true) {
  let s = 0;
  for (let i = 0; i < alignedA.length; i++) {
    const a = alignedA[i];
    const b = alignedB[i];
    if (a === '-' || b === '-') s += linear ? scheme.gap : scheme.gapExtend;
    else s += pairScore(a, b, scheme);
  }
  if (!linear) {
    // 加上每个空位段的 gapOpen
    let inGap = false;
    for (let i = 0; i < alignedA.length; i++) {
      const g = alignedA[i] === '-' || alignedB[i] === '-';
      if (g && !inGap) s += scheme.gapOpen;
      inGap = g;
    }
  }
  return s;
}

/**
 * 统一的结果对象。
 * coords 采用 0-based 半开区间 [start, end)，便于与 JS 字符串切片一致；
 * UI 展示时会转换为 1-based。
 */
export function buildResult({
  algorithm,
  mode,
  scheme,
  alignedA,
  alignedB,
  score,
  coords,
  meta = {},
  dp,
  path,
  dpRows,
  dpCols,
}) {
  const stats = alignmentStats(alignedA, alignedB, scheme);
  const res = {
    algorithm,
    mode,
    score,
    alignedA,
    alignedB,
    stats: {
      ...stats,
      identityNoGaps: identityNoGaps(alignedA, alignedB),
    },
    coords,
    meta,
    scoring: {
      kind: scheme.kind,
      linear: scheme.linear,
      match: scheme.match,
      mismatch: scheme.mismatch,
      gap: scheme.gap,
      gapOpen: scheme.gapOpen,
      gapExtend: scheme.gapExtend,
    },
    dp: dp || null,
    path: path || null,
    dpRows: dpRows || 0,
    dpCols: dpCols || 0,
  };
  return res;
}

/* ------------------------------------------------------------------ */
/* 1. 线性空位罚分 DP（NW / SW / 半全局）                                 */
/* ------------------------------------------------------------------ */

export function linearDP(a, b, scheme, mode = 'global', opts = {}) {
  const m = a.length;
  const n = b.length;
  const gap = scheme.gap;
  const cols = n + 1;
  const total = (m + 1) * cols;
  const score = new Int32Array(total);
  const trace = new Uint8Array(total); // 0=diag, 1=up(消费 a), 2=left(消费 b), 3=局部重置

  if (mode === 'global') {
    for (let j = 1; j <= n; j++) {
      score[j] = j * gap;
      trace[j] = 2;
    }
    for (let i = 1; i <= m; i++) {
      score[i * cols] = i * gap;
      trace[i * cols] = 1;
    }
  } else if (mode === 'semi') {
    // 模式序列 a 必须完整参与比对；目标序列 b 两端的空位不计罚分
    for (let i = 1; i <= m; i++) {
      score[i * cols] = i * gap;
      trace[i * cols] = 1;
    }
  }

  let bestScore = mode === 'local' ? 0 : NEG;
  let bestI = 0;
  let bestJ = 0;

  for (let i = 1; i <= m; i++) {
    const ai = a[i - 1];
    const row = i * cols;
    const prev = row - cols;
    for (let j = 1; j <= n; j++) {
      const s = pairScore(ai, b[j - 1], scheme);
      const diag = score[prev + j - 1] + s;
      const up = score[prev + j] + gap;
      const left = score[row + j - 1] + gap;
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
      if (mode === 'local' && v < 0) {
        v = 0;
        t = 3;
      }
      score[row + j] = v;
      trace[row + j] = t;
      if (mode === 'local' && v > bestScore) {
        bestScore = v;
        bestI = i;
        bestJ = j;
      }
    }
  }

  if (mode === 'global') {
    bestI = m;
    bestJ = n;
    bestScore = score[m * cols + n];
  } else if (mode === 'semi') {
    bestI = m;
    let bj = 0;
    let bs = NEG;
    for (let j = 0; j <= n; j++) {
      const v = score[m * cols + j];
      if (v > bs) {
        bs = v;
        bj = j;
      }
    }
    bestJ = bj;
    bestScore = bs;
  }

  const outA = [];
  const outB = [];
  const path = [[bestI, bestJ]];
  let i = bestI;
  let j = bestJ;

  if (mode === 'local') {
    while (i > 0 && j > 0) {
      const idx = i * cols + j;
      if (score[idx] === 0) break;
      const t = trace[idx];
      if (t === 3) break;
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
      path.push([i, j]);
    }
  } else {
    while (i > 0 || j > 0) {
      if (mode === 'semi' && i === 0) break;
      if (i === 0) {
        outA.push('-');
        outB.push(b[j - 1]);
        j--;
      } else if (j === 0) {
        outA.push(a[i - 1]);
        outB.push('-');
        i--;
      } else {
        const t = trace[i * cols + j];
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
      path.push([i, j]);
    }
  }

  outA.reverse();
  outB.reverse();
  path.reverse();

  let coords;
  if (mode === 'global') {
    coords = { startA: 0, endA: m, startB: 0, endB: n };
  } else if (mode === 'local') {
    coords = { startA: i, endA: bestI, startB: j, endB: bestJ };
  } else {
    coords = { startA: 0, endA: m, startB: j, endB: bestJ };
  }

  return {
    alignedA: outA.join(''),
    alignedB: outB.join(''),
    score: bestScore,
    coords,
    path,
    cells: m * n,
    dp: opts.keepMatrix ? score : undefined,
    dpRows: m + 1,
    dpCols: n + 1,
  };
}

/* ------------------------------------------------------------------ */
/* 2. Gotoh 三状态仿射空位罚分 DP                                        */
/* ------------------------------------------------------------------ */

export function affineDP(a, b, scheme, mode = 'global', opts = {}) {
  const m = a.length;
  const n = b.length;
  const cols = n + 1;
  const total = (m + 1) * cols;
  const go = scheme.gapOpen;
  const ge = scheme.gapExtend;

  const M = new Int32Array(total).fill(NEG);
  const X = new Int32Array(total).fill(NEG); // 纵向：消费 a，b 侧为空位
  const Y = new Int32Array(total).fill(NEG); // 横向：消费 b，a 侧为空位
  const tM = new Uint8Array(total); // 0=M 1=X 2=Y 3=局部重置
  const tX = new Uint8Array(total); // 0=来自 M 1=来自 X 3=局部重置
  const tY = new Uint8Array(total); // 0=来自 M 1=来自 Y 3=局部重置

  if (mode === 'local') {
    M.fill(0);
    X.fill(0);
    Y.fill(0);
  } else if (mode === 'global') {
    M[0] = 0;
    for (let i = 1; i <= m; i++) {
      const idx = i * cols;
      X[idx] = go + i * ge;
      tX[idx] = i === 1 ? 0 : 1;
    }
    for (let j = 1; j <= n; j++) {
      Y[j] = go + j * ge;
      tY[j] = j === 1 ? 0 : 1;
    }
  } else {
    // semi：b 的前导空位免费 → 第 0 行 M=0；a 必须完整 → 第 0 列只能纵向空位
    for (let j = 0; j <= n; j++) M[j] = 0;
    for (let i = 1; i <= m; i++) {
      const idx = i * cols;
      X[idx] = go + i * ge;
      tX[idx] = i === 1 ? 0 : 1;
    }
  }

  const dp = opts.keepMatrix ? new Int32Array(total) : null;
  let bestScore = mode === 'local' ? 0 : NEG;
  let bestI = 0;
  let bestJ = 0;
  let bestState = 0;
  let bestStateEnds = 0;

  for (let i = 1; i <= m; i++) {
    const ai = a[i - 1];
    const row = i * cols;
    const prev = row - cols;
    for (let j = 1; j <= n; j++) {
      const idx = row + j;
      const d = prev + j - 1;
      const u = prev + j;
      const l = idx - 1;

      // --- M：来自对角前驱的任一状态 ---
      let pv = M[d];
      let ps = 0;
      if (X[d] > pv) {
        pv = X[d];
        ps = 1;
      }
      if (Y[d] > pv) {
        pv = Y[d];
        ps = 2;
      }
      let mv = pv + pairScore(ai, b[j - 1], scheme);
      if (mode === 'local' && mv < 0) {
        mv = 0;
        ps = 3;
      }
      M[idx] = mv;
      tM[idx] = ps;

      // --- X：消费 a ---
      const xFromM = M[u] + go + ge;
      const xFromX = X[u] + ge;
      let xv;
      let xs;
      if (xFromM >= xFromX) {
        xv = xFromM;
        xs = 0;
      } else {
        xv = xFromX;
        xs = 1;
      }
      if (mode === 'local' && xv < 0) {
        xv = 0;
        xs = 3;
      }
      X[idx] = xv;
      tX[idx] = xs;

      // --- Y：消费 b ---
      const yFromM = M[l] + go + ge;
      const yFromY = Y[l] + ge;
      let yv;
      let ys;
      if (yFromM >= yFromY) {
        yv = yFromM;
        ys = 0;
      } else {
        yv = yFromY;
        ys = 1;
      }
      if (mode === 'local' && yv < 0) {
        yv = 0;
        ys = 3;
      }
      Y[idx] = yv;
      tY[idx] = ys;

      if (dp) dp[idx] = Math.max(mv, xv, yv);

      if (mode === 'local' && mv > bestScore) {
        bestScore = mv;
        bestI = i;
        bestJ = j;
        bestState = 0;
      }
    }
  }

  const last = m * cols + n;
  if (mode === 'global') {
    bestI = m;
    bestJ = n;
    if (M[last] >= X[last] && M[last] >= Y[last]) {
      bestScore = M[last];
      bestState = 0;
    } else if (X[last] >= Y[last]) {
      bestScore = X[last];
      bestState = 1;
    } else {
      bestScore = Y[last];
      bestState = 2;
    }
  } else if (mode === 'semi') {
    bestI = m;
    let bs = NEG;
    let bj = 0;
    let bst = 0;
    for (let j = 0; j <= n; j++) {
      const idx = m * cols + j;
      if (M[idx] > bs) {
        bs = M[idx];
        bj = j;
        bst = 0;
      }
      if (X[idx] > bs) {
        bs = X[idx];
        bj = j;
        bst = 1;
      }
    }
    bestScore = bs;
    bestJ = bj;
    bestState = bst;
  }
  bestStateEnds = bestState;

  // ---- 回溯 ----
  const outA = [];
  const outB = [];
  let i = bestI;
  let j = bestJ;
  let state = bestStateEnds;
  const path = [[i, j]];

  if (mode === 'local') {
    while (i > 0 && j > 0) {
      const idx = i * cols + j;
      if (state === 0) {
        if (M[idx] <= 0) break;
        const s = tM[idx];
        outA.push(a[i - 1]);
        outB.push(b[j - 1]);
        i--;
        j--;
        state = s === 3 ? 0 : s;
      } else if (state === 1) {
        if (X[idx] <= 0) break;
        const s = tX[idx];
        if (s === 3) break;
        outA.push(a[i - 1]);
        outB.push('-');
        i--;
        state = s === 0 ? 0 : 1;
      } else {
        if (Y[idx] <= 0) break;
        const s = tY[idx];
        if (s === 3) break;
        outA.push('-');
        outB.push(b[j - 1]);
        j--;
        state = s === 0 ? 0 : 2;
      }
      path.push([i, j]);
    }
  } else if (mode === 'semi') {
    while (i > 0) {
      const idx = i * cols + j;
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
      path.push([i, j]);
    }
  } else {
    while (i > 0 || j > 0) {
      const idx = i * cols + j;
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
      path.push([i, j]);
    }
  }

  outA.reverse();
  outB.reverse();
  path.reverse();

  let coords;
  if (mode === 'global') {
    coords = { startA: 0, endA: m, startB: 0, endB: n };
  } else if (mode === 'local') {
    coords = { startA: i, endA: bestI, startB: j, endB: bestJ };
  } else {
    coords = { startA: 0, endA: m, startB: j, endB: bestJ };
  }

  return {
    alignedA: outA.join(''),
    alignedB: outB.join(''),
    score: bestScore,
    coords,
    path,
    cells: m * n,
    dp: dp || undefined,
    dpRows: m + 1,
    dpCols: n + 1,
  };
}

/* ------------------------------------------------------------------ */
/* 3. Hirschberg 线性空间全局比对（线性空位罚分）                          */
/* ------------------------------------------------------------------ */

/** 仅计算全局线性 DP 最后一行（O(n) 空间） */
function lastRowScores(a, b, scheme) {
  const n = b.length;
  const gap = scheme.gap;
  let prev = new Int32Array(n + 1);
  let cur = new Int32Array(n + 1);
  for (let j = 1; j <= n; j++) prev[j] = j * gap;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i * gap;
    const ai = a[i - 1];
    for (let j = 1; j <= n; j++) {
      const diag = prev[j - 1] + pairScore(ai, b[j - 1], scheme);
      const up = prev[j] + gap;
      const left = cur[j - 1] + gap;
      cur[j] = diag >= up && diag >= left ? diag : up >= left ? up : left;
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  return prev;
}

function hirschbergRec(a, b, scheme) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return ['-'.repeat(n), b];
  if (n === 0) return [a, '-'.repeat(m)];
  if (m === 1 || n === 1) {
    // 退化情形直接做一次完整 DP（规模为 O(m+n)）
    const r = linearDP(a, b, scheme, 'global');
    return [r.alignedA, r.alignedB];
  }
  const mid = m >> 1;
  const left = lastRowScores(a.slice(0, mid), b, scheme);
  const revA = a.slice(mid).split('').reverse().join('');
  const revB = b.split('').reverse().join('');
  const rightRev = lastRowScores(revA, revB, scheme);
  // rightRev[k] = 将 a[mid..m) 与 b[n-k..n) 比对的最优分数
  let bestK = 0;
  let bestV = NEG;
  for (let k = 0; k <= n; k++) {
    const v = left[k] + rightRev[n - k];
    if (v > bestV) {
      bestV = v;
      bestK = k;
    }
  }
  const [la, lb] = hirschbergRec(a.slice(0, mid), b.slice(0, bestK), scheme);
  const [ra, rb] = hirschbergRec(a.slice(mid), b.slice(bestK), scheme);
  return [la + ra, lb + rb];
}

export function hirschberg(a, b, scheme) {
  const m = a.length;
  const n = b.length;
  let alignedA;
  let alignedB;
  if (m <= n) {
    [alignedA, alignedB] = hirschbergRec(a, b, scheme);
  } else {
    const [ab, bb] = hirschbergRec(b, a, scheme);
    alignedA = bb;
    alignedB = ab;
  }
  const score = scoreAlignment(alignedA, alignedB, scheme, true);
  return {
    alignedA,
    alignedB,
    score,
    coords: { startA: 0, endA: m, startB: 0, endB: n },
    path: null,
    cells: m * n,
    dp: undefined,
    dpRows: 0,
    dpCols: 0,
  };
}

/* ------------------------------------------------------------------ */
/* 4. 历史/兼容命名与辅助                                              */
/* ------------------------------------------------------------------ */

/** Needleman-Wunsch：全局 + 线性空位罚分 */
export function needlemanWunsch(a, b, scheme, opts = {}) {
  return linearDP(a, b, scheme, 'global', opts);
}

/** Smith-Waterman：局部 + 线性空位罚分 */
export function smithWaterman(a, b, scheme, opts = {}) {
  return linearDP(a, b, scheme, 'local', opts);
}

/** 半全局（glocal）：模式序列 a 全长，b 端空位免费 */
export function semiGlobal(a, b, scheme, opts = {}) {
  return linearDP(a, b, scheme, 'semi', opts);
}

/** 由 DP 核心输出构造标准结果对象 */
export function resultFromDP({
  algorithm,
  mode,
  scheme,
  raw,
  cells,
  timeMs,
  extraMeta = {},
}) {
  return buildResult({
    algorithm,
    mode,
    scheme,
    alignedA: raw.alignedA,
    alignedB: raw.alignedB,
    score: raw.score,
    coords: raw.coords,
    meta: {
      cells: cells ?? raw.cells,
      timeMs,
      ...extraMeta,
    },
    dp: raw.dp || null,
    path: raw.path || null,
    dpRows: raw.dpRows || 0,
    dpCols: raw.dpCols || 0,
  });
}
