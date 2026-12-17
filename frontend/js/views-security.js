/* ==========================================================================
 * 视图 · 篡改检测 / 原理与设计
 * ========================================================================== */

async function viewAudit(c, token = renderToken) {
  const [audit, cons] = await Promise.all([api('/api/audit/chain'), api('/api/audit/consistency')]);
  if (stale(token)) return;

  const heights = Array.from({ length: Math.max(1, S.status.chain.height) }, (_, i) => i + 1);

  c.innerHTML = `
    ${UI.pageHead({
      title: '篡改检测与恢复',
      desc: '区块链的安全性来自「哈希链 + 多副本」：改动一个字节，后续区块全部失效；只有一份副本被改，多数副本会把它纠正。',
      actions: audit.valid
        ? UI.badge('账本完整', 'green', true)
        : UI.badge(`发现 ${audit.brokenCount} 个异常区块`, 'red', true),
    })}

    <div class="grid g2" style="align-items:start">
      ${UI.card({
        title: '① 篡改演练',
        desc: '直接修改本节点账本文件，观察检测结果',
        body: `
          <div class="grid g2">
            ${UI.field('目标区块高度', `<select class="input" id="tamperBlock">${heights.map((n) => `<option value="${n}">#${n}</option>`).join('')}</select>`)}
            ${UI.field('篡改方式', `<select class="input" id="tamperMode">
              <option value="tx">修改交易业务数据（区块头不变）</option>
              <option value="txRootOnly">只改 Merkle 根</option>
            </select>`)}
          </div>
          <div class="row">
            <button class="btn btn-danger" id="tamperBtn">${UI.icon('zap', 14)}执行篡改</button>
            <button class="btn" id="repairBtn">${UI.icon('refresh', 14)}从对等节点恢复</button>
          </div>
          <div id="tamperMsg" class="mt16">${UI.empty('尚未执行演练', 'shield')}</div>`,
      })}

      ${UI.card({
        title: '② 多副本一致性',
        desc: cons.consistent ? cons.conclusion : `注意：${cons.conclusion}`,
        body: `
          ${UI.table({
            head: ['节点', '高度', '最新区块哈希'],
            rows: cons.nodes.map((n) => [
              `<div class="cell-main">${n.self ? UI.badge('本机', 'blue') : ''}<b class="cell-strong">${esc(n.id)}</b></div>`,
              `<span class="mono">${n.height}</span>`,
              `<span class="hash-sm" title="${esc(n.hash)}">${short(n.hash, 16)}</span>`,
            ]),
          })}
          <div class="small muted mt8">法定多数 ${cons.quorum}；当前 ${cons.nodes.length} 个副本，${Math.max(0, cons.nodes.length - 1)} 个诚实副本即可纠正 1 个被篡改副本。</div>

          <div class="card-subhead">③ 链完整性审计</div>
          <div class="small muted">${esc(audit.method)}</div>
          <div class="cell-inline mt8">
            ${UI.badge(`校验 ${audit.blocks.length} 个区块`, audit.valid ? 'green' : 'red', true)}
            ${UI.badge(`异常 ${audit.brokenCount}`, audit.brokenCount ? 'red' : 'green', true)}
          </div>`,
      })}
    </div>

    ${UI.card({
      title: '逐块校验结果',
      desc: `最近 ${audit.blocks.length} 个区块`,
      body: UI.table({
        head: ['高度', '区块头哈希', 'Merkle 根', '重算 Merkle 根', '结果', '问题'],
        rows: [...audit.blocks].reverse().map((b) => [
          `<b class="cell-strong mono">#${b.number}</b>`,
          `<span class="hash-sm" title="${esc(b.hash)}">${short(b.hash, 14)}</span>`,
          `<span class="hash-sm" title="${esc(b.txRoot)}">${short(b.txRoot, 12)}</span>`,
          `<span class="hash-sm" title="${esc(b.calculatedTxRoot)}">${short(b.calculatedTxRoot, 12)}</span>`,
          b.valid ? UI.badge('完整', 'green', true) : UI.badge('异常', 'red', true),
          b.issues.length ? `<div class="cell-inline">${b.issues.map((i) => `${UI.badge(i.field, 'red')}<span class="small">${esc(i.message)}</span>`).join('')}</div>` : '-',
        ]),
      }),
    })}
  `;

  $('#tamperBtn').onclick = async () => {
    const blockNumber = Number($('#tamperBlock').value);
    const field = $('#tamperMode').value;
    try {
      const r = await api('/api/demo/tamper', { method: 'POST', body: { blockNumber, field } });
      $('#tamperMsg').innerHTML = `
        <div class="result-box err">
          <div class="result-title">${UI.icon('alert', 18)}<span>篡改完成</span></div>
          <div class="result-desc">${esc(r.message)}</div>
          <div class="result-desc muted">篡改前区块头哈希 ${esc(short(r.originalHash, 20))}；篡改后区块头哈希未变化（攻击者未重算哈希，正是这种手法被 Merkle 根检测出来）。</div>
        </div>`;
      setTimeout(render, 800);
    } catch (e) {
      toast('篡改失败', e.message, 'err');
    }
  };

  $('#repairBtn').onclick = async () => {
    try {
      const r = await api('/api/demo/repair', { method: 'POST' });
      $('#tamperMsg').innerHTML = `
        <div class="result-box ok">
          <div class="result-title">${UI.icon('check-circle', 18)}<span>恢复完成</span></div>
          <div class="result-desc">${esc(r.message)}</div>
        </div>`;
      setTimeout(render, 800);
    } catch (e) {
      toast('恢复失败', e.message, 'err');
    }
  };
}

/* ================================================================ 原理与设计 */
function viewAbout(c, token = renderToken) {
  c.innerHTML = `
    ${UI.pageHead({
      title: '原理与系统设计',
      desc: '区块链核心（PoA 共识、P2P、Merkle、签名、链码、RBAC、通道）均为原生实现，零第三方依赖。',
    })}

    ${UI.card({
      title: '一、为什么自贸港跨境溯源需要联盟链',
      body: `<div class="prose">
        <p>跨境商品溯源天然是多方协作：供应商（含出口商）、承运方、海关、进口商缺一不可。传统中心化平台存在三个根本问题：
        <b>① 数据可被平台方单方面修改</b>；<b>② 各方数据孤岛、互不信任</b>；<b>③ 出问题后无法自证清白</b>。
        联盟链恰好解决这三点：多方共同记账、只有联盟成员可写入、任何一方都无法单方面篡改历史。</p>
        <p>与公有链（比特币 / 以太坊）相比，联盟链无需算力挖矿，出块确定、成员可控，更适合政务监管与商业协作场景。</p>
      </div>`,
    })}

    ${UI.card({
      title: '二、本系统中的区块链技术要点',
      body: `<div class="prose">${UI.table({
        head: ['区块链概念', '在本系统中的落地', '对应代码'],
        rows: [
          ['区块与哈希链', '每个区块头记录 previousHash，逐块串成不可篡改的链', '<span class="mono">backend/chain/blockchain.js</span>'],
          ['Merkle 树', '交易叶子哈希 → Merkle 根写入区块头，支持 O(log n) 的 SPV 证明', '<span class="mono">backend/lib/merkle.js</span>'],
          ['共识机制', 'PoA 权威证明：联盟成员按固定顺序轮值出块，出块间隔 2s', '<span class="mono">backend/chain/consensus.js</span>'],
          ['P2P 网络', '节点间 HTTP 广播区块与交易、心跳、断线追块、孤儿块处理', '<span class="mono">backend/net/p2p.js</span>'],
          ['非对称加密与数字签名', 'secp256k1（与比特币 / 以太坊同曲线）：业务方私钥签名，节点公钥验签', '<span class="mono">backend/lib/crypto.js</span>'],
          ['国密算法', '纯 JS 实现 GB/T 32905-2016 SM3，文件采用 SHA-256 + SM3 双摘要', '<span class="mono">backend/lib/sm3.js</span>'],
          ['智能合约', '链码：溯源状态机、证书防重复、冷链阈值、批量锚定', '<span class="mono">backend/chain/chaincode.js</span>'],
          ['成员身份与 RBAC', '证书 / 组织 / 角色 / 通道四要素鉴权，拒绝记录留痕', '<span class="mono">backend/chain/rbac.js</span>'],
          ['通道隔离', 'trace-channel 业务通道 + audit-channel 监管通道', '<span class="mono">config/genesis.json</span>'],
          ['世界状态', '链码读写集落地为 KV 状态库（类比 Fabric LevelDB）', '<span class="mono">backend/chain/state.js</span>'],
        ],
      })}</div>`,
    })}

    ${UI.card({
      title: '三、一笔跨境溯源交易的完整生命周期',
      body: `<div class="prose"><ol>
        <li><b>构造</b>：业务方 SDK 组装交易（类型、通道、身份证书、业务载荷、时间戳）</li>
        <li><b>签名</b>：用本组织私钥对「除签名外的全部字段」做确定性哈希后签名</li>
        <li><b>广播</b>：提交到任意节点，节点转发给当前轮值的出块者</li>
        <li><b>背书</b>：出块节点依次做结构校验、时间戳防重放、RBAC 鉴权、验签</li>
        <li><b>模拟执行</b>：链码校验状态机（上一步是否完成）并生成读写集</li>
        <li><b>出块</b>：PoA 轮值节点打包 → 计算 Merkle 根 → 计算区块头哈希 → 广播</li>
        <li><b>同步</b>：其他节点校验父哈希、Merkle 根、区块哈希、出块节点资格后追加</li>
        <li><b>落地</b>：各节点根据读写集更新世界状态；查询时可返回 Merkle 证明</li>
      </ol></div>`,
    })}

    ${UI.card({
      title: '四、安全性分析',
      body: `<div class="prose">${UI.table({
        head: ['攻击方式', '防御机制', '本系统的验证方式'],
        rows: [
          ['篡改历史数据', '区块头哈希 + Merkle 根 + 后续区块父哈希链', '「篡改检测与恢复」页面可一键演练'],
          ['单节点作恶', '多副本 + 多数派诚实假设（≥ N/2+1）', '从对等节点恢复被篡改区块'],
          ['伪造他人身份', '非对称数字签名，必须有私钥才能签名', '「业务方提交入链」页的「篡改后再提交」'],
          ['越权操作', 'RBAC：动作与组织绑定', '物流方执行生产登记会被拒绝'],
          ['跳步 / 倒序上链', '链码状态机校验', '未装船就报关会被拒绝'],
          ['一证多用', '证书编号唯一性约束', '重复存证同一证书编号被拒绝'],
          ['重放攻击', '交易时间戳窗口 + txId 去重', '过期交易被拒绝'],
          ['未授权访问业务数据', '通道隔离 + 成员资格', '未加入通道的组织提交被拒绝'],
        ],
      })}</div>`,
    })}

    ${UI.card({
      title: '五、运行方式',
      body: `<div class="prose">
        ${UI.codeBlock(`npm run init      # 生成联盟成员身份密钥与创世配置
npm run up        # 启动联盟链（3 个核心业务方节点 + 3 个扩展节点）
npm run demo      # 自动执行完整跨境溯源 + 存证业务流程
npm run selftest  # 25 项区块链功能自检（共识 / 同步 / Merkle / RBAC / 篡改检测）
npm run down      # 停止联盟链`)}
        <p class="mt8">也可以按真实部署方式逐个启动节点：终端 1 <code>npm run node1</code>、终端 2 <code>npm run node2</code>、终端 3 <code>npm run node3</code> …，
        每个节点是独立进程、独立账本目录、独立私钥。浏览器打开 <code>http://127.0.0.1:7201</code> / <code>7202</code> / <code>7203</code>，
        即分别以生产方、海关、物流方的身份使用系统。</p>
      </div>`,
    })}

    ${UI.card({
      title: '六、区块链联盟与节点说明',
      body: `<div class="prose">
        <p><b>联盟成员（6 个组织）</b>：海南奇珍生态农业（供应商 + 出口商）、洋浦海关（监管）、中远海运物流（承运 + 保税仓储）、TradeMax（进口分销）、海南省农产品质量检测中心（第三方检测认证，唯一具备签发官方证书的角色）、自贸港区块链运营中心。</p>
        <p><b>节点</b>：每个成员部署一个 peer 节点；核心 3 个（供应商 / 海关 / 物流）必须在线即可保证业务闭环，扩展 3 个（进口商 / 检测机构 / 联盟运营）可随时加入并追块同步。</p>
        <p><b>通道</b>：trace-channel 承载溯源业务与官方证书（检测机构签发的证书对溯源通道成员可见）；audit-channel 承载稽查抽检与监管数据，业务方在未被授权时不可见。</p>
      </div>`,
    })}
  `;
}
