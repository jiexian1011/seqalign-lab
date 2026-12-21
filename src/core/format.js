/**
 * format.js —— FASTA 解析/生成、比对文本格式化、比对统计
 */
import { cleanSequence } from './alphabet.js';
import { pairScore } from './matrix.js';

/**
 * 解析 FASTA 文本（可含多条记录），若无 '>' 则把整段当作一条序列。
 * @returns {{id:string, description:string, seq:string}[]}
 */
export function parseFasta(text) {
  if (typeof text !== 'string') return [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const records = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('>')) {
      if (cur) records.push(cur);
      const header = line.slice(1).trim();
      const sp = header.search(/\s/);
      const id = sp === -1 ? header : header.slice(0, sp);
      const description = sp === -1 ? '' : header.slice(sp + 1).trim();
      cur = { id: id || 'seq', description, seq: '' };
    } else {
      if (!cur) cur = { id: 'seq', description: '', seq: '' };
      cur.seq += line.replace(/[^A-Za-z*.-]/g, '');
    }
  }
  if (cur) records.push(cur);
  for (const r of records) {
    // 去掉比对文本里可能残留的 '-'，保留纯序列
    r.seq = cleanSequence(r.seq.replace(/-/g, ''));
  }
  return records.filter((r) => r.seq.length > 0);
}

/** 生成 FASTA 文本，每行 60 列 */
export function toFasta(records) {
  const list = Array.isArray(records) ? records : [records];
  const chunks = [];
  for (const r of list) {
    const header = r.description ? `>${r.id} ${r.description}` : `>${r.id}`;
    const seq = cleanSequence(r.seq || '');
    const lines = [header];
    for (let i = 0; i < seq.length; i += 60) lines.push(seq.slice(i, i + 60));
    chunks.push(lines.join('\n'));
  }
  return chunks.join('\n') + '\n';
}

/** 将比对结果格式化为类 CLUSTAL 文本（每块 60 列） */
export function formatAlignment(result, { nameA = 'Query', nameB = 'Sbjct', width = 60 } = {}) {
  const a = result.alignedA || '';
  const b = result.alignedB || '';
  const label = Math.max(nameA.length, nameB.length, 6);
  const pad = (s) => s.padEnd(label, ' ');
  const lines = [];
  lines.push(`# SeqAlign Lab alignment (${result.algorithm}, ${result.mode}, score=${result.score})`);
  lines.push(`# Query: ${nameA} (${result.coords?.startA ?? 0}..${result.coords?.endA ?? 0})  Sbjct: ${nameB} (${result.coords?.startB ?? 0}..${result.coords?.endB ?? 0})`);
  lines.push('');
  for (let start = 0; start < a.length; start += width) {
    const end = Math.min(a.length, start + width);
    const pa = a.slice(start, end);
    const pb = b.slice(start, end);
    let mid = '';
    for (let k = 0; k < pa.length; k++) {
      if (pa[k] === '-' || pb[k] === '-') mid += ' ';
      else if (pa[k] === pb[k]) mid += '|';
      else mid += '.';
    }
    const posA = countResiduesBefore(a, start);
    const posB = countResiduesBefore(b, start);
    lines.push(`${pad(nameA)} ${posA.toString().padStart(6)} ${pa} ${countResidues(a, start, end)}`);
    lines.push(`${' '.repeat(label)} ${' '.repeat(6)} ${mid}`);
    lines.push(`${pad(nameB)} ${posB.toString().padStart(6)} ${pb} ${countResidues(b, start, end)}`);
    lines.push('');
  }
  return lines.join('\n');
}

function countResiduesBefore(aligned, col) {
  let c = 0;
  for (let i = 0; i < col; i++) if (aligned[i] !== '-') c++;
  return c + 1;
}
function countResidues(aligned, start, end) {
  let c = 0;
  for (let i = start; i < end; i++) if (aligned[i] !== '-') c++;
  return c;
}

/**
 * 由比对结果（两条带 '-' 的等长字符串）统计各项指标。
 * identity = 相同列 / 总列数；similarity = 打分>0 的列 / 总列数（蛋白质有意义，DNA 同 match）。
 * gap 统计仅计内部空位（被两条序列残基夹住的空位段），同时给出总空位列数。
 */
export function alignmentStats(alignedA, alignedB, scheme) {
  const len = alignedA.length;
  let matches = 0;
  let mismatches = 0;
  let gapCols = 0;
  let gapSegments = 0;
  let similar = 0;
  let inGap = false;
  for (let i = 0; i < len; i++) {
    const a = alignedA[i];
    const b = alignedB[i];
    if (a === '-' || b === '-') {
      gapCols++;
      if (!inGap) {
        gapSegments++;
        inGap = true;
      }
    } else {
      inGap = false;
      if (a === b) {
        matches++;
        similar++;
      } else {
        mismatches++;
        if (pairScore(a, b, scheme) > 0) similar++;
      }
    }
  }
  return {
    columns: len,
    matches,
    mismatches,
    gapCols,
    gapSegments,
    identity: len ? matches / len : 0,
    similarity: len ? similar / len : 0,
  };
}

/** 计算两条带 '-' 序列在不含空位列情况下的同源一致度（局部比对更常引用） */
export function identityNoGaps(alignedA, alignedB) {
  let m = 0;
  let c = 0;
  for (let i = 0; i < alignedA.length; i++) {
    if (alignedA[i] !== '-' && alignedB[i] !== '-') {
      c++;
      if (alignedA[i] === alignedB[i]) m++;
    }
  }
  return c ? m / c : 0;
}

/** 简化 JSON 导出 */
export function resultToJSON(result) {
  return {
    algorithm: result.algorithm,
    mode: result.mode,
    score: result.score,
    alignedA: result.alignedA,
    alignedB: result.alignedB,
    stats: result.stats,
    coords: result.coords,
    meta: result.meta,
    scoring: result.scoring,
  };
}
