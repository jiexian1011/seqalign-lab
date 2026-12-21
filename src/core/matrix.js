/**
 * matrix.js —— 打分矩阵与打分方案
 * BLOSUM62 数据取自 NCBI 标准 BLOSUM62（Henikoff & Henikoff, 1992）。
 */

export const BLOSUM62_ORDER = 'ARNDCQEGHILKMFPSTWYVBZX*';

// 行顺序与列顺序均为 BLOSUM62_ORDER，共 24×24
const BLOSUM62_ROWS = [
  [4, -1, -2, -2, 0, -1, -1, 0, -2, -1, -1, -1, -1, -2, -1, 1, 0, -3, -2, 0, -2, -1, 0, -4],
  [-1, 5, 0, -2, -3, 1, 0, -2, 0, -3, -2, 2, -1, -3, -2, -1, -1, -3, -2, -3, -1, 0, -1, -4],
  [-2, 0, 6, 1, -3, 0, 0, 0, 1, -3, -3, 0, -2, -3, -2, 1, 0, -4, -2, -3, 3, 0, -1, -4],
  [-2, -2, 1, 6, -3, 0, 2, -1, -1, -3, -4, -1, -3, -3, -1, 0, -1, -4, -3, -3, 4, 1, -1, -4],
  [0, -3, -3, -3, 9, -3, -4, -3, -3, -1, -1, -3, -1, -2, -3, -1, -1, -2, -2, -1, -3, -3, -2, -4],
  [-1, 1, 0, 0, -3, 5, 2, -2, 0, -3, -2, 1, 0, -3, -1, 0, -1, -2, -1, -2, 0, 3, -1, -4],
  [-1, 0, 0, 2, -4, 2, 5, -2, 0, -3, -3, 1, -2, -3, -1, 0, -1, -3, -2, -2, 1, 4, -1, -4],
  [0, -2, 0, -1, -3, -2, -2, 6, -2, -4, -4, -2, -3, -3, -2, 0, -2, -2, -3, -3, -1, -2, -1, -4],
  [-2, 0, 1, -1, -3, 0, 0, -2, 8, -3, -3, -1, -2, -1, -2, -1, -2, -2, 2, -3, 0, 0, -1, -4],
  [-1, -3, -3, -3, -1, -3, -3, -4, -3, 4, 2, -3, 1, 0, -3, -2, -1, -3, -1, 3, -3, -3, -1, -4],
  [-1, -2, -3, -4, -1, -2, -3, -4, -3, 2, 4, -2, 2, 0, -3, -2, -1, -2, -1, 1, -4, -3, -1, -4],
  [-1, 2, 0, -1, -3, 1, 1, -2, -1, -3, -2, 5, -1, -3, -1, 0, -1, -3, -2, -2, 0, 1, -1, -4],
  [-1, -1, -2, -3, -1, 0, -2, -3, -2, 1, 2, -1, 5, 0, -2, -1, -1, -1, -1, 1, -3, -1, -1, -4],
  [-2, -3, -3, -3, -2, -3, -3, -3, -1, 0, 0, -3, 0, 6, -4, -2, -2, 1, 3, -1, -3, -3, -1, -4],
  [-1, -2, -2, -1, -3, -1, -1, -2, -2, -3, -3, -1, -2, -4, 7, -1, -1, -4, -3, -2, -2, -1, -2, -4],
  [1, -1, 1, 0, -1, 0, 0, 0, -1, -2, -2, 0, -1, -2, -1, 4, 1, -3, -2, -2, 0, 0, 0, -4],
  [0, -1, 0, -1, -1, -1, -1, -2, -2, -1, -1, -1, -1, -2, -1, 1, 5, -2, -2, 0, -1, -1, 0, -4],
  [-3, -3, -4, -4, -2, -2, -3, -2, -2, -3, -2, -3, -1, 1, -4, -3, -2, 11, 2, -3, -4, -3, -2, -4],
  [-2, -2, -2, -3, -2, -1, -2, -3, 2, -1, -1, -2, -1, 3, -3, -2, -2, 2, 7, -1, -3, -2, -1, -4],
  [0, -3, -3, -3, -1, -2, -2, -3, -3, 3, 1, -2, 1, -1, -2, -2, 0, -3, -1, 4, -3, -2, -1, -4],
  [-2, -1, 3, 4, -3, 0, 1, -1, 0, -3, -4, 0, -3, -3, -2, 0, -1, -4, -3, -3, 4, 1, -1, -4],
  [-1, 0, 0, 1, -3, 3, 4, -2, 0, -3, -3, 1, -1, -3, -1, 0, -1, -3, -2, -2, 1, 4, -1, -4],
  [0, -1, -1, -1, -2, -1, -1, -1, -1, -1, -1, -1, -1, -1, -2, 0, 0, -2, -1, -1, -1, -1, -1, -4],
  [-4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, 1],
];

/** 构造稠密矩阵查询表：索引为字符在 ORDER 中的位置 */
export function buildBlosum62() {
  const idx = new Map();
  for (let i = 0; i < BLOSUM62_ORDER.length; i++) idx.set(BLOSUM62_ORDER[i], i);
  const size = BLOSUM62_ORDER.length;
  const table = new Int8Array(size * size);
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) table[i * size + j] = BLOSUM62_ROWS[i][j];
  }
  return { name: 'BLOSUM62', order: BLOSUM62_ORDER, size, table, index: idx };
}

export const BLOSUM62 = buildBlosum62();

/** 取两个字符的 BLOSUM62 分数；未知字符回退为 X 行 */
export function blosumScore(a, b) {
  const ia = BLOSUM62.index.has(a) ? BLOSUM62.index.get(a) : BLOSUM62.index.get('X');
  const ib = BLOSUM62.index.has(b) ? BLOSUM62.index.get(b) : BLOSUM62.index.get('X');
  return BLOSUM62.table[ia * BLOSUM62.size + ib];
}

/**
 * 生成打分方案。
 * linear=true 时使用线性空位罚分 gap（每引入一个空位字符扣 gap）；
 * linear=false 时使用仿射空位罚分：长度为 L 的空位段扣 gapOpen + L * gapExtend。
 *
 * @param {object} opts
 */
export function makeScheme({
  kind = 'dna', // 'dna' | 'protein'
  linear = true,
  match = 2,
  mismatch = -1,
  gap = -2,
  gapOpen = -4,
  gapExtend = -1,
} = {}) {
  return {
    kind,
    linear,
    match,
    mismatch,
    gap: linear ? gap : gapOpen + gapExtend, // 供线性算法在不支持仿射时退化使用
    gapOpen,
    gapExtend,
  };
}

/** 单字符打分（不含空位） */
export function pairScore(a, b, scheme) {
  if (scheme.kind === 'protein') return blosumScore(a, b);
  return a === b ? scheme.match : scheme.mismatch;
}

/** 供 UI 展示的单字符打分函数（矩阵或 match/mismatch） */
export function scoreFunction(scheme) {
  if (scheme.kind === 'protein') return (a, b) => blosumScore(a, b);
  return (a, b) => (a === b ? scheme.match : scheme.mismatch);
}
