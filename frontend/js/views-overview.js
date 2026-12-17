/* ==========================================================================
 * 视图 · 总览 / 网络拓扑
 * ========================================================================== */

function viewDashboard(c, token = renderToken) {
  const st = S.status;
  const net = S.network;
  const meta = S.meta;
  const blocks = [...(net.blocks || [])].reverse();
  const stripSep = `<span class="strip-arrow">${UI.icon('chevron-right', 12)}</span>`;

  c.innerHTML = `
    ${UI.pageHead({
      title: '联盟链总览',
      desc: `跨境商品全链路存证 · ${esc(meta.consensus.name)}（${esc(meta.consensus.nameCn)}）· 出块间隔 ${meta.consensus.intervalMs} ms`,
      actions: `
        ${UI.badge(net.consistent ? '多副本一致' : '同步中', net.consistent ? 'green' : 'amber', true)}
        ${UI.badgeHtml(`高度 <b id="liveHeight">${st.chain.height}</b>`, 'blue')}
      `,
    })}

    ${net.online === net.total && net.consistent
      ? `<div class="notice ok" style="margin-bottom:16px">${UI.icon('check-circle', 15)}<div>当前 ${net.online} 个节点在线，最新区块哈希一致，整条链校验通过。</div></div>`
      : `<div class="notice" style="margin-bottom:16px">${UI.icon('alert', 15)}<div>当前 ${net.online}/${net.total} 个节点在线${net.consistent ? '' : '，各节点账本正在同步'}，页面数据会在新区块产生后自动刷新。</div></div>`}

    <div class="grid g5">
      ${UI.stat({ icon: 'boxes', label: '链上区块', value: num(st.chain.blockCount), hint: `最新区块 #${st.chain.height}`, tone: 'blue' })}
      ${UI.stat({ icon: 'tx', label: '链上交易', value: num(st.chain.txCount), hint: `交易池待打包 ${st.mempool} 笔`, tone: 'cyan' })}
      ${UI.stat({ icon: 'server', label: '在线节点', value: `${net.online}/${net.total}`, hint: `轮值成员 ${(st.rotation || []).length} 个`, tone: 'green' })}
      ${UI.stat({ icon: 'database', label: '世界状态键', value: num(st.stateKeys), hint: '链码读写集已落地', tone: 'purple' })}
      ${UI.stat({ icon: 'alert', label: '被拒绝交易', value: num(st.metrics.rejectedTx), hint: '越权 / 伪造 / 通道隔离', tone: st.metrics.rejectedTx > 0 ? 'red' : 'neutral' })}
    </div>

    ${UI.card({
      title: '节点监控',
      desc: '每个联盟成员运行一个节点，独立账本与私钥；支持单节点手动同步与完整性校验',
      body: `<div class="peer-grid">
        ${net.nodes.map((n) => {
          const maxH = Math.max(st.chain.height, ...net.nodes.filter((x) => x.online).map((x) => Number(x.height) || 0));
          const online = !!n.online;
          const h = Number(n.height);
          let statusText = '账本完整性已校验';
          let statusTone = 'ok';
          if (!online) { statusText = '节点离线，无法同步'; statusTone = 'off'; }
          else if (h < maxH) { statusText = `落后 ${maxH - h} 块，待同步`; statusTone = 'warn'; }
          return UI.nodeCard({
            name: n.orgShortName,
            sub: `API ${n.port} · P2P ${n.p2pPort}`,
            online, height: n.height, neighbors: n.neighbors, hash: n.hash,
            statusText, statusTone, syncId: n.id, self: n.self,
          });
        }).join('')}
      </div>`,
    })}

    <div class="grid g2" style="margin-top:16px">
      ${UI.card({
        title: '最新区块',
        desc: net.blocks.length ? '按高度倒序，点击查看区块详情' : '',
        body: UI.table({
          head: ['高度', '区块哈希', '交易', '出块节点', '时间'],
          rows: blocks.slice(0, 10).map((b) => ({
            attrs: ` class="row-link" ${go('explorer', b.number)}`,
            cells: [
              `<span class="cell-strong mono">#${b.number}</span>`,
              `<span class="hash-sm" title="${esc(b.hash)}">${short(b.hash, 12)}</span>`,
              `${b.txCount}`,
              `<span class="mono">${esc(b.miner)}</span>`,
              `<span class="small muted">${fmtTimeShort(b.timestamp)}</span>`,
            ],
          })),
          empty: '暂无区块',
        }),
      })}

      ${UI.card({
        title: '通道',
        desc: '业务数据按通道隔离，成员资格由创世配置决定',
        body: `<div class="channel-grid">
          ${meta.channels.map((ch) => `
            <div class="channel-card">
              <div class="channel-hd">${UI.badge(ch.name, 'blue')}<b>${esc(ch.title)}</b></div>
              <p class="channel-desc">${esc(ch.desc)}</p>
              <div class="channel-members">
                ${ch.members.map((m) => {
                  const o = orgOf(m);
                  return `<span class="org-tag"><i class="org-dot" style="background:${o.color}"></i>${esc(o.shortName)}</span>`;
                }).join('')}
              </div>
            </div>`).join('')}
        </div>`,
      })}
    </div>

    ${UI.card({
      title: '实时出块',
      desc: 'WebSocket 推送与轮询双通道，页面无需手动刷新',
      extra: UI.badge(S.wsOnline ? '实时连接' : '轮询中', S.wsOnline ? 'green' : 'neutral', true),
      body: `<div class="block-strip">
        ${(net.blocks || []).map((b) => `<span class="block-chip">#${b.number}<em>${b.txCount} tx</em></span>`).join(stripSep)}
        ${net.blocks && net.blocks.length ? `<span class="strip-arrow">${UI.icon('chevron-right', 12)}</span>` : ''}
        <span class="block-chip next">下一块 · ${esc(net.nextLeader)}</span>
      </div>`,
    })}
  `;
}

/* ================================================================ 网络拓扑 */
function viewNetwork(c, token = renderToken) {
  const net = S.network;
  const rot = S.status.rotation || [];
  const next = net.nextLeader;
  const cx = 50;
  const cy = 50;
  const R = 34;
  const nodes = net.nodes.filter((n) => n.online || n.self);
  const count = Math.max(1, nodes.length);
  const boxes = nodes.map((n, i) => {
    const ang = (-90 + (360 / count) * i) * Math.PI / 180;
    return { ...n, x: cx + R * Math.cos(ang), y: cy + R * Math.sin(ang) };
  });

  c.innerHTML = `
    ${UI.pageHead({
      title: '网络拓扑与 PoA 共识',
      desc: '联盟成员两两 P2P 互联；只有联盟成员可出块，按固定顺序轮值。无需算力，出块确定，适合政务监管场景。',
      actions: UI.badge(net.consistent ? '全网账本一致' : '同步中', net.consistent ? 'green' : 'amber', true),
    })}

    ${UI.card({
      title: '联盟链拓扑',
      desc: `共 ${nodes.length} 个在线节点 · 法定多数 ${Math.floor(nodes.length / 2) + 1}`,
      body: `
        <div class="topo" id="topo">
          <svg class="topo-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
            ${boxes.map((a, i) => boxes.slice(i + 1).map((b) =>
              `<line class="topo-line" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" />`).join('')).join('')}
            ${boxes.map((a, i) => {
              const b = boxes[(i + 1) % boxes.length];
              return `<line class="topo-ring" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" />`;
            }).join('')}
          </svg>
          ${boxes.map((n) => `
            <div class="node-card ${n.self ? 'self' : ''} ${n.online ? '' : 'offline'}" style="left:${n.x}%;top:${n.y}%">
              ${n.id === next ? '<span class="leader-tag">下一轮出块</span>' : ''}
              <div class="node-head">
                <span class="node-avatar">${UI.icon(ORG_ICON[n.orgId] || 'server', 15)}</span>
                <div style="min-width:0">
                  <div class="node-name">${esc(n.orgShortName)}</div>
                  <div class="node-meta mono">${esc(n.id)} · :${n.port}</div>
                </div>
              </div>
              <div class="node-foot">
                <span>高度 <b class="mono">${n.height ?? '-'}</b></span>
                <span class="${n.online ? 'text-green' : 'muted'}">${n.online ? '在线' : '离线'}</span>
              </div>
              <div class="node-hash mono" title="${esc(n.hash || '')}">${esc(short(n.hash, 10))}</div>
            </div>`).join('')}
        </div>
        <div class="legend">
          <span class="legend-item"><span class="legend-line"></span>轮值出块顺序</span>
          <span class="legend-item"><span class="legend-line dashed"></span>P2P 握手与心跳</span>
        </div>`,
    })}

    <div class="grid g2">
      ${UI.card({
        title: 'PoA 轮值出块表',
        desc: '按创世配置固定顺序循环',
        body: `
          <div class="flow">
            ${rot.map((id, i) => `${i ? `<span class="flow-arrow">${UI.icon('chevron-right', 12)}</span>` : ''}<span class="flow-step ${id === next ? 'current' : ''}">${id === next ? UI.icon('zap', 12) : ''}${esc(id)}</span>`).join('')}
            ${rot.length ? `<span class="flow-arrow">${UI.icon('chevron-right', 12)}</span><span class="flow-step">循环</span>` : ''}
          </div>
          <div class="notice mt16">
            ${UI.icon('info', 15)}
            <div>
              <b>出块规则</b>：第 h 个区块由轮值表第 (h − 1) mod N 个节点出块，其余节点校验并同步。<br>
              <b>安全边界</b>：N 个节点中只要 ≥ N/2 + 1 诚实，账本不会分叉；单个节点篡改自己的副本，会被多数副本纠正。
            </div>
          </div>`,
      })}

      ${UI.card({
        title: '节点明细',
        desc: '多副本一致性与网络延迟',
        body: UI.table({
          head: ['节点', '高度', '最新区块哈希', '延迟'],
          rows: net.nodes.map((n) => [
            `<div class="cell-main">${n.online ? UI.badge('在线', 'green', true) : UI.badge('离线', 'red', true)}<b class="cell-strong">${esc(n.id)}</b></div>`,
            `<span class="mono">${n.height ?? '-'}</span>`,
            `<span class="hash-sm" title="${esc(n.hash || '')}">${short(n.hash, 14)}</span>`,
            `<span class="small muted">${n.self ? '本机' : (n.latency ? n.latency + ' ms' : '-')}</span>`,
          ]),
        }),
      })}
    </div>

    ${UI.card({
      title: '通道成员隔离',
      desc: '组织只能在自己的通道内读写数据',
      body: UI.table({
        head: ['通道', '类型', '成员组织', '说明'],
        rows: S.meta.channels.map((ch) => [
          UI.badge(ch.name, 'blue'),
          ch.type === 'trace' ? '溯源业务' : '监管审计',
          `<div class="cell-inline">${ch.members.map((m) => {
            const o = orgOf(m);
            return `<span class="org-tag"><i class="org-dot" style="background:${o.color}"></i>${esc(o.shortName)}</span>`;
          }).join('')}</div>`,
          `<span class="small muted">${esc(ch.desc)}</span>`,
        ]),
      }),
    })}
  `;
}
