'use strict';
/**
 * 浏览器端到端测试（Chrome DevTools Protocol，零依赖）
 * ------------------------------------------------------------------
 * 启动无头 Chrome，打开控制台页面，通过 CDP 执行：
 *   1. 遍历所有页面，检查关键 DOM 元素是否渲染
 *   2. 在「业务方提交入链」中以生产方身份提交一笔真实交易，并等待上链
 *   3. 以物流方身份提交「生产登记」（越权），验证被链码拒绝
 *   4. 在「篡改检测」页执行篡改 → 审计发现异常 → 从对等节点恢复
 *
 * 用法：node scripts/e2e.js [--port 7201]
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const args = process.argv.slice(2);
const argOf = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const PORT = Number(argOf('port', 7201));
const CDP_PORT = Number(argOf('cdp', 9333));

const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  \x1b[32m✔\x1b[0m ${name}${extra ? ' \x1b[90m' + extra + '\x1b[0m' : ''}`); }
  else { fail++; console.log(`  \x1b[31m✘ ${name}\x1b[0m ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(port, p) {
  return new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port, path: p }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c));
      res.on('end', () => { try { resolve(JSON.parse(s)); } catch { resolve(null); } });
    }).on('error', () => resolve(null));
  });
}

/** 极简 CDP 客户端（WebSocket） */
class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.handlers = []; }

  connect() {
    return new Promise((resolve, reject) => {
      const crypto = require('crypto');
      const url = new URL(this.wsUrl);
      const key = crypto.randomBytes(16).toString('base64');
      const sock = require('net').connect(url.port, url.hostname);
      this.sock = sock;
      let buf = Buffer.alloc(0);
      let upgraded = false;
      sock.on('connect', () => {
        sock.write(`GET ${url.pathname} HTTP/1.1\r\nHost: ${url.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      });
      sock.on('error', reject);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        if (!upgraded) {
          const idx = buf.indexOf('\r\n\r\n');
          if (idx < 0) return;
          upgraded = true;
          buf = buf.slice(idx + 4);
          resolve();
        }
        // 解析帧（服务端->客户端帧不掩码）
        while (buf.length >= 2) {
          const len0 = buf[1] & 0x7f;
          let off = 2; let len = len0;
          if (len0 === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
          else if (len0 === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
          if (buf.length < off + len) return;
          const payload = buf.slice(off, off + len).toString();
          buf = buf.slice(off + len);
          let msg;
          try { msg = JSON.parse(payload); } catch { continue; }
          if (msg.id && this.pending.has(msg.id)) { this.pending.get(msg.id)(msg); this.pending.delete(msg.id); }
          else if (msg.method) this.handlers.forEach((h) => h(msg));
        }
      });
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, (m) => (m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)));
      const data = Buffer.from(JSON.stringify({ id, method, params }));
      const mask = require('crypto').randomBytes(4);
      let header;
      if (data.length < 126) header = Buffer.from([0x81, 0x80 | data.length]);
      else { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(data.length, 2); }
      const masked = Buffer.from(data);
      for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
      this.sock.write(Buffer.concat([header, mask, masked]));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(`CDP 超时 ${method}`)); } }, 30000);
    });
  }

  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception && r.exceptionDetails.exception.description || 'JS 异常');
    return r.result && r.result.value;
  }
}

async function main() {
  if (!CHROME) { console.log('未找到 Chrome/Edge，跳过浏览器测试'); process.exit(0); }
  console.log('\n\x1b[1m══════════ 浏览器端到端测试 ══════════\x1b[0m\n');
  const userDir = path.join(os.tmpdir(), `ftz-e2e-${Date.now()}`);
  const chrome = spawn(CHROME, [
    '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${userDir}`,
    '--window-size=1500,1200', 'about:blank',
  ], { stdio: 'ignore' });

  // 等待 CDP 就绪
  let targets = null;
  for (let i = 0; i < 40; i++) {
    targets = await getJson(CDP_PORT, '/json/list');
    if (targets && targets.length) break;
    await sleep(300);
  }
  if (!targets || !targets.length) { console.log('无法连接 Chrome CDP'); chrome.kill(); process.exit(1); }

  const page = targets.find((t) => t.type === 'page');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const errors = [];
  cdp.handlers.push((m) => {
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception || {}).description);
  });

  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
  await sleep(2500);

  console.log('【1】页面渲染');
  const title = await cdp.eval('document.title');
  ok('页面标题正确', /联盟链/.test(title), title);
  const statCount = await cdp.eval('document.querySelectorAll(".stat").length');
  ok('总览统计卡片渲染', statCount >= 5, `${statCount} 个卡片`);
  const navOk = await cdp.eval('document.querySelectorAll(".nav-item").length');
  ok('侧边导航渲染', navOk >= 9, `${navOk} 个菜单`);

  console.log('\n【2】路由与各页面');
  for (const [view, key] of [['network', '联盟链拓扑'], ['trace', '全链路存证时间线'], ['evidence', '电子证据（EvidenceTx）'], ['verify', '计算文件摘要并比对链上记录'], ['submit', '链码权限矩阵'], ['explorer', '区块列表'], ['ledger', '拒绝台账'], ['audit', '篡改演练'], ['about', '本系统中的区块链技术要点']]) {
    await cdp.eval(`location.hash = '${view}'`);
    await sleep(1200);
    const text = await cdp.eval('document.querySelector("#content").innerText');
    ok(`${view} 页面：${key}`, text.includes(key), `${text.length} 字符`);
  }

  console.log('\n【3】业务方身份提交交易（真实上链）');
  await cdp.eval("location.hash = 'submit'");
  await sleep(1200);
  const pid = `E2E-${Date.now()}`;
  await cdp.eval(`(() => {
    const inputs = document.querySelectorAll('#fields input');
    const map = { productId: '${pid}', name: 'E2E 测试商品', batchNo: 'E2E001', origin: '海南洋浦', quantity: '100' };
    inputs.forEach(i => { if (map[i.dataset.k]) i.value = map[i.dataset.k]; });
    document.querySelector('#keySel').value = 'producer-key1';
    document.querySelector('#sbBtn').click();
    return true;
  })()`);
  await sleep(2500);
  const submitText = await cdp.eval('document.querySelector("#sbResult").innerText');
  ok('生产方登记交易被接受', /已背书|商品已登记上链/.test(submitText), submitText.split('\n')[0]);

  await sleep(2500);
  const trace = await getJson(PORT, `/api/trace/${encodeURIComponent(pid)}`);
  ok('交易已出块并写入世界状态', !!(trace && trace.product && trace.product.productId === pid), trace ? `区块事件 ${trace.events.length} 条` : '未查到');

  const net = await getJson(PORT, '/api/audit/consistency');
  ok('三节点账本一致', net.consistent === true, net.conclusion);

  console.log('\n【4】越权提交被拒绝');
  await cdp.eval(`(() => {
    // 选择生产登记动作（保持表单为 create）
    const inputs = document.querySelectorAll('#fields input');
    const map = { productId: 'E2E-ILLEGAL-' + Date.now(), name: '越权商品', batchNo: 'X' };
    inputs.forEach(i => { if (map[i.dataset.k]) i.value = map[i.dataset.k]; });
    const sel = document.querySelector('#keySel');
    sel.value = 'shipping-key1';
    sel.dispatchEvent(new Event('change'));
    document.querySelector('#sbBtn').click();
    return true;
  })()`);
  await sleep(2000);
  const rejectText = await cdp.eval('document.querySelector("#sbResult").innerText');
  ok('物流方冒充生产方被链码拒绝', /被拒绝|ACTION_NOT_ALLOWED/.test(rejectText), rejectText.split('\n')[0]);

  console.log('\n【5】篡改检测与恢复');
  await cdp.eval("location.hash = 'audit'");
  await sleep(1500);
  const before = await getJson(PORT, '/api/audit/chain');
  await cdp.eval(`(() => { document.querySelector('#tamperBtn').click(); return true; })()`);
  await sleep(2000);
  const afterTamper = await getJson(PORT, '/api/audit/chain?full=1');
  ok('篡改后审计发现异常', afterTamper.valid === false, `异常区块 ${afterTamper.brokenCount} 个`);
  await cdp.eval(`(() => { document.querySelector('#repairBtn').click(); return true; })()`);
  await sleep(2000);
  const afterRepair = await getJson(PORT, '/api/audit/chain?full=1');
  ok('从多副本恢复后账本完整', afterRepair.valid === true, `校验 ${afterRepair.height + 1} 个区块`);

  console.log('\n【6】前端运行期错误');
  ok('无未捕获的 JS 异常', errors.length === 0, errors.slice(0, 2).join(' | '));

  chrome.kill();
  await sleep(300);
  try { fs.rmSync(userDir, { recursive: true, force: true }); } catch { /* noop */ }
  console.log(`\n\x1b[1m结果：\x1b[32m${pass} 通过\x1b[0m\x1b[1m，${fail ? '\x1b[31m' : ''}${fail} 失败\x1b[0m\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
