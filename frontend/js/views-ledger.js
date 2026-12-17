/* ==========================================================================
 * 视图 · 提交入链 / 区块浏览器 / 交易台账
 * ========================================================================== */

async function viewSubmit(c, token = renderToken) {
  const orgs = S.meta.orgs;
  const keys = orgs.map((o) => ({ o, keyId: `${o.id}-key1` }));
  const actions = SUBMIT_ACTIONS;

  c.innerHTML = `
    ${UI.pageHead({
      title: '业务方提交入链',
      desc: '以各业务方身份调用链码：私钥签名 → 节点验签与 RBAC 鉴权 → 链码执行 → PoA 出块。',
    })}

    ${UI.card({
      title: '选择业务动作',
      desc: '每个动作都绑定唯一有权执行的组织；越权提交会进入拒绝台账',
      body: `<div class="action-grid" id="actionBar">
        ${actions.map((a) => `<button class="action-btn" data-action="${a.code}" data-org="${a.org}" title="${esc(a.org)}">${UI.icon(ORG_ICON[a.org] || 'edit', 14)}${esc(STAGE_CN[a.code] || a.label)}</button>`).join('')}
      </div>`,
    })}

    <div class="grid g2">
      ${UI.card({
        title: '交易表单',
        desc: '签名使用所选业务方私钥，提交后不可撤销',
        body: `
          ${UI.field('签名身份（业务方私钥）', `<select class="input" id="keySel">${keys.map((k) => `<option value="${k.keyId}" data-org="${k.o.id}">${esc(k.o.name)}（${k.o.roles.join(' / ')}）</option>`).join('')}</select>`)}
          ${UI.field('通道', `<select class="input" id="chSel">${S.meta.channels.map((ch) => `<option value="${ch.name}">${esc(ch.name)} — ${esc(ch.title)}</option>`).join('')}</select>`)}
          <div id="fields"></div>
          <div class="row mt16" id="submitBar">
            <button class="btn btn-primary" id="sbBtn">${UI.icon('upload', 14)}签名并提交上链</button>
            <button class="btn" id="evilBtn" title="用签名后被篡改的载荷提交，验证数字签名不可伪造">${UI.icon('zap', 14)}篡改后再提交</button>
          </div>`,
      })}

      ${UI.card({
        title: '提交结果',
        desc: '包含节点响应与完整交易对象',
        body: `<div id="sbResult" class="sb-placeholder">
          ${UI.empty('尚未提交', 'inbox')}
          <div class="small muted sb-placeholder-hint">
            请在左侧选择业务动作、填写必填字段后点击「签名并提交上链」。<br/>
            提交将以当前本节点（<b>${esc(S.self && S.self.orgShortName || '')}</b>）私钥签名，被链码拒绝的交易会进入拒绝台账。
          </div>
        </div>`,
      })}
    </div>

    ${UI.card({
      title: '链码权限矩阵',
      desc: '谁有权执行什么（RBAC）',
      body: UI.table({
        head: ['交易类型', '允许的组织'],
        rows: S.meta.rbac.map((r) => [
          esc(S.meta.txTypes[r.type] || r.type),
          `<div class="cell-inline">${r.allowedOrgs.map((o) => UI.badge(o.name, 'green', true)).join('')}</div>`,
        ]),
      }),
    })}
  `;

  let cur = actions[0];
  S.submitAction = cur;
  let switching = false;

  const renderFields = () => {
    $('#fields').innerHTML = cur.fields.map(([k, label]) =>
      UI.field(`${label}（${k}）`, `<input class="input" type="text" data-k="${k}" placeholder="请输入${esc(label)}" autocomplete="off" />`)
    ).join('');
    if (!switching) $('#keySel').value = `${cur.org}-key1`;
    switching = false;
  };

  $('#keySel').onchange = () => { switching = true; S.resultUntil = 0; };

  $$('#actionBar .action-btn').forEach((b) => {
    b.onclick = () => {
      $$('#actionBar .action-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      cur = actions.find((a) => a.code === b.dataset.action) || cur;
      S.submitAction = cur;
      S.resultUntil = 0;
      switching = false;
      renderFields();
    };
  });

  const firstBtn = $$('#actionBar .action-btn')[0];
  if (firstBtn) firstBtn.classList.add('active');
  renderFields();

  const bar = $('#submitBar');
  if (bar) {
    bar.onclick = (ev) => {
      const btn = ev.target.closest('button');
      if (!btn) return;
      const act = S.submitAction || actions[0];
      if (btn.id === 'sbBtn') submitTx(act, false);
      if (btn.id === 'evilBtn') submitTx(act, true);
    };
  }
}

async function submitTx(action, tamper) {
  S.busy = true;
  try {
    return await submitTxInner(action, tamper);
  } finally {
    S.busy = false;
  }
}

async function submitTxInner(action, tamper) {
  const keyId = $('#keySel').value;
  const channel = $('#chSel').value;
  const payload = { action: action.code };
  $$('#fields input').forEach((i) => {
    if (i.value !== '') {
      payload[i.dataset.k] = ['temperature', 'quantity', 'humidity'].includes(i.dataset.k) ? Number(i.value) : i.value;
    }
  });

  const box = $('#sbResult');
  if (tamper) {
    box.innerHTML = `<div class="small muted">签名并广播中…</div>`;
    try {
      const signed = await api('/api/tx/sign', { method: 'POST', body: { keyId, type: 'ProvenanceTx', channel, payload } });
      const t = JSON.parse(JSON.stringify(signed.tx));
      const k = Object.keys(t.payload).find((x) => typeof t.payload[x] === 'string' && x !== 'action');
      if (k) t.payload[k] = `${t.payload[k]}（被篡改）`;
      const r = await api('/api/tx', { method: 'POST', body: { tx: t } });
      renderSubmitResult(box, r, t);
      S.resultUntil = Date.now() + 6000;
    } catch (e) {
      box.innerHTML = `<div class="result-box err"><div class="result-title">${UI.icon('alert', 18)}<span>提交异常</span></div><div class="result-desc">${esc(e.message)}</div></div>`;
    }
    return;
  }

  box.innerHTML = `<div class="small muted">签名并广播中…</div>`;
  try {
    const r = await api('/api/tx/sign', { method: 'POST', body: { keyId, type: 'ProvenanceTx', channel, payload } });
    renderSubmitResult(box, r, r.tx);
    S.resultUntil = Date.now() + 3600e3;
  } catch (e) {
    box.innerHTML = `<div class="result-box err"><div class="result-title">${UI.icon('alert', 18)}<span>提交异常</span></div><div class="result-desc">${esc(e.message)}</div></div>`;
  }
}

function renderSubmitResult(box, r, tx) {
  const ok = r.accepted;
  box.innerHTML = `
    <div class="result-box ${ok ? 'ok' : 'err'}">
      <div class="result-title">${UI.icon(ok ? 'check-circle' : 'x-circle', 18)}<span>${ok ? '已背书并进入交易池' : '提交被拒绝'}</span></div>
      <div class="result-desc">${esc(r.message || (r.body && r.body.message) || '')}</div>
      ${r.code ? `<div class="result-meta">响应码 <b class="mono">${esc(r.code)}</b></div>` : ''}
    </div>
    <div class="card-subhead">交易对象（本地私钥签名）</div>
    ${UI.codeBlock(JSON.stringify(tx, null, 2))}
  `;
}

/* ================================================================ 区块浏览器 */
async function viewExplorer(c, token = renderToken) {
  const list = await api('/api/blocks?limit=60');
  const sel = S.param ? await api(`/api/block/${S.param}`).catch(() => null) : null;
  if (stale(token)) return;

  c.innerHTML = `
    ${UI.pageHead({
      title: '区块浏览器',
      desc: '区块头 → Merkle 根 → 交易叶子。任何一层被修改，哈希校验都会失败。',
      actions: UI.badge(`链高度 ${num(list.height)}`, 'blue'),
    })}

    ${sel ? renderBlockDetail(sel) : ''}

    ${UI.card({
      title: '区块列表',
      desc: '点击任意行查看区块详情',
      body: UI.table({
        head: ['高度', '区块哈希', '父哈希', '交易', 'Merkle 根', '出块节点', '通道', '时间'],
        rows: list.blocks.map((b) => ({
          attrs: ` class="row-link" ${go('explorer', b.number)}`,
          cells: [
            `<span class="cell-strong mono">#${b.number}</span>`,
            `<span class="hash-sm" title="${esc(b.hash)}">${short(b.hash, 12)}</span>`,
            `<span class="hash-sm" title="${esc(b.previousHash)}">${short(b.previousHash, 8)}</span>`,
            `${b.txCount}`,
            `<span class="hash-sm" title="${esc(b.txRoot)}">${short(b.txRoot, 10)}</span>`,
            `<span class="mono">${esc(b.miner)}</span>`,
            UI.badge(b.channel, b.channel === 'audit-channel' ? 'purple' : 'neutral'),
            `<span class="small muted">${fmtTime(b.timestamp)}</span>`,
          ],
        })),
      }),
    })}
  `;
}

function renderBlockDetail(d) {
  const b = d.block;
  const leaves = d.txLeaves || [];
  const levels = [leaves.map((x) => x.leaf)];
  const H = (a, c) => hexHash(a + c);
  while (levels[levels.length - 1].length > 1) {
    const cur = levels[levels.length - 1];
    const next = [];
    for (let i = 0; i < cur.length; i += 2) next.push(H(cur[i], cur[i + 1] || cur[i]));
    levels.push(next);
  }

  const merkle = levels.map((lv, i) => `<div class="merkle-level">${lv.map((h, j) => {
    const isRoot = i === levels.length - 1;
    return `<span class="mnode ${isRoot ? 'root' : ''}" title="${esc(h)}">${i === 0 ? `T${j}: ` : ''}${h.slice(0, 10)}…</span>`;
  }).join('')}</div>`).join('');

  const left = UI.kvList([
    UI.kv('区块哈希', `<span class="hash">${esc(b.header.hash)}</span>`),
    UI.kv('父区块哈希', `<span class="hash">${esc(b.header.previousHash)}</span>`),
    UI.kv('Merkle 根', `<span class="hash">${esc(b.header.txRoot)}</span>`),
    UI.kv('状态根', `<span class="hash">${esc(b.header.stateRoot || '-')}</span>`),
  ], 1);

  const right = UI.kvList([
    UI.kv('区块高度', `<span class="mono">${b.header.number}</span>`),
    UI.kv('交易数量', `<span class="mono">${b.header.txCount}</span>`),
    UI.kv('通道', UI.badge(b.header.channel, b.header.channel === 'audit-channel' ? 'purple' : 'neutral')),
    UI.kv('出块时间', `<span class="muted">${fmtTime(b.header.timestamp)}</span>`),
    UI.kv('版本', `<span class="mono">${esc(b.header.version)}</span>`),
    UI.kv('区块大小', `<span class="mono">${bytes(b.blockSize || 0)}</span>`),
  ], 1);

  return UI.card({
    title: `区块 #${b.header.number}`,
    desc: b.header.number === 0 ? '创世区块由联盟配置直接生成' : `由 ${esc(b.header.miner)} 出块`,
    extra: b.header.number === 0 ? UI.badge('创世区块', 'purple') : UI.badge('已确认', 'green', true),
    body: `
      <div class="grid g2">
        <div>${left}</div>
        <div>${right}</div>
      </div>

      <div class="card-subhead">${UI.icon('layers', 14)}Merkle 树</div>
      <div class="merkle">${merkle}</div>
      <div class="small muted" style="text-align:center">${leaves.length} 个交易叶子 → ${Math.max(0, levels.length - 1)} 层哈希 → Merkle 根</div>

      <div class="card-subhead">${UI.icon('tx', 14)}交易列表</div>
      ${b.transactions.map((tx, i) => renderTxCard(tx, i, b.header.number)).join('') || UI.empty('该区块没有交易', 'tx')}
    `,
  });
}

function renderTxCard(tx, i, blockNumber) {
  const typeName = txTypeName(tx.type);
  return `
    <div class="tx-card">
      <div class="tx-head">
        <span class="badge badge-blue">T${i}</span>
        <b>${esc(typeName)}</b>
        <span class="badge badge-purple">${esc(tx.channel)}</span>
        <span class="badge badge-neutral">${esc(tx.orgId)}</span>
        <span class="spacer"></span>
        <button class="btn btn-sm" data-verify-tx="${esc(tx.txId)}" data-block="${blockNumber}">${UI.icon('shield-check', 12)}验证 Merkle 证明</button>
      </div>
      <div class="tx-meta">
        <div>txId: <span class="mono">${esc(tx.txId)}</span></div>
        <div>证书 ${esc(tx.certificateId)} · 时间 ${fmtTime(tx.createdAt)} · 签名 ${esc(short(tx.signature, 16))}</div>
      </div>
      <details>
        <summary>${UI.icon('chevron-right', 12)}业务载荷（payload）</summary>
        <div class="mt8">${UI.codeBlock(JSON.stringify(tx.payload, null, 2))}</div>
      </details>
      <div id="merkle-${esc(tx.txId)}" class="mt8"></div>
    </div>`;
}

async function verifyTx(txId, blockNumber) {
  const box = $(`#merkle-${CSS.escape(txId)}`);
  if (!box) return;
  box.innerHTML = `<span class="small muted">计算中…</span>`;
  try {
    const p = await api(`/api/merkle/${blockNumber}/${encodeURIComponent(txId)}`);
    box.innerHTML = `
      <div class="result-box ok">
        <div class="result-title">${UI.icon('check-circle', 16)}<span>Merkle 证明验证通过</span></div>
        <div class="result-desc">叶子 ${esc(short(p.leaf, 14))} → ${p.path.length} 层兄弟节点 → 根 ${esc(short(p.root, 14))}，与区块头 txRoot 一致。</div>
        <div class="hit-list">${p.path.map((s, i) => `<div class="hit">第 ${i + 1} 层 <span class="mono">${s.position === 'left' ? '← ' : ''}${esc(s.hash.slice(0, 16))}…${s.position === 'right' ? ' →' : ''}</span></div>`).join('')}</div>
      </div>`;
  } catch (e) {
    box.innerHTML = `<div class="result-box err"><div class="result-title">${UI.icon('x-circle', 16)}<span>验证失败</span></div><div class="result-desc">${esc(e.message)}</div></div>`;
  }
}

/* 同步的 SHA-256（仅用于前端展示 Merkle 层） */
function hexHash(str) {
  const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  const H0 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const utf8 = new TextEncoder().encode(str);
  const l = utf8.length;
  const withPad = new Uint8Array(((l + 9 + 63) >> 6) << 6);
  withPad.set(utf8);
  withPad[l] = 0x80;
  const dv = new DataView(withPad.buffer);
  dv.setUint32(withPad.length - 8, Math.floor(l * 8 / 0x100000000));
  dv.setUint32(withPad.length - 4, (l * 8) >>> 0);
  const h = H0.slice();
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < withPad.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return h.map((x) => x.toString(16).padStart(8, '0')).join('');
}

/* ================================================================ 交易台账 */
async function viewLedger(c, token = renderToken) {
  const [led, blocks] = await Promise.all([api('/api/ledger?limit=100'), api('/api/blocks?limit=40')]);
  if (stale(token)) return;

  const txs = [];
  for (const b of blocks.blocks) {
    try {
      const d = await api(`/api/block/${b.number}`);
      d.block.transactions.forEach((t) => txs.push({ ...t, blockNumber: b.number }));
    } catch { /* 单块读取失败不影响整体 */ }
  }
  txs.sort((a, b) => b.createdAt - a.createdAt);
  if (stale(token)) return;

  c.innerHTML = `
    ${UI.pageHead({
      title: '交易与拒绝台账',
      desc: '所有上链交易与被拒绝的请求。拒绝记录同样留痕，可追溯「谁试图做什么」。',
    })}

    <div class="grid g3">
      ${UI.stat({ icon: 'check-circle', label: '已上链交易', value: num(S.status.chain.txCount), hint: '包含创世交易', tone: 'green' })}
      ${UI.stat({ icon: 'clock', label: '交易池', value: num(S.status.mempool), hint: '等待 PoA 打包', tone: 'amber' })}
      ${UI.stat({ icon: 'x-circle', label: '被拒绝', value: num(led.items.length), hint: 'RBAC / 验签 / 链码拒绝', tone: led.items.length ? 'red' : 'neutral' })}
    </div>

    ${UI.card({
      title: '最近链上交易',
      desc: `${txs.length} 条记录`,
      body: UI.table({
        head: ['时间', '类型', '组织', '通道', '交易哈希', '区块'],
        rows: txs.map((t) => [
          `<span class="small muted">${fmtTime(t.createdAt)}</span>`,
          UI.badge(txTypeName(t.type), 'blue'),
          esc(orgName(t.orgId)),
          UI.badge(t.channel, t.channel === 'audit-channel' ? 'purple' : 'neutral'),
          `<span class="hash-sm" title="${esc(t.txId)}">${short(t.txId, 14)}</span>`,
          `<a ${go('explorer', t.blockNumber)}>#${t.blockNumber}</a>`,
        ]),
        empty: '暂无交易',
      }),
    })}

    ${UI.card({
      title: '拒绝台账（区块链的「留痕」能力）',
      desc: '被链码或背书策略拒绝的请求',
      body: UI.table({
        head: ['时间', '阶段', '拒绝码', '组织', '通道', '原因', '来源'],
        rows: led.items.map((r) => [
          `<span class="small muted">${fmtTime(r.at)}</span>`,
          r.stage === 'endorse' ? UI.badge('背书', 'amber') : UI.badge('链码', 'purple'),
          UI.badge(r.code, 'red'),
          esc(orgName(r.orgId)),
          `<span class="mono small">${esc(r.channel)}</span>`,
          `<span class="small">${esc(r.message)}</span>`,
          `<span class="small muted">${esc(r.source)}</span>`,
        ]),
        empty: '暂无被拒绝的交易（运行 npm run demo 可看到越权 / 伪造签名被拒绝的过程）',
      }),
    })}
  `;
}
