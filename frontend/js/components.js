/* ==========================================================================
 * FTZ-Chain 控制台 · 设计系统
 * 图标与基础组件均为纯函数，返回 HTML 字符串；交互行为由视图层统一绑定。
 * ========================================================================== */
(function () {
  'use strict';

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------------------------------------------------------------- 图标 */
  const ICON_PATHS = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><rect x="14" y="14" width="7" height="7" rx="1.2"/>',
    network: '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
    package: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    boxes: '<path d="M2.97 12.92A2 2 0 0 0 2 14.63v3.24a2 2 0 0 0 .97 1.71l3 1.8a2 2 0 0 0 2.06 0L12 19v-5.5l-5-3-4.03 2.42Z"/><path d="m7 16.5-4.74-2.85"/><path d="M12 13.5V19l3.97 2.38a2 2 0 0 0 2.06 0l3-1.8a2 2 0 0 0 .97-1.71v-3.24a2 2 0 0 0-.97-1.71L17 10.5l-5 3Z"/><path d="m17 16.5-5-3"/><path d="M7.97 4.42A2 2 0 0 0 7 6.13v4.37l5 3 5-3V6.13a2 2 0 0 0-.97-1.71l-3-1.8a2 2 0 0 0-2.06 0l-3 1.8Z"/><path d="M12 8 7.26 5.15"/><path d="m12 8 4.74-2.85"/>',
    certificate: '<circle cx="12" cy="8" r="5"/><path d="m8.6 12.4-1.6 9 5-3 5 3-1.6-9"/>',
    scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    ledger: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
    'shield-check': '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 11.5 2 2 4-4.5"/>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/>',
    tx: '<path d="M4 7h16"/><path d="m15 3 4 4-4 4"/><path d="M20 17H4"/><path d="m9 21-4-4 4-4"/>',
    database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
    server: '<rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><path d="M6 7h.01"/><path d="M6 17h.01"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    'x-circle': '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h16.9a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
    link: '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5"/>',
    hash: '<path d="M4 9h16"/><path d="M4 15h16"/><path d="M10 3 8 21"/><path d="M16 3l-2 18"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
    upload: '<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/>',
    key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 8.3-8.3"/><path d="m16 7 2 2"/><path d="m18 5 2 2"/>',
    lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    activity: '<path d="M3 12h4l2.5-7 5 14 2.5-7h4"/>',
    wifi: '<path d="M5 12a10 10 0 0 1 14 0"/><path d="M8.5 15.5a5 5 0 0 1 7 0"/><path d="M12 19h.01"/>',
    ship: '<path d="M3 18a5 5 0 0 0 4 2 5 5 0 0 0 5-2 5 5 0 0 0 5 2 5 5 0 0 0 4-2"/><path d="M5 15V9l7-4 7 4v6"/><path d="M12 5V2"/><path d="M9 9h6"/>',
    truck: '<path d="M3 7h11v9H3z"/><path d="M14 11h4l3 3v2h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
    factory: '<path d="M3 21V10l5 3V10l5 3V7l5 3v11Z"/><path d="M3 21h18"/><path d="M8 17h.01"/><path d="M13 17h.01"/>',
    building: '<rect x="4" y="3" width="16" height="18" rx="1.2"/><path d="M9 8h.01"/><path d="M15 8h.01"/><path d="M9 12h.01"/><path d="M15 12h.01"/><path d="M10 21v-4h4v4"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18Z"/>',
    'map-pin': '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    'arrow-right': '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
    'chevron-right': '<path d="m9 6 6 6-6 6"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    play: '<path d="m6 4 14 8-14 8Z"/>',
    zap: '<path d="M13 2 3 14h8l-1 8 11-12h-8Z"/>',
    layers: '<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
    terminal: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M3 11h18"/>',
    filter: '<path d="M3 5h18l-7 8v6l-4 2v-8Z"/>',
    external: '<path d="M14 3h7v7"/><path d="M10 14 21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
    inbox: '<path d="M4 4h16v16H4z"/><path d="M4 13h4l2 3h4l2-3h4"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/>',
    'file-check': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="m8.5 14 2 2 4-4"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
    dot: '<circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
  };

  function icon(name, size = 16, cls = '') {
    const body = ICON_PATHS[name] || ICON_PATHS.dot;
    return `<svg class="icon${cls ? ' ' + cls : ''}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  /* ---------------------------------------------------------------- 基础组件 */
  const badge = (text, tone = 'neutral', dot = false) =>
    `<span class="badge badge-${tone}">${dot ? '<i class="bdot"></i>' : ''}${esc(text)}</span>`;

  const badgeHtml = (html, tone = 'neutral', dot = false) =>
    `<span class="badge badge-${tone}">${dot ? '<i class="bdot"></i>' : ''}${html}</span>`;

  const pageHead = ({ title, desc = '', actions = '' }) => `
    <div class="page-head">
      <div class="page-head-l">
        <h1>${title}</h1>
        ${desc ? `<p>${desc}</p>` : ''}
      </div>
      ${actions ? `<div class="page-actions">${actions}</div>` : ''}
    </div>`;

  const card = ({ title = '', desc = '', extra = '', body = '', flush = false, className = '' }) => `
    <section class="card${className ? ' ' + className : ''}">
      ${(title || desc || extra) ? `<div class="card-hd">
        <div class="card-hd-l">
          ${title ? `<h3>${title}</h3>` : ''}
          ${desc ? `<p>${desc}</p>` : ''}
        </div>
        ${extra ? `<div class="card-hd-r">${extra}</div>` : ''}
      </div>` : ''}
      <div class="card-bd${flush ? ' flush' : ''}">${body}</div>
    </section>`;

  const stat = ({ icon: ic = 'activity', label = '', value = '', hint = '', tone = 'blue' }) => `
    <div class="stat">
      <div class="stat-top">
        <span class="stat-ico tone-${tone}">${icon(ic, 15)}</span>
        <span class="stat-label">${esc(label)}</span>
      </div>
      <div class="stat-value">${value}</div>
      ${hint ? `<div class="stat-hint">${hint}</div>` : ''}
    </div>`;

  /**
   * 节点监控卡片：块高 / P2P 邻居 / 最新哈希 / 账本完整性 / 手动同步
   */
  const nodeCard = ({ name, sub, online, height, neighbors, hash, statusText = '', statusTone = 'ok', syncId, self }) => `
    <div class="peer-card${online ? '' : ' is-off'}">
      <div class="peer-hd">
        <div class="peer-org">
          <div class="peer-name">${esc(name)}${self ? `<span class="tag tag-blue">本节点</span>` : ''}</div>
          <div class="peer-sub mono">${esc(sub)}</div>
        </div>
        ${online ? badge('在线', 'green', true) : badge('离线', 'red', true)}
      </div>
      <div class="peer-boxes">
        <div class="peer-box"><span>当前块高</span><b>${height === null || height === undefined ? '-' : height}</b></div>
        <div class="peer-box peer-box-sub"><span>P2P 邻居</span><b>${neighbors === null || neighbors === undefined ? '-' : neighbors}</b></div>
      </div>
      <div class="peer-hash">
        <span>最新哈希</span>
        <code title="${esc(hash || '')}">${hash ? short(hash, 14) : '-'}</code>
      </div>
      <div class="peer-ft">
        <span class="peer-state ${statusTone}">${statusText}</span>
        <button class="btn-pill" data-sync="${esc(syncId)}"${online ? '' : ' disabled'}>${icon('refresh', 12)}手动同步</button>
      </div>
    </div>`;

  const empty = (text = '暂无数据', ic = 'inbox') => `
    <div class="empty">${icon(ic, 22)}<span>${esc(text)}</span></div>`;

  const table = ({ head = [], rows = [], empty: emptyText = '暂无数据', className = '' }) => {
    if (!rows.length) return empty(emptyText);
    const body = rows.map((r) => {
      const cells = Array.isArray(r) ? r : r.cells;
      const attrs = Array.isArray(r) ? '' : (r.attrs || '');
      return `<tr${attrs}>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;
    }).join('');
    return `<div class="table-wrap${className ? ' ' + className : ''}"><table>
      <thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${body}</tbody>
    </table></div>`;
  };

  const kv = (k, vHtml) => `<div class="kv"><span class="kv-k">${esc(k)}</span><span class="kv-v">${vHtml}</span></div>`;
  const kvList = (items, cols = 2) => `<div class="kv-list cols-${cols}">${items.join('')}</div>`;

  const field = (label, inputHtml, hint = '') => `
    <label class="field"><span class="field-label">${esc(label)}</span>${inputHtml}${hint ? `<span class="field-hint">${esc(hint)}</span>` : ''}</label>`;

  const codeBlock = (text) => `<pre class="code-block">${esc(text)}</pre>`;

  const button = ({ label, variant = '', id = '', iconName = '', attrs = '', size = '' }) =>
    `<button class="btn${variant ? ' btn-' + variant : ''}${size ? ' btn-' + size : ''}"${id ? ` id="${id}"` : ''}${attrs ? ' ' + attrs : ''}>${iconName ? icon(iconName, 14) : ''}${esc(label)}</button>`;

  const flow = (steps) => `<div class="flow">${steps.map((s, i) => `${i ? `<span class="flow-arrow">${icon('chevron-right', 12)}</span>` : ''}<span class="flow-step ${s.state || ''}">${s.num ? `<i class="flow-num">${s.num}</i>` : ''}${esc(s.label)}</span>`).join('')}</div>`;

  window.UI = {
    icon, badge, badgeHtml, pageHead, card, stat, nodeCard, empty, table,
    kv, kvList, field, codeBlock, button, flow, esc,
  };
})();
