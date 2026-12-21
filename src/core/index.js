/**
 * index.js —— 统一比对入口：根据算法标识分发到具体实现，并记录耗时与计算单元数
 */
import { affineDP, linearDP, hirschberg, buildResult } from './align.js';
import { bandedLinearDP } from './banded.js';
import { seededAlign } from './seed.js';

export const ALGORITHMS = {
  nw: {
    id: 'nw',
    name: 'Needleman–Wunsch',
    short: 'NW 全局',
    family: 'linear',
    modes: ['global'],
    defaultMode: 'global',
    needsWidth: false,
    needsSeed: false,
    desc: '经典全局比对动态规划，线性空位罚分，O(mn) 时间与空间。',
  },
  sw: {
    id: 'sw',
    name: 'Smith–Waterman',
    short: 'SW 局部',
    family: 'linear',
    modes: ['local'],
    defaultMode: 'local',
    needsWidth: false,
    needsSeed: false,
    desc: '局部比对动态规划，分数下限为 0，自动定位最佳局部相似区段。',
  },
  semi: {
    id: 'semi',
    name: '半全局（Glocal）',
    short: '半全局',
    family: 'linear',
    modes: ['semi'],
    defaultMode: 'semi',
    needsWidth: false,
    needsSeed: false,
    desc: '模式序列 A 全长参与比对，目标序列 B 两端空位不计罚分。',
  },
  gotoh: {
    id: 'gotoh',
    name: 'Gotoh 仿射罚分',
    short: 'Gotoh 仿射',
    family: 'affine',
    modes: ['global', 'local', 'semi'],
    defaultMode: 'global',
    needsWidth: false,
    needsSeed: false,
    desc: '三状态（M/X/Y）动态规划实现仿射空位罚分，空位段扣分 gapOpen + L·gapExtend。',
  },
  hirschberg: {
    id: 'hirschberg',
    name: 'Hirschberg 线性空间',
    short: 'Hirschberg',
    family: 'linear',
    modes: ['global'],
    defaultMode: 'global',
    needsWidth: false,
    needsSeed: false,
    desc: '分治 + 正反向行评分，在 O(min(m,n)) 空间内求得全局最优比对。',
  },
  banded: {
    id: 'banded',
    name: '带状 DP（Banded）',
    short: '带状 DP',
    family: 'linear',
    modes: ['global'],
    defaultMode: 'global',
    needsWidth: true,
    needsSeed: false,
    desc: '仅计算主对角线两侧宽度 w 的带状区域，复杂度 O(m(2w+1))，路径触边会给出提示。',
  },
  seeded: {
    id: 'seeded',
    name: '种子-链化-带状精化',
    short: '种子链化',
    family: 'affine',
    modes: ['global'],
    defaultMode: 'global',
    needsWidth: true,
    needsSeed: true,
    desc: 'minimizer 种子 → 共线性链化 → 引导带内仿射 Gotoh 精化，适合长序列快速比对。',
  },
};

export const MODE_LABELS = {
  global: '全局比对',
  local: '局部比对',
  semi: '半全局比对',
};

/** 精确全长 DP 的规模建议上限（超出时 UI 提示改用带状/种子算法） */
export const EXACT_CELL_LIMIT = 4_000_000;

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * @param {object} params
 * @param {string} params.seqA
 * @param {string} params.seqB
 * @param {string} params.algorithm  见 ALGORITHMS
 * @param {string} [params.mode]
 * @param {object} params.scheme     makeScheme() 产物
 * @param {number} [params.bandWidth]
 * @param {number} [params.seedK]
 * @param {number} [params.minimizerW]
 * @param {boolean} [params.keepMatrix]
 */
export function runAlignment({
  seqA,
  seqB,
  algorithm = 'nw',
  mode,
  scheme,
  bandWidth = 16,
  seedK,
  minimizerW,
  keepMatrix = false,
}) {
  const info = ALGORITHMS[algorithm];
  if (!info) throw new Error(`未知算法: ${algorithm}`);
  const a = seqA;
  const b = seqB;
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) throw new Error('两条序列都不能为空');

  const useMode = mode && info.modes.includes(mode) ? mode : info.defaultMode;
  const t0 = now();
  let raw;
  let metaExtra = {};

  if (algorithm === 'nw') {
    raw = linearDP(a, b, scheme, 'global', { keepMatrix });
    metaExtra = { cells: m * n };
  } else if (algorithm === 'sw') {
    raw = linearDP(a, b, scheme, 'local', { keepMatrix });
    metaExtra = { cells: m * n };
  } else if (algorithm === 'semi') {
    raw = linearDP(a, b, scheme, 'semi', { keepMatrix });
    metaExtra = { cells: m * n };
  } else if (algorithm === 'gotoh') {
    raw = affineDP(a, b, scheme, useMode, { keepMatrix });
    metaExtra = { cells: m * n };
  } else if (algorithm === 'hirschberg') {
    raw = hirschberg(a, b, scheme);
    metaExtra = { cells: m * n };
  } else if (algorithm === 'banded') {
    raw = bandedLinearDP(a, b, scheme, {
      width: Math.max(1, bandWidth | 0),
      keepPath: true,
    });
    metaExtra = {
      cells: raw.bandCells,
      bandWidth: raw.bandWidth,
      touchedEdge: raw.touchedEdge,
      failed: raw.failed,
    };
  } else if (algorithm === 'seeded') {
    raw = seededAlign(a, b, scheme, {
      k: seedK,
      w: minimizerW,
      width: Math.max(1, bandWidth | 0),
    });
    metaExtra = { cells: raw.bandCells, ...raw.meta };
  }

  const timeMs = now() - t0;

  const score = raw.score;
  const extraMeta = {
    ...metaExtra,
    timeMs,
    fullCells: m * n,
    keepMatrix: !!keepMatrix,
    dpAttached: !!raw.dp,
  };

  return buildResult({
    algorithm,
    mode: useMode,
    scheme,
    alignedA: raw.alignedA,
    alignedB: raw.alignedB,
    score,
    coords: raw.coords,
    meta: extraMeta,
    dp: keepMatrix ? raw.dp || null : null,
    path: raw.path || null,
    dpRows: raw.dpRows || 0,
    dpCols: raw.dpCols || 0,
  });
}
