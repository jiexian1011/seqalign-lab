/**
 * fetch-examples.mjs —— 从 UniProt / NCBI 抓取真实公开序列，生成 src/data/examples.js
 * 运行：node scripts/fetch-examples.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function getText(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'seqalign-lab/1.0 (educational)' } });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return r.text();
}

function parseFastaOne(text) {
  const lines = text.trim().split(/\r?\n/);
  const header = lines[0].replace(/^>/, '').trim();
  const seq = lines.slice(1).join('').replace(/\s+/g, '').toUpperCase();
  return { header, seq };
}

// 1) 人血红蛋白 α / β 亚基（UniProt 已审核 Swiss-Prot 条目）
const hbb = parseFastaOne(await getText('https://rest.uniprot.org/uniprotkb/P68871.fasta'));
const hba = parseFastaOne(await getText('https://rest.uniprot.org/uniprotkb/P69905.fasta'));
// 2) 小鼠 β-珠蛋白（远源同源蛋白，用于演示 BLOSUM62 打分）
const hbbMouse = parseFastaOne(await getText('https://rest.uniprot.org/uniprotkb/P02088.fasta'));

// 3) SARS-CoV-2 参考基因组 S 基因（NC_045512.2: 21563..25384）
const sGeneUrl =
  'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=nuccore&id=NC_045512.2&seq_start=21563&seq_stop=25384&rettype=fasta&retmode=text';
const sGene = parseFastaOne(await getText(sGeneUrl));
console.log('HBB', hbb.seq.length, 'HBA', hba.seq.length, 'HBB_MOUSE', hbbMouse.seq.length, 'S gene', sGene.seq.length);

const content = `/**
 * examples.js —— 内置示例序列（由 scripts/fetch-examples.mjs 自动生成，请勿手改数据部分）
 *
 * 数据来源：
 *   - HBB_HUMAN  : UniProtKB P68871 (Hemoglobin subunit beta), https://rest.uniprot.org/uniprotkb/P68871.fasta
 *   - HBA_HUMAN  : UniProtKB P69905 (Hemoglobin subunit alpha), https://rest.uniprot.org/uniprotkb/P69905.fasta
 *   - HBB_MOUSE  : UniProtKB P02088 (Hemoglobin subunit beta-1, Mus musculus), https://rest.uniprot.org/uniprotkb/P02088.fasta
 *   - SARSCOV2_S : NCBI RefSeq NC_045512.2 (Wuhan-Hu-1) S 基因 21563..25384（1-based，含两端）
 * 抓取日期：${new Date().toISOString().slice(0, 10)}
 */

import { mutateSequence } from '../core/alphabet.js';

export const EXAMPLES = [
  {
    id: 'hbb-hba',
    name: '人血红蛋白 β 链 vs α 链（蛋白质）',
    group: '蛋白同源',
    type: 'protein',
    seqA: {
      id: 'HBB_HUMAN',
      description: 'Hemoglobin subunit beta [Homo sapiens], UniProt P68871',
      seq: '${hbb.seq}',
    },
    seqB: {
      id: 'HBA_HUMAN',
      description: 'Hemoglobin subunit alpha [Homo sapiens], UniProt P69905',
      seq: '${hba.seq}',
    },
    recommend: { algorithm: 'gotoh', mode: 'global', kind: 'protein' },
    note: '两条珠蛋白链序列一致度约 43%，是 BLOSUM62 矩阵与仿射空位罚分的经典教学案例。',
  },
  {
    id: 'hbb-mouse',
    name: '人 β 链 vs 小鼠 β 链（蛋白质）',
    group: '蛋白同源',
    type: 'protein',
    seqA: {
      id: 'HBB_HUMAN',
      description: 'Hemoglobin subunit beta [Homo sapiens], UniProt P68871',
      seq: '${hbb.seq}',
    },
    seqB: {
      id: 'HBB_MOUSE',
      description: 'Hemoglobin subunit beta-1 [Mus musculus], UniProt P02088',
      seq: '${hbbMouse.seq}',
    },
    recommend: { algorithm: 'gotoh', mode: 'global', kind: 'protein' },
    note: '跨物种同源蛋白，一致度约 80%，适合对比 BLOSUM62 下的相似度与一致度。',
  },
  {
    id: 'sars2-sim',
    name: 'SARS-CoV-2 S 基因 vs 模拟变异株（约 2% 替换 + 0.6% 插入缺失）',
    group: '长序列 DNA',
    type: 'dna',
    build() {
      const s = '${sGene.seq}';
      const mut = mutateSequence(s, { substitutionRate: 0.02, indelRate: 0.006, seed: 20240601, kind: 'dna' });
      return {
        seqA: { id: 'SARSCOV2_S_WT', description: 'SARS-CoV-2 Wuhan-Hu-1 S gene (NC_045512.2:21563-25384)', seq: s },
        seqB: { id: 'SARSCOV2_S_SIM', description: '模拟变异株：确定性伪随机变异（替换 2%，插入缺失 0.6%，seed=20240601）', seq: mut },
      };
    },
    recommend: { algorithm: 'seeded', mode: 'global', kind: 'dna', k: 15, w: 10, bandWidth: 16 },
    note: '约 3.8 kb 的 S 基因；全长 Gotoh 需约 1460 万个 DP 单元，可直观对比种子链化的加速效果。序列变异由确定性算法模拟，仅用于算法评测。',
  },
  {
    id: 'sars2-self',
    name: 'SARS-CoV-2 S 基因 vs 自身（完全相同）',
    group: '长序列 DNA',
    type: 'dna',
    seqA: {
      id: 'SARSCOV2_S_WT',
      description: 'SARS-CoV-2 Wuhan-Hu-1 S gene (NC_045512.2:21563-25384)',
      seq: '${sGene.seq}',
    },
    seqB: {
      id: 'SARSCOV2_S_WT_copy',
      description: '与 A 相同的序列（用于验证恒等性与算法基线）',
      seq: '${sGene.seq}',
    },
    recommend: { algorithm: 'seeded', mode: 'global', kind: 'dna', k: 15, w: 10, bandWidth: 16 },
    note: '验证算法在完全匹配时的正确性与最短耗时。',
  },
  {
    id: 'toy-dna',
    name: '教学小例子：34 bp 序列片段比对（DNA）',
    group: '教学演示',
    type: 'dna',
    seqA: {
      id: 'Toy_A',
      description: '合成教学序列 A',
      seq: 'GCGTAGCTAGCTACGATCGTAGCTAGCATCGATC',
    },
    seqB: {
      id: 'Toy_B',
      description: '合成教学序列 B（含 2 处替换、1 处缺失、1 处插入）',
      seq: 'GCGTAGCTAGTCACGATGTAGCTAGCATCGATC',
    },
    recommend: { algorithm: 'gotoh', mode: 'global', kind: 'dna' },
    note: '短序列，适合观察 DP 矩阵热力图与回溯路径动画。',
  },
];

/** 取示例序列（对含 build 的动态示例做确定性生成） */
export function resolveExample(ex) {
  if (typeof ex.build === 'function') {
    const { seqA, seqB } = ex.build();
    return { ...ex, seqA, seqB };
  }
  return ex;
}

export const EXAMPLE_PROVENANCE = {
  fetchedAt: '${new Date().toISOString()}',
  sources: [
    { id: 'P68871', url: 'https://rest.uniprot.org/uniprotkb/P68871.fasta' },
    { id: 'P69905', url: 'https://rest.uniprot.org/uniprotkb/P69905.fasta' },
    { id: 'P02088', url: 'https://rest.uniprot.org/uniprotkb/P02088.fasta' },
    { id: 'NC_045512.2', url: '${sGeneUrl}' },
  ],
};
`;

fs.mkdirSync(path.join(root, 'src', 'data'), { recursive: true });
fs.writeFileSync(path.join(root, 'src', 'data', 'examples.js'), content, 'utf8');
console.log('written src/data/examples.js');
