import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOSUM62, blosumScore, makeScheme } from '../src/core/matrix.js';
import { linearDP, affineDP, hirschberg, scoreAlignment } from '../src/core/align.js';
import { bandedLinearDP, bandedAffineDP } from '../src/core/banded.js';
import { seededAlign } from '../src/core/seed.js';
import { runAlignment, ALGORITHMS } from '../src/core/index.js';
import { mulberry32, reverseComplement, detectType } from '../src/core/alphabet.js';

const DNA = makeScheme({ kind: 'dna', linear: true, match: 2, mismatch: -1, gap: -2 });
const DNA_AFFINE = makeScheme({ kind: 'dna', linear: false, match: 2, mismatch: -2, gapOpen: -4, gapExtend: -1 });
const PROTEIN_AFFINE = makeScheme({ kind: 'protein', linear: false, gapOpen: -11, gapExtend: -1 });

function randSeq(len, seed, alphabet = 'ACGT') {
  const rand = mulberry32(seed);
  let s = '';
  for (let i = 0; i < len; i++) s += alphabet[Math.floor(rand() * alphabet.length)];
  return s;
}

/* ---------------- 打分矩阵 ---------------- */

test('BLOSUM62：对称性与经典对角值', () => {
  assert.equal(BLOSUM62.table.length, 24 * 24);
  assert.equal(blosumScore('A', 'A'), 4);
  assert.equal(blosumScore('W', 'W'), 11);
  assert.equal(blosumScore('C', 'C'), 9);
  assert.equal(blosumScore('W', 'C'), -2);
  assert.equal(blosumScore('H', 'Y'), 2);
  // 对称
  const letters = 'ARNDCQEGHILKMFPSTWYV';
  for (const x of letters) {
    for (const y of letters) {
      assert.equal(blosumScore(x, y), blosumScore(y, x), `对称性 ${x}/${y}`);
    }
  }
});

/* ---------------- 基础 DP ---------------- */

test('NW 全局：经典小例子分数与路径一致', () => {
  // A=GATTACA, B=GCATGCU，match=1 mismatch=-1 gap=-1
  // 最优比对 G-ATTACA / GCA-TGCU，得分 0
  const sc = makeScheme({ kind: 'dna', linear: true, match: 1, mismatch: -1, gap: -1 });
  const r = linearDP('GATTACA', 'GCATGCU', sc, 'global', { keepMatrix: true });
  assert.equal(r.score, scoreAlignment(r.alignedA, r.alignedB, sc, true));
  assert.equal(r.alignedA.replace(/-/g, ''), 'GATTACA');
  assert.equal(r.alignedB.replace(/-/g, ''), 'GCATGCU');
  assert.equal(r.score, 0);
  assert.equal(r.alignedA, 'G-ATTACA');
  assert.equal(r.alignedB, 'GCA-TGCU');
  // DP 矩阵维度与路径起止点
  assert.equal(r.dp.length, 8 * 8);
  assert.deepEqual(r.path[0], [0, 0]);
  assert.deepEqual(r.path[r.path.length - 1], [7, 7]);
  assert.equal(r.path.length, 9); // 8 列比对 = 6 个对角步 + 2 个空位步，共 8 步、9 个格点
});

test('NW/SW/半全局：完全匹配时分数为 match × 长度', () => {
  const s = 'ACGTACGTAC';
  const g = linearDP(s, s, DNA, 'global');
  assert.equal(g.score, 20);
  assert.equal(g.alignedA, s);
  assert.equal(g.alignedB, s);
  const l = linearDP(s, s, DNA, 'local');
  assert.equal(l.score, 20);
  assert.equal(l.coords.startA, 0);
  assert.equal(l.coords.endA, 10);
});

test('SW 局部：在背景中准确找到局部相似区段', () => {
  const r = linearDP('TTTACGTACGTAAA', 'GGGGACGTACGTCCCC', DNA, 'local');
  assert.equal(r.score, 16); // 8 个匹配 × 2
  assert.equal(r.alignedA, 'ACGTACGT');
  assert.equal(r.alignedB, 'ACGTACGT');
  assert.deepEqual(r.coords, { startA: 3, endA: 11, startB: 4, endB: 12 });
});

test('半全局：A 全长参与，B 两端空位免费', () => {
  const r = linearDP('ACGT', 'TTTACGTTTT', DNA, 'semi');
  assert.equal(r.score, 8);
  assert.equal(r.alignedA, 'ACGT');
  assert.equal(r.alignedB, 'ACGT');
  assert.deepEqual(r.coords, { startA: 0, endA: 4, startB: 3, endB: 7 });
});

test('Gotoh 仿射：单段长空位优于拆成两段', () => {
  const r = affineDP('ACGTACGT', 'ACGT', DNA_AFFINE, 'global');
  // 4 个匹配 8 分 + 长度 4 的空位 (-4 + 4×-1 = -8) => 0
  assert.equal(r.score, 0);
  const ok =
    (r.alignedA === 'ACGT----' && r.alignedB === 'ACGT') ||
    (r.alignedA === 'ACGTACGT' && r.alignedB === '----ACGT');
  assert.ok(ok, `期望单段 4 空位，实际: ${r.alignedA} / ${r.alignedB}`);
  assert.equal(r.alignedA.replace(/-/g, ''), 'ACGTACGT');
  assert.equal(r.alignedB.replace(/-/g, ''), 'ACGT');
  // 恰好一段长度 4 的空位，而不是两段长度 2 的空位
  const gapRuns = (r.alignedA + r.alignedB).match(/-+/g) || [];
  assert.equal(gapRuns.length, 1);
  assert.equal(gapRuns[0].length, 4);
});

test('Gotoh 退化：gapOpen=0 时与线性空位 DP 等价（三种模式）', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const a = randSeq(18 + (seed % 5), seed);
    const b = randSeq(16 + (seed % 7), seed + 100);
    const affine = makeScheme({ kind: 'dna', linear: false, match: 2, mismatch: -2, gapOpen: 0, gapExtend: -2 });
    const linear = makeScheme({ kind: 'dna', linear: true, match: 2, mismatch: -2, gap: -2 });
    for (const mode of ['global', 'local', 'semi']) {
      const g = affineDP(a, b, affine, mode);
      const l = linearDP(a, b, linear, mode);
      assert.equal(g.score, l.score, `seed=${seed} mode=${mode}`);
      assert.equal(scoreAlignment(g.alignedA, g.alignedB, affine, false), g.score);
    }
  }
});

test('Hirschberg：分数与 NW 完全一致且 O(n) 空间结果合法', () => {
  for (let seed = 1; seed <= 15; seed++) {
    const a = randSeq(20 + seed * 3, seed);
    const b = randSeq(15 + seed * 2, seed + 500);
    const nw = linearDP(a, b, DNA, 'global');
    const h = hirschberg(a, b, DNA);
    assert.equal(h.score, nw.score, `seed=${seed}`);
    assert.equal(scoreAlignment(h.alignedA, h.alignedB, DNA, true), h.score);
    assert.equal(h.alignedA.replace(/-/g, ''), a);
    assert.equal(h.alignedB.replace(/-/g, ''), b);
  }
});

test('Hirschberg：与 NW 在短序列上逐例比对', () => {
  const cases = [
    ['ACGT', 'ACGT'],
    ['ACGT', 'AGT'],
    ['AAAA', 'AA'],
    ['GGATTACA', 'GCATGCU'],
  ];
  const sc = makeScheme({ kind: 'dna', linear: true, match: 1, mismatch: -1, gap: -1 });
  for (const [a, b] of cases) {
    const nw = linearDP(a, b, sc, 'global');
    const h = hirschberg(a, b, sc);
    assert.equal(h.score, nw.score, `${a} vs ${b}`);
  }
});

test('带状 DP：宽度足够时与全长 DP 分数相同', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const a = randSeq(30, seed);
    const b = randSeq(30, seed + 50);
    const nw = linearDP(a, b, DNA, 'global');
    const nb = 40;
    const bl = bandedLinearDP(a, b, DNA, { width: nb });
    assert.equal(bl.score, nw.score, `linear seed=${seed}`);
    assert.equal(bl.alignedA.replace(/-/g, ''), a);
    assert.equal(bl.alignedB.replace(/-/g, ''), b);

    const gotoh = affineDP(a, b, DNA_AFFINE, 'global');
    const ba = bandedAffineDP(a, b, DNA_AFFINE, { width: nb });
    assert.equal(ba.score, gotoh.score, `affine seed=${seed}`);
    assert.equal(scoreAlignment(ba.alignedA, ba.alignedB, DNA_AFFINE, false), ba.score);
  }
});

test('带状 DP：极窄带触发触边标记或分数下降', () => {
  const a = randSeq(120, 7);
  const b = randSeq(120, 8);
  const full = linearDP(a, b, DNA, 'global');
  const narrow = bandedLinearDP(a, b, DNA, { width: 1 });
  assert.ok(narrow.score <= full.score);
  assert.equal(typeof narrow.touchedEdge, 'boolean');
  assert.ok(narrow.bandCells <= 121 * 3, '带状单元数应远小于全长');
});

/* ---------------- 种子-链化 ---------------- */

test('种子链化：高相似长序列上结果与全长 Gotoh 一致或接近', () => {
  const a = randSeq(400, 11);
  // 构造带 2 处缺失、2 处插入、2% 替换的 B
  let b = a.slice(0, 100) + a.slice(101, 200) + a.slice(201); // 两处删除
  b = b.slice(0, 50) + 'TTT' + b.slice(50); // 一处 3bp 插入
  b = b.slice(0, 260) + 'G' + b.slice(260);
  const g = affineDP(a, b, DNA_AFFINE, 'global');
  const s = seededAlign(a, b, DNA_AFFINE, { k: 15, w: 10, width: 16 });
  assert.equal(s.alignedA.replace(/-/g, ''), a);
  assert.equal(s.alignedB.replace(/-/g, ''), b);
  assert.equal(scoreAlignment(s.alignedA, s.alignedB, DNA_AFFINE, false), s.score);
  assert.equal(s.score, g.score, '锚点引导带应捕获全局最优解');
  assert.ok(s.meta.chainLength > 5, '应形成有效锚点链');
  assert.ok(s.bandCells < (a.length * b.length) / 4, '计算单元应远少于全长 DP');
});

test('种子链化：相同序列与短序列回退', () => {
  const a = randSeq(800, 21);
  const s = seededAlign(a, a, DNA_AFFINE, {});
  assert.equal(s.score, 1600);
  assert.equal(s.alignedA, a);
  assert.equal(s.meta.fallback, false);

  const tinyA = 'ACGT';
  const tinyB = 'ACGT';
  const t = seededAlign(tinyA, tinyB, DNA_AFFINE, {});
  assert.equal(t.score, 8);
  assert.equal(t.alignedA, 'ACGT');
});

test('蛋白质仿射：BLOSUM62 下种子链化与 Gotoh 全局分数一致', () => {
  const alpha = 'ACDEFGHIKLMNPQRSTVWY';
  const a = randSeq(160, 31, alpha);
  let b = randSeq(60, 32, alpha) + a;
  const g = affineDP(a, b, PROTEIN_AFFINE, 'global');
  const s = seededAlign(a, b, PROTEIN_AFFINE, { k: 4, w: 8, width: 12 });
  assert.equal(s.score, g.score);
  assert.equal(scoreAlignment(s.alignedA, s.alignedB, PROTEIN_AFFINE, false), s.score);
});

/* ---------------- 统一入口与工具 ---------------- */

test('runAlignment：各算法输出结构完整、坐标与统计自洽', () => {
  const a = 'GATTACAGATTACAGATTACA';
  const b = 'GATTACAGACTACAGATTACA';
  for (const algorithm of Object.keys(ALGORITHMS)) {
    const info = ALGORITHMS[algorithm];
    for (const mode of info.modes) {
      const scheme = info.family === 'affine' ? DNA_AFFINE : DNA;
      const r = runAlignment({ seqA: a, seqB: b, algorithm, mode, scheme, bandWidth: 8, keepMatrix: true });
      assert.equal(r.algorithm, algorithm);
      assert.equal(r.mode, mode);
      assert.equal(r.alignedA.length, r.alignedB.length);
      assert.ok(r.score === scoreAlignment(r.alignedA, r.alignedB, scheme, info.family !== 'affine'), `${algorithm}/${mode} 分数自洽`);
      const sA = r.alignedA.replace(/-/g, '');
      const sB = r.alignedB.replace(/-/g, '');
      assert.equal(sA, a.slice(r.coords.startA, r.coords.endA), `${algorithm}/${mode} 坐标 A`);
      assert.equal(sB, b.slice(r.coords.startB, r.coords.endB), `${algorithm}/${mode} 坐标 B`);
      assert.ok(r.stats.columns === r.alignedA.length);
      assert.ok(r.meta.timeMs >= 0);
      assert.ok(r.meta.cells > 0);
    }
  }
});

test('工具函数：序列类型识别与反向互补', () => {
  assert.equal(detectType('ACGTACGT'), 'dna');
  assert.equal(detectType('ACGUACGU'), 'rna');
  assert.equal(detectType('MVLSPADKTNVKAAWGKV'), 'protein');
  assert.equal(reverseComplement('AACGT'), 'ACGTT');
});
