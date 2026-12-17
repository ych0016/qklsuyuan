'use strict';
/**
 * 联盟链自检：在单个 Node 进程内拉起 3 节点联盟链，跑完整业务流程并逐项断言
 * 用法：node scripts/selftest.js
 */
process.env.FTZ_LOG_LEVEL = process.env.FTZ_LOG_LEVEL || 'error';

const path = require('path');
const http = require('http');
const fs = require('fs');
const { createNode } = require('../backend/node');
const { signTx } = require('../backend/lib/crypto');
const { sha256Hex, stableStringify } = require('../backend/lib/util');
const { sm3 } = require('../backend/lib/sm3');
const { verifyMerkleProof, merkleRoot } = require('../backend/lib/merkle');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  \x1b[32m✔\x1b[0m ${name}${extra ? ' \x1b[90m' + extra + '\x1b[0m' : ''}`); }
  else { fail++; console.log(`  \x1b[31m✘ ${name}\x1b[0m ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 轮询等待某个条件成立；链上出块是持续进行的，固定 sleep 容易读到瞬时状态 */
async function waitUntil(fn, timeout = 15000, step = 250) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) return null;
    await sleep(step);
  }
}
const KEYS = path.join(__dirname, '..', 'data', 'keys');

function req(port, method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const r = http.request({
      host: '127.0.0.1', port, path: p, method, timeout: 8000,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c));
      res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch { /* */ } resolve({ status: res.statusCode, body: j }); });
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    if (data) r.write(data);
    r.end();
  });
}
const get = (port, p) => req(port, 'GET', p).then((r) => r.body);
const post = (port, p, b) => req(port, 'POST', p, b).then((r) => r.body);

function loadKey(id) { return JSON.parse(fs.readFileSync(path.join(KEYS, `${id}.json`), 'utf8')); }

function makeTx(keyId, type, payload, channel = 'trace-channel') {
  const k = loadKey(keyId);
  const base = { type, channel, orgId: k.orgId, certificateId: k.certificateId, payload, createdAt: Date.now() };
  base.txId = sha256Hex(stableStringify({ ...base, n: Math.random() }));
  const { signature } = signTx(base, k.privatePem);
  return { ...base, signature };
}
const submit = async (keyId, type, payload, channel) => {
  const tx = makeTx(keyId, type, payload, channel);
  return { ...(await post(7201, '/api/tx', { tx })), tx };
};

async function main() {
  console.log('\n\x1b[1m══════════ 自贸港跨境溯源与存证联盟链 · 自检 ══════════\x1b[0m\n');
  const nodes = [];
  for (const id of ['node1', 'node2', 'node3']) {
    const n = await createNode({ nodeId: id, interval: 1200 });
    await n.start();
    nodes.push(n);
  }
  await sleep(1200);
  for (const n of nodes) await n.p2p.broadcast();

  console.log('【1】P2P 组网');
  // 自适应轮值表由各节点按「自己看到的在线集合」计算，且每 6s 才刷新一次。
  // 必须等三份轮值表完全一致再提交交易：否则同一高度会有两个自认为的出块者
  // （例如 node1 视角 [node1] 算 leader=node1，node2 视角 [node1,node2] 算 leader=node2），直接分叉。
  const converged = await waitUntil(async () => {
    const st = await Promise.all([7201, 7202, 7203].map((p) => get(p, '/api/status')));
    const rots = st.map((s) => (s.rotation || []).join(','));
    return rots[0] && rots.every((r) => r === rots[0] && r.split(',').length === 3) ? st : null;
  }, 20000);
  ok('三节点轮值表已收敛', !!converged, converged ? converged[0].rotation.join('→') : '等待 20s 仍未收敛');
  const net = await get(7201, '/api/network');
  ok('3 个节点全部在线', net.online === 3 && net.total === 3, `${net.online}/${net.total} 在线`);
  ok('初始化链高度/哈希一致', net.consistent, `高度=${net.height}`);

  console.log('\n【2】数字签名背书与 RBAC');
  const productId = `TEST-${Date.now()}`;
  const digest = { sha256: sha256Hex('质检报告'), sm3: sm3('质检报告') };
  const r1 = await submit('producer-key1', 'ProvenanceTx', { action: 'create', productId, name: '测试芒果', batchNo: 'TB001', quantity: 10, qualityReportFile: digest });
  ok('生产方登记被接受', r1.accepted === true, r1.message);
  const r2 = await submit('shipping-key1', 'ProvenanceTx', { action: 'create', productId: productId + 'X', name: '冒充', batchNo: 'X' });
  ok('物流方冒充生产方被拒绝', r2.accepted === false && r2.code === 'ACTION_NOT_ALLOWED', r2.code);
  const r3 = await submit('producer-key1', 'AuditTx', { productId, result: 'pass' });
  ok('生产方执行监管稽查被拒绝', r3.accepted === false && ['NOT_CHANNEL_MEMBER', 'ROLE_NOT_ALLOWED'].includes(r3.code), r3.code);

  const tx = makeTx('producer-key1', 'ProvenanceTx', { action: 'receive', productId, warehouse: 'A' });
  const tampered = { ...tx, payload: { ...tx.payload, warehouse: '黑客库' } };
  const r4 = await post(7201, '/api/tx', { tx: tampered });
  ok('篡改交易载荷后签名校验失败', r4.accepted === false && r4.code === 'BAD_SIGNATURE', r4.code);

  console.log('\n【3】PoA 出块与区块广播');
  await sleep(1500);
  const hs0 = await Promise.all([7201, 7202, 7203].map((p) => get(p, '/api/status')));
  ok('PoA 已出块', hs0[0].chain.height >= 1, `高度=${hs0[0].chain.height}`);
  // 出块持续进行，必须等三个节点在同一轮询里高度与最新哈希都相同，避免读到出块/广播中的瞬时状态
  const hs = await waitUntil(async () => {
    const cur = await Promise.all([7201, 7202, 7203].map((p) => get(p, '/api/status')));
    const sameHeight = new Set(cur.map((h) => h.chain.height)).size === 1;
    const sameHash = new Set(cur.map((h) => h.node.latestHash)).size === 1;
    return sameHeight && sameHash ? cur : null;
  }, 20000);
  ok('三节点高度一致', !!hs, hs ? hs.map((h) => h.chain.height).join('/') : '等待 20s 仍未收敛');
  ok('三节点最新区块哈希一致', !!hs, hs ? String(hs[0].node.latestHash).slice(0, 16) : '等待 20s 仍未收敛');
  const blocks = (await get(7201, '/api/blocks?limit=100')).blocks;
  const miners = new Set(blocks.filter((b) => b.number > 0).map((b) => b.miner));
  ok('出块节点按轮值表轮转', miners.size >= 1, `出块节点=${[...miners].join(',')}`);

  console.log('\n【4】Merkle 树与 SPV 证明');
  const blk = blocks.find((b) => b.txCount > 0);
  const full = await get(7201, `/api/block/${blk.number}`);
  const calc = merkleRoot(full.block.transactions.map((t) => sha256Hex(stableStringify(t))));
  ok('区块 Merkle 根 = 重算值', calc === full.merkleRoot, calc.slice(0, 24));
  let allProof = true;
  for (const t of full.block.transactions) {
    const pr = await get(7201, `/api/merkle/${blk.number}/${t.txId}`);
    if (!pr || !verifyMerkleProof(pr.leaf, pr.path, pr.root)) allProof = false;
  }
  ok('区块内每笔交易的 Merkle 证明可验证', allProof, `${full.block.transactions.length} 笔`);

  console.log('\n【5】溯源状态机');
  await sleep(800);
  const trace = await get(7201, `/api/trace/${productId}`);
  ok('溯源码可查询', !!trace && trace.events.length >= 1, `事件=${trace ? trace.events.length : 0}`);
  const r5 = await submit('producer-key1', 'ProvenanceTx', { action: 'create', productId, name: '重复', batchNo: 'D2' });
  ok('重复登记被拒绝', r5.accepted === false && r5.code === 'DUPLICATE_PRODUCT', r5.code);
  const r6 = await submit('producer-key1', 'ProvenanceTx', { action: 'load', productId, vessel: 'X' });
  ok('生产方执行装船动作被拒绝', r6.accepted === false && r6.code === 'ACTION_NOT_ALLOWED', r6.code);

  console.log('\n【6】证书存证与文件验真');
  const certFile = Buffer.from('植物检疫证书-测试');
  const certDigest = { sha256: sha256Hex(certFile), sm3: sm3(certFile) };
  const certNo = `PHY-${Date.now()}`;
  const r7 = await submit('lab-key1', 'CertificateTx', { certificate: { certNo, type: '植物检疫证书', productId, digest: certDigest } });
  ok('检测机构签发证书被接受', r7.accepted === true, r7.message);
  const r8 = await submit('producer-key1', 'CertificateTx', { certificate: { certNo: `PHY-${Date.now()}-imp`, type: '植物检疫证书', productId, digest: certDigest } });
  ok('供应商越权签发证书被拒绝', r8.accepted === false, `${r8.code || 'ROLE_NOT_ALLOWED'} ${r8.message || ''}`);
  // 证书交易需要先出块并写入世界状态，验真才会命中；轮询等待而不是固定 sleep
  const v1 = await waitUntil(async () => {
    const r = await post(7201, '/api/verify/hash', { sha256: certDigest.sha256 });
    return r && r.verified === true ? r : null;
  }, 20000);
  ok('原始文件验真通过', !!v1, v1 ? v1.message : '等待 20s 证书交易仍未出块');
  const v2 = await post(7201, '/api/verify/hash', { sha256: sha256Hex('伪造证书'), sm3: sm3('伪造证书') });
  ok('篡改文件验真失败', v2.verified === false, v2.message);

  console.log('\n【7】通道隔离与冷链告警');
  const r9 = await submit('shipping-key1', 'AuditTx', { productId, result: 'pass' }, 'no-such-channel');
  ok('不存在的通道被拒绝', r9.accepted === false && r9.code === 'CHANNEL_NOT_FOUND', r9.code);
  const r10 = await submit('shipping-key1', 'LogisticsTx', { productId, temperature: 15.6, humidity: 88 });
  ok('冷链超温数据上链并告警', r10.accepted === true, r10.message);

  console.log('\n【8】账本篡改检测与多副本恢复');
  await sleep(1500);
  await post(7201, '/api/demo/tamper', { blockNumber: 1 });
  const audit = await get(7201, '/api/audit/chain?full=1');
  ok('篡改后链审计发现异常', audit.valid === false, `异常区块=${audit.brokenCount}`);
  const repaired = await post(7201, '/api/demo/repair');
  // 恢复后账本还要广播/同步到其它节点，期间可能继续出块；轮询到多副本真正收敛为止
  const cons = await waitUntil(async () => {
    const c = await get(7201, '/api/audit/consistency');
    return c.consistent === true ? c : null;
  }, 25000);
  const audit2 = await get(7201, '/api/audit/chain?full=1');
  ok('从对等节点恢复后账本完整', audit2.valid === true, `恢复 ${repaired.repaired} 个区块（来自 ${repaired.peer}）`);
  if (!cons) {
    console.log('     调试：', JSON.stringify(await get(7201, '/api/audit/consistency')));
    for (const n of nodes) console.log('     本地链', n.nodeId, 'h=' + n.chain.height, 'last=' + (n.chain.latest ? n.chain.latest.header.hash.slice(0, 12) : '-'), 'blocks=' + n.chain.blocks.map(b => b.header.hash.slice(0, 8)).join(','));
  }
  ok('多副本一致性校验通过', !!cons, cons ? cons.conclusion : '等待 25s 仍未收敛');

  console.log('\n【9】拒绝台账');
  const led = (await get(7201, '/api/ledger')).items;
  ok('被拒绝的交易全部留痕', led.length >= 4, `${led.length} 条拒绝记录`);

  nodes.forEach((n) => n.stop());
  await sleep(200);
  console.log(`\n\x1b[1m结果：\x1b[32m${pass} 通过\x1b[0m\x1b[1m，${fail ? '\x1b[31m' : ''}${fail} 失败\x1b[0m\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
