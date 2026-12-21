/**
 * kmer.js —— k-mer / minimizer 计算、Jaccard、Mash 距离、ANI 估计与点阵匹配
 */
import { reverseComplement } from './alphabet.js';

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** FNV-1a 32 位哈希 */
export function hashString(str) {
  let h = FNV_OFFSET;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, FNV_PRIME);
  }
  return h >>> 0;
}

/** 规范 k-mer：DNA 取 k-mer 与其反向互补中字典序较小者 */
export function canonicalKmer(kmer) {
  const rc = reverseComplement(kmer);
  return kmer <= rc ? kmer : rc;
}

/** 统计所有 k-mer 出现次数（Map） */
export function kmerCounts(seq, k, { canonical = false } = {}) {
  const map = new Map();
  const n = seq.length;
  for (let i = 0; i + k <= n; i++) {
    let km = seq.slice(i, i + k);
    if (canonical) km = canonicalKmer(km);
    map.set(km, (map.get(km) || 0) + 1);
  }
  return map;
}

/** 去重后的 k-mer 集合 */
export function kmerSet(seq, k, opts = {}) {
  return new Set(kmerCounts(seq, k, opts).keys());
}

/**
 * minimizer 采样：在长度为 w 的滑动窗口内选择哈希最小的 k-mer。
 * @returns {{pos:number, hash:number, kmer:string}[]} 按位置升序、去重
 */
export function minimizers(seq, k, w, { canonical = false } = {}) {
  const n = seq.length;
  if (n < k) return [];
  if (w < 1) w = 1;
  const kmerAt = new Array(n - k + 1);
  const hashAt = new Array(n - k + 1);
  for (let i = 0; i + k <= n; i++) {
    let km = seq.slice(i, i + k);
    if (canonical) km = canonicalKmer(km);
    kmerAt[i] = km;
    hashAt[i] = hashString(km);
  }
  const winCount = n - k - w + 2;
  if (winCount <= 0) {
    // 序列短于一个窗口：退化为单个窗口
    let best = 0;
    for (let i = 1; i < kmerAt.length; i++) if (hashAt[i] < hashAt[best]) best = i;
    return [{ pos: best, hash: hashAt[best], kmer: kmerAt[best] }];
  }
  const picked = new Map(); // pos -> minimizer
  for (let s = 0; s < winCount; s++) {
    let best = s;
    for (let p = s + 1; p < s + w; p++) {
      if (hashAt[p] < hashAt[best]) best = p;
    }
    if (!picked.has(best)) picked.set(best, { pos: best, hash: hashAt[best], kmer: kmerAt[best] });
  }
  return [...picked.values()].sort((a, b) => a.pos - b.pos);
}

/** 集合 Jaccard 指数 */
export function jaccard(setA, setB) {
  if (setA.size === 0 && setB.size === 0) return 1;
  let inter = 0;
  const [small, large] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
  for (const x of small) if (large.has(x)) inter++;
  return inter / (setA.size + setB.size - inter);
}

/**
 * Mash 距离：D = -1/k * ln(2J / (1+J))（Ondov et al., Genome Biology, 2016）
 * J 为 0 时返回 Infinity。
 */
export function mashDistance(j, k) {
  if (j <= 0) return Infinity;
  return (-1 / k) * Math.log((2 * j) / (1 + j));
}

/**
 * 由 Jaccard 指数估计平均核苷酸一致度 ANI ≈ (2J/(1+J))^(1/k) = exp(-D)
 */
export function aniFromJaccard(j, k) {
  if (j <= 0) return 0;
  return Math.pow((2 * j) / (1 + j), 1 / k);
}

/** 频谱：出现 c 次的 k-mer 有多少种 */
export function kmerSpectrum(seq, k, { canonical = false } = {}) {
  const counts = kmerCounts(seq, k, { canonical });
  let maxCount = 1;
  for (const v of counts.values()) if (v > maxCount) maxCount = v;
  const hist = new Array(maxCount + 1).fill(0);
  for (const v of counts.values()) hist[v]++;
  // 返回 1..min(maxCount, 20) 的分布 + 聚合桶
  const cap = 20;
  const out = [];
  for (let c = 1; c <= Math.min(maxCount, cap); c++) out.push({ count: c, distinct: hist[c] || 0 });
  if (maxCount > cap) {
    let rest = 0;
    for (let c = cap + 1; c <= maxCount; c++) rest += hist[c] || 0;
    out.push({ count: cap + 1, distinct: rest, overflow: true });
  }
  return { totalDistinct: counts.size, histogram: out };
}

/**
 * 综合 k-mer 统计
 */
export function kmerStats(seqA, seqB, k, { canonical = false } = {}) {
  const cA = kmerCounts(seqA, k, { canonical });
  const cB = kmerCounts(seqB, k, { canonical });
  const setA = new Set(cA.keys());
  const setB = new Set(cB.keys());
  let shared = 0;
  for (const x of setA) if (setB.has(x)) shared++;
  const j = jaccard(setA, setB);
  const d = mashDistance(j, k);
  const ani = aniFromJaccard(j, k);
  return {
    k,
    canonical,
    distinctA: setA.size,
    distinctB: setB.size,
    shared,
    jaccard: j,
    containmentA: setA.size ? shared / setA.size : 0,
    containmentB: setB.size ? shared / setB.size : 0,
    mashDistance: d,
    ani,
    spectra: {
      A: kmerSpectrum(seqA, k, { canonical }),
      B: kmerSpectrum(seqB, k, { canonical }),
    },
  };
}

/**
 * 点阵匹配：返回所有共享 k-mer 的坐标对 (i, j)。
 * 每个 k-mer 在 B 中最多保留 maxRepeat 个位置，防止重复序列引爆内存。
 */
export function kmerMatches(seqA, seqB, k, { maxPoints = 30000, maxRepeat = 6 } = {}) {
  const map = new Map();
  for (let j = 0; j + k <= seqB.length; j++) {
    const km = seqB.slice(j, j + k);
    let arr = map.get(km);
    if (!arr) {
      arr = [];
      map.set(km, arr);
    }
    if (arr.length < maxRepeat) arr.push(j);
  }
  const points = [];
  let truncated = false;
  const stride = Math.max(1, Math.floor((seqA.length * seqB.length) / 2e7));
  for (let i = 0; i + k <= seqA.length && !truncated; i += (seqA.length > 6000 ? 1 : 1)) {
    const km = seqA.slice(i, i + k);
    const arr = map.get(km);
    if (!arr) continue;
    for (let t = 0; t < arr.length; t++) {
      points.push([i, arr[t]]);
      if (points.length >= maxPoints) {
        truncated = true;
        break;
      }
    }
  }
  return { points, truncated };
}
