/**
 * main.js —— SeqAlign Lab 前端控制器
 */
import { ALGORITHMS, MODE_LABELS, EXACT_CELL_LIMIT } from './core/index.js';
import { makeScheme } from './core/matrix.js';
import { detectType } from './core/alphabet.js';
import { parseFasta, toFasta, formatAlignment, resultToJSON } from './core/format.js';
import { EXAMPLES, resolveExample } from './data/examples.js';
import { createAlignmentView } from './ui/alignmentView.js';
import { createDpView } from './ui/dpView.js';
import { createDotplotView } from './ui/dotplotView.js';
import { createKmerView } from './ui/kmerView.js';
import { createBenchView } from './ui/benchView.js';

const $ = (id) => document.getElementById(id);
const MATRIX_CELL_LIMIT = 160000; // 约 400×400 以上不再传回 DP 矩阵

const state = {
  algorithm: 'gotoh',
  kind: 'dna', // 'dna' | 'rna' | 'protein'
  fontSize: 14,
  busy: false,
  seqA: '',
  seqB: '',
  names: { a: 'Query', b: 'Sbjct' },
  last: null, // { result, scheme }
  kmerData: null,
  benchData: null,
  lastKindBeforeReset: 'dna',
};

/* ------------------------------------------------------------------ */
/* Web Worker 通信                                                     */
/* ------------------------------------------------------------------ */
const worker = new Worker(new URL('./workers/compute.worker.js', import.meta.url), { type: 'module' });
let reqSeq = 0;
const pending = new Map();
worker.onmessage = (e) => {
  const { id, ok, result, error } = e.data || {};
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  if (ok) p.resolve(result);
  else p.reject(new Error(error || '计算失败'));
};
worker.onerror = (e) => {
  for (const [, p] of pending) p.reject(new Error(e.message || 'Worker 运行异常'));
  pending.clear();
};
function callWorker(type, payload) {
  return new Promise((resolve, reject) => {
    const id = ++reqSeq;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, type, payload });
  });
}

/* ------------------------------------------------------------------ */
/* 视图初始化                                                          */
/* ------------------------------------------------------------------ */
const alignView = createAlignmentView({
  canvas: $('alignCanvas'),
  scrollEl: $('alignScroll'),
  minimap: $('alignMinimap'),
  tooltip: $('alignTooltip'),
});

const dpView = createDpView({
  canvas: $('dpCanvas'),
  legendCanvas: $('dpLegend'),
  playBtn: $('dpPlay'),
  prevBtn: $('dpPrev'),
  nextBtn: $('dpNext'),
  slider: $('dpSlider'),
  stepLabel: $('dpStepLabel'),
  noteEl: $('dpNote'),
  infoEl: $('dpInfo'),
  minLabel: $('dpMinLabel'),
  maxLabel: $('dpMaxLabel'),
  bodyEl: $('dpCard').querySelector('.dp-body'),
  controlsEl: $('dpCard').querySelector('.dp-controls'),
});

const dotView = createDotplotView({ canvas: $('dotCanvas'), infoEl: $('dotInfo') });
const kmerView = createKmerView({ cardsEl: $('kmerCards'), canvas: $('spectrumCanvas') });
const benchView = createBenchView({ tbody: $('benchTbody'), canvas: $('benchChart'), statusEl: $('benchStatus') });

/* ------------------------------------------------------------------ */
/* 工具函数                                                            */
/* ------------------------------------------------------------------ */
function numVal(id, fallback = NaN) {
  const v = parseFloat($(id).value);
  return Number.isFinite(v) ? v : fallback;
}

function typeLabel(t) {
  return t === 'protein' ? '蛋白质' : t === 'rna' ? 'RNA' : 'DNA';
}

function fmtMs(ms) {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  if (ms >= 100) return `${ms.toFixed(0)} ms`;
  if (ms >= 10) return `${ms.toFixed(1)} ms`;
  return `${ms.toFixed(2)} ms`;
}

function setStatus(msg, kind = 'ok') {
  const el = $('runStatus');
  el.textContent = msg;
  el.className = 'run-status' + (kind === 'error' ? ' error' : kind === 'busy' ? ' busy' : '');
}

function readSeq(id) {
  const txt = $(id).value || '';
  const recs = parseFasta(txt);
  if (!recs.length) return { id: '', seq: '', desc: '' };
  const r = recs[0];
  return { id: r.id === 'seq' ? '' : r.id, seq: r.seq, desc: r.description || '' };
}

function detectCurrentKind() {
  const a = readSeq('seqA');
  const b = readSeq('seqB');
  const ta = a.seq ? detectType(a.seq) : null;
  const tb = b.seq ? detectType(b.seq) : null;
  if (ta === 'protein' || tb === 'protein') return 'protein';
  return 'dna';
}

/* ------------------------------------------------------------------ */
/* 参数面板联动                                                        */
/* ------------------------------------------------------------------ */
function applyDefaults(family, kind) {
  const linear = family === 'linear';
  if (kind === 'protein') {
    $('gap').value = -8;
    $('gapOpen').value = -11;
    $('gapExtend').value = -1;
  } else if (linear) {
    $('match').value = 2;
    $('mismatch').value = -1;
    $('gap').value = -2;
    $('gapOpen').value = -4;
    $('gapExtend').value = -1;
  } else {
    $('match').value = 2;
    $('mismatch').value = -2;
    $('gap').value = -2;
    $('gapOpen').value = -4;
    $('gapExtend').value = -1;
  }
}

function syncKindInputs(kind) {
  const isProtein = kind === 'protein';
  $('bandWidth').value = isProtein ? 12 : 16;
  $('seedK').value = isProtein ? 4 : 15;
  $('seedW').value = isProtein ? 8 : 10;
  $('kmerK').value = isProtein ? 3 : 11;
  $('dotK').value = isProtein ? 2 : 11;
  $('kmerCanonical').checked = !isProtein;
}

function updateFieldVisibility() {
  const info = ALGORITHMS[state.algorithm];
  const isProtein = state.kind === 'protein';
  const show = (id, on) => {
    $(id).hidden = !on;
  };
  show('fieldMatch', !isProtein);
  show('fieldMismatch', !isProtein);
  show('fieldGap', info.family === 'linear');
  show('fieldGapOpen', info.family === 'affine');
  show('fieldGapExtend', info.family === 'affine');
  show('fieldBand', !!info.needsWidth);
  show('fieldSeedK', !!info.needsSeed);
  show('fieldSeedW', !!info.needsSeed);
}

function refreshMeta() {
  const a = readSeq('seqA');
  const b = readSeq('seqB');
  $('lenA').textContent = a.seq.length;
  $('lenB').textContent = b.seq.length;
  $('typeA').textContent = a.seq ? typeLabel(detectType(a.seq)) : '—';
  $('typeB').textContent = b.seq ? typeLabel(detectType(b.seq)) : '—';
  const kind = detectCurrentKind();
  if (kind !== state.kind) {
    state.kind = kind;
    const info = ALGORITHMS[state.algorithm];
    applyDefaults(info.family, kind);
    syncKindInputs(kind);
    updateFieldVisibility();
    $('algDesc').textContent = info.desc + (kind === 'protein' ? ' 蛋白质序列使用 BLOSUM62 打分矩阵。' : '');
  }
}

function setAlgorithm(algId, preferredMode) {
  const info = ALGORITHMS[algId];
  if (!info) return;
  state.algorithm = algId;
  $('algorithm').value = algId;
  const modeSel = $('mode');
  modeSel.innerHTML = info.modes.map((m) => `<option value="${m}">${MODE_LABELS[m]}</option>`).join('');
  modeSel.value = preferredMode && info.modes.includes(preferredMode) ? preferredMode : info.defaultMode;
  modeSel.disabled = info.modes.length <= 1;
  applyDefaults(info.family, state.kind);
  syncKindInputs(state.kind);
  updateFieldVisibility();
  $('algDesc').textContent = info.desc + (state.kind === 'protein' ? ' 蛋白质序列使用 BLOSUM62 打分矩阵。' : '');
}

function buildScheme() {
  const info = ALGORITHMS[state.algorithm];
  const linear = info.family === 'linear';
  if (state.kind === 'protein') {
    return makeScheme({
      kind: 'protein',
      linear,
      gap: numVal('gap', -8),
      gapOpen: numVal('gapOpen', -11),
      gapExtend: numVal('gapExtend', -1),
    });
  }
  return makeScheme({
    kind: 'dna',
    linear,
    match: numVal('match', 2),
    mismatch: numVal('mismatch', -2),
    gap: numVal('gap', -2),
    gapOpen: numVal('gapOpen', -4),
    gapExtend: numVal('gapExtend', -1),
  });
}

/* ------------------------------------------------------------------ */
/* 结果渲染                                                            */
/* ------------------------------------------------------------------ */
function renderResult(result, scheme) {
  const info = ALGORITHMS[result.algorithm];
  const st = result.stats;
  const meta = result.meta || {};
  const coords = result.coords;
  const m = state.seqA.length;
  const n = state.seqB.length;
  const fullCells = meta.fullCells || m * n || 1;
  const ratio = (meta.cells / fullCells) * 100;
  const isProtein = scheme.kind === 'protein';

  // 提示条
  const notes = [];
  if (result.algorithm === 'banded') {
    if (meta.failed) notes.push('带状 DP 未能在给定带宽内到达终点，当前结果不可靠：请增大带宽 w 或改用其他算法。');
    else if (meta.touchedEdge) notes.push('回溯路径触碰了带宽边界，当前结果可能不是全局最优：可增大带宽 w 重新比对。');
  }
  if (result.algorithm === 'seeded') {
    if (meta.fallback) notes.push('未找到共线种子锚点，已退化为全长对角带状比对；可减小种子长度 k 或窗口 w，或改用全长 Gotoh。');
    if (meta.retries > 0) notes.push(`引导带回溯触边，已自动加倍带宽至 ±${meta.bandWidth}（重试 ${meta.retries} 次）。`);
    if (meta.touchedEdge && !meta.retries) notes.push('引导带仍触及边界，结果可能非最优；可增大初始带宽。');
  }
  if (['nw', 'sw', 'semi', 'gotoh'].includes(result.algorithm) && !result.dp) {
    notes.push('矩阵规模超过 400×400 的可视化上限，DP 矩阵热力图已隐藏；色带视图与点阵图仍可查看。');
  }
  const noteEl = $('viewNote');
  if (notes.length) {
    noteEl.hidden = false;
    noteEl.innerHTML = notes.map((t) => `<div>⚠ ${t}</div>`).join('');
  } else {
    noteEl.hidden = true;
    noteEl.innerHTML = '';
  }

  // 概览卡片
  const card = (label, value, sub = '', cls = '', small = false) =>
    `<div class="stat ${cls}"><div class="stat-label">${label}</div><div class="stat-value${small ? ' sm' : ''}">${value}</div>${sub ? `<div class="stat-sub">${sub}</div>` : ''}</div>`;
  const cards = [];
  cards.push(card('比对得分', result.score, `${info.short} · ${MODE_LABELS[result.mode]}`, 'accent'));
  cards.push(card('一致度 Identity', `${(st.identity * 100).toFixed(1)}%`, `相同列 ${st.matches} / ${st.columns}`, 'accent'));
  cards.push(card('非空位一致度', `${(st.identityNoGaps * 100).toFixed(1)}%`, '仅统计非空位列', ''));
  if (isProtein) cards.push(card('相似度 Similarity', `${(st.similarity * 100).toFixed(1)}%`, 'BLOSUM62 得分 > 0 的列', 'indigo'));
  cards.push(card('比对列数', st.columns, `匹配 ${st.matches} · 错配 ${st.mismatches}`, ''));
  cards.push(card('空位统计', st.gapCols, `空位列 · ${st.gapSegments} 个空位段`, ''));
  const rangeA = coords.endA > coords.startA ? `${coords.startA + 1}–${coords.endA}` : '空';
  const rangeB = coords.endB > coords.startB ? `${coords.startB + 1}–${coords.endB}` : '空';
  cards.push(card('A 比对区间', rangeA, `共 ${m} 个残基（1-based）`, ''));
  cards.push(card('B 比对区间', rangeB, `共 ${n} 个残基（1-based）`, ''));
  cards.push(card('运行耗时', fmtMs(meta.timeMs || 0), 'Worker 线程实测', 'indigo'));
  cards.push(card('DP 计算单元', Number(meta.cells || 0).toLocaleString('en-US'), `全长 ${Number(fullCells).toLocaleString('en-US')} · 占比 ${ratio < 1 ? ratio.toFixed(2) : ratio.toFixed(1)}%`, ''));
  if (result.algorithm === 'seeded') {
    cards.push(card('种子锚点', `${meta.chainLength ?? 0} / ${meta.anchors ?? 0}`, `链化锚点 / 全部锚点（k=${meta.k}, w=${meta.w}）`, ''));
    cards.push(card('引导带宽', `±${meta.bandWidth}`, `重试 ${meta.retries || 0} 次`, meta.retries > 0 ? 'warn' : ''));
  } else if (result.algorithm === 'banded') {
    cards.push(card('实际带宽', `±${meta.bandWidth}`, meta.touchedEdge ? '路径触边' : '路径未触边', meta.touchedEdge ? 'warn' : ''));
  }
  $('summaryGrid').innerHTML = cards.join('');

  // 比对视图
  alignView.render(result, scheme);
  $('zoomLabel').textContent = `${state.fontSize} px`;
  $('alignInfo').textContent = `比对列数 ${st.columns} · 序列 A 长 ${m} · 序列 B 长 ${n} · 将鼠标悬停在色带上可查看单列得分与坐标`;

  // DP 矩阵
  dpView.render(result, scheme);

  // 清理旧的基准与 k-mer 状态
  $('benchBody').hidden = true;
  $('benchStatus').textContent = '';
  state.benchData = null;
}

/* ------------------------------------------------------------------ */
/* k-mer 分析                                                          */
/* ------------------------------------------------------------------ */
async function runKmerAnalysis() {
  if (!state.last) return;
  const k = Math.max(2, Math.min(31, Math.round(numVal('kmerK', 11))));
  const dotK = Math.max(2, Math.min(31, Math.round(numVal('dotK', 11))));
  const canonical = $('kmerCanonical').checked && state.kind !== 'protein';
  $('kmerK').value = k;
  $('dotK').value = dotK;
  try {
    const res = await callWorker('kmer', {
      seqA: state.seqA,
      seqB: state.seqB,
      k,
      canonical,
      matchK: dotK,
    });
    state.kmerData = res;
    kmerView.render(res.stats);
    const formula =
      '公式：J = |A∩B| / |A∪B|　　D<sub>Mash</sub> = −(1/k)·ln( 2J / (1+J) )　　ANI ≈ ( 2J / (1+J) )<sup>1/k</sup>';
    $('kmerNote').innerHTML =
      state.kind === 'protein'
        ? '注：当前为蛋白质序列，k-mer 组成与 Jaccard / 包含度可用于同源片段比较；Mash 距离与 ANI 公式基于核苷酸进化模型，此处数值仅作公式演示。'
        : formula;
    dotView.render({
      seqA: state.seqA,
      seqB: state.seqB,
      result: state.last.result,
      matches: res.matches,
      k: dotK,
    });
  } catch (err) {
    setStatus(`k-mer 分析失败：${err.message}`, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* 运行比对                                                            */
/* ------------------------------------------------------------------ */
function setBusy(busy, text) {
  state.busy = busy;
  $('btnRun').disabled = busy;
  $('btnRunText').textContent = busy ? text || '计算中…' : '开始比对';
}

async function run() {
  if (state.busy) return;
  setBusy(true, '正在比对…');
  setStatus('正在 Worker 中计算…', 'busy');
  try {
    const a = readSeq('seqA');
    const b = readSeq('seqB');
    if (!a.seq || !b.seq) throw new Error('请先在 A、B 两个输入框中填入有效序列');
    refreshMeta();
    const info = ALGORITHMS[state.algorithm];
    const m = a.seq.length;
    const n = b.seq.length;
    const exactFamily = ['nw', 'sw', 'semi', 'gotoh', 'hirschberg'].includes(state.algorithm);
    if (exactFamily && m * n > EXACT_CELL_LIMIT) {
      throw new Error(
        `序列较长（${m} × ${n} = ${(m * n / 1e6).toFixed(2)} M 个 DP 单元），全长动态规划会占用大量内存并耗时较长。请改用「带状 DP」或「种子-链化-带状精化」算法。`
      );
    }
    const scheme = buildScheme();
    const keepMatrix = ['nw', 'sw', 'semi', 'gotoh'].includes(state.algorithm) && (m + 1) * (n + 1) <= MATRIX_CELL_LIMIT;
    const payload = {
      seqA: a.seq,
      seqB: b.seq,
      algorithm: state.algorithm,
      mode: $('mode').value,
      scheme,
      bandWidth: Math.max(1, Math.round(numVal('bandWidth', 16))),
      seedK: Math.max(2, Math.min(31, Math.round(numVal('seedK', 15)))),
      minimizerW: Math.max(1, Math.round(numVal('seedW', 10))),
      keepMatrix,
    };
    const result = await callWorker('align', payload);
    state.seqA = a.seq;
    state.seqB = b.seq;
    state.names = { a: a.id || 'Query', b: b.id || 'Sbjct' };
    state.last = { result, scheme };
    $('emptyHint').hidden = true;
    $('results').hidden = false;
    renderResult(result, scheme);
    await runKmerAnalysis();
    setStatus(
      `完成：${info.name}（${MODE_LABELS[result.mode]}），得分 ${result.score}，一致度 ${(result.stats.identity * 100).toFixed(1)}%，耗时 ${fmtMs(result.meta.timeMs)}。`,
      'ok'
    );
  } catch (err) {
    setStatus(err.message || String(err), 'error');
  } finally {
    setBusy(false);
  }
}

/* ------------------------------------------------------------------ */
/* 导出                                                                */
/* ------------------------------------------------------------------ */
function download(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function exportBaseName() {
  const r = state.last?.result;
  const alg = r ? r.algorithm : 'alignment';
  return `seqalign-${alg}`;
}

function exportJSON() {
  if (!state.last) return;
  const { result, scheme } = state.last;
  const data = {
    tool: 'SeqAlign Lab 1.0.0',
    exportedAt: new Date().toISOString(),
    inputs: {
      seqA: { id: state.names.a, length: state.seqA.length },
      seqB: { id: state.names.b, length: state.seqB.length },
    },
    scoring: scheme,
    result: resultToJSON(result),
  };
  download(`${exportBaseName()}.json`, JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
}

function exportFasta() {
  if (!state.last) return;
  const text = toFasta([
    { id: state.names.a.replace(/[^\w.-]/g, '_') || 'Query', description: 'aligned sequence A (ungapped)', seq: state.seqA },
    { id: state.names.b.replace(/[^\w.-]/g, '_') || 'Sbjct', description: 'aligned sequence B (ungapped)', seq: state.seqB },
  ]);
  download(`${exportBaseName()}-sequences.fasta`, text, 'text/plain;charset=utf-8');
}

function exportText() {
  if (!state.last) return;
  const { result } = state.last;
  const txt = formatAlignment(result, { nameA: state.names.a, nameB: state.names.b });
  download(`${exportBaseName()}-alignment.txt`, txt, 'text/plain;charset=utf-8');
}

function exportPng() {
  if (!state.last) return;
  const canvas = alignView.getCanvas();
  canvas.toBlob((blob) => {
    if (blob) download(`${exportBaseName()}-alignment.png`, blob, 'image/png');
  }, 'image/png');
}

/* ------------------------------------------------------------------ */
/* 内置示例                                                            */
/* ------------------------------------------------------------------ */
function populateExamples() {
  const sel = $('exampleSelect');
  const groups = [...new Set(EXAMPLES.map((e) => e.group))];
  sel.innerHTML = groups
    .map((g) => {
      const opts = EXAMPLES.filter((e) => e.group === g)
        .map((e) => `<option value="${e.id}">${e.name}</option>`)
        .join('');
      return `<optgroup label="${g}">${opts}</optgroup>`;
    })
    .join('');
}

function loadExample(id, autoRun = true) {
  const ex = EXAMPLES.find((e) => e.id === id);
  if (!ex) return;
  const r = resolveExample(ex);
  $('seqA').value = `>${r.seqA.id} ${r.seqA.description || ''}\n${r.seqA.seq}`;
  $('seqB').value = `>${r.seqB.id} ${r.seqB.description || ''}\n${r.seqB.seq}`;
  $('exampleSelect').value = id;
  state.kind = r.type === 'protein' ? 'protein' : 'dna';
  refreshMeta();
  setAlgorithm(r.recommend.algorithm, r.recommend.mode);
  if (r.recommend.k) $('seedK').value = r.recommend.k;
  if (r.recommend.w) $('seedW').value = r.recommend.w;
  if (r.recommend.bandWidth) $('bandWidth').value = r.recommend.bandWidth;
  setStatus(ex.note || '', 'ok');
  if (autoRun) run();
}

/* ------------------------------------------------------------------ */
/* 事件绑定                                                            */
/* ------------------------------------------------------------------ */
function bindEvents() {
  $('algorithm').addEventListener('change', (e) => setAlgorithm(e.target.value));
  $('mode').addEventListener('change', () => {
    // 仅更新描述，无额外联动
  });

  let inputTimer = 0;
  const onSeqInput = () => {
    clearTimeout(inputTimer);
    inputTimer = setTimeout(() => refreshMeta(), 160);
  };
  $('seqA').addEventListener('input', onSeqInput);
  $('seqB').addEventListener('input', onSeqInput);

  $('btnSwap').addEventListener('click', () => {
    const a = $('seqA').value;
    $('seqA').value = $('seqB').value;
    $('seqB').value = a;
    refreshMeta();
    setStatus('已交换 A / B 序列，重新点击「开始比对」查看结果。', 'ok');
  });

  $('btnClear').addEventListener('click', () => {
    $('seqA').value = '';
    $('seqB').value = '';
    refreshMeta();
    setStatus('已清空序列输入。', 'ok');
  });

  $('applyExample').addEventListener('click', () => loadExample($('exampleSelect').value, false));
  $('exampleSelect').addEventListener('change', () => loadExample($('exampleSelect').value, false));
  $('btnRun').addEventListener('click', run);

  // 缩放
  $('zoomIn').addEventListener('click', () => {
    state.fontSize = Math.min(20, state.fontSize + 1);
    alignView.setFontSize(state.fontSize);
    $('zoomLabel').textContent = `${state.fontSize} px`;
  });
  $('zoomOut').addEventListener('click', () => {
    state.fontSize = Math.max(8, state.fontSize - 1);
    alignView.setFontSize(state.fontSize);
    $('zoomLabel').textContent = `${state.fontSize} px`;
  });
  $('zoomFit').addEventListener('click', () => {
    if (!state.last) return;
    const cols = state.last.result.alignedA.length;
    const avail = $('alignScroll').clientWidth - 22;
    const c = document.createElement('canvas').getContext('2d');
    c.font = '14px "JetBrains Mono", Consolas, monospace';
    const charW14 = c.measureText('M').width;
    const target = avail / Math.max(1, cols);
    const fs = Math.max(8, Math.min(18, Math.floor((14 * target) / charW14)));
    state.fontSize = fs;
    alignView.setFontSize(fs);
    $('zoomLabel').textContent = `${fs} px`;
  });

  // 导出
  $('btnExportJSON').addEventListener('click', exportJSON);
  $('btnExportFasta').addEventListener('click', exportFasta);
  $('btnExportText').addEventListener('click', exportText);
  $('btnExportPng').addEventListener('click', exportPng);

  // k-mer
  $('btnKmerRun').addEventListener('click', () => runKmerAnalysis());
  $('dotK').addEventListener('change', () => {
    if (state.last) runKmerAnalysis();
  });
  $('kmerK').addEventListener('change', () => {
    if (state.last) runKmerAnalysis();
  });
  $('kmerCanonical').addEventListener('change', () => {
    if (state.last) runKmerAnalysis();
  });

  // 基准
  $('btnBench').addEventListener('click', async () => {
    const a = readSeq('seqA');
    const b = readSeq('seqB');
    if (!a.seq || !b.seq) {
      $('benchStatus').textContent = '请先输入并比对两条序列，再运行基准。';
      $('benchStatus').className = 'run-status error';
      return;
    }
    const btn = $('btnBench');
    btn.disabled = true;
    $('benchStatus').textContent = '正在当前浏览器中计时（预热 1 次 + 实测 3 次）…';
    $('benchStatus').className = 'run-status busy';
    try {
      const maxLen = Number($('benchN').value) || 400;
      const data = await callWorker('bench', {
        seqA: a.seq,
        seqB: b.seq,
        maxLen,
        schemeKind: detectCurrentKind() === 'protein' ? 'protein' : 'dna',
        dna: { match: 2, mismatchLinear: -1, gap: -2, mismatchAffine: -2, gapOpen: -4, gapExtend: -1 },
        protein: { linearGap: -8, gapOpen: -11, gapExtend: -1 },
      });
      state.benchData = data;
      $('benchBody').hidden = false;
      $('benchStatus').className = 'run-status';
      benchView.render(data);
    } catch (err) {
      $('benchStatus').textContent = `基准运行失败：${err.message}`;
      $('benchStatus').className = 'run-status error';
    } finally {
      btn.disabled = false;
    }
  });

  // 窗口尺寸变化时重绘随宽度变化的图表
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      kmerView.redraw();
      if (state.benchData) benchView.render(state.benchData);
    }, 180);
  });
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */
function bootstrap() {
  populateExamples();
  $('algorithm').innerHTML = Object.values(ALGORITHMS)
    .map((a) => `<option value="${a.id}">${a.short} · ${a.name}</option>`)
    .join('');
  bindEvents();
  loadExample('hbb-hba', true);
}

bootstrap();
