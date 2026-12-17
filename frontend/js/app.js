/* ==========================================================================
 * FTZ-Chain 控制台 · 应用入口
 * 导航、路由、WebSocket、自动刷新与全局事件委托
 * ========================================================================== */

const NAV = [
  {
    key: 'monitor',
    title: '联盟链节点监控',
    icon: 'server',
    items: [
      { view: 'dashboard', label: '联盟链总览', icon: 'grid' },
      { view: 'network', label: '网络拓扑与共识', icon: 'network' },
      { view: 'explorer', label: '区块浏览器', icon: 'boxes' },
      { view: 'ledger', label: '交易与拒绝台账', icon: 'ledger' },
    ],
  },
  {
    key: 'flow',
    title: '跨境流转与存证',
    icon: 'package',
    items: [
      { view: 'trace', label: '跨境商品溯源', icon: 'package' },
      { view: 'evidence', label: '证书与证据存证', icon: 'certificate' },
      { view: 'submit', label: '业务方提交入链', icon: 'edit' },
    ],
  },
  {
    key: 'verify',
    title: '验真与核查',
    icon: 'shield',
    items: [
      { view: 'verify', label: '文件验真', icon: 'scan' },
      { view: 'audit', label: '篡改检测与恢复', icon: 'shield' },
      { view: 'about', label: '原理与设计', icon: 'book' },
    ],
  },
];

const VIEWS = {
  dashboard: viewDashboard,
  network: viewNetwork,
  trace: viewTrace,
  evidence: viewEvidence,
  verify: viewVerify,
  submit: viewSubmit,
  explorer: viewExplorer,
  ledger: viewLedger,
  audit: viewAudit,
  about: viewAbout,
};

const VIEW_LABEL = {};
const VIEW_GROUP = {};
NAV.forEach((g) => g.items.forEach((i) => { VIEW_LABEL[i.view] = i.label; VIEW_GROUP[i.view] = g.key; }));

/* 用户手动展开的分组；当前页面所在分组始终展开 */
const openGroups = new Set();

/* 这些页面会随新区块自动刷新；表单类与演练类页面保持用户当前状态 */
const AUTO_VIEWS = new Set(['dashboard', 'network', 'evidence', 'explorer', 'ledger']);

let renderToken = 0;
const stale = (token) => token !== renderToken;

/* ---------------------------------------------------------------- 渲染 */
async function render() {
  const c = $('#content');
  if (!c) return;
  const fn = VIEWS[S.view] || VIEWS.dashboard;
  const token = ++renderToken;
  S.param = S.param || null;
  try {
    await fn(c, token);
  } catch (e) {
    if (token !== renderToken) return;
    c.innerHTML = `
      ${UI.pageHead({ title: '页面加载失败', desc: '请确认本节点已启动，且账号具备访问权限。' })}
      ${UI.card({
        title: '无法获取数据',
        body: `${UI.empty(e.message || '网络异常', 'alert')}
          <div class="notice">${UI.icon('terminal', 15)}<div>在项目根目录运行 <b>npm run up</b> 启动联盟链，或 <b>npm run demo</b> 生成演示数据。</div></div>`,
      })}`;
  }
}

function isPinned() {
  if (S.busy) return true;
  if ((S.view === 'submit' || S.view === 'verify' || S.view === 'explorer') && Date.now() < S.resultUntil) return true;
  return false;
}

/* ---------------------------------------------------------------- 路由 */
function applyRoute() {
  const raw = location.hash.replace(/^#/, '');
  const [viewRaw, paramRaw] = raw.split('/');
  const view = VIEWS[viewRaw] ? viewRaw : 'dashboard';
  S.view = view;
  S.param = paramRaw ? decodeURIComponent(paramRaw) : null;
  S.resultUntil = 0;

  const crumb = $('#crumbView');
  if (crumb) crumb.textContent = VIEW_LABEL[view] || '';
  syncNav();
  closeSidebar();
  render();
}

function navigate(view, param) {
  if (!VIEWS[view]) view = 'dashboard';
  const hash = `#${view}${param ? '/' + encodeURIComponent(param) : ''}`;
  if (location.hash !== hash) {
    location.hash = hash;
  } else {
    applyRoute();
  }
}

/* ---------------------------------------------------------------- 顶栏 */
function setWs(online) {
  const el = $('#wsBadge');
  if (!el) return;
  el.className = `live-status ${online ? 'on' : 'off'}`;
  el.innerHTML = `<i class="status-dot"></i>${online ? '实时连接' : '重连中'}`;
}

function updateTopbar() {
  if (!S.status || !S.network || !S.self) return;
  const node = $('#nodeBadge');
  if (node) {
    node.innerHTML = `
      <span class="sys-label">本节点</span>
      <b>${esc(S.self.orgShortName)}</b>
      <span class="sys-muted mono">${esc(S.self.id)} :${S.self.port}</span>`;
  }
  const net = $('#netStat');
  if (net) {
    net.innerHTML = `
      ${UI.icon('server', 14)}
      <span><b>${S.network.online}</b>/${S.network.total} 在线</span>
      <span class="sys-divider"></span>
      <span>高度 <b class="mono">${S.status.chain.height}</b></span>`;
  }
  const live = $('#liveHeight');
  if (live) live.textContent = S.status.chain.height;
}

function renderOrgList() {
  const el = $('#orgList');
  if (!el || !S.meta) return;
  const net = (S.network && S.network.nodes) || [];
  el.innerHTML = S.meta.orgs.map((o) => {
    const online = net.some((n) => n.orgId === o.id && n.online);
    return `<div class="org-chip${online ? '' : ' is-off'}" title="${esc(o.name)}${online ? ' · 在线' : ' · 离线'}">
      <span class="org-dot" style="background:${o.color}"></span><span>${esc(o.shortName)}</span>${online ? '' : '<span class="org-off">离线</span>'}
    </div>`;
  }).join('');
}

/* ---------------------------------------------------------------- 导航与外壳 */
function renderNav() {
  const el = $('#nav');
  if (!el) return;
  el.innerHTML = NAV.map((g) => `
    <div class="nav-group" data-group="${g.key}">
      <div class="nav-group-hd" data-group-toggle="${g.key}">
        ${UI.icon(g.icon, 15)}
        <span class="nav-group-t">${g.title}</span>
        ${UI.icon('chevron-right', 13, 'nav-chev')}
      </div>
      <div class="nav-sub">
        ${g.items.map((i) => `<a class="nav-item" data-view="${i.view}">${UI.icon(i.icon)}<span>${i.label}</span></a>`).join('')}
      </div>
    </div>`).join('');
  $$('[data-group-toggle]').forEach((hd) => {
    hd.addEventListener('click', () => {
      const key = hd.dataset.groupToggle;
      if (openGroups.has(key)) openGroups.delete(key); else openGroups.add(key);
      syncNav();
    });
  });
  $$('.nav-item').forEach((item) => {
    item.addEventListener('click', () => {
      navigate(item.dataset.view);
      closeSidebar();
    });
  });
  syncNav();
}

/** 展开当前页面所在分组，并更新选中态 */
function syncNav() {
  const activeGroup = VIEW_GROUP[S.view];
  $$('.nav-group').forEach((g) => {
    const key = g.dataset.group;
    g.classList.toggle('open', key === activeGroup || openGroups.has(key));
    g.classList.toggle('active', key === activeGroup);
  });
  $$('.nav-item').forEach((el) => el.classList.toggle('active', el.dataset.view === S.view));
}

function openSidebar() {
  const sb = $('#sidebar');
  const scrim = $('#scrim');
  if (sb) sb.classList.add('open');
  if (scrim) scrim.classList.add('show');
}

function closeSidebar() {
  const sb = $('#sidebar');
  const scrim = $('#scrim');
  if (sb) sb.classList.remove('open');
  if (scrim) scrim.classList.remove('show');
}

/* ---------------------------------------------------------------- 数据刷新 */
async function refreshStatus() {
  const st = await api('/api/status');
  S.status = st;
  updateTopbar();
  return st;
}

async function refreshAll() {
  if (!S.meta) return;
  try {
    const net = await api('/api/network');
    S.network = net;
    renderOrgList();
    updateTopbar();
    if (!AUTO_VIEWS.has(S.view) || isPinned()) return;
    render();
  } catch { /* 单个轮询周期失败无需打断页面 */ }
}

async function startPolling() {
  setInterval(async () => {
    try {
      const st = await api('/api/status');
      const grew = S.status && st.chain.height > S.status.chain.height;
      S.status = st;
      updateTopbar();
      if (grew) await refreshAll();
    } catch { /* 节点短暂不可用，等待下一次轮询 */ }
  }, 2000);
}

/* ---------------------------------------------------------------- WebSocket */
function connectWS() {
  if (!window.WebSocket) {
    S.wsOnline = false;
    setWs(false);
    return;
  }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  let ws;
  try { ws = new WebSocket(`${proto}://${location.host}/ws`); } catch { return; }
  S.ws = ws;

  ws.onopen = () => { S.wsOnline = true; setWs(true); };
  ws.onmessage = async (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === 'block' && m.block) {
      try { await refreshStatus(); } catch { /* ignore */ }
      if (S.view === 'dashboard') toast('新区块', `#${m.block.number} · ${m.block.txCount} 笔交易`, 'ok');
      refreshAll();
    } else if (m.type === 'tx' && m.tx) {
      toast('交易已入池', `${txTypeName(m.tx.type)} · ${m.tx.orgId}`, '');
    }
  };
  ws.onerror = () => { S.wsOnline = false; setWs(false); };
  ws.onclose = () => {
    S.wsOnline = false;
    setWs(false);
    setTimeout(connectWS, 3000);
  };
}

/* ---------------------------------------------------------------- 手动同步 */
async function manualSync(nodeId) {
  if (S.busy) return;
  S.busy = true;
  S.resultUntil = Date.now() + 15000;
  try {
    const r = await api(`/api/nodes/${encodeURIComponent(nodeId)}/sync`, { method: 'POST', body: {} });
    toast('同步完成', `${nodeId} · 高度 ${r.height}${r.repaired ? ` · 修复 ${r.repaired} 个区块` : ''}`, r.integrity ? 'ok' : 'err');
  } catch (e) {
    toast('同步失败', e.message, 'err');
  } finally {
    S.busy = false;
  }
  try { await refreshStatus(); } catch { /* ignore */ }
  refreshAll();
}

async function manualRefresh() {
  const btn = $('#refreshNetBtn');
  if (btn) btn.classList.add('is-busy');
  try {
    await api('/api/audit/consistency');
    await refreshStatus();
    await refreshAll();
    toast('已刷新', '已向全网节点请求最新高度与哈希', 'ok');
  } catch (e) {
    toast('刷新失败', e.message, 'err');
  } finally {
    if (btn) btn.classList.remove('is-busy');
  }
}

/* ---------------------------------------------------------------- 全局事件 */
function handleGlobalClick(ev) {
  const goEl = ev.target.closest('[data-go]');
  if (goEl) {
    ev.preventDefault();
    const raw = goEl.getAttribute('data-go') || '';
    const i = raw.indexOf('|');
    const view = i >= 0 ? raw.slice(0, i) : raw;
    const param = i >= 0 ? decodeURIComponent(raw.slice(i + 1)) : '';
    navigate(view, param || null);
    return;
  }
  const syncEl = ev.target.closest('[data-sync]');
  if (syncEl) {
    ev.preventDefault();
    if (syncEl.disabled) return;
    manualSync(syncEl.getAttribute('data-sync'));
    return;
  }
  const verifyEl = ev.target.closest('[data-verify-tx]');
  if (verifyEl) {
    S.resultUntil = Date.now() + 15000;
    verifyTx(verifyEl.getAttribute('data-verify-tx'), Number(verifyEl.getAttribute('data-block')));
  }
}

/* ---------------------------------------------------------------- 启动 */
let bootBound = false;

async function boot() {
  renderNav();
  const menuBtn = $('#menuBtn');
  if (menuBtn) menuBtn.onclick = openSidebar;
  const refreshBtn = $('#refreshNetBtn');
  if (refreshBtn) refreshBtn.onclick = manualRefresh;
  const scrim = $('#scrim');
  if (scrim) scrim.onclick = closeSidebar;
  if (!bootBound) {
    bootBound = true;
    window.addEventListener('hashchange', applyRoute);
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('click', handleGlobalClick);
    }
  }

  const c = $('#content');
  if (c) c.innerHTML = UI.card({ body: UI.empty('正在连接联盟链节点…', 'clock') });

  try {
    const [meta, self, net] = await Promise.all([api('/api/meta'), api('/api/info'), api('/api/network')]);
    S.meta = meta;
    S.self = self;
    S.network = net;
    renderOrgList();
    S.status = await api('/api/status');
    updateTopbar();
    applyRoute();
    connectWS();
    startPolling();
  } catch (e) {
    if (c) {
      c.innerHTML = `
        ${UI.pageHead({ title: '无法连接联盟链节点', desc: '请先启动节点后再打开控制台。' })}
        ${UI.card({
          title: '启动指引',
          body: `
            <div class="result-box err">
              <div class="result-title">${UI.icon('alert', 18)}<span>连接失败</span></div>
              <div class="result-desc">${esc(e.message)}</div>
            </div>
            <div class="card-subhead">在项目根目录执行</div>
            ${UI.codeBlock('npm run init\\nnpm run up\\n# 或一键生成演示数据\\nnpm run demo')}
            <div class="small muted mt8">页面会在节点恢复后自动重试。</div>`,
        })}`;
    }
    setTimeout(boot, 4000);
  }
}

/* 供控制台或外部脚本使用 */
window.navigate = navigate;
window.verifyTx = verifyTx;

boot();
