/**
 * alphabet.js —— 序列字母表处理：清洗、类型识别、互补、FASTA 解析辅助
 */

export const DNA_LETTERS = 'ACGTN';
export const RNA_LETTERS = 'ACGUN';
export const PROTEIN_LETTERS = 'ACDEFGHIKLMNPQRSTVWYBZX*UO';

/** 去掉空白、数字与不合法字符，统一转大写 */
export function cleanSequence(input) {
  if (typeof input !== 'string') return '';
  return input
    .replace(/>[^\n\r]*(\r?\n|\r)?/g, '') // 去掉意外的 FASTA 标题行
    .replace(/[^A-Za-z*]/g, '')
    .toUpperCase();
}

/** 根据字符组成推断序列类型：dna | rna | protein */
export function detectType(seq) {
  const s = cleanSequence(seq);
  if (!s) return 'dna';
  if (/^[ACGTUN]+$/.test(s)) {
    if (/U/.test(s) && !/T/.test(s)) return 'rna';
    return 'dna';
  }
  return 'protein';
}

/** 反向互补（DNA/RNA 通用，U 保持为 U） */
export function reverseComplement(seq) {
  const map = { A: 'T', T: 'A', C: 'G', G: 'C', U: 'A', N: 'N', R: 'Y', Y: 'R', S: 'S', W: 'W', K: 'M', M: 'K', B: 'V', V: 'B', D: 'H', H: 'D' };
  let out = '';
  for (let i = seq.length - 1; i >= 0; i--) {
    const c = seq[i].toUpperCase();
    out += map[c] || 'N';
  }
  return out;
}

/** 序列 GC 含量（0~1），仅对含 GC 的序列有意义 */
export function gcContent(seq) {
  const s = cleanSequence(seq);
  if (!s) return 0;
  let gc = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === 'G' || s[i] === 'C') gc++;
  }
  return gc / s.length;
}

/**
 * 确定性伪随机数生成器（mulberry32），用于「模拟变异」示例，保证结果可复现
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 对序列施加模拟进化变异（替换 + 插入 + 缺失），返回突变后的序列。
 * 仅用于生成「已知真实变异」的测试/示例数据，不属于比对算法本身。
 */
export function mutateSequence(seq, { substitutionRate = 0.02, indelRate = 0.004, seed = 42, kind = 'dna' } = {}) {
  const rand = mulberry32(seed);
  const alphabet = kind === 'protein' ? 'ACDEFGHIKLMNPQRSTVWY' : 'ACGT';
  let out = '';
  for (let i = 0; i < seq.length; i++) {
    const r = rand();
    if (r < indelRate / 2) {
      // 缺失：跳过一个碱基
      continue;
    }
    if (r < indelRate) {
      // 插入：插入 1~2 个随机字符
      const n = rand() < 0.6 ? 1 : 2;
      for (let t = 0; t < n; t++) out += alphabet[Math.floor(rand() * alphabet.length)];
    }
    let c = seq[i];
    if (rand() < substitutionRate && kind !== 'protein') {
      let nc = c;
      while (nc === c) nc = alphabet[Math.floor(rand() * alphabet.length)];
      c = nc;
    } else if (rand() < substitutionRate && kind === 'protein') {
      let nc = c;
      while (nc === c) nc = alphabet[Math.floor(rand() * alphabet.length)];
      c = nc;
    }
    out += c;
  }
  return out;
}
