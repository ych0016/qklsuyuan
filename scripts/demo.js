'use strict';
/**
 * 业务演示：按真实跨境贸易流程，由各业务方在自己的节点上签名上链
 * ------------------------------------------------------------------
 * 场景：海南三亚芒果经洋浦港出口新加坡，再保税仓储、分销至零售终端。
 *
 *   生产方：生产登记 → 质检证书存证 → 收储入库 → 出口申报
 *   物流方：装船 → 在途冷链 → 报关单存证 → 保税仓储
 *   海关  ：报关申报 → 口岸放行 →（监管通道）稽查抽检
 *   进口商：分销零售
 *   攻击演示：越权 / 跳步 / 伪造签名 / 未授权通道 → 全部被拒绝并留痕
 *
 * 用法：node scripts/demo.js [--port 7201]
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { signTx } = require('../backend/lib/crypto');
const { sha256Hex, stableStringify } = require('../backend/lib/util');
const { sm3 } = require('../backend/lib/sm3');

const args = process.argv.slice(2);
const argOf = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const PORT = Number(argOf('port', 7201));
const KEYS = path.resolve(__dirname, '..', 'data', 'keys');

const C = {
  reset: '\x1b[0m', dim: '\x1b[90m', bold: '\x1b[1m', green: '\x1b[32m', red: '\x1b[31m',
  yellow: '\x1b[33m', cyan: '\x1b[36m', magenta: '\x1b[35m',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (n) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, '0');

function loadKey(id) { return JSON.parse(fs.readFileSync(path.join(KEYS, `${id}.json`), 'utf8')); }

function request(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: p, method, timeout: 15000,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c));
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(s); } catch { /* 非 JSON */ }
        if (res.statusCode >= 400) reject(Object.assign(new Error((j && j.error) || s), { status: res.statusCode }));
        else resolve(j);
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    if (data) req.write(data);
    req.end();
  });
}

/**
 * 业务方 SDK：构造交易 → 本地私钥签名 → 提交到网关
 * @param {string} keyId 业务方密钥（对应组织身份证书）
 */
function buildTx(keyId, type, payload, channel = 'trace-channel') {
  const k = loadKey(keyId);
  const base = { type, channel, orgId: k.orgId, certificateId: k.certificateId, payload, createdAt: Date.now() };
  base.txId = sha256Hex(stableStringify({ ...base, n: Math.random() }));
  const { signature } = signTx(base, k.privatePem);
  return { ...base, signature, _k: k };
}

async function invoke(keyId, type, payload, channel) {
  const { _k, ...tx } = buildTx(keyId, type, payload, channel);
  const res = await request('POST', '/api/tx', { tx });
  return { ...res, tx };
}

let n = 0;
async function step(who, what, promise, { blockWait = 2300 } = {}) {
  n++;
  const t = new Date();
  const ts = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`;
  const r = await promise;
  const ok = r.accepted;
  console.log(`  ${C.dim}${ts}${C.reset} ${String(n).padStart(2)}. ${ok ? C.green + '✔' : C.red + '✘'}${C.reset} ${C.bold}${who}${C.reset} — ${what}`);
  console.log(`      ${ok ? C.green : C.red}${ok ? r.message : `[${r.code}] ${r.message}`}${C.reset} ${C.dim}tx=${String(r.txId).slice(0, 16)}…${C.reset}`);
  await sleep(blockWait);
  return r;
}

function section(title, sub) {
  console.log(`\n${C.cyan}${'━'.repeat(80)}${C.reset}`);
  console.log(`${C.cyan}${C.bold} ${title}${C.reset}${sub ? C.dim + '  ' + sub + C.reset : ''}`);
  console.log(`${C.cyan}${'━'.repeat(80)}${C.reset}`);
}

async function main() {
  console.log(`${C.bold}${C.green}
  ╔══════════════════════════════════════════════════════════════════════════╗
  ║     自贸港跨境商品溯源与存证联盟链 · FTZ-Chain 业务演示                   ║
  ║     Hainan Free Trade Port · Cross-border Goods Traceability Consortium   ║
  ╚══════════════════════════════════════════════════════════════════════════╝${C.reset}`);

  let status;
  try {
    status = await request('GET', '/api/status');
  } catch (e) {
    console.error(`${C.red}无法连接节点 http://127.0.0.1:${PORT}，请先执行 npm run up 启动联盟链${C.reset}`);
    process.exit(1);
  }
  const net = await request('GET', '/api/network');
  console.log(`${C.dim}  入口节点：${status.node.orgName}(${status.node.id})   链高度：${status.chain.height}   在线节点：${net.online}/${net.total}   共识：${status.rotation.join(' → ')} 轮值 PoA${C.reset}`);

  const batch = `HM${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
  const productId = `FTZ-HAINAN-${batch}-${rand(4)}`;
  const blNo = `COSU${rand(9)}`;
  const declNo = `HD${new Date().getFullYear()}${rand(8)}`;
  const certNo = `PHYTO-${batch}-${rand(3)}`;

  const quality = Buffer.from(`芒果品质检测报告\n批次:${batch}\n农残:合格  甜度:18.5°Bx\n检测机构:海南省农产品质量检测中心`);
  const cert = Buffer.from(`植物检疫证书\n编号:${certNo}\n批次:${batch}\n产地:海南三亚\n签发:海南省植物检疫站`);
  const decl = Buffer.from(`报关单 ${declNo}\n品名:三亚台农芒果 1000箱\nHS:0804502000\n货值:USD 26,000`);
  const d = (b) => ({ sha256: sha256Hex(b), sm3: sm3(b), size: b.length });

  // ─────────────────────────────────────────────── 一
  section('一、全链路溯源：一件海南芒果从田间到新加坡零售货架的 9 个上链节点', `溯源码 ${productId}`);
  await step('🌴 供应商', '生产登记（果园、批次、规格、质检报告摘要）', invoke('producer-key1', 'ProvenanceTx', {
    action: 'create', productId, name: '海南三亚台农芒果', batchNo: batch, category: '生鲜水果',
    origin: '中国·海南·三亚崖州区', spec: '5kg/箱', quantity: 1000, unit: '箱',
    productionDate: new Date().toISOString().slice(0, 10), qualityReportFile: d(quality), operator: '张建国',
  }));
  await step('🧪 检测机构', `植物检疫证书签发（证号 ${certNo}，SHA-256+SM3 双摘要）`, invoke('lab-key1', 'CertificateTx', {
    certificate: {
      certNo, type: '植物检疫证书', productId, issuer: '海南省植物检疫站',
      validFrom: new Date().toISOString().slice(0, 10),
      validUntil: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
      digest: d(cert), remark: '输往新加坡植物检疫合格',
    },
  }));
  await step('🌴 供应商', '冷库收储入库（预冷至 6℃）', invoke('producer-key1', 'ProvenanceTx', {
    action: 'receive', productId, warehouse: '三亚崖州冷链集配中心 A3 库', operator: '李海燕', note: '预冷 6℃',
  }));
  await step('🌴 供应商', '出口商采购并申报出口（FOB 洋浦，USD 26,000）', invoke('producer-key1', 'ProvenanceTx', {
    action: 'export', productId, exporter: '海南奇珍生态农业有限公司', importer: 'TradeMax Pte. Ltd.',
    destination: '新加坡', contractNo: `HT-${rand(6)}`, tradeTerms: 'FOB 洋浦', unitPrice: 26,
    totalValue: 26000, currency: 'USD', blNo,
  }));
  await step('🚢 物流方', `港区装船装运（提单 ${blNo}，冷藏集装箱）`, invoke('shipping-key1', 'ProvenanceTx', {
    action: 'load', productId, vessel: '中远太平洋', voyage: `V.${rand(3)}E`, containerNo: `CMAU${rand(7)}`,
    sealNo: `SEAL${rand(6)}`, portOfLoading: '洋浦港', departureTime: new Date().toISOString(), blNo,
  }));
  await step('🚢 物流方', '在途冷链监测数据上链（6.2℃ / 88%RH，正常）', invoke('shipping-key1', 'LogisticsTx', {
    productId, temperature: 6.2, humidity: 88, position: '南海 18.2°N 110.5°E', vessel: '中远太平洋', maxTemp: 8, minTemp: 2,
  }));
  await step('🚢 物流方', `报关随附单证摘要批量锚定（报关单 ${declNo}）`, invoke('shipping-key1', 'CustomsTx', {
    productId, declarationNo: declNo, hsCode: '0804.50.2000', duty: 0, declarePort: '洋浦港', digest: d(decl),
  }));
  await step('🛃 海关', '海关申报审核（HS 编码、货值、单证一致性校验）', invoke('customs-key1', 'ProvenanceTx', {
    action: 'declare', productId, declarationNo: declNo, hsCode: '0804502000', duty: 0, declarePort: '洋浦海关', declarationFile: d(decl),
  }));
  await step('🛃 海关', '综合保税区口岸放行（抽检合格）', invoke('customs-key1', 'ProvenanceTx', {
    action: 'clear', productId, clearanceNo: `CLR${rand(8)}`, arrivalPort: '洋浦港', arrivalTime: new Date().toISOString(), inspectionResult: '抽检合格',
  }));
  await step('🛃 海关', '【监管审计通道】跨境商品稽查抽检结论', invoke('customs-key1', 'AuditTx', {
    productId, result: 'pass', findings: '随附单证齐全，标签标识符合进口国要求', inspector: '洋浦海关稽查处',
  }, 'audit-channel'));
  await step('🚢 物流方', '保税仓储入库（4.5℃ 恒温保税冷库）', invoke('shipping-key1', 'ProvenanceTx', {
    action: 'storage', productId, warehouse: '洋浦综保区保税冷库 B2', temperature: 4.5, stockQty: 980,
  }));
  await step('🏬 进口商', '分销至新加坡零售终端（NTUC / Cold Storage）', invoke('importer-key1', 'ProvenanceTx', {
    action: 'distribute', productId, distributor: 'TradeMax Retail (S) Pte Ltd', channel: 'NTUC FairPrice / Cold Storage', salePrice: 5.9, region: 'Singapore East',
  }));

  // ─────────────────────────────────────────────── 二
  section('二、电子证据存证：合同与随附单证上链，任何一方都无法事后抵赖');
  const contract = Buffer.from(`出口销售合同\n买卖双方: 海南奇珍 / TradeMax\n标的: 三亚芒果 1000 箱\n金额: USD 26,000`);
  await step('🌴 供应商', '出口销售合同存证（文件只存摘要，原文不上链）', invoke('producer-key1', 'EvidenceTx', {
    title: '出口销售合同', type: 'contract', productId, fileName: 'export_contract.pdf', digest: d(contract), remark: 'FOB 洋浦条款',
  }));
  const docs = ['invoice.pdf', 'packing_list.xlsx', 'origin_certificate.pdf'].map((name) => {
    const buf = Buffer.from(`${name}-${productId}-${Math.random()}`);
    return { fileName: name, sha256: sha256Hex(buf), sm3: sm3(buf), productId };
  });
  await step('🚢 物流方', '一次性锚定 3 份随附单证（发票 / 装箱单 / 原产地证）', invoke('shipping-key1', 'AnchorTx', {
    items: docs, batchId: `BATCH-${batch}`,
  }));

  // ─────────────────────────────────────────────── 三
  section('三、安全机制实测：越权、跳不存在商品、伪造签名、未授权通道 → 全部被拒绝并留痕');
  await step('🧪 越权测试', '物流冒充供应商登记商品（链码按签名身份校验动作权限）', invoke('shipping-key1', 'ProvenanceTx', {
    action: 'create', productId: `FTZ-FAKE-${rand(5)}`, name: '假冒商品', batchNo: 'FAKE',
  }), { blockWait: 300 });
  await step('🧪 跳步测试', '对不存在的溯源码直接执行「装船」（状态机拒绝）', invoke('shipping-key1', 'ProvenanceTx', {
    action: 'load', productId: `FTZ-SKIP-${rand(5)}`, vessel: 'X',
  }), { blockWait: 300 });
  await step('🧪 冒用测试', '供应商执行「海关放行」（组织机构不匹配）', invoke('producer-key1', 'ProvenanceTx', {
    action: 'clear', productId, clearanceNo: 'FAKE',
  }), { blockWait: 300 });
  await step('🧪 通道隔离测试', '物流方访问不存在的通道（通道准入校验拒绝）', invoke('shipping-key1', 'AuditTx', {
    productId, result: 'pass',
  }, 'channel-not-exist'), { blockWait: 300 });

  // 伪造签名：签名后篡改载荷
  const forged = buildTx('producer-key1', 'ProvenanceTx', { action: 'export', productId, importer: '合规进口商' });
  forged.payload.importer = '黑客贸易公司（签名后被篡改）';
  delete forged._k;
  await step('🧪 签名篡改测试', '篡改已签名交易的进口商字段（secp256k1 验签失败）',
    request('POST', '/api/tx', { tx: forged }).then((r) => ({ ...r, txId: forged.txId })), { blockWait: 300 });

  // 冷链异常（合法但产生告警）
  await step('🧪 冷链告警', '在途温度 11.8℃ 超阈值（数据照常上链，状态标记 alarm）', invoke('shipping-key1', 'LogisticsTx', {
    productId, temperature: 11.8, humidity: 90, position: '马六甲海峡', maxTemp: 8,
  }), { blockWait: 2400 });

  // ─────────────────────────────────────────────── 四
  section('四、链上查询：溯源链路、Merkle（SPV）证明、多副本一致性');
  const trace = await request('GET', `/api/trace/${encodeURIComponent(productId)}`);
  console.log(`  ${C.bold}商品${C.reset}：${trace.product.name}   批次 ${trace.product.batchNo}   产地 ${trace.product.origin}`);
  console.log(`  ${C.bold}当前环节${C.reset}：${C.green}${trace.product.currentStageName}${C.reset}   状态：${trace.product.status}   商品维度存证事件：${trace.events.length} 条`);
  console.log(`  证书 ${trace.certificates.length} 份 | 报关单 ${trace.customs.length} 份 | 冷链数据 ${trace.iot.length} 条 | 稽查记录 ${trace.audits.length} 条`);
  console.log('');
  console.log(`  ${C.dim}${'#'.padEnd(3)}${'环节'.padEnd(12)}${'业务方'.padEnd(22)}${'区块'.padEnd(7)}Merkle 叶子${C.reset}`);
  for (const ev of trace.events) {
    const loc = trace.txLocations[ev.txId];
    console.log(`  ${String(ev.seq + 1).padEnd(3)}${ev.stage.padEnd(10)}  ${ev.orgName.slice(0, 18).padEnd(20)}#${String(loc ? loc.blockNumber : '-').padEnd(6)}${C.dim}${loc ? loc.txRoot.slice(0, 20) : ''}…${C.reset}`);
  }

  const last = trace.events[trace.events.length - 1];
  const loc = trace.txLocations[last.txId];
  const proof = await request('GET', `/api/merkle/${loc.blockNumber}/${last.txId}`);
  console.log(`\n  ${C.bold}Merkle 证明（SPV 轻节点验真）${C.reset}`);
  console.log(`    区块 #${loc.blockNumber} 的 Merkle 根 ${C.dim}${proof.root.slice(0, 48)}…${C.reset}`);
  console.log(`    交易叶子 ${C.dim}${proof.leaf.slice(0, 48)}…${C.reset}`);
  console.log(`    证明路径 ${proof.path.length} 层 ${C.dim}（${proof.path.map((p) => p.position).join(' → ')}）${C.reset}`);
  console.log(`    ${C.green}✔ 只需 ${proof.path.length} 个兄弟哈希即可证明该交易确在区块 #${loc.blockNumber} 内，无需下载整条链${C.reset}`);

  const cons = await request('GET', '/api/audit/consistency');
  console.log(`\n  ${C.bold}多副本一致性${C.reset}：${C.green}${cons.conclusion}${C.reset}`);
  for (const node of cons.nodes) console.log(`    ${node.self ? '→' : ' '} ${node.id.padEnd(6)} 高度=${String(node.height).padEnd(5)}最新块=${C.dim}${String(node.hash).slice(0, 32)}…${C.reset}`);

  // ─────────────────────────────────────────────── 五
  section('五、存证验真：拿原始文件与链上摘要比对');
  const v1 = await request('POST', '/api/verify/hash', { sha256: d(cert).sha256, sm3: d(cert).sm3 });
  console.log(`  ${C.green}✔ 原件${C.reset} ${certNo}  →  ${v1.message}`);
  const fakeBuf = Buffer.from('被 PS 修改过的检疫证书内容');
  const v2 = await request('POST', '/api/verify/hash', { sha256: sha256Hex(fakeBuf), sm3: sm3(fakeBuf) });
  console.log(`  ${C.red}✘ 篡改件${C.reset}                →  ${v2.message}`);
  const v3 = await request('POST', '/api/verify/hash', { sha256: docs[2].sha256 });
  console.log(`  ${C.green}✔ 批量锚定${C.reset} ${docs[2].fileName}  →  ${v3.message}`);

  const audit = await request('GET', '/api/audit/chain?full=1');
  console.log(`\n  ${C.bold}全链完整性审计${C.reset}：高度 ${audit.height}，校验 ${audit.blocks.length} 个区块，异常 ${audit.brokenCount} 个 ${audit.valid ? C.green + '✔ 账本完整未篡改' + C.reset : C.red + '✘ 检测到篡改' + C.reset}`);
  console.log(`  ${C.dim}校验方法：逐块重算区块头哈希 + Merkle 根 + 父子指针${C.reset}`);

  // ─────────────────────────────────────────────── 六
  section('六、执行摘要');
  const fin = await request('GET', '/api/status');
  const led = await request('GET', '/api/ledger?limit=100');
  console.log(`  联盟节点      ${fin.peers.filter((p) => p.online).length + 1} 个在线`);
  console.log(`  链高度        ${fin.chain.height}`);
  console.log(`  PPT链上交易   ${fin.chain.txCount} 笔`);
  console.log(`  世界状态键    ${fin.stateKeys}`);
  console.log(`  被拒绝交易    ${C.red}${led.items.length}${C.reset} 笔（越权 / 冒充 / 通道隔离 / 篡改签名，全部留痕可追溯）`);
  console.log(`  最新区块      ${fin.node.latestHash}`);
  console.log(`  本商品溯源码  ${C.bold}${productId}${C.reset}`);
  console.log(`\n  ${C.green}演示完成。打开 http://127.0.0.1:${PORT} 进入「溯源与存证控制台」查看图形化结果。${C.reset}\n`);
}

main().catch((e) => { console.error(`${C.red}演示中断：${e.message}${C.reset}`); process.exit(1); });
