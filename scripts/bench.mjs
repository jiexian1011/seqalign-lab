/**
 * bench.mjs —— 可复现的真实基准实验脚本
 *
 * 运行：node scripts/bench.mjs
 * 输出：bench/results.json（原始数据）、bench/results.md（Markdown 表格）
 *
 * 所有数字均为本机实测（预热 1 次 + 重复 3 次取中位数），不含估算值。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

import { runAlignment } from '../src/core/index.js';
import { makeScheme } from '../src/core/matrix.js';
import { mutateSequence, mulberry32 } from '../src/core/alphabet.js';
import { kmerStats } from '../src/core/kmer.js';
import { EXAMPLES, resolveExample } from '../src/data/examples.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'bench');
fs.mkdirSync(outDir, { recursive: true });

const DNA_LINEAR = makeScheme({ kind: 'dna', linear: true, match: 2, mismatch: -1, gap: -2 });
const DNA_AFFINE = makeScheme({ kind: 'dna', linear: false, match: 2, mismatch: -2, gapOpen: -4, gapExtend: -1 });
const PROT_AFFINE = makeScheme({ kind: 'protein', linear: false, gapOpen: -11, gapExtend: -1 });

function randSeq(len, seed, alphabet = 'ACGT') {
  const rand = mulberry32(seed);
  let s = '';
  for (let i = 0; i < len; i++) s += alphabet[Math.floor(rand() * alphabet.length)];
  return s;
}

function timeMedian(fn, repeats = 7) {
  fn(); // 预热
  const times = [];
  let last = null;
  for (let r = 0; r < repeats; r++) {
    const t0 = performance.now();
    last = fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  return { ms: Math.round(median * 1000) / 1000, min: Math.round(times[0] * 1000) / 1000, max: Math.round(times[times.length - 1] * 1000) / 1000, last };
}

/* ------------------------------------------------------------------ */
/* 实验 1：不同变异率下种子链化与全长 Gotoh 的得分一致性（长度 400 bp）     */
/* ------------------------------------------------------------------ */
function expMutationRates() {
  const len = 400;
  const base = randSeq(len, 101);
  const rows = [];
  for (const rate of [0, 0.01, 0.02, 0.05, 0.1]) {
    const mutated = mutateSequence(base, { substitutionRate: rate, indelRate: 0.005, seed: 200 + Math.round(rate * 1000) });
    const gotoh = timeMedian(() =>
      runAlignment({ seqA: base, seqB: mutated, algorithm: 'gotoh', mode: 'global', scheme: DNA_AFFINE })
    );
    const seeded = timeMedian(() =>
      runAlignment({ seqA: base, seqB: mutated, algorithm: 'seeded', mode: 'global', scheme: DNA_AFFINE, bandWidth: 16, seedK: 15, minimizerW: 10 })
    );
    rows.push({
      rate,
      lenB: mutated.length,
      gotohScore: gotoh.last.score,
      seededScore: seeded.last.score,
      scoreEqual: gotoh.last.score === seeded.last.score,
      gotohMs: gotoh.ms,
      seededMs: seeded.ms,
      speedup: Math.round((gotoh.ms / seeded.ms) * 100) / 100,
      gotohCells: gotoh.last.meta.cells,
      seededCells: seeded.last.meta.cells,
      identity: Math.round(seeded.last.stats.identity * 1000) / 1000,
      chainLength: seeded.last.meta.chainLength,
      anchors: seeded.last.meta.anchors,
      bandWidth: seeded.last.meta.bandWidth,
      retries: seeded.last.meta.retries,
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 实验 2：长度扩展（200 / 400 / 800 / 1000 bp，2% 替换 + 0.5% 插入缺失）  */
/* ------------------------------------------------------------------ */
function expLengthScaling() {
  const rows = [];
  for (const n of [200, 400, 800, 1000]) {
    const a = randSeq(n, 200 + n);
    const b = mutateSequence(a, { substitutionRate: 0.02, indelRate: 0.005, seed: 300 + n });
    const cases = [
      { id: 'nw', scheme: DNA_LINEAR },
      { id: 'gotoh', scheme: DNA_AFFINE },
      { id: 'hirschberg', scheme: DNA_LINEAR },
      { id: 'banded', scheme: DNA_LINEAR, bandWidth: 16 },
      { id: 'seeded', scheme: DNA_AFFINE, bandWidth: 16, seedK: 15, minimizerW: 10 },
    ];
    const row = { n, lenB: b.length, fullCells: n * b.length };
    for (const c of cases) {
      const t = timeMedian(() =>
        runAlignment({
          seqA: a,
          seqB: b,
          algorithm: c.id,
          mode: 'global',
          scheme: c.scheme,
          bandWidth: c.bandWidth,
          seedK: c.seedK,
          minimizerW: c.minimizerW,
        })
      );
      row[c.id] = {
        ms: t.ms,
        score: t.last.score,
        cells: t.last.meta.cells,
        ratio: Math.round((t.last.meta.cells / (n * b.length)) * 10000) / 10000,
        identity: Math.round(t.last.stats.identity * 1000) / 1000,
        extra: c.id === 'banded' ? { touchedEdge: !!t.last.meta.touchedEdge } : c.id === 'seeded' ? { retries: t.last.meta.retries, bandWidth: t.last.meta.bandWidth } : null,
      };
    }
    row.checks = {
      nwEqHirschberg: row.nw.score === row.hirschberg.score,
      nwEqBanded: row.nw.score === row.banded.score,
      gotohEqSeeded: row.gotoh.score === row.seeded.score,
    };
    rows.push(row);
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 实验 3：种子链化在长序列上的可扩展性（1000 ~ 16000 bp）                  */
/* ------------------------------------------------------------------ */
function expSeededScaling() {
  const rows = [];
  for (const n of [1000, 2000, 4000, 8000, 16000]) {
    const a = randSeq(n, 400 + n);
    const b = mutateSequence(a, { substitutionRate: 0.02, indelRate: 0.005, seed: 500 + n });
    const t = timeMedian(() =>
      runAlignment({ seqA: a, seqB: b, algorithm: 'seeded', mode: 'global', scheme: DNA_AFFINE, bandWidth: 16, seedK: 15, minimizerW: 10 })
    );
    rows.push({
      n,
      lenB: b.length,
      ms: t.ms,
      cells: t.last.meta.cells,
      ratio: Math.round((t.last.meta.cells / (n * b.length)) * 100000) / 100000,
      score: t.last.score,
      identity: Math.round(t.last.stats.identity * 1000) / 1000,
      anchors: t.last.meta.anchors,
      chainLength: t.last.meta.chainLength,
      bandWidth: t.last.meta.bandWidth,
      retries: t.last.meta.retries,
      touchedEdge: t.last.meta.touchedEdge,
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 实验 4：k-mer ANI 估计准确度（4000 bp，k=15 规范化）                    */
/* ------------------------------------------------------------------ */
function expKmerAni() {
  const a = randSeq(4000, 777);
  const rows = [];
  for (const rate of [0, 0.005, 0.01, 0.02, 0.05, 0.1]) {
    const b = mutateSequence(a, { substitutionRate: rate, indelRate: 0, seed: 800 + Math.round(rate * 10000) });
    const st = kmerStats(a, b, 15, { canonical: true });
    // 由实际替换数计算真实一致度（不含 indel）
    let diff = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) diff++;
    const trueIdentity = 1 - diff / a.length;
    rows.push({
      rate,
      trueIdentity: Math.round(trueIdentity * 10000) / 10000,
      shared: st.shared,
      distinctA: st.distinctA,
      distinctB: st.distinctB,
      jaccard: Math.round(st.jaccard * 10000) / 10000,
      mashDistance: Math.round(st.mashDistance * 10000) / 10000,
      aniEstimate: Math.round(st.ani * 10000) / 10000,
      absError: Math.round(Math.abs(st.ani - trueIdentity) * 10000) / 10000,
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 实验 5：真实公开序列上的结果                                          */
/* ------------------------------------------------------------------ */
function expRealData() {
  const rows = [];
  const get = (id) => resolveExample(EXAMPLES.find((e) => e.id === id));
  // HBB vs HBA（人 α/β 珠蛋白）
  {
    const ex = get('hbb-hba');
    const t = timeMedian(() => runAlignment({ seqA: ex.seqA.seq, seqB: ex.seqB.seq, algorithm: 'gotoh', mode: 'global', scheme: PROT_AFFINE }));
    rows.push({
      name: '人 HBB vs HBA（蛋白质）',
      algorithm: 'gotoh(BLOSUM62, open -11, ext -1)',
      lenA: ex.seqA.seq.length,
      lenB: ex.seqB.seq.length,
      ms: t.ms,
      cells: t.last.meta.cells,
      score: t.last.score,
      identity: Math.round(t.last.stats.identity * 1000) / 1000,
      identityNoGaps: Math.round(t.last.stats.identityNoGaps * 1000) / 1000,
      similarity: Math.round(t.last.stats.similarity * 1000) / 1000,
      columns: t.last.stats.columns,
      gaps: t.last.stats.gapCols,
    });
    // Hirschberg 线性罚分做对照（同矩阵，线性 gap=-8）用于确认跨实现一致性
    const lin = makeScheme({ kind: 'protein', linear: true, gap: -8 });
    const hir = timeMedian(() => runAlignment({ seqA: ex.seqA.seq, seqB: ex.seqB.seq, algorithm: 'hirschberg', mode: 'global', scheme: lin }));
    const nw = timeMedian(() => runAlignment({ seqA: ex.seqA.seq, seqB: ex.seqB.seq, algorithm: 'nw', mode: 'global', scheme: lin }));
    rows.push({
      name: '人 HBB vs HBA（线性 gap=-8，NW/Hirschberg 得分对照）',
      algorithm: `nw=${nw.last.score}, hirschberg=${hir.last.score}`,
      lenA: ex.seqA.seq.length,
      lenB: ex.seqB.seq.length,
      ms: nw.ms,
      cells: nw.last.meta.cells,
      score: nw.last.score,
      equal: nw.last.score === hir.last.score,
    });
  }
  // 人 vs 小鼠 HBB
  {
    const ex = get('hbb-mouse');
    const t = timeMedian(() => runAlignment({ seqA: ex.seqA.seq, seqB: ex.seqB.seq, algorithm: 'gotoh', mode: 'global', scheme: PROT_AFFINE }));
    rows.push({
      name: '人 HBB vs 小鼠 HBB（蛋白质）',
      algorithm: 'gotoh(BLOSUM62, open -11, ext -1)',
      lenA: ex.seqA.seq.length,
      lenB: ex.seqB.seq.length,
      ms: t.ms,
      cells: t.last.meta.cells,
      score: t.last.score,
      identity: Math.round(t.last.stats.identity * 1000) / 1000,
      identityNoGaps: Math.round(t.last.stats.identityNoGaps * 1000) / 1000,
      similarity: Math.round(t.last.stats.similarity * 1000) / 1000,
      columns: t.last.stats.columns,
      gaps: t.last.stats.gapCols,
    });
  }
  // SARS-CoV-2 S 基因 vs 模拟变异株
  {
    const ex = get('sars2-sim');
    const t = timeMedian(() => runAlignment({ seqA: ex.seqA.seq, seqB: ex.seqB.seq, algorithm: 'seeded', mode: 'global', scheme: DNA_AFFINE, bandWidth: 16, seedK: 15, minimizerW: 10 }));
    rows.push({
      name: 'SARS-CoV-2 S 基因 vs 模拟变异株（3822 bp）',
      algorithm: 'seeded(仿射, k=15, w=10, 带宽 16)',
      lenA: ex.seqA.seq.length,
      lenB: ex.seqB.seq.length,
      ms: t.ms,
      cells: t.last.meta.cells,
      fullCells: ex.seqA.seq.length * ex.seqB.seq.length,
      ratio: Math.round((t.last.meta.cells / (ex.seqA.seq.length * ex.seqB.seq.length)) * 10000) / 10000,
      score: t.last.score,
      identity: Math.round(t.last.stats.identity * 1000) / 1000,
      anchors: t.last.meta.anchors,
      chainLength: t.last.meta.chainLength,
      bandWidth: t.last.meta.bandWidth,
      retries: t.last.meta.retries,
      columns: t.last.stats.columns,
      gaps: t.last.stats.gapCols,
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 运行并输出                                                          */
/* ------------------------------------------------------------------ */
const tStart = Date.now();
const results = {
  environment: {
    node: process.version,
    platform: `${process.platform} ${os.release()}`,
    cpu: os.cpus()[0]?.model || 'unknown',
    cores: os.cpus().length,
    totalMemGB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    arch: process.arch,
  },
  generatedAt: new Date().toISOString(),
  protocol: '每个测量项先预热 1 次，再重复运行 7 次取中位数；时间由 performance.now() 获得；输入序列由固定种子的伪随机数生成，可完全复现。',
  experiments: {},
};

console.log('实验 1：不同变异率得分一致性…');
results.experiments.mutationRates = expMutationRates();
console.log('实验 2：长度扩展（200–1000 bp）…');
results.experiments.lengthScaling = expLengthScaling();
console.log('实验 3：种子链化可扩展性（1000–16000 bp）…');
results.experiments.seededScaling = expSeededScaling();
console.log('实验 4：k-mer ANI 估计准确度…');
results.experiments.kmerAni = expKmerAni();
console.log('实验 5：真实公开序列…');
results.experiments.realData = expRealData();
results.elapsedSeconds = Math.round((Date.now() - tStart) / 100) / 10;

fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2), 'utf8');

/* ---------------- 生成 Markdown ---------------- */
const md = [];
md.push('# 基准测试结果（本机实测）');
md.push('');
md.push(`- 生成时间：${results.generatedAt}`);
md.push(`- 环境：Node ${results.environment.node} · ${results.environment.platform} · ${results.environment.cpu}（${results.environment.cores} 核）· 内存 ${results.environment.totalMemGB} GB`);
md.push(`- 协议：${results.protocol}`);
md.push('');

md.push('## 1. 不同变异率下种子链化与全长 Gotoh 的得分一致性（400 bp，仿射罚分）');
md.push('');
md.push('| 替换率 | 变异后长度 | Gotoh 得分 | 种子链化得分 | 得分一致 | Gotoh 耗时(ms) | 种子链化耗时(ms) | 加速比 | 种子链化 DP 单元 | 一致度 | 锚点数 | 链长 | 带宽 | 重试 |');
md.push('|---:|---:|---:|---:|:---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const r of results.experiments.mutationRates) {
  md.push(`| ${(r.rate * 100).toFixed(1)}% | ${r.lenB} | ${r.gotohScore} | ${r.seededScore} | ${r.scoreEqual ? '✓' : '✗'} | ${r.gotohMs} | ${r.seededMs} | ${r.speedup}× | ${r.seededCells} | ${r.identity} | ${r.anchors} | ${r.chainLength} | ±${r.bandWidth} | ${r.retries} |`);
}
md.push('');

md.push('## 2. 长度扩展实验（2% 替换 + 0.5% 插入缺失）');
md.push('');
md.push('| 长度 n | 全长单元 n·m | NW(ms) | Gotoh(ms) | Hirschberg(ms) | 带状 DP(ms / 单元占比) | 种子链化(ms / 单元占比) | NW=Hirschberg | NW=带状 | Gotoh=种子 |');
md.push('|---:|---:|---:|---:|---:|---|---|:---:|:---:|:---:|');
for (const r of results.experiments.lengthScaling) {
  const pct = (x) => `${(x * 100).toFixed(2)}%`;
  md.push(`| ${r.n} | ${r.fullCells.toLocaleString('en-US')} | ${r.nw.ms} | ${r.gotoh.ms} | ${r.hirschberg.ms} | ${r.banded.ms} / ${pct(r.banded.ratio)} | ${r.seeded.ms} / ${pct(r.seeded.ratio)} | ${r.checks.nwEqHirschberg ? '✓' : '✗'} | ${r.checks.nwEqBanded ? '✓' : '✗'} | ${r.checks.gotohEqSeeded ? '✓' : '✗'} |`);
}
md.push('');

md.push('## 3. 种子链化在长序列上的可扩展性（2% 替换 + 0.5% 插入缺失）');
md.push('');
md.push('| 长度 n | 变异后长度 | 耗时(ms) | DP 单元 | 单元占比 | 一致度 | 锚点数 | 链长 | 最终带宽 | 重试 | 得分 | 触边 |');
md.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|');
for (const r of results.experiments.seededScaling) {
  md.push(`| ${r.n} | ${r.lenB} | ${r.ms} | ${r.cells.toLocaleString('en-US')} | ${(r.ratio * 100).toFixed(3)}% | ${r.identity} | ${r.anchors} | ${r.chainLength} | ±${r.bandWidth} | ${r.retries} | ${r.score} | ${r.touchedEdge ? '是' : '否'} |`);
}
md.push('');

md.push('## 4. k-mer ANI 估计准确度（4000 bp，k=15，规范化 k-mer，仅替换）');
md.push('');
md.push('| 设定替换率 | 真实一致度 | 共享 15-mer | Jaccard | Mash 距离 | ANI 估计 | 绝对误差 |');
md.push('|---:|---:|---:|---:|---:|---:|---:|');
for (const r of results.experiments.kmerAni) {
  md.push(`| ${(r.rate * 100).toFixed(1)}% | ${r.trueIdentity} | ${r.shared} | ${r.jaccard} | ${r.mashDistance} | ${r.aniEstimate} | ${r.absError} |`);
}
md.push('');

md.push('## 5. 真实公开序列上的结果');
md.push('');
md.push('| 数据 | 算法 | 长度 A×B | 耗时(ms) | DP 单元 | 得分 | 一致度 | 非空位一致度 | 相似度 | 空位列 |');
md.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const r of results.experiments.realData) {
  md.push(`| ${r.name} | ${r.algorithm} | ${r.lenA}×${r.lenB} | ${r.ms} | ${Number(r.cells).toLocaleString('en-US')} | ${r.score} | ${r.identity ?? '—'} | ${r.identityNoGaps ?? '—'} | ${r.similarity ?? '—'} | ${r.gaps ?? '—'} |`);
}
md.push('');

fs.writeFileSync(path.join(outDir, 'results.md'), md.join('\n'), 'utf8');
console.log(`已完成，用时 ${results.elapsedSeconds}s；结果已写入 bench/results.json 与 bench/results.md`);
