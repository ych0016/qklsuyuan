/* ==========================================================================
 * FTZ-Chain 控制台 · 基础层
 * 工具函数、全局状态、REST 调用与业务字典
 * ========================================================================== */

const UI = window.UI;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const short = (h, n = 10) => {
  const s = String(h ?? '');
  if (!s) return '-';
  return s.length > n + 8 ? `${s.slice(0, n)}…${s.slice(-6)}` : s;
};

const fmtTime = (ts) => {
  if (!ts) return '-';
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const fmtTimeShort = (ts) => {
  if (!ts) return '-';
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const num = (n) => (n === null || n === undefined ? '-' : Number(n).toLocaleString('zh-CN'));

const bytes = (n) => {
  const v = Number(n || 0);
  if (v > 1048576) return (v / 1048576).toFixed(2) + ' MB';
  if (v > 1024) return (v / 1024).toFixed(1) + ' KB';
  return v + ' B';
};

/** 生成页面内跳转属性，由 app.js 统一事件委托处理 */
const go = (view, param) => `data-go="${view}|${encodeURIComponent(param == null ? '' : param)}"`;

/* ---------------------------------------------------------------- 全局状态 */
const S = {
  meta: null,
  self: null,
  status: null,
  network: null,
  view: 'dashboard',
  param: null,
  lastBlockAt: 0,
  wsOnline: false,
  busy: false,      // 用户正在提交表单时暂停自动重绘，避免输入内容被刷新
  submitAction: null,
  resultUntil: 0,
};

/* ---------------------------------------------------------------- 网络 */
async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || res.statusText), { status: res.status, body: json });
  return json;
}

function toast(title, msg, type = '') {
  let wrap = $('.toast-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'toast-wrap';
    document.body.appendChild(wrap);
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<div class="toast-title">${esc(title)}</div>${msg ? `<div class="toast-msg">${esc(msg)}</div>` : ''}`;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .25s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 280);
  }, type === 'err' ? 5200 : 3600);
}

/* ---------------------------------------------------------------- 业务字典 */
const STAGE_ORDER = ['create', 'receive', 'export', 'load', 'transit', 'declare', 'clear', 'storage', 'distribute'];
const STAGE_CN = {
  create: '生产登记', receive: '收储入库', export: '出口申报', load: '港口装运', transit: '国际运输',
  declare: '海关申报', clear: '通关放行', storage: '保税仓储', distribute: '终端销售',
};

const FIELD_CN = {
  warehouse: '仓库', handler: '经办人', note: '备注', exporter: '出口商', importer: '进口商', destination: '目的国',
  contractNo: '合同号', tradeTerms: '贸易术语', unitPrice: '单价', totalValue: '总货值', currency: '币种',
  blNo: '提单号', vessel: '船名', voyage: '航次', containerNo: '集装箱号', sealNo: '铅封号', portOfLoading: '装货港',
  departureTime: '离港时间', declarationNo: '报关单号', hsCode: 'HS 编码', declarePort: '报关口岸', duty: '关税',
  clearanceNo: '放行编号', arrivalPort: '到港', arrivalTime: '到港时间', inspectionResult: '查验结果',
  temperature: '温度', stockQty: '库存数量', distributor: '分销商', channel: '渠道', salePrice: '零售价', region: '区域',
  operator: '操作人', qualityReportFile: '质检报告摘要',
};

const ORG_ICON = { producer: 'factory', customs: 'shield-check', shipping: 'ship', importer: 'globe', admin: 'building' };

const EVIDENCE_TYPE_CN = {
  contract: '合同', invoice: '发票', certificate: '证书', report: '报告',
  quarantine: '检疫证书', quality: '质检报告', origin: '原产地证', packing: '装箱单', other: '其他',
};

const TRACE_HIDDEN_FIELDS = ['name', 'batchNo', 'category', 'origin', 'spec', 'quantity', 'unit', 'productionDate', 'qualityReportFile', 'location', 'operator'];

const SUBMIT_ACTIONS = [
  { code: 'create', label: '生产登记（起链）', org: 'producer', fields: [['productId', '溯源码'], ['name', '商品名称'], ['batchNo', '批次号'], ['origin', '产地'], ['quantity', '数量']] },
  { code: 'receive', label: '收储入库', org: 'producer', fields: [['productId', '溯源码'], ['warehouse', '仓库']] },
  { code: 'export', label: '出口申报', org: 'producer', fields: [['productId', '溯源码'], ['importer', '进口商'], ['destination', '目的国'], ['blNo', '提单号']] },
  { code: 'load', label: '装船装运', org: 'shipping', fields: [['productId', '溯源码'], ['vessel', '船名'], ['containerNo', '集装箱号']] },
  { code: 'transit', label: '国际运输', org: 'shipping', fields: [['productId', '溯源码'], ['temperature', '温度℃'], ['humidity', '湿度%']] },
  { code: 'declare', label: '海关报关', org: 'customs', fields: [['productId', '溯源码'], ['declarationNo', '报关单号'], ['hsCode', 'HS 编码']] },
  { code: 'clear', label: '通关放行', org: 'customs', fields: [['productId', '溯源码'], ['clearanceNo', '放行编号']] },
  { code: 'storage', label: '保税仓储', org: 'shipping', fields: [['productId', '溯源码'], ['warehouse', '仓库']] },
  { code: 'distribute', label: '分销零售', org: 'importer', fields: [['productId', '溯源码'], ['distributor', '分销商']] },
];

/* ---------------------------------------------------------------- 业务辅助 */
function orgOf(id) {
  return (S.meta && S.meta.orgs ? S.meta.orgs : []).find((o) => o.id === id) || { id, name: id || '-', shortName: id || '-', color: '#a9aeb8', roles: [] };
}

function orgName(id) {
  return orgOf(id).shortName || id || '-';
}

function fieldCn(key) {
  return FIELD_CN[key] || key;
}

function formatVal(v) {
  if (v && typeof v === 'object') return v.sha256 ? `SHA-256 ${short(v.sha256, 10)}` : JSON.stringify(v);
  return String(v);
}

function txTypeName(type) {
  return (S.meta && S.meta.txTypes && S.meta.txTypes[type]) || type;
}
