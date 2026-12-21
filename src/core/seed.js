/**
 * seed.js —— 种子-链化-带状精化 快速比对（Seeded chaining + banded Gotoh）
 *
 * 流程：
 *   1. minimizer 采样：对 A、B 分别提取 (k, w) minimizer；
 *   2. 锚点（anchor）：相同 minimizer 哈希在两条序列上的坐标对 (i, j)；
 *   3. 链化（chaining）：动态规划选出共线性最优的锚点链（类似 minimap2 的简化版）；
 *   4. 三段分解：锚点链左端悬垂区（prefix）、链覆盖的中段（middle）、右端悬垂区（suffix）；
 *      - 中段用锚点链插值出引导路径 guide(i)，在带宽为 w 的带内做仿射 Gotoh，
 *        路径触边则自动加倍带宽重算；
 *      - 两端悬垂区按对角带做仿射 Gotoh（带宽足以覆盖长度差）；
 *   5. 拼接三段结果，保证为全局比对且空位罚分与全长 Gotoh 一致。
 *
 * 中段复杂度约为 O(m_mid·(2w+1))，显著优于全长 DP 的 O(m·n)。
 */
import { minimizers } from './kmer.js';
import { bandedAffineDP } from './banded.js';

/** 查找锚点 */
export function findAnchors(a, b, { k = 15, w = 10, canonical = true, maxAnchors = 1600 } = {}) {
  const minsA = minimizers(a, k, w, { canonical });
  const minsB = minimizers(b, k, w, { canonical });
  const index = new Map();
  for (const m of minsB) {
    let arr = index.get(m.hash);
    if (!arr) {
      arr = [];
      index.set(m.hash, arr);
    }
    if (arr.length < 4) arr.push(m.pos);
  }
  const anchors = [];
  for (const m of minsA) {
    const arr = index.get(m.hash);
    if (!arr) continue;
    for (const j of arr) anchors.push({ i: m.pos, j, k });
  }
  anchors.sort((p, q) => p.i - q.i || p.j - q.j);

  if (anchors.length > maxAnchors) {
    const picked = [];
    const last = anchors.length - 1;
    for (let t = 0; t < maxAnchors; t++) {
      picked.push(anchors[Math.round((t * last) / (maxAnchors - 1))]);
    }
    return picked;
  }
  return anchors;
}

/**
 * 锚点链化：带间隔罚分的动态规划
 * 对每个锚点 p：f[p] = k + max(0, max_q f[q] - 0.05*(di+dj) - 0.5*|di-dj|)
 * 其中 q 必须严格位于 p 的左上方且不重叠，di、dj 为两者之间的未覆盖间距。
 */
export function chainAnchors(anchors, { gapPenalty = 0.05, diffPenalty = 0.5 } = {}) {
  const n = anchors.length;
  if (n === 0) return [];
  const f = new Float64Array(n);
  const prev = new Int32Array(n).fill(-1);
  let bestEnd = 0;
  let bestScore = -Infinity;
  for (let p = 0; p < n; p++) {
    const ap = anchors[p];
    let best = 0;
    let bestQ = -1;
    for (let q = 0; q < p; q++) {
      const aq = anchors[q];
      if (aq.i + aq.k > ap.i || aq.j + aq.k > ap.j) continue;
      const di = ap.i - (aq.i + aq.k);
      const dj = ap.j - (aq.j + aq.k);
      const cand = f[q] - gapPenalty * (di + dj) - diffPenalty * Math.abs(di - dj);
      if (cand > best) {
        best = cand;
        bestQ = q;
      }
    }
    f[p] = ap.k + best;
    prev[p] = bestQ;
    if (f[p] > bestScore) {
      bestScore = f[p];
      bestEnd = p;
    }
  }
  const chain = [];
  for (let p = bestEnd; p !== -1; p = prev[p]) chain.push(anchors[p]);
  chain.reverse();
  return chain;
}

/**
 * 由锚点链构造逐行引导位置 guide[i]（长度 m+1，局部坐标）
 * 锚点内部斜率为 1；相邻锚点之间、两端以直线插值。
 */
export function buildGuide(m, n, chain) {
  const guide = new Float64Array(m + 1);
  if (chain.length === 0) {
    for (let i = 0; i <= m; i++) guide[i] = m === 0 ? 0 : (i * n) / m;
    return guide;
  }
  const pts = [{ i: 0, j: 0 }];
  for (const a of chain) {
    const s = { i: Math.max(0, Math.min(m, a.i)), j: Math.max(0, Math.min(n, a.j)) };
    const e = { i: Math.max(0, Math.min(m, a.i + a.k)), j: Math.max(0, Math.min(n, a.j + a.k)) };
    const last = pts[pts.length - 1];
    if (s.i > last.i || s.j > last.j) pts.push(s);
    const last2 = pts[pts.length - 1];
    if (e.i >= last2.i && e.j >= last2.j) pts.push(e);
  }
  const lastPt = pts[pts.length - 1];
  if (lastPt.i < m || lastPt.j < n) pts.push({ i: m, j: n });

  let seg = 0;
  for (let i = 0; i <= m; i++) {
    while (seg < pts.length - 2 && i > pts[seg + 1].i) seg++;
    const p0 = pts[seg];
    const p1 = pts[seg + 1];
    const t = p1.i === p0.i ? 0 : (i - p0.i) / (p1.i - p0.i);
    let v = p0.j + t * (p1.j - p0.j);
    if (v < 0) v = 0;
    if (v > n) v = n;
    guide[i] = v;
  }
  return guide;
}

/** 两端悬垂区：线性对角引导的带状仿射比对 */
function alignFlank(a, b, scheme, width) {
  if (a.length === 0 && b.length === 0) {
    return { alignedA: '', alignedB: '', score: 0, bandCells: 0, bandWidth: 0, touchedEdge: false, retries: 0, failed: false, path: null };
  }
  if (a.length === 0) {
    return { alignedA: '-'.repeat(b.length), alignedB: b, score: scheme.gapOpen + b.length * scheme.gapExtend, bandCells: 0, bandWidth: 0, touchedEdge: false, retries: 0, failed: false, path: null };
  }
  if (b.length === 0) {
    return { alignedA: a, alignedB: '-'.repeat(a.length), score: scheme.gapOpen + a.length * scheme.gapExtend, bandCells: 0, bandWidth: 0, touchedEdge: false, retries: 0, failed: false, path: null };
  }
  let w = Math.max(1, width, Math.abs(a.length - b.length) + 2);
  let raw = null;
  let retries = 0;
  for (let attempt = 0; attempt <= 3; attempt++) {
    raw = bandedAffineDP(a, b, scheme, { width: w, centerFn: null, keepPath: true });
    if (!raw.failed && !raw.touchedEdge) break;
    if (attempt < 3) {
      w *= 2;
      retries++;
    }
  }
  return { ...raw, retries };
}

/**
 * 种子-链化-带状精化比对（全局）
 */
export function seededAlign(a, b, scheme, opts = {}) {
  const m = a.length;
  const n = b.length;
  const isProtein = scheme.kind === 'protein';
  const k = opts.k ?? (isProtein ? 4 : 15);
  const w = opts.w ?? (isProtein ? 8 : 10);
  const canonical = opts.canonical ?? !isProtein;
  const initWidth = opts.width ?? (isProtein ? 12 : 16);
  const maxRetries = opts.maxRetries ?? 3;

  const anchors = findAnchors(a, b, { k, w, canonical, maxAnchors: 1600 });
  const chain = chainAnchors(anchors);

  if (chain.length === 0) {
    // 无共线锚点：退化为全长对角带
    let width = initWidth;
    let raw = null;
    let retries = 0;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      raw = bandedAffineDP(a, b, scheme, { width, centerFn: null, keepPath: true });
      if (!raw.failed && !raw.touchedEdge) break;
      if (attempt < maxRetries) {
        width *= 2;
        retries++;
      }
    }
    return {
      ...raw,
      meta: {
        k, w, canonical: canonical ? 1 : 0,
        anchors: anchors.length, chainLength: 0, chain: [],
        bandWidth: raw.bandWidth, retries, touchedEdge: raw.touchedEdge || false, fallback: true,
      },
    };
  }

  const first = chain[0];
  const last = chain[chain.length - 1];
  const sA = Math.max(0, Math.min(m, first.i));
  const sB = Math.max(0, Math.min(n, first.j));
  const eA = Math.max(sA, Math.min(m, last.i + last.k));
  const eB = Math.max(sB, Math.min(n, last.j + last.k));

  // 1) 左悬垂区
  const pre = alignFlank(a.slice(0, sA), b.slice(0, sB), scheme, initWidth);

  // 2) 中段：锚点链引导带
  const midA = a.slice(sA, eA);
  const midB = b.slice(sB, eB);
  const localChain = chain.map((x) => ({ i: x.i - sA, j: x.j - sB, k: x.k }));
  const guide = buildGuide(midA.length, midB.length, localChain);
  const centerFn = (i) => guide[i];
  let width = initWidth;
  let mid = null;
  let retries = 0;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    mid = bandedAffineDP(midA, midB, scheme, { width, centerFn, keepPath: true });
    if (!mid.failed && !mid.touchedEdge) break;
    if (attempt < maxRetries) {
      width *= 2;
      retries++;
    }
  }

  // 3) 右悬垂区
  const suf = alignFlank(a.slice(eA), b.slice(eB), scheme, initWidth);

  const alignedA = pre.alignedA + mid.alignedA + suf.alignedA;
  const alignedB = pre.alignedB + mid.alignedB + suf.alignedB;
  const score = pre.score + mid.score + suf.score;

  // 拼接路径（仅中段有引导带；两端悬垂区不计入可视化路径）
  let path = null;
  if (mid.path && (pre.alignedA.length === 0 || pre.alignedA.replace(/-/g, '').length === 0)) {
    path = mid.path.map(([i, j]) => [i + sA, j + sB]);
  }

  return {
    alignedA,
    alignedB,
    score,
    coords: { startA: 0, endA: m, startB: 0, endB: n },
    path,
    bandCells: pre.bandCells + mid.bandCells + suf.bandCells,
    bandWidth: mid.bandWidth,
    touchedEdge: mid.touchedEdge || false,
    failed: mid.failed || pre.failed || suf.failed || false,
    meta: {
      k,
      w,
      canonical: canonical ? 1 : 0,
      anchors: anchors.length,
      chainLength: chain.length,
      chain: chain.slice(0, 400),
      bandWidth: mid.bandWidth,
      retries: retries + pre.retries + suf.retries,
      touchedEdge: mid.touchedEdge || pre.touchedEdge || suf.touchedEdge || false,
      fallback: false,
    },
  };
}
