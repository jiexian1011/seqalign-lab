import test from 'node:test';
import assert from 'node:assert/strict';
import {
  kmerCounts,
  kmerSet,
  minimizers,
  jaccard,
  mashDistance,
  aniFromJaccard,
  kmerStats,
  kmerSpectrum,
  kmerMatches,
  canonicalKmer,
} from '../src/core/kmer.js';
import { parseFasta, toFasta, formatAlignment, alignmentStats } from '../src/core/format.js';
import { mutateSequence, mulberry32, gcContent } from '../src/core/alphabet.js';
import { makeScheme } from '../src/core/matrix.js';
import { runAlignment } from '../src/core/index.js';

test('k-mer 计数与规范化', () => {
  const counts = kmerCounts('AAAA', 2);
  assert.equal(counts.get('AA'), 3);
  assert.equal(canonicalKmer('AACG'), 'AACG'); // revcomp = CGTT，字典序 AACG 更小
  assert.equal(canonicalKmer('CGTT'), 'AACG');
  const set = kmerSet('ACGTACGT', 4);
  assert.ok(set.has('ACGT'));
  assert.ok(set.has('CGTA'));
});

test('minimizer 采样：位置递增、结果确定、窗口大小影响密度', () => {
  const seq = 'ACGTTGCAAGCTTAGCTAGCTAGGCTAACCGGTTACGTAGCATCGATCGTACG';
  const m1 = minimizers(seq, 5, 4, { canonical: false });
  const m2 = minimizers(seq, 5, 4, { canonical: false });
  assert.deepEqual(m1.map((x) => x.pos), m2.map((x) => x.pos));
  for (let i = 1; i < m1.length; i++) assert.ok(m1[i].pos > m1[i - 1].pos);
  assert.ok(m1.length > 0 && m1.length < seq.length);
  const wide = minimizers(seq, 5, 12, { canonical: false });
  assert.ok(wide.length <= m1.length, '更大窗口应产生更少 minimizer');
});

test('Jaccard / Mash 距离 / ANI：相同序列极限值', () => {
  const seq = 'ACGTTGCAAGCTTAGCTAGCTAGGCTAACCGGTTACGTAGCATCGATCGTACG';
  const set = kmerSet(seq, 11);
  assert.equal(jaccard(set, set), 1);
  assert.ok(Math.abs(mashDistance(1, 15)) < 1e-12);
  assert.ok(Math.abs(aniFromJaccard(1, 15) - 1) < 1e-12);
  assert.equal(mashDistance(0, 15), Infinity);
  assert.equal(aniFromJaccard(0, 15), 0);
});

test('k-mer 统计：高度相似序列的 ANI 估计接近真实一致度', () => {
  const a = 'ACGTTGCAAGCTTAGCTAGCTAGGCTAACCGGTTACGTAGCATCGATCGTACG'.repeat(8);
  // 1% 替换
  const rand = mulberry32(9);
  let b = '';
  for (const ch of a) {
    if (rand() < 0.01) {
      const alt = 'ACGT'.replace(ch, '');
      b += alt[Math.floor(rand() * 3)];
    } else b += ch;
  }
  const st = kmerStats(a, b, 15, { canonical: true });
  assert.ok(st.jaccard > 0.5);
  assert.ok(st.ani > 0.95 && st.ani <= 1.0, `ANI=${st.ani}`);
  assert.ok(st.distinctA > 0 && st.distinctB > 0);
  // 频谱
  const sp = kmerSpectrum('AAAA', 2, {});
  assert.equal(sp.totalDistinct, 1);
  const bucket = sp.histogram.find((h) => h.count === 3);
  assert.ok(bucket && bucket.distinct === 1);
});

test('点阵匹配：相同序列落点全部位于主对角线', () => {
  const seq = 'ACGTTGCAAGCTTAGCTAGCTAGGCTAACCGGTTACGTAGCATCGATCGTACG';
  const seq2 = seq + 'TTTT';
  const { points, truncated } = kmerMatches(seq2, seq, 11);
  assert.equal(truncated, false);
  assert.ok(points.length >= seq.length - 11 + 1);
  for (const [i, j] of points) {
    // 无重复 k-mer 时应满足 i === j（或末尾 TTTT 的匹配不命中）
    if (i < seq.length) assert.equal(i, j);
  }
});

test('FASTA 解析与生成：双向一致', () => {
  const text = '>seqA 人类 HBB\nMVHLTPEEK\nSAVTALWGKVN\n>seqB\nACGTACGT\nACGT\n';
  const recs = parseFasta(text);
  assert.equal(recs.length, 2);
  assert.equal(recs[0].id, 'seqA');
  assert.equal(recs[0].description, '人类 HBB');
  assert.equal(recs[0].seq, 'MVHLTPEEKSAVTALWGKVN');
  assert.equal(recs[1].seq, 'ACGTACGTACGT');
  const fasta = toFasta(recs);
  const again = parseFasta(fasta);
  assert.deepEqual(again.map((r) => r.seq), recs.map((r) => r.seq));
});

test('比对文本格式化与统计', () => {
  const scheme = makeScheme({ kind: 'dna', linear: true, match: 2, mismatch: -1, gap: -2 });
  const r = runAlignment({ seqA: 'ACGTACGT', seqB: 'ACGTTCGT', algorithm: 'nw', scheme });
  const txt = formatAlignment(r, { nameA: 'Query', nameB: 'Sbjct' });
  assert.ok(txt.includes('Query'));
  assert.ok(txt.includes('Sbjct'));
  assert.ok(txt.includes('ACGTACGT'));
  const st = alignmentStats('ACGT-ACGT', 'ACGATCGT-', scheme);
  assert.equal(st.columns, 9);
  assert.equal(st.matches, 3);
  assert.equal(st.mismatches, 4);
  assert.equal(st.gapCols, 2);
  assert.equal(st.gapSegments, 2);
  assert.ok(Math.abs(st.identity - 3 / 9) < 1e-12);
});

test('模拟变异器：确定性且长度合理', () => {
  const a = 'ACGT'.repeat(100);
  const b1 = mutateSequence(a, { substitutionRate: 0.02, indelRate: 0.004, seed: 7 });
  const b2 = mutateSequence(a, { substitutionRate: 0.02, indelRate: 0.004, seed: 7 });
  assert.equal(b1, b2);
  assert.ok(b1.length > 80 && b1.length < 460);
  assert.ok(gcContent('GCGC') === 1);
});
