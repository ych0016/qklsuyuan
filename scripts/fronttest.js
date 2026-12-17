'use strict';
/**
 * 前端渲染冒烟测试：
 * 用最小 DOM/fetch 桩在 Node 中执行 frontend/js/app.js，逐个视图渲染，
 * 检查模板字符串是否正确生成 HTML（防止出现运行时错误或 [object Object] 之类问题）。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');

const PORT = Number(process.argv[2] || 7201);

// ---------------- 最小 DOM 桩 ----------------
function makeEl() {
  return {
    _html: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {} },
    appendChild() {}, addEventListener() {}, remove() {},
    onclick: null, onkeydown: null, onchange: null, ondragover: null, ondragleave: null, ondrop: null,
    querySelector: () => makeEl(), querySelectorAll: () => [],
  };
}
const registry = new Map();
global.document = {
  querySelector: (sel) => { if (!registry.has(sel)) registry.set(sel, makeEl()); return registry.get(sel); },
  querySelectorAll: () => [],
  createElement: () => makeEl(),
  body: makeEl(),
};
global.window = { addEventListener() {} };
global.location = { protocol: 'http:', host: `127.0.0.1:${PORT}`, hash: '' };
global.WebSocket = class { constructor() { this.onopen = null; this.onclose = null; this.onmessage = null; setTimeout(() => this.onopen && this.onopen(), 0); } };
global.CSS = global.CSS || { escape: (s) => s };
// crypto / navigator 在 Node 中是只读全局，用 defineProperty 覆盖（crypto.subtle 用于文件哈希，Node 已有实现）
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => {} } }, configurable: true });

const realFetch = global.fetch;
global.fetch = (url, opts) => realFetch(`http://127.0.0.1:${PORT}${url}`, opts);
// 避免定时器让测试挂起
const realSetInterval = setInterval;
global.setInterval = () => 0;

// ---------------- 载入前端源码（组件库 + 基础层 + 视图 + 入口） ----------------
const FILES = ['components.js', 'core.js', 'views-overview.js', 'views-business.js', 'views-ledger.js', 'views-security.js', 'app.js'];
let src = FILES
  .map((f) => fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', f), 'utf8'))
  .join('\n;\n');
src = src.replace(/\nboot\(\);\s*$/, '\n');
const exported = {};
new Function('window', 'document', 'exports', `${src}\nObject.assign(exports, { viewDashboard, viewNetwork, viewTrace, viewEvidence, viewVerify, viewSubmit, viewExplorer, viewLedger, viewAudit, viewAbout, S, renderTrace });`)
  (global.window, global.document, exported);

const { S } = exported;

(async () => {
  S.meta = await (await realFetch(`http://127.0.0.1:${PORT}/api/meta`)).json();
  S.self = await (await realFetch(`http://127.0.0.1:${PORT}/api/info`)).json();
  S.status = await (await realFetch(`http://127.0.0.1:${PORT}/api/status`)).json();
  S.network = await (await realFetch(`http://127.0.0.1:${PORT}/api/network`)).json();

  const views = ['viewDashboard', 'viewNetwork', 'viewTrace', 'viewEvidence', 'viewVerify', 'viewSubmit', 'viewExplorer', 'viewLedger', 'viewAudit', 'viewAbout'];
  let fail = 0;
  for (const v of views) {
    const el = makeEl();
    try {
      await exported[v](el);
      const html = el.innerHTML;
      const bad = /\[object Object\]|undefined<|NaN|>undefined/.test(html);
      const ok = html.length > 300 && !bad;
      console.log(`${ok ? '  ✔' : '  ✘'} ${v.padEnd(16)} ${String(html.length).padStart(6)} 字符${bad ? '  ⚠ 疑似有 undefined/[object Object]' : ''}`);
      if (!ok) { fail++; console.log(html.slice(0, 400)); }
    } catch (e) {
      fail++;
      console.log(`  ✘ ${v} 渲染异常: ${e.message}`);
      console.log(e.stack.split('\n').slice(0, 4).join('\n'));
    }
  }
  // 溯源详情视图（带参数）
  const prods = await (await realFetch(`http://127.0.0.1:${PORT}/api/products`)).json();
  if (prods.items.length) {
    S.param = prods.items[0].productId;
    const el = makeEl();
    await exported.viewTrace(el);
    const ok = el.innerHTML.includes('全链路存证时间线');
    console.log(`${ok ? '  ✔' : '  ✘'} viewTrace(详情)    ${el.innerHTML.length} 字符`);
    if (!ok) fail++;
    S.param = null;
  }
  console.log(fail ? `\n前端渲染测试：${fail} 项失败` : '\n前端渲染测试：全部通过');
  process.exit(fail ? 1 : 0);
})();
