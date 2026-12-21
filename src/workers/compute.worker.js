/**
 * compute.worker.js —— Web Worker：把耗时的比对 / k-mer / 基准测试放到工作线程，保持界面流畅
 */
import { runAlignment, ALGORITHMS } from '../core/index.js';
import { kmerStats, kmerMatches } from '../core/kmer.js';
import { makeScheme } from '../core/matrix.js';

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function timeIt(fn, repeats = 3) {
  fn(); // 预热
  const times = [];
  let last = null;
  for (let i = 0; i < repeats; i++) {
    const t0 = performance.now();
    last = fn();
    times.push(performance.now() - t0);
  }
  return { ms: median(times), last };
}

function runBench({ seqA, seqB, maxLen, schemeKind, dna, protein }) {
  const n = Math.min(seqA.length, seqB.length, maxLen);
  const a = seqA.slice(0, n);
  const b = seqB.slice(0, n);
  const isProtein = schemeKind === 'protein';
  const linearScheme = isProtein
    ? makeScheme({ kind: 'protein', linear: true, gap: protein.linearGap })
    : makeScheme({ kind: 'dna', linear: true, match: dna.match, mismatch: dna.mismatchLinear, gap: dna.gap });
  const affineScheme = isProtein
    ? makeScheme({ kind: 'protein', linear: false, gapOpen: protein.gapOpen, gapExtend: protein.gapExtend })
    : makeScheme({ kind: 'dna', linear: false, match: dna.match, mismatch: dna.mismatchAffine, gapOpen: dna.gapOpen, gapExtend: dna.gapExtend });

  const rows = [];
  const cases = [
    { id: 'nw', label: 'Needleman–Wunsch（线性）', algorithm: 'nw', mode: 'global', scheme: linearScheme, repeats: 3 },
    { id: 'gotoh', label: 'Gotoh 仿射（全局）', algorithm: 'gotoh', mode: 'global', scheme: affineScheme, repeats: 3 },
    { id: 'hirschberg', label: 'Hirschberg（线性空间）', algorithm: 'hirschberg', mode: 'global', scheme: linearScheme, repeats: 3 },
    { id: 'banded', label: '带状 DP（w=16，线性）', algorithm: 'banded', mode: 'global', scheme: linearScheme, bandWidth: 16, repeats: 3 },
    {
      id: 'seeded',
      label: '种子-链化-带状（仿射）',
      algorithm: 'seeded',
      mode: 'global',
      scheme: affineScheme,
      bandWidth: isProtein ? 12 : 16,
      seedK: isProtein ? 4 : 15,
      minimizerW: isProtein ? 8 : 10,
      repeats: 3,
    },
  ];

  for (const c of cases) {
    const { ms, last } = timeIt(() => {
      return runAlignment({
        seqA: a,
        seqB: b,
        algorithm: c.algorithm,
        mode: c.mode,
        scheme: c.scheme,
        bandWidth: c.bandWidth,
        seedK: c.seedK,
        minimizerW: c.minimizerW,
        keepMatrix: false,
      });
    }, c.repeats);
    rows.push({
      id: c.id,
      label: c.label,
      ms: Math.round(ms * 1000) / 1000,
      cells: last.meta.cells,
      fullCells: n * n,
      score: last.score,
      extra: c.id === 'seeded' ? { retries: last.meta.retries, bandWidth: last.meta.bandWidth } : c.id === 'banded' ? { touchedEdge: last.meta.touchedEdge } : null,
    });
  }

  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  return {
    n,
    rows,
    consistency: {
      nwVsHirschberg: byId.nw.score === byId.hirschberg.score,
      nwVsBanded: byId.nw.score === byId.banded.score,
      gotohVsSeeded: byId.gotoh.score === byId.seeded.score,
    },
  };
}

self.onmessage = (e) => {
  const { id, type, payload } = e.data || {};
  try {
    if (type === 'align') {
      const result = runAlignment(payload);
      self.postMessage({ id, ok: true, result }, [
        result.dp && result.dp.buffer ? result.dp.buffer : null,
      ].filter(Boolean));
    } else if (type === 'kmer') {
      const { seqA, seqB, k, canonical, matchK } = payload;
      const stats = kmerStats(seqA, seqB, k, { canonical: !!canonical });
      const matches = kmerMatches(seqA, seqB, matchK || k, { maxPoints: 30000 });
      self.postMessage({ id, ok: true, result: { stats, matches } });
    } else if (type === 'bench') {
      const result = runBench(payload);
      self.postMessage({ id, ok: true, result });
    } else {
      throw new Error(`未知任务类型: ${type}`);
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};

// 保留 ALGORITHMS 引用便于将来扩展
void ALGORITHMS;
