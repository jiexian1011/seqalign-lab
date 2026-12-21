/**
 * verify-ui.mjs —— 用真实浏览器（Microsoft Edge 无头模式 + Chrome DevTools Protocol）
 * 对运行中的 SeqAlign Lab 做端到端验证并截图。
 *
 * 前置：先启动本地服务 `node scripts/serve.mjs 5173`
 * 运行：node scripts/verify-ui.mjs
 *
 * 输出：docs/verification.json、docs/images/*.png
 * 说明：脚本只驱动自己新启动的独立 Edge 进程（独立 --user-data-dir 与端口），不会影响用户正在使用的浏览器。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docsDir = path.join(root, 'docs');
const imgDir = path.join(docsDir, 'images');
fs.mkdirSync(imgDir, { recursive: true });

const URL_APP = process.env.APP_URL || 'http://127.0.0.1:5173/';
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333 + Math.floor(Math.random() * 200);
const profileDir = path.join(process.env.TEMP || 'C:\\Windows\\Temp', `seqalign-edge-${Date.now()}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 15000, interval = 150) {
  const t0 = Date.now();
  let lastErr = null;
  while (Date.now() - t0 < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    await sleep(interval);
  }
  throw new Error(`waitFor 超时：${lastErr ? lastErr.message : ''}`);
}

/* ---------------- 最小 CDP 客户端 ---------------- */
class CDP {
  constructor(wsUrl) {
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.wsUrl = wsUrl;
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (e) => reject(new Error('WebSocket 连接失败')), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      } else if (msg.method) {
        const list = this.handlers.get(msg.method) || [];
        for (const h of list) h(msg.params);
      }
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, { awaitPromise = true } = {}) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
    });
    if (res.exceptionDetails) {
      throw new Error(`页面脚本异常: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
    }
    return res.result?.value;
  }
  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

/* ---------------- 启动浏览器 ---------------- */
const browserProc = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--window-size=1360,900',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ],
  { stdio: 'ignore', windowsHide: true }
);

let page = null;
const report = {
  startedAt: new Date().toISOString(),
  appUrl: URL_APP,
  checks: [],
  consoleErrors: [],
  exceptions: [],
  screenshots: [],
  ok: false,
};

function check(name, pass, detail = '') {
  report.checks.push({ name, pass: !!pass, detail: String(detail).slice(0, 300) });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function screenshot(name) {
  // 获取整个页面高度并截长图
  const metrics = await page.send('Page.getLayoutMetrics');
  const h = Math.ceil(metrics.cssContentSize.height);
  const w = Math.ceil(metrics.cssContentSize.width);
  const res = await page.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: w, height: Math.min(h, 9000), scale: 1 },
  });
  const file = path.join(imgDir, name);
  fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
  report.screenshots.push({ name, width: w, height: h });
  console.log(`screenshot -> ${name} (${w}x${h})`);
}

/* ---------------- 主流程 ---------------- */
try {
  // 找到页面 target
  const target = await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
    const list = await r.json();
    return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  }, 20000);
  page = new CDP(target.webSocketDebuggerUrl);
  await page.connect();
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Log.enable');
  page.on('Runtime.exceptionThrown', (p) => {
    report.exceptions.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'unknown exception');
  });
  page.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') report.consoleErrors.push(p.args.map((a) => a.value ?? a.description ?? '').join(' '));
  });
  page.on('Log.entryAdded', (p) => {
    if (p.entry?.level === 'error') report.consoleErrors.push(`[log] ${p.entry.text}`);
  });

  await page.send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send('Page.navigate', { url: URL_APP });

  // 等待首次自动比对完成（hbb-hba 默认示例）
  await waitFor(async () => {
    const s = await page.eval(`document.getElementById('runStatus')?.textContent || ''`);
    return /^完成/.test(s);
  }, 25000);

  const initInfo = await page.eval(`(() => {
    const c = document.getElementById('alignCanvas');
    const dp = document.getElementById('dpCanvas');
    const dot = document.getElementById('dotCanvas');
    return {
      title: document.title,
      status: document.getElementById('runStatus').textContent,
      summaryCards: document.querySelectorAll('#summaryGrid .stat').length,
      summaryText: document.getElementById('summaryGrid').innerText.replace(/\\s+/g, ' ').slice(0, 400),
      alignCanvas: { w: c.width, h: c.height, cssW: c.style.width },
      dpVisible: !document.getElementById('dpCard').querySelector('.dp-body').hidden,
      dpSize: { w: dp.width, h: dp.height },
      dpStep: document.getElementById('dpStepLabel').textContent,
      kmerCards: document.querySelectorAll('#kmerCards .stat').length,
      kmerText: document.getElementById('kmerCards').innerText.replace(/\\s+/g, ' ').slice(0, 300),
      dotSize: { w: dot.width, h: dot.height },
      dotInfo: document.getElementById('dotInfo').textContent,
      resultsVisible: !document.getElementById('results').hidden,
      bodyScrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    };
  })()`);
  console.log('INIT', JSON.stringify(initInfo, null, 2));

  check('页面标题正确', initInfo.title.includes('SeqAlign Lab'), initInfo.title);
  check('首次自动比对完成（Gotoh 全局，HBB vs HBA）', initInfo.resultsVisible && initInfo.summaryCards >= 10, initInfo.status);
  check('比对色带 Canvas 已渲染', initInfo.alignCanvas.w > 500 && initInfo.alignCanvas.h > 60, JSON.stringify(initInfo.alignCanvas));
  check('DP 矩阵视图可见且有回溯步数', initInfo.dpVisible && /\d+ \/ \d+/.test(initInfo.dpStep), initInfo.dpStep);
  check('k-mer 统计卡片已渲染（8 项）', initInfo.kmerCards === 8, `${initInfo.kmerCards} cards`);
  check('点阵图 Canvas 已渲染', initInfo.dotSize.w > 0 && initInfo.dotSize.h > 0, JSON.stringify(initInfo.dotSize));
  check('页面无横向溢出', initInfo.bodyScrollW <= initInfo.innerW + 1, `${initInfo.bodyScrollW} <= ${initInfo.innerW}`);

  // 悬停色带查看 tooltip
  const tipInfo = await page.eval(`(() => {
    const c = document.getElementById('alignCanvas');
    const r = c.getBoundingClientRect();
    c.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + 80, clientY: r.top + 20, bubbles: true }));
    const t = document.getElementById('alignTooltip');
    return { hidden: t.hidden, text: t.innerText };
  })()`);
  check('色带悬停提示可用', !tipInfo.hidden && tipInfo.text.includes('列'), tipInfo.text.replace(/\n/g, ' | '));

  // DP 单步
  const stepBefore = await page.eval(`document.getElementById('dpStepLabel').textContent`);
  await page.eval(`document.getElementById('dpPrev').click(); 'ok'`, { awaitPromise: false });
  const stepAfter = await page.eval(`document.getElementById('dpStepLabel').textContent`);
  check('DP 回溯单步控件生效', stepBefore !== stepAfter, `${stepBefore} -> ${stepAfter}`);

  // 缩放
  const zoomBefore = await page.eval(`document.getElementById('zoomLabel').textContent`);
  await page.eval(`document.getElementById('zoomIn').click(); 'ok'`, { awaitPromise: false });
  const zoomAfter = await page.eval(`document.getElementById('zoomLabel').textContent`);
  check('比对视图缩放生效', zoomBefore !== zoomAfter, `${zoomBefore} -> ${zoomAfter}`);
  await page.eval(`document.getElementById('zoomOut').click(); 'ok'`, { awaitPromise: false });
  await page.eval(`document.getElementById('alignCanvas').dispatchEvent(new MouseEvent('mouseleave', { bubbles: true })); 'ok'`, { awaitPromise: false });

  await screenshot('screenshot-overview.png');

  // 载入 SARS-CoV-2 长序列示例 -> 种子链化
  await page.eval(`(() => {
    const s = document.getElementById('exampleSelect');
    s.value = 'sars2-sim';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    return document.getElementById('seqA').value.length;
  })()`);
  await page.eval(`document.getElementById('btnRun').click(); 'clicked'`, { awaitPromise: false });
  await waitFor(async () => {
    const s = await page.eval(`document.getElementById('runStatus').textContent`);
    const seededCard = await page.eval(`document.getElementById('summaryGrid').innerText.includes('种子锚点')`);
    return /^完成/.test(s) && seededCard;
  }, 30000);

  const sarsInfo = await page.eval(`(() => ({
    status: document.getElementById('runStatus').textContent,
    summary: document.getElementById('summaryGrid').innerText.replace(/\\s+/g, ' ').slice(0, 500),
    note: document.getElementById('viewNote').hidden ? '' : document.getElementById('viewNote').innerText,
    dpNote: document.getElementById('dpNote').hidden ? '' : document.getElementById('dpNote').innerText,
    dpBodyHidden: document.getElementById('dpCard').querySelector('.dp-body').hidden,
    dotInfo: document.getElementById('dotInfo').textContent,
    kmerText: document.getElementById('kmerCards').innerText.replace(/\\s+/g, ' ').slice(0, 260),
    alignCssW: document.getElementById('alignCanvas').style.width,
    alignW: document.getElementById('alignCanvas').width,
  }))()`);
  console.log('SARS', JSON.stringify(sarsInfo, null, 2));
  check('SARS-CoV-2（3822 bp）种子链化比对完成', /^完成/.test(sarsInfo.status), sarsInfo.status);
  check('种子链化结果包含锚点/带宽卡片', sarsInfo.summary.includes('种子锚点') && sarsInfo.summary.includes('引导带宽'));
  check('长序列 DP 矩阵按预期隐藏并给出说明', sarsInfo.dpBodyHidden && sarsInfo.dpNote.length > 10, sarsInfo.dpNote);
  check('长序列比对色带 Canvas 已渲染', parseInt(sarsInfo.alignCssW, 10) > 10000, sarsInfo.alignCssW);
  check('SARS 示例 k-mer 面板已更新', sarsInfo.kmerText.includes('ANI'), sarsInfo.kmerText.slice(0, 120));
  await screenshot('screenshot-sars-seeded.png');

  // 校验 full DP 会被拦截
  await page.eval(`(() => {
    const a = document.getElementById('algorithm');
    a.value = 'gotoh';
    a.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('btnRun').click();
    return 'ok';
  })()`);
  await waitFor(async () => {
    const s = await page.eval(`document.getElementById('runStatus').textContent`);
    const cls = await page.eval(`document.getElementById('runStatus').className`);
    return cls.includes('error') || s.includes('请改用');
  }, 8000);
  const blockMsg = await page.eval(`document.getElementById('runStatus').textContent`);
  check('对超长序列的全长 Gotoh 给出拦截提示', blockMsg.includes('请改用'), blockMsg);

  // 切回小示例，测 Hirschberg 与 带状 DP
  await page.eval(`(() => {
    const s = document.getElementById('exampleSelect');
    s.value = 'hbb-hba';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    const a = document.getElementById('algorithm');
    a.value = 'hirschberg';
    a.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('btnRun').click();
    return 'ok';
  })()`);
  await waitFor(async () => {
    const s = await page.eval(`document.getElementById('runStatus').textContent`);
    const note = await page.eval(`document.getElementById('dpNote').hidden === false`);
    return /^完成/.test(s) && note;
  }, 20000);
  const hirInfo = await page.eval(`({status: document.getElementById('runStatus').textContent, dpNote: document.getElementById('dpNote').textContent, score: document.querySelector('#summaryGrid .stat .stat-value').textContent})`);
  check('Hirschberg 运行并提示不保留 DP 矩阵', hirInfo.dpNote.includes('线性空间'), hirInfo.status);

  // 运行浏览器内基准测试
  await page.eval(`document.getElementById('btnBench').click(); 'ok'`, { awaitPromise: false });
  await waitFor(async () => {
    const rows = await page.eval(`document.querySelectorAll('#benchTbody tr').length`);
    const hidden = await page.eval(`document.getElementById('benchBody').hidden`);
    return rows === 5 && !hidden;
  }, 25000);
  const benchInfo = await page.eval(`({
    status: document.getElementById('benchStatus').textContent,
    rows: [...document.querySelectorAll('#benchTbody tr')].map(tr => tr.innerText.replace(/\\s+/g, ' ').trim()),
  })`);
  console.log('BENCH', JSON.stringify(benchInfo, null, 2));
  check('浏览器内基准测试输出 5 个算法行', benchInfo.rows.length === 5);
  check('基准一致性校验通过', benchInfo.status.includes('一致'), benchInfo.status.slice(0, 160));

  // 切回初始示例截一张展开各面板的图（DP 矩阵 + 点阵图 + kmer）
  await page.eval(`(() => {
    const s = document.getElementById('exampleSelect');
    s.value = 'hbb-hba';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('btnRun').click();
    return 'ok';
  })()`);
  await waitFor(async () => {
    const s = await page.eval(`document.getElementById('runStatus').textContent`);
    const dpVisible = await page.eval(`!document.getElementById('dpCard').querySelector('.dp-body').hidden`);
    return /^完成/.test(s) && dpVisible;
  }, 20000);
  await sleep(600);
  await screenshot('screenshot-hbb-gotoh.png');

  // 移动端视口检查（真溢出判断用 scrollWidth）
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(700);
  const mobileInfo = await page.eval(`({
    innerW: window.innerWidth,
    scrollW: document.documentElement.scrollWidth,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    seqGridCols: getComputedStyle(document.querySelector('.seq-grid')).gridTemplateColumns,
  })`);
  console.log('MOBILE', JSON.stringify(mobileInfo));
  check('移动端 390px 无横向溢出', !mobileInfo.overflow, JSON.stringify(mobileInfo));
  await screenshot('screenshot-mobile.png');

  report.consoleErrors = [...new Set(report.consoleErrors)];
  report.exceptions = [...new Set(report.exceptions)];
  check('运行期无未捕获异常', report.exceptions.length === 0, report.exceptions.join(' | '));
  check('运行期无 console.error', report.consoleErrors.length === 0, report.consoleErrors.join(' | '));

  report.ok = report.checks.every((c) => c.pass);
  report.finishedAt = new Date().toISOString();
  report.userAgent = await page.eval('navigator.userAgent');
  fs.writeFileSync(path.join(docsDir, 'verification.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(`\nRESULT: ${report.ok ? 'ALL PASS' : 'HAS FAILURES'} (${report.checks.filter((c) => c.pass).length}/${report.checks.length})`);
  // 关闭浏览器
  try {
    await page.send('Browser.close');
  } catch {}
  page.close();
  browserProc.kill();
  process.exit(report.ok ? 0 : 1);
} catch (err) {
  report.consoleErrors = [...new Set(report.consoleErrors)];
  report.exceptions = [...new Set(report.exceptions)];
  report.fatal = err.stack || String(err);
  fs.writeFileSync(path.join(docsDir, 'verification.json'), JSON.stringify(report, null, 2), 'utf8');
  console.error('FATAL', err);
  try {
    if (page) await page.send('Browser.close');
  } catch {}
  try {
    browserProc.kill();
  } catch {}
  process.exit(1);
}
