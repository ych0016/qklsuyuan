/* ==========================================================================
 * 视图 · 商品溯源 / 证书存证 / 文件验真
 * ========================================================================== */

async function viewTrace(c, token = renderToken) {
  const products = await api('/api/products?limit=200');
  if (stale(token)) return;
  const cur = S.param || (products.items[0] && products.items[0].productId);
  let trace = null;
  if (cur) {
    try { trace = await api(`/api/trace/${encodeURIComponent(cur)}`); } catch { trace = null; }
  }
  if (stale(token)) return;

  c.innerHTML = `
    ${UI.pageHead({
      title: '跨境商品溯源',
      desc: '每个环节由对应业务方签名上链，链码强制校验「上一步未完成，下一步不能上链」。',
      actions: UI.badge(`链上商品 ${num(products.total)} 件`, 'blue'),
    })}

    ${UI.card({
      title: '溯源码查询',
      body: `
        <div class="search-row">
          <div class="input-affix">
            ${UI.icon('search', 15)}
            <input class="input" type="text" id="pidInput" placeholder="输入溯源码，如 FTZ-HAINAN-…" value="${esc(cur || '')}" />
          </div>
          <button class="btn btn-primary" id="pidGo">${UI.icon('search', 14)}查询</button>
        </div>
        <div class="chip-row">
          ${products.items.slice(0, 12).map((p) => `<button class="chip ${p.productId === cur ? 'active' : ''}" ${go('trace', p.productId)}>${esc(p.productId)}</button>`).join('') || `<span class="small muted">暂无商品，请先运行 npm run demo，或到「业务方提交入链」登记</span>`}
        </div>`,
    })}

    ${trace ? renderTrace(trace) : UI.card({ body: UI.empty('未找到溯源码', 'search') })}
  `;

  $('#pidGo').onclick = () => {
    const v = $('#pidInput').value.trim();
    if (v) navigate('trace', v);
  };
  $('#pidInput').onkeydown = (e) => { if (e.key === 'Enter') $('#pidGo').click(); };
}

function renderTrace(t) {
  const p = t.product;
  const curIdx = STAGE_ORDER.indexOf(p.currentStage);
  const statusBadge = p.status === 'alarm'
    ? UI.badge('冷链异常', 'red', true)
    : p.status === 'flagged'
      ? UI.badge('已标记稽查问题', 'red', true)
      : UI.badge('正常', 'green', true);

  const details = [
    UI.kv('溯源码', `<span class="hash">${esc(p.productId)}</span>`),
    UI.kv('批次号', esc(p.batchNo)),
    UI.kv('产地', esc(p.origin)),
    UI.kv('规格 / 数量', `${esc(p.spec || '-')} · ${num(p.quantity)} ${esc(p.unit || '')}`),
    UI.kv('出口商 → 进口商', `${esc(p.exporter || '-')} → ${esc(p.importer || '-')}`),
    UI.kv('目的国', esc(p.destination || '-')),
    UI.kv('提单号', `<span class="mono">${esc(p.blNo || '-')}</span>`),
    UI.kv('当前环节', UI.badge(p.currentStageName, 'blue')),
    UI.kv('登记组织', esc(orgName(p.createdBy))),
    UI.kv('登记时间', `<span class="muted">${fmtTime(p.createdAt)}</span>`),
  ];

  const stages = STAGE_ORDER.map((s, i) => ({
    label: STAGE_CN[s],
    state: i < curIdx ? 'done' : i === curIdx ? 'current' : '',
    num: String(i + 1).padStart(2, '0'),
  }));

  const eventRows = t.events.map((e) => {
    const loc = t.txLocations[e.txId] || {};
    const fields = Object.entries(e.data || {})
      .filter(([k]) => !TRACE_HIDDEN_FIELDS.includes(k))
      .map(([k, v]) => `<div><span class="k">${esc(fieldCn(k))}</span><span class="v">${esc(formatVal(v))}</span></div>`)
      .join('');
    return `
      <div class="tl-item">
        <div class="tl-head">
          <span class="tl-step">STEP ${String(e.seq + 1).padStart(2, '0')}</span>
          <span class="tl-title">${esc(e.stage)}</span>
          ${UI.badge(e.orgName, 'blue')}
          ${e.location ? `<span class="tl-loc">${UI.icon('map-pin', 13)}${esc(e.location)}</span>` : ''}
        </div>
        ${fields ? `<div class="tl-body"><div class="tl-fields">${fields}</div></div>` : ''}
        <div class="tl-meta">
          <span>${UI.icon('user', 13)}${esc(e.operator || '-')}</span>
          <span>${UI.icon('clock', 13)}${fmtTime(e.timestamp)}</span>
          <a ${go('explorer', loc.blockNumber)}>${UI.icon('boxes', 13)}区块 #${loc.blockNumber ?? '-'}</a>
          <span class="hash" title="${esc(e.txId)}">tx ${esc(short(e.txId, 12))}</span>
          <span class="hash" title="${esc(loc.txRoot || '')}">Merkle ${esc(short(loc.txRoot || '', 8))}</span>
        </div>
      </div>`;
  }).join('');

  return `
    <div class="grid g2">
      ${UI.card({
        title: esc(p.name),
        desc: '商品主档与本次跨境流转信息',
        extra: statusBadge,
        body: UI.kvList(details, 2),
      })}

      ${UI.card({
        title: '业务链路进度',
        desc: `${t.events.length} 个已上链的溯源事件`,
        body: `
          ${UI.flow(stages)}
          <div class="mini-grid">
            <div class="mini-stat"><span class="ms-label">${UI.icon('certificate', 13)}证书</span><b class="ms-value">${t.certificates.length}</b></div>
            <div class="mini-stat"><span class="ms-label">${UI.icon('file-check', 13)}报关单</span><b class="ms-value">${t.customs.length}</b></div>
            <div class="mini-stat"><span class="ms-label">${UI.icon('activity', 13)}冷链数据</span><b class="ms-value">${t.iot.length}</b></div>
          </div>
          ${t.iot.length ? `<div class="card-subhead">${UI.icon('activity', 14)}冷链温度序列</div><div class="cell-inline">${t.iot.map((x) => UI.badge(`${x.temperature}℃`, x.alarm ? 'red' : 'green', true)).join('')}</div>` : ''}
          ${t.audits.length ? `<div class="card-subhead">${UI.icon('shield-check', 14)}监管稽查</div><div class="cell-inline">${t.audits.map((a) => UI.badge(`${a.result === 'pass' ? '通过' : '异常'} · ${a.findings}`, a.result === 'pass' ? 'green' : 'red', true)).join('')}</div>` : ''}
        `,
      })}
    </div>

    ${UI.card({
      title: '全链路存证时间线',
      desc: '每个事件对应一笔已上链、可验证的交易',
      body: `<div class="timeline">${eventRows || UI.empty('暂无溯源事件', 'clock')}</div>`,
    })}

    ${t.certificates.length ? UI.card({
      title: '关联证书（存证摘要）',
      desc: '链上仅保存证书摘要，原文由签发机构留存',
      body: UI.table({
        head: ['证书编号', '类型', '签发机构', 'SHA-256 摘要', 'SM3 摘要', '区块'],
        rows: t.certificates.map((x) => [
          `<span class="mono">${esc(x.certNo)}</span>`,
          esc(x.type),
          esc(x.issuer),
          `<span class="hash-sm" title="${esc(x.digest.sha256)}">${short(x.digest.sha256, 12)}</span>`,
          `<span class="hash-sm" title="${esc(x.digest.sm3 || '')}">${short(x.digest.sm3 || '-', 12)}</span>`,
          x.version ? `<a ${go('explorer', x.version)}>#${x.version}</a>` : '-',
        ]),
      }),
    }) : ''}
  `;
}

/* ================================================================ 证书与证据 */
async function viewEvidence(c, token = renderToken) {
  const d = await api('/api/evidences');
  if (stale(token)) return;

  c.innerHTML = `
    ${UI.pageHead({
      title: '证书与电子证据存证',
      desc: '链上只存文件的哈希摘要（SHA-256 + 国密 SM3），原文留在业务方本地，兼顾可验证性与隐私。',
      actions: UI.badge(`共 ${num(d.total)} 条存证`, 'blue'),
    })}

    <div class="grid g4">
      ${UI.stat({ icon: 'certificate', label: '证书存证', value: d.evidences.filter((x) => x.type !== 'contract').length + d.customs.length, hint: '检疫 / 质量 / 原产地证', tone: 'blue' })}
      ${UI.stat({ icon: 'file', label: '电子证据', value: d.evidences.length, hint: '合同、发票、单证', tone: 'purple' })}
      ${UI.stat({ icon: 'link', label: '批量锚定', value: d.anchors.length, hint: '一笔交易锚定多份文件', tone: 'cyan' })}
      ${UI.stat({ icon: 'shield-check', label: '稽查记录', value: d.audits.length, hint: '监管抽样与结论', tone: 'green' })}
    </div>

    ${UI.card({
      title: '电子证据（EvidenceTx）',
      desc: '文件原文不上链，仅登记摘要与元数据',
      body: UI.table({
        head: ['存证编号', '标题', '类型', '文件', 'SHA-256', 'SM3', '提交组织', '时间'],
        rows: d.evidences.map((e) => [
          `<span class="mono small">${esc(e.evidenceId)}</span>`,
          `<b class="cell-strong">${esc(e.title)}</b>`,
          UI.badge(EVIDENCE_TYPE_CN[e.type] || e.type, 'blue'),
          `<div>${esc(e.fileName || '-')}</div><div class="cell-sub">${bytes(e.digest.size || 0)}</div>`,
          `<span class="hash-sm" title="${esc(e.digest.sha256)}">${short(e.digest.sha256, 12)}</span>`,
          `<span class="hash-sm" title="${esc(e.digest.sm3 || '')}">${short(e.digest.sm3 || '-', 12)}</span>`,
          esc(orgName(e.orgId)),
          `<span class="small muted">${fmtTime(e.createdAt)}</span>`,
        ]),
        empty: '暂无电子证据存证',
      }),
    })}

    ${UI.card({
      title: '批量锚定（AnchorTx）',
      desc: '一次交易批量锚定多份随附单证，节省链上空间',
      body: UI.table({
        head: ['锚定批次', '文件名', 'SHA-256 摘要', 'SM3 摘要', '关联商品', '时间'],
        rows: d.anchors.map((a) => [
          `<span class="mono small">${esc(a.batchId || '-')}</span>`,
          esc(a.fileName),
          `<span class="hash-sm" title="${esc(a.sha256)}">${short(a.sha256, 16)}</span>`,
          `<span class="hash-sm" title="${esc(a.sm3 || '')}">${short(a.sm3 || '-', 12)}</span>`,
          `<span class="mono small">${esc(a.productId || '-')}</span>`,
          `<span class="small muted">${fmtTime(a.createdAt)}</span>`,
        ]),
        empty: '暂无批量锚定',
      }),
    })}

    ${UI.card({
      title: '海关报关单与稽查（CustomsTx / AuditTx）',
      desc: '贸易单证与监管结论同步存证',
      body: UI.table({
        head: ['类型', '单号', '关联商品', '明细', '摘要', '时间'],
        rows: [
          ...d.customs.map((x) => [
            UI.badge('报关单', 'purple'),
            `<span class="mono">${esc(x.declarationNo)}</span>`,
            `<span class="mono small">${esc(x.productId)}</span>`,
            `<span class="small">HS ${esc(x.hsCode)} · 口岸 ${esc(x.declarePort)} · 关税 ${x.duty ?? '-'}</span>`,
            `<span class="hash-sm" title="${esc(x.digest && x.digest.sha256 || '')}">${short(x.digest && x.digest.sha256 || '-', 12)}</span>`,
            `<span class="small muted">${fmtTime(x.createdAt)}</span>`,
          ]),
          ...d.audits.map((x) => [
            UI.badge('稽查', 'amber'),
            `<span class="mono small">${esc(x.auditId)}</span>`,
            `<span class="mono small">${esc(x.productId)}</span>`,
            `<span class="small">${x.result === 'pass' ? '未发现异常' : '发现异常'} · ${esc(x.findings)}</span>`,
            '-',
            `<span class="small muted">${fmtTime(x.createdAt)}</span>`,
          ]),
        ],
        empty: '暂无报关单 / 稽查记录',
      }),
    })}
  `;
}

/* ================================================================ 文件验真 */
function viewVerify(c, token = renderToken) {
  c.innerHTML = `
    ${UI.pageHead({
      title: '文件验真',
      desc: '在浏览器本地计算 SHA-256 / SM3 摘要，再与链上存证记录比对。文件改动一个字节，摘要就完全不同。',
    })}

    <div class="grid g2" style="align-items:start">
      ${UI.card({
        title: '① 计算文件摘要并比对链上记录',
        desc: '文件不会上传，哈希计算全部在本地完成',
        body: `
          <div class="dropzone" id="drop">
            <div class="dz-icon">${UI.icon('upload', 22)}</div>
            <div class="dz-title">点击选择文件，或拖拽到此处</div>
            <div class="dz-sub">支持任意文件；大文件仅影响本地计算耗时</div>
          </div>
          <input type="file" id="fileInput" hidden />
          <div id="verifyResult" class="mt16"></div>

          <div class="card-subhead">② 或直接粘贴摘要</div>
          ${UI.field('SHA-256（64 位十六进制）', '<input class="input" type="text" id="shaInput" placeholder="例如 9f86d081884c7d65…" autocomplete="off" />')}
          ${UI.field('SM3（64 位十六进制，可选）', '<input class="input" type="text" id="sm3Input" placeholder="国密 SM3 摘要" autocomplete="off" />')}
          <button class="btn btn-primary" id="pasteVerify">${UI.icon('scan', 14)}比对链上存证</button>
        `,
      })}

      ${UI.card({
        title: '链上可验真的记录',
        desc: '复制任意摘要填入左侧，可直接比对',
        body: `<div id="digestList">${UI.empty('加载中…', 'clock')}</div>`,
      })}
    </div>
  `;

  const input = $('#fileInput');
  $('#drop').onclick = () => input.click();
  $('#drop').ondragover = (e) => { e.preventDefault(); $('#drop').classList.add('dragover'); };
  $('#drop').ondragleave = () => $('#drop').classList.remove('dragover');
  $('#drop').ondrop = (e) => {
    e.preventDefault();
    $('#drop').classList.remove('dragover');
    if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  };
  input.onchange = () => input.files[0] && handleFile(input.files[0]);
  $('#pasteVerify').onclick = async () => {
    const sha = $('#shaInput').value.trim();
    const s = $('#sm3Input').value.trim();
    if (!sha && !s) return toast('请输入摘要', '至少提供一个摘要', 'err');
    await doVerify({ sha256: sha || undefined, sm3: s || undefined }, '粘贴的摘要');
  };

  loadDigestList();
}

async function loadDigestList() {
  const [certs, evid, ev] = await Promise.all([api('/api/certificates'), api('/api/evidences'), api('/api/evidences')]);
  const rows = [];
  (certs.items || []).slice(0, 6).forEach((x) => rows.push({ label: `证书 ${x.certNo}`, sha: x.digest.sha256, sm3: x.digest.sm3 }));
  (evid.evidences || []).slice(0, 6).forEach((x) => rows.push({ label: `证据 ${x.title}`, sha: x.digest.sha256, sm3: x.digest.sm3 }));
  (ev.anchors || []).slice(0, 6).forEach((x) => rows.push({ label: `锚定 ${x.fileName}`, sha: x.sha256, sm3: x.sm3 }));
  (ev.customs || []).slice(0, 4).forEach((x) => rows.push({ label: `报关单 ${x.declarationNo}`, sha: x.digest && x.digest.sha256, sm3: x.digest && x.digest.sm3 }));

  const list = $('#digestList');
  if (!list) return;
  const usable = rows.filter((r) => r.sha);
  list.innerHTML = usable.length ? UI.table({
    head: ['记录', 'SHA-256', ''],
    rows: usable.map((r) => [
      esc(r.label),
      `<span class="hash-sm" title="${esc(r.sha)}">${short(r.sha, 14)}</span>`,
      `<button class="btn btn-sm" data-copy="${esc(r.sha)}">${UI.icon('copy', 12)}复制</button>`,
    ]),
  }) : UI.empty('暂无存证记录', 'file');

  $$('#digestList [data-copy]').forEach((b) => {
    b.onclick = () => {
      if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.copy);
      const shaInput = $('#shaInput');
      if (shaInput) shaInput.value = b.dataset.copy;
      toast('已复制', '摘要已填入左侧输入框，可直接比对', 'ok');
    };
  });
}

async function handleFile(file) {
  const buf = await file.arrayBuffer();
  const shaBuf = await crypto.subtle.digest('SHA-256', buf);
  const sha = [...new Uint8Array(shaBuf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const sm3 = window.sm3 ? window.sm3(new Uint8Array(buf)) : null;
  $('#shaInput').value = sha;
  if (sm3) $('#sm3Input').value = sm3;
  await doVerify({ sha256: sha, sm3: sm3 || undefined }, `${file.name}（${bytes(file.size)}）`);
}

async function doVerify(body, label) {
  const box = $('#verifyResult');
  box.innerHTML = `<div class="small muted">比对中…</div>`;
  try {
    const r = await api('/api/verify/hash', { method: 'POST', body });
    const ok = r.verified;
    box.innerHTML = `
      <div class="result-box ${ok ? 'ok' : 'err'}">
        <div class="result-title">${UI.icon(ok ? 'check-circle' : 'x-circle', 18)}<span>${ok ? '验真通过' : '验真失败'}</span></div>
        <div class="result-desc">${esc(label)}</div>
        <div class="result-desc muted">${esc(r.message)}</div>
        ${ok ? `<div class="hit-list">${(r.hits || []).map((h) => `
          <div class="hit">
            <span>命中 <b>${esc(h.kind)}</b>，由 ${esc(h.matchedBy)} 匹配</span>
            <span class="muted">存证区块 <a ${go('explorer', h.blockNumber)}>#${h.blockNumber}</a> · 组织 ${esc(orgName(h.record.orgId || ''))} · ${fmtTime(h.record.createdAt)}</span>
          </div>`).join('')}</div>` : ''}
      </div>`;
  } catch (e) {
    box.innerHTML = `<div class="result-box err"><div class="result-title">${UI.icon('alert', 18)}<span>比对失败</span></div><div class="result-desc">${esc(e.message)}</div></div>`;
  }
}
