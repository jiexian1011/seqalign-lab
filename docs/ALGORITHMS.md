# 算法说明（ALGORITHMS）

本文档给出 SeqAlign Lab 中全部算法的数学定义、递推式与复杂度，与 `src/core/` 下的源码一一对应。

## 1. 问题定义与符号

给定两条序列 `A = a₁a₂…a_m`、`B = b₁b₂…b_n`。比对是向两条序列中插入空位 `-`，得到等长字符串 `A'`、`B'`（长度 L），且删去空位后可还原为原序列。比对得分由打分方案决定：

- **替换打分** `s(x, y)`：
  - 核酸：`s(x, x) = match`，`s(x, y) = mismatch (x ≠ y)`；
  - 蛋白质：使用 BLOSUM62 矩阵（24×24，含 B/Z/X/`*`，数据取自 NCBI 标准表）。
- **空位罚分**：
  - 线性：长度 L 的空位段罚分 `L·gap`；
  - 仿射：长度 L 的空位段罚分 `gapOpen + L·gapExtend`（例如 BLOSUM62 常用 `gapOpen = -11, gapExtend = -1`）。

最优比对即最大化 `Σ 列得分 + Σ 空位段罚分`。

## 2. 线性空位罚分动态规划（NW / SW / 半全局）

记 `F(i, j)` 为前缀 `A[1..i]` 与 `B[1..j]` 的最优得分，`c(i, j) = s(a_i, b_j)`：

```
F(i, j) = max( F(i-1, j-1) + c(i, j),
               F(i-1, j)   + gap,
               F(i, j-1)   + gap )
```

三种边界/终点约定对应三种模式：

| 模式 | 初始化 | 终点与回溯 | 源码函数 |
|---|---|---|---|
| 全局（Needleman–Wunsch） | `F(i,0)=i·gap`，`F(0,j)=j·gap` | 从 `(m,n)` 回溯到 `(0,0)` | `linearDP(..., 'global')` |
| 局部（Smith–Waterman） | 全 0，递推结果下限为 0（`F<0` 时置 0 并记重置标记） | 取全矩阵最大值位置，回溯至分数为 0 | `linearDP(..., 'local')` |
| 半全局（glocal） | `F(0,j)=0`（B 的前导空位免费），`F(i,0)=i·gap` | 在第 m 行取最大 `F(m,j*)`，回溯至 `i=0` | `linearDP(..., 'semi')` |

实现细节：`trace` 用 `Uint8Array` 保存方向（0 对角、1 上、2 左、3 局部重置），`score` 用 `Int32Array` 保存；当 `keepMatrix=true` 时矩阵回传给前端用于热力图渲染与回溯动画。

- 时间复杂度：`O(mn)`；空间复杂度：`O(mn)`（保存矩阵时）。

## 3. Gotoh 仿射空位罚分

引入三个状态矩阵：

- `M(i,j)`：以 `a_i` 与 `b_j` 配对结尾的最优得分；
- `X(i,j)`：以消费 `a_i` 的纵向空位结尾（B 侧为空位）；
- `Y(i,j)`：以消费 `b_j` 的横向空位结尾（A 侧为空位）。

递推：

```
M(i,j) = max( M(i-1,j-1), X(i-1,j-1), Y(i-1,j-1) ) + s(a_i, b_j)
X(i,j) = max( M(i-1,j) + gapOpen + gapExtend,  X(i-1,j) + gapExtend )
Y(i,j) = max( M(i,j-1) + gapOpen + gapExtend,  Y(i,j-1) + gapExtend )
```

- 全局：`M(0,0)=0`，`X(i,0)=gapOpen+i·gapExtend`，`Y(0,j)=gapOpen+j·gapExtend`，终点取 `max(M,X,Y)(m,n)`；
- 局部：三个矩阵初始化为 0，所有递推结果 `< 0` 时置 0 并记重置标记（trace=3），终点取 `M` 的最大值；
- 半全局：`M(0,j)=0`（B 前导空位免费），`X(i,0)=gapOpen+i·gapExtend`，在第 m 行对 `M` 与 `X` 取最大，得到 `j*`。

回溯时每格只需一个状态转移字节。`tM` 记录 `M` 的前驱状态（0=M,1=X,2=Y），`tX`/`tY` 记录来自 `M` 还是自身延伸。

- 时间复杂度：`O(mn)`；空间：保存 3 个得分矩阵 + 3 个 trace 矩阵（`O(mn)`）。可视化时把 `max(M,X,Y)` 作为热力图取值。

参考：Gotoh, O. (1982). An improved algorithm for matching biological sequences. *Journal of Molecular Biology*, 162(3), 705–708.

## 4. Hirschberg 线性空间全局比对

Hirschberg 算法把“求最优比对”分解为“求中间行正向得分 + 求反向得分 + 递归两半”：

1. 令 `mid = ⌊m/2⌋`，用 `O(n)` 空间的行递推求 `A[1..mid]` 与 B 的全局得分最后一行 `L[0..n]`；
2. 对 `reverse(A[mid+1..m])` 与 `reverse(B)` 同样求最后一行 `R[0..n]`，其中 `R[n-k]` 表示 `A[mid+1..m]` 与 `B[n-k+1..n]` 的得分；
3. 选择 `k* = argmax_k ( L[k] + R[n-k] )`（并列取较小 k）；
4. 递归 [A[1..mid], B[1..k*]] 与 [A[mid+1..m], B[k*+1..n]]，拼接两段结果。

- 时间复杂度：`O(mn)`；额外空间：`O(min(m,n))`（递归深度 `O(log m)`）。
- 实现：`hirschberg(a, b, scheme)`；当 `m > n` 时交换参数，保证按较短序列方向分治。
- 说明：并列最优时 Hirschberg 与 NW 可能给出不同的最优比对路径，但**得分严格相等**，这一点由单元测试覆盖。

参考：Hirschberg, D. S. (1975). A linear space algorithm for computing maximal common subsequences. *Communications of the ACM*, 18(6), 341–343.

## 5. 带状动态规划（Banded DP）

只计算主对角线（或引导曲线 `center(i)`）两侧宽度 `width` 的带内单元：

```
lo(i) = clamp(round(center(i)) - width, 0, n)
hi(i) = clamp(round(center(i)) + width, 0, n)
```

每一行只存储 `j ∈ [lo(i), hi(i)]` 的单元（固定行宽 `W = 2·width + 1`），前驱查询前先做带边界判断。回溯时若任一内部行落在带边界（`k=0` 或 `j=hi(i)`），置 `touchedEdge = true`，提示结果可能非最优。若终点 `(m,n)` 不在带内则 `failed = true`。

- 时间复杂度：`O(m·(2w+1))`；空间：`O(m·(2w+1))`（trace）。
- 实现：`bandedLinearDP`、`bandedAffineDP(a, b, scheme, { width, centerFn })`。`centerFn` 缺省时为中心对角线 `i·n/m`，`seededAlign` 传入锚点链插值曲线。

## 6. k-mer 种子、minimizer 采样、链化与带状精化（Seeded）

### 6.1 minimizer 采样

对序列每个位置 `i` 的 k-mer 计算哈希（32 位 FNV-1a；DNA 可选规范化：取 k-mer 与其反向互补中字典序更小者 `canonical(x) = min(x, revcomp(x))`）。在长度为 `w` 的窗口内选取哈希最小的 k-mer 位置作为 minimizer；相邻窗口重复选中时只保留一次。推荐参数：DNA `k=15, w=10`；蛋白质 `k=4, w=8`（不规范化）。典型密度约为 `2/(w+1)`，即约 1/5 的 k-mer 被采样。

### 6.2 锚点与链化

- 对 A、B 分别采样 minimizer，建立 `hash → B 中位置列表` 的索引（同一哈希最多保留 4 个位置）；
- A 中每个 minimizer 若在索引中命中，则生成锚点 `(i, j, k)`（表示 `A[i..i+k) ≈ B[j..j+k)`）；
- 锚点按 `i` 升序排列，若超过 1600 个则等间隔下采样，避免链化成为瓶颈；
- 链化动态规划：对锚点 `p`，

```
f[p] = k + max( 0,  max_{q ≺ p} [ f[q] - α·(di + dj) - β·|di - dj| ] )
di = p.i - (q.i + k),  dj = p.j - (q.j + k),  q ≺ p 表示 q.i+k ≤ p.i 且 q.j+k ≤ p.j
```

取 `α = 0.05`、`β = 0.5`。直觉：允许一定长度的插入/缺失（每隔一个碱基轻微扣分），同时对两条序列长度变化不一致的对角漂移施加更强惩罚，从而优先保留共线锚点。取 `f[p]` 最大的锚点回溯前驱即可得到最优链。

### 6.3 引导带与三段分解

设链首锚点为 `(i₁, j₁, k₁)`、链尾锚点为 `(i_r, j_r, k_r)`：

- **左悬垂区**：`A[0..i₁)` 与 `B[0..j₁)`，按线性对角带做仿射 Gotoh，带宽取 `max(width, |lenA - lenB| + 2)`；
- **中段**：`A[i₁..i_r+k_r)` 与 `B[j₁..j_r+k_r)`，由链上锚点构造关键点序列 `(0,0) → (i,j) → (i+k,j+k) → … → (m',n')`，锚点区间内 `center(i) = j + (i - i₀)`（斜率 1），相邻锚点之间线性插值，得到 `center(i)`；随后调用 `bandedAffineDP` 在 ±width 带内比对；若 `touchedEdge` 或 `failed`，则带宽加倍重试（最多 3 次）；
- **右悬垂区**：链尾之后的两段序列同理按对角带比对；
- 三段结果拼接得到全局比对。各段得分之和即为总分，与全长 Gotoh 的空位罚分定义完全一致。

- 时间复杂度：`O(n + A² + m_mid·(2w+1))`，其中 A 为锚点数（上限 1600），通常远小于 `mn`；
- 空间：`O((2w+1)·m_mid)`（trace）。
- 局限：当前仅支持正向同源（DNA 未做反向互补链的双向搜索）；高度分化序列（如一致度 < 70%）的 15-mer 种子会显著减少，此时应减小 k 或退回全长 Gotoh。

## 7. k-mer 距离与 ANI 估计

对两条序列的 k-mer 集合（去重）`S_A`、`S_B`：

```
J  = |S_A ∩ S_B| / |S_A ∪ S_B|                       （Jaccard 指数）
D  = -(1/k) · ln( 2J / (1 + J) )                     （Mash 距离，J=0 时定义为 ∞）
ANI ≈ ( 2J / (1 + J) )^(1/k) = exp(-D)               （平均核苷酸一致度估计）
```

包含度（containment）：`c_{A→B} = |S_A ∩ S_B| / |S_A|`，`c_{B→A} = |S_A ∩ S_B| / |S_B|`。

说明：Mash 公式假定替换服从泊松过程且不存在插入缺失与重复 k-mer，因此只对核苷酸序列有意义；蛋白质序列上仅展示 k-mer 组成、Jaccard 与包含度，界面会给出“数值仅作公式演示”的提示。

参考：Ondov, B. D. et al. (2016). Mash: fast genome and metagenome distance estimation using MinHash. *Genome Biology*, 17, 132.

## 8. 复杂度速览

| 算法 | 时间复杂度 | 空间复杂度 | 适用场景 |
|---|---|---|---|
| Needleman–Wunsch | O(mn) | O(mn) | 短序列全局比对、教学演示 |
| Smith–Waterman | O(mn) | O(mn) | 在大序列中寻找局部同源片段 |
| 半全局（glocal） | O(mn) | O(mn) | 将模式序列完整比对到长目标序列 |
| Gotoh 仿射 | O(mn) | O(mn) | 蛋白质/含插入缺失序列的标准全局比对 |
| Hirschberg | O(mn) | O(min(m,n)) | 内存受限时的全局比对 |
| 带状 DP | O(m(2w+1)) | O(m(2w+1)) | 已知近似对角线位置的同源序列 |
| 种子-链化-带状 | O(n + A² + m·(2w+1)) | O(m·(2w+1)) | 千碱基至数万碱基的高相似长序列 |

## 9. 源码映射

| 模块 | 文件 | 说明 |
|---|---|---|
| 字母表与变异模拟 | `src/core/alphabet.js` | 清洗、类型识别、反向互补、GC 含量、确定性突变生成（`mulberry32`） |
| 打分矩阵 | `src/core/matrix.js` | BLOSUM62 数据、`pairScore`、`makeScheme` |
| 对比对核心 | `src/core/align.js` | `linearDP`、`affineDP`、`hirschberg`、`scoreAlignment`、`buildResult` |
| 带状 DP | `src/core/banded.js` | `bandedLinearDP`、`bandedAffineDP`（支持外部 `centerFn`） |
| 种子链化 | `src/core/seed.js` | `findAnchors`、`chainAnchors`、`buildGuide`、`seededAlign` |
| k-mer 统计 | `src/core/kmer.js` | minimizer、Jaccard、Mash 距离、ANI、频谱、点阵匹配 |
| 统一入口 | `src/core/index.js` | `runAlignment`、算法元数据 `ALGORITHMS` |
| 序列格式 | `src/core/format.js` | FASTA 读写、CLUSTAL 风格文本、统计指标 |
| 前端视图 | `src/ui/*.js` | 色带视图、DP 热力图、点阵图、k-mer 图表、基准图 |
