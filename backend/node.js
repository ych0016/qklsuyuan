'use strict';
/**
 * 区块链节点（Peer Node）
 * ------------------------------------------------------------------
 * 一个业务方 = 一个节点进程 = 一个联盟链成员。
 * 节点内部分层：
 *   接入层：REST API（POST /api/tx 提交交易）/ WebSocket（实时推送）
 *   背书层：验签 + RBAC + 模拟执行链码 -> 得到读写集
 *   共识层：PoA 轮值出块，出块后广播 block
 *   网络层：P2P 同步、心跳、孤儿块处理、断线追块
 *   存储层：区块账本（blocks.ndjson）+ 世界状态（state.json）
 */
const fs = require('fs');
const path = require('path');
const cfg = require('./lib/config');

// 是否禁用出块（测试/观察节点用）：命令行参数 --no-mine 或环境变量 FTZ_NO_MINE=1
const NO_MINE = process.argv.includes('--no-mine') || process.env.FTZ_NO_MINE === '1';

const { Blockchain, txLeaf } = require('./chain/blockchain');
const { ShuruShangLianCode } = require('../contracts/shuruShangLian'); // 链码定义在 contracts/ 目录
const { StateStore } = require('./chain/state');
const { authorize, policyTable } = require('./chain/rbac');const { normalizeTx, validateTxShape, TX_TYPE_CN } = require('./chain/tx');
const { verifySignature, signTx } = require('./lib/crypto');
const { sha256Hex, stableStringify, clone, fmtTime } = require('./lib/util');
const { getJson, postJson } = require('./net/http-client');
const { P2PChannel } = require('./p2p/channel');
require('./p2p/blockchain-adapter'); // 给 Blockchain 挂上 latestBlock / isValidChain / replaceChain 等 P2P 接口
const { createServer } = require('./net/http');
const { WSServer } = require('./net/ws');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * 创建并启动一个联盟链节点。
 * Promise 在客户端端口与 P2P 端口就绪后 resolve。
 *
 * @param {object} opts { nodeId, interval, outbound, logLevel, prefix }
 */
async function createNode(opts = {}) {
  const nodeId = opts.nodeId || 'node1';
  const nodeConf = cfg.peers.find((p) => p.id === nodeId);
  if (!nodeConf) throw new Error(`未知节点 ${nodeId}，可选：${cfg.peers.map((p) => p.id).join(', ')}`);
  const org = cfg.orgs.find((o) => o.id === nodeConf.orgId);
  const outbound = !!opts.outbound || NO_MINE;
  const blockInterval = Number(opts.interval || cfg.block.intervalMs);
  const prefix = opts.prefix ? `[${opts.prefix}] ` : '';

  // ---------------------------------------------------------------- 日志
  const level = opts.logLevel || process.env.FTZ_LOG_LEVEL || 'info';
  const log = {
    _p(l, m) { if (LEVELS[l] >= LEVELS[level]) console.log(`${prefix}${fmtTime(Date.now())} [${nodeId}:${org.id}] ${m}`); },
    debug(m) { this._p('debug', m); },
    info(m) { this._p('info', m); },
    warn(m) { this._p('warn', m); },
    error(m) { this._p('error', m); },
  };

  // ---------------------------------------------------------------- 本地存储
  const nodeDataDir = path.join(cfg.dataDir, nodeId);
  fs.mkdirSync(nodeDataDir, { recursive: true });
  const chain = new Blockchain({ dataDir: nodeDataDir, peers: cfg.consensus.rotation, genesis: cfg });
  const state = new StateStore(path.join(nodeDataDir, 'state.json'));
  // 链码：跨境商品溯源与存证合约（contracts/shuruShangLian.js）
  const chaincode = new ShuruShangLianCode(cfg);
  const getState = (k) => state.get(k);

  // ---------------------------------------------------------------- 运行时状态
  const mempool = [];
  const seenTx = new Set();
  const ledger = [];
  const metrics = {
    startedAt: Date.now(), minedBlocks: 0, receivedTx: 0, acceptedTx: 0,
    rejectedTx: 0, syncedBlocks: 0, lastBlockAt: null,
  };
  let ws = null;
  let isLeader = false;
  let mineTimer = null;
  let consensusTimer = null;

  // ---------------------------------------------------------------- 业务方密钥（本地保管）
  const keyCache = new Map();
  function findKeysByCert(certId) {
    if (keyCache.has(certId)) return keyCache.get(certId);
    const dir = path.join(cfg.dataDir, 'keys');
    const out = [];
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.json')) continue;
        const k = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        if (k.certificateId === certId) out.push(k);
      }
    } catch { /* 无密钥 */ }
    keyCache.set(certId, out);
    return out;
  }

  // ---------------------------------------------------------------- WebSocket 推送
  function push(msg) {
    if (ws) ws.broadcast({ ...msg, at: Date.now() });
  }

  function summarizeBlock(block) {
    return {
      number: block.header.number,
      hash: block.header.hash,
      previousHash: block.header.previousHash,
      txRoot: block.header.txRoot,
      txCount: block.transactions.length,
      miner: block.header.miner,
      timestamp: block.header.timestamp,
      channel: block.header.channel,
      txTypes: [...new Set(block.transactions.map((t) => TX_TYPE_CN[t.type] || t.type))],
    };
  }

  // ---------------------------------------------------------------- 背书（Endorsement）
  /**
   * 节点收到交易后依次校验：
   *   1. 结构完整性 + 时间戳（防重放）
   *   2. RBAC：通道 / 证书 / 组织 / 角色
   *   3. 数字签名：交易必须由持有该证书私钥的业务方发起
   */
  function endorse(rawTx) {
    const tx = normalizeTx(rawTx);
    const shape = validateTxShape(tx);
    if (shape.length) return { ok: false, code: 'BAD_TX', message: shape.join('；'), tx };
    const auth = authorize(tx, cfg);
    if (!auth.ok) return { ok: false, code: auth.code, message: auth.reason, tx };
    const keys = findKeysByCert(tx.certificateId);
    if (!keys.length) return { ok: false, code: 'KEY_NOT_FOUND', message: '该证书在本节点未登记私钥', tx };
    const valid = keys.some((k) => verifySignature(tx, k.publicPem, tx.signature));
    if (!valid) return { ok: false, code: 'BAD_SIGNATURE', message: '数字签名验证失败：交易不是该证书持有人发出', tx };
    return { ok: true, code: 'ENDORSED', message: '背书通过', tx };
  }

  /**
   * 模拟执行链码，得到读写集（不落地）
   * 关键点：除世界状态外，还要对「交易池内已通过模拟但尚未出块的交易」的写入做叠加，
   * 否则同一区块内的两笔冲突交易（例如同一证书编号重复存证）会双双通过模拟，
   * 造成交易池冲突（Fabric 中称为 MVCC 版本冲突）。这里由排序节点预先拦截。
   */
  function simulateWithMempool(tx) {
    const pending = new Map(); // key -> value | DELETED
    const DELETED = Symbol('deleted');
    for (const m of mempool) {
      for (const w of (m._endorsement && m._endorsement.writes) || []) {
        pending.set(w.key, w.op === 'delete' ? DELETED : w.value);
      }
    }
    const overlay = (key) => (pending.has(key) ? (pending.get(key) === DELETED ? undefined : pending.get(key)) : getState(key));
    return chaincode.execute(tx, overlay);
  }

  /** 模拟执行链码（仅针对已上链状态，供调试使用） */
  function simulate(tx) {
    return chaincode.execute(tx, getState);
  }

  function recordReject(tx, stage, code, message, source) {
    metrics.rejectedTx++;
    const rec = {
      stage, txId: tx.txId, type: tx.type, typeName: TX_TYPE_CN[tx.type] || tx.type,
      orgId: tx.orgId, certificateId: tx.certificateId, channel: tx.channel,
      code, message, at: Date.now(), source,
    };
    ledger.unshift(rec);
    ledger.length = Math.min(ledger.length, 200);
    push({ type: 'tx-rejected', data: rec });
    log.warn(`✋ 拒绝交易 ${String(tx.txId).slice(0, 12)} [${code}] ${message}`);
    return rec;
  }

  /** 接收一笔交易（本地客户端或 P2P 广播而来） */
  function receiveTx(rawTx, source = 'local') {
    if (!rawTx || !rawTx.txId) return { accepted: false, code: 'BAD_TX', message: '交易缺少 txId' };
    if (seenTx.has(rawTx.txId)) return { accepted: false, code: 'DUP_TX', message: '重复交易' };
    metrics.receivedTx++;
    const end = endorse(rawTx);
    const tx = end.tx;
    seenTx.add(tx.txId);
    if (!end.ok) {
      recordReject(tx, 'endorse', end.code, end.message, source);
      return { accepted: false, code: end.code, message: end.message };
    }
    const exec = simulateWithMempool(tx);
    if (!exec.ok) {
      recordReject(tx, 'chaincode', exec.code, exec.message, source);
      return { accepted: false, code: exec.code, message: exec.message };
    }
    tx._endorsement = { code: exec.code, writes: exec.writes, events: exec.events, message: exec.message };
    mempool.push(tx);
    metrics.acceptedTx++;
    push({ type: 'tx-accepted', data: { txId: tx.txId, type: tx.type, orgId: tx.orgId, message: exec.message, mempool: mempool.length } });
    return { accepted: true, code: 'OK', message: exec.message, txId: tx.txId, mempool: mempool.length };
  }

  // ---------------------------------------------------------------- PoA 出块
  /**
   * 本轮出块节点：在「实际在线的轮值成员」中按高度轮转。
   * 只用已启动的成员参与轮值，避免轮到未启动节点时出块停摆。
   */
  let activeRotation = [nodeId];
  let rotationTimer = null;

  async function refreshRotation() {
    try {
      // 在线集合 = P2P 握手成功的对等节点 + 自身；端口固定即身份固定，全网最终收敛到同一集合
      const online = p2p.networkStatus().filter((p) => p.online).map((p) => p.id);
      const rot = await require('./chain/rotation').activeRotation(online, nodeId);
      activeRotation = rot.includes(nodeId)
        ? rot
        : [...rot, nodeId].sort((a, b) => cfg.consensus.rotation.indexOf(a) - cfg.consensus.rotation.indexOf(b));
      chain.peers = activeRotation;
    } catch (e) {
      log.warn('刷新轮值表失败: ' + e.message);
    }
  }

  /** 当前最新区块哈希（创世块可能尚未加载时返回空串） */
  function latestHash() { return chain.latest ? chain.latest.header.hash : ''; }

  function expectedLeader(number) {
    const rot = activeRotation.length ? activeRotation : [nodeId];
    return rot[((number - 1) % rot.length + rot.length) % rot.length];
  }

  function mineIfLeader() {
    if (outbound) return null;
    const next = chain.height + 1;
    const leader = expectedLeader(next);
    isLeader = leader === nodeId;
    if (leader !== nodeId) return null;
    if (!mempool.length) return null;
    // 防分叉：确认自己确实是「当前高度 +1」的轮值出块者，且本地链已是最新
    if (activeRotation.indexOf(nodeId) !== ((next - 1) % activeRotation.length + activeRotation.length) % activeRotation.length) {
      log.warn('轮值表与出块身份不一致，跳过本次出块');
      return null;
    }
    return produceBlock(leader);
  }

  function produceBlock(miner) {
    const txs = mempool.splice(0, cfg.block.maxTxPerBlock);
    // 过滤掉已经被其他节点打包过的交易（P2P 广播存在时序差，可能导致池中留有旧交易）
    const fresh = txs.filter((t) => !chain.getTx(t.txId));
    const dropped = txs.length - fresh.length;
    if (!fresh.length) return null;
    if (dropped) log.debug(`交易池中 ${dropped} 笔交易已被其他节点打包，跳过`);
    const executionResults = fresh.map((tx) => {
      const e = tx._endorsement || { writes: [], events: [], code: 'OK', message: '' };
      return { txId: tx.txId, code: e.code || 'OK', writes: e.writes || [], events: e.events || [], message: e.message || '' };
    });
    const cleansed = fresh.map((t) => { const c = clone(t); delete c._endorsement; return c; });
    const stateRoot = sha256Hex(stableStringify(state.keys().map((k) => [k, state.record(k).txId])));
    const block = chain.proposeBlock(cleansed, {
      miner, channel: cfg.defaultChannel, stateRoot, timestamp: Date.now(), executionResults,
    });
    // 注意：proposeBlock 返回的是「对外结构」（header / transactions），hash 在 header.hash
    const blockHash = block.header.hash;
    // 交易已经打进区块，立即从交易池移除，防止「同一交易被重复打包」的竞争
    dropMinedFromMempool(block.transactions.map((t) => t.txId));
    applyExecution(block);
    metrics.minedBlocks++;
    metrics.lastBlockAt = block.header.timestamp;
    log.info(`⛏  出块 #${block.header.number} hash=${blockHash.slice(0, 16)}… txs=${block.transactions.length}`);
    push({ type: 'block', data: summarizeBlock(block) });
    p2p.broadcastBlock(block).then((results) => {
      const okCount = results.filter((r) => r.accepted).length;
      log.info(`📡 区块 #${block.header.number} 广播完成 ${okCount}/${results.length} 个节点已接收`);
    }).catch(() => {});
    return block;
  }

  /** 把区块内的读写集应用到世界状态 */
  function applyExecution(block) {
    const version = String(block.header.number);
    for (const res of block.executionResults || []) {
      for (const w of res.writes || []) {
        if (w.op === 'delete') state.delete(w.key);
        else state.set(w.key, w.value, version, res.txId);
      }
    }
    state.flush();
  }

  function scheduleMine() {
    if (mineTimer) return;
    mineTimer = setTimeout(() => {
      mineTimer = null;
      try {
        const before = chain.height;
        mineIfLeader();
        relayToLeader();
        // 非出块节点：等待出块者打包，短时间内主动拉取一次，保证池中交易被及时确认
        if (chain.height === before && !isLeader) {
          setTimeout(() => { p2p.broadcast().then(() => p2p.sync()).catch(() => {}); }, Math.min(900, Math.floor(blockInterval / 2)));
        }
      } catch (e) { log.error(e.stack || e); }
    }, 30);
  }

  /**
   * PoA 轮值出块：若本节点不是下一轮的出块者，把交易池中的交易主动转发给当前轮值的出块节点，
   * 保证客户端连到任意节点提交的交易都能在出块间隔内被打包上链（否则需等到自己出块，交易延迟较大）。
   */
  function relayToLeader() {
    if (!mempool.length) return;
    const leader = expectedLeader(chain.height + 1);
    if (!leader || leader === nodeId) return;
    const txs = mempool.slice();
    for (const tx of txs) {
      const { _endorsement, ...clean } = tx;
      p2p.forwardTx(leader, clean).then((r) => {
        if (r && r.ok) log.debug(`↗ 已将交易 ${tx.txId.slice(0, 12)} 转发给出块节点 ${leader}`);
      }).catch(() => {});
    }
  }

  /** 交易池中已被出块节点打包的交易，从本地池中移除（区块到达时也会清理） */
  function dropMinedFromMempool(txIds) {
    const set = new Set(txIds);
    for (let i = mempool.length - 1; i >= 0; i--) {
      if (set.has(mempool[i].txId)) mempool.splice(i, 1);
    }
  }

  // ---------------------------------------------------------------- P2P
  // 采用 TCP + NDJSON 消息协议（backend/p2p/P2p.js），消息类型见 messages-type.js
  const p2p = new P2PChannel({
    nodeId,
    orgId: org.id,
    port: nodeConf.p2pPort,
    chain,
    peers: cfg.peers.map((p) => ({ id: p.id, name: p.name, p2pPort: p.p2pPort })),
    log,
    onTx: (raw) => { receiveTx(raw, 'p2p'); scheduleMine(); },
    onBlock: (b) => {
      const blk = chain.getBlock(b.index);
      if (blk) {
        applyExecution(blk);
        push({ type: 'block', data: summarizeBlock(blk) });
      }
    },
  });

  // 说明：区块的接收、校验、追加、分叉处理已全部交给 TCP P2P 层
  //        （backend/p2p/P2p.js 的 handleReceivedLatestBlock / handleReceivedBlockchain），
  //        这里不再保留旧的 HTTP 区块接口与孤儿块队列。

  // ---------------------------------------------------------------- 客户端接口
  const app = createServer({ staticDir: cfg.frontendDir, logger: log });

  app.get('/api/health', () => ({ status: 'ok', node: nodeId, org: org.id, height: chain.height, uptime: Date.now() - metrics.startedAt }));

  function nodeInfo() {
    return {
      id: nodeId, name: nodeConf.name, orgId: org.id, orgName: org.name, orgShortName: org.shortName,
      color: org.color, icon: org.icon, roles: org.roles, mspId: org.mspId, region: org.region,
      port: nodeConf.port, p2pPort: nodeConf.p2pPort, addr: nodeConf.addr,
      height: chain.height, latestHash: latestHash(), latestBlockTime: chain.latest.header.timestamp,
      mempool: mempool.length, consensus: cfg.consensus.name,
      peers: p2p.networkStatus(), uptime: Date.now() - metrics.startedAt, version: '1.0.0',
      channels: org.channels, certificateId: org.certificateId,
    };
  }

  function networkSummary() {
    // 只统计本联盟实例内的节点：自身 + 已在线对等节点，以及曾被观察到在线的节点（当前可能已宕机）
    const peers = p2p.networkStatus().filter((p) => p.online || p.lastSeen);
    const selfPeers = p2p.networkStatus().filter((p) => p.online).length;
    const nodes = [
      { id: nodeId, name: nodeConf.name, orgId: org.id, orgName: org.name, orgShortName: org.shortName, color: org.color, port: nodeConf.port, p2pPort: nodeConf.p2pPort, addr: nodeConf.addr, online: true, height: chain.height, hash: latestHash(), neighbors: selfPeers, self: true, mspId: org.mspId },
      ...peers.map((p) => {
        const def = cfg.peers.find((x) => x.id === p.id) || { id: p.id, port: null, addr: p.id };
        const po = cfg.orgs.find((o) => o.id === def.orgId) || { id: def.orgId, name: def.orgId, shortName: def.orgId, color: '#64748b', mspId: '-' };
        return {
          id: p.id, name: p.name || def.name, orgId: def.orgId, orgName: po.name, orgShortName: po.shortName, color: po.color,
          port: def.port, p2pPort: def.p2pPort, addr: def.addr, online: p.online, height: p.height, hash: p.latestHash,
          neighbors: 0, latency: p.latency, self: false, mspId: po.mspId, error: p.error,
        };
      }),
    ];
    const online = nodes.filter((n) => n.online);
    // 每个在线节点都与其他在线节点保持 P2P 连接，邻居数即在线节点数 - 1
    for (const n of nodes) if (!n.self && n.online) n.neighbors = Math.max(0, online.length - 1);
    const maxHeight = online.length ? Math.max(...online.map((n) => n.height)) : chain.height;
    const atMax = online.filter((n) => n.height === maxHeight);
    const hashes = new Set(atMax.map((n) => n.hash));
    return {
      nodes, height: chain.height, blockCount: chain.size, txCount: chain.stats().txCount,
      consistent: hashes.size === 1 && atMax.length > 0, online: online.length, total: nodes.length,
      quorum: Math.floor(nodes.length / 2) + 1,
      blocks: chain.blocks.slice(-15).map(summarizeBlock),
      updatedAt: Date.now(), nextLeader: expectedLeader(chain.height + 1), rotation: activeRotation, genesisRotation: cfg.consensus.rotation,
    };
  }

  app.get('/api/info', () => nodeInfo());
  app.get('/api/network', () => networkSummary());
  app.get('/api/status', () => ({
    node: nodeInfo(), chain: chain.stats(), mempool: mempool.length, peers: p2p.networkStatus(),
    metrics, stateKeys: state.size, wsClients: ws ? ws.size : 0,
    nextLeader: expectedLeader(chain.height + 1), rotation: activeRotation, genesisRotation: cfg.consensus.rotation,
  }));

  app.get('/api/orgs', () => cfg.orgs);
  app.get('/api/channels', () => cfg.channels.map((c) => ({
    ...c,
    blockCount: chain.blocks.filter((b) => b.header.channel === c.name).length,
    txCount: chain.blocks.filter((b) => b.header.channel === c.name).reduce((s, b) => s + b.transactions.length, 0),
  })));
  app.get('/api/meta', () => ({
    networkName: cfg.networkName, title: cfg.title, consensus: cfg.consensus, orgs: cfg.orgs,
    channels: cfg.channels, peers: cfg.peers, ca: cfg.ca, rbac: policyTable(cfg),
    txTypes: TX_TYPE_CN, startedAt: metrics.startedAt,
  }));

  // ---------------- 交易提交
  app.post('/api/tx', ({ body }) => {
    if (!body || !body.tx) throw Object.assign(new Error('请求体需包含 tx'), { status: 400 });
    const res = receiveTx(body.tx, 'local');
    if (res.accepted) {
      p2p.broadcastTx(body.tx).catch(() => {});
      scheduleMine();
    }
    return res;
  });

  /**
   * 以指定业务身份签名并提交交易（相当于业务方 SDK 本地签名后发送）
   * body: { keyId, type, channel, payload }
   */
  app.post('/api/tx/sign', ({ body }) => {
    const { keyId, type, channel, payload } = body || {};
    const keyFile = String(keyId || '').replace(/[^A-Za-z0-9_.-]/g, '');
    const keyPath = path.join(cfg.dataDir, 'keys', `${keyFile}.json`);
    if (!keyId || !fs.existsSync(keyPath)) throw Object.assign(new Error('密钥不存在'), { status: 404 });
    const k = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
    const base = {
      type, channel: channel || cfg.defaultChannel,
      orgId: k.orgId, certificateId: k.certificateId, payload: payload || {}, createdAt: Date.now(),
    };
    base.txId = sha256Hex(stableStringify({ ...base, _n: Math.random() }));
    const { signature } = signTx(base, k.privatePem);
    const tx = { ...base, signature };
    const res = receiveTx(tx, 'api');
    if (res.accepted) {
      p2p.broadcastTx(tx).catch(() => {});
      scheduleMine();
    }
    return { ...res, tx };
  });

  // ---------------- 账本查询
  app.get('/api/blocks', ({ query }) => {
    const limit = Math.min(Number(query.limit || 30), 200);
    const from = query.from !== undefined ? Number(query.from) : Math.max(0, chain.size - limit);
    const to = Math.min(chain.size - 1, from + limit - 1);
    return { total: chain.size, height: chain.height, blocks: chain.range(from, to).map(summarizeBlock).reverse() };
  });

  app.get('/api/block/:number', ({ params }) => {
    const n = params.number === 'latest' ? chain.height : Number(params.number);
    const b = chain.getBlock(n);
    if (!b) throw Object.assign(new Error('区块不存在'), { status: 404 });
    return {
      block: b,
      txLeaves: b.transactions.map((t) => ({ txId: t.txId, leaf: txLeaf(t) })),
      merkleRoot: b.header.txRoot,
    };
  });

  app.get('/api/tx/:txId', ({ params }) => {
    const loc = chain.getTx(params.txId);
    if (!loc) throw Object.assign(new Error('交易不存在'), { status: 404 });
    return { ...loc, typeName: TX_TYPE_CN[loc.tx.type] || loc.tx.type };
  });

  app.get('/api/merkle/:blockNumber/:txId', ({ params }) => {
    const p = chain.merkleProofOf(Number(params.blockNumber), params.txId);
    if (!p) throw Object.assign(new Error('未找到该交易的 Merkle 证明'), { status: 404 });
    return p;
  });

  app.get('/api/ledger', ({ query }) => ({ items: ledger.slice(0, Math.min(Number(query.limit || 50), 200)) }));

  // ---------------- 溯源与存证查询
  app.get('/api/products', ({ query }) => {
    const limit = Math.min(Number(query.limit || 100), 500);
    const items = state.entries('product:').map((e) => ({ ...e.value, version: e.version })).sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
    return { total: state.keys('product:').length, items };
  });

  app.get('/api/trace/:productId', ({ params }) => {
    const t = chaincode.queryTrace(params.productId, getState);
    if (!t) throw Object.assign(new Error('未找到该溯源码'), { status: 404 });
    const pid = params.productId;
    const pick = (prefix, filter) => state.entries(prefix).map((e) => e.value).filter(filter || (() => true));
    const txLocations = {};
    for (const ev of t.events) {
      const loc = chain.getTx(ev.txId);
      if (loc) {
        txLocations[ev.txId] = {
          blockNumber: loc.blockNumber,
          blockHash: loc.blockHash,
          txRoot: chain.getBlock(loc.blockNumber).header.txRoot,
        };
      }
    }
    return {
      ...t,
      certificates: pick('cert:', (c) => c.productId === pid),
      customs: pick('customs:', (c) => c.productId === pid),
      iot: pick(`iot:${pid}:`),
      audits: pick('audit:', (a) => a.productId === pid),
      evidences: pick('evidence:', (e) => e.productId === pid),
      txLocations,
      queriedAt: Date.now(), queriedFrom: nodeId,
    };
  });

  app.get('/api/certificates', () => {
    const items = state.entries('cert:').map((e) => ({ ...e.value, version: e.version })).sort((a, b) => b.createdAt - a.createdAt);
    return { total: items.length, items };
  });

  app.get('/api/evidences', () => {
    const evidences = state.entries('evidence:').map((e) => e.value).sort((a, b) => b.createdAt - a.createdAt);
    const anchors = state.entries('anchor:').map((e) => e.value).sort((a, b) => b.createdAt - a.createdAt);
    const audits = state.entries('audit:').map((e) => e.value).sort((a, b) => b.createdAt - a.createdAt);
    const customs = state.entries('customs:').map((e) => e.value);
    return { total: evidences.length + anchors.length + audits.length + customs.length, evidences, anchors, audits, customs };
  });

  // ---------------- 验真：文件摘要 -> 链上记录
  app.post('/api/verify/hash', ({ body }) => {
    const { sha256, sm3 } = body || {};
    if (!sha256 && !sm3) throw Object.assign(new Error('请提供 sha256 或 sm3 摘要'), { status: 400 });
    const hits = [];
    const scan = (prefix, key, kind, pick) => {
      for (const e of state.entries(prefix)) {
        const d = pick(e.value);
        if (!d) continue;
        const bySha = !!(sha256 && d.sha256 === sha256);
        const bySm3 = !!(sm3 && d.sm3 === sm3);
        if (bySha || bySm3) {
          const loc = chain.getTx(e.value.txId);
          hits.push({
            kind, matchedBy: bySha ? 'SHA-256' : 'SM3', record: e.value,
            blockNumber: loc ? loc.blockNumber : null, blockHash: loc ? loc.blockHash : null,
            stateVersion: e.version,
          });
        }
      }
    };
    scan('cert:', 'cert', '证书存证', (v) => v.digest);
    scan('evidence:', 'evidence', '电子证据', (v) => v.digest);
    scan('anchor:', 'anchor', '批量锚定', (v) => ({ sha256: v.sha256, sm3: v.sm3 }));
    scan('customs:', 'customs', '报关单存证', (v) => v.digest);
    return {
      verified: hits.length > 0,
      hits,
      checkedAgainst: ['证书存证', '电子证据', '批量锚定', '报关单存证'],
      message: hits.length
        ? `验真通过：文件摘要与链上存证一致（${hits[0].kind} · ${hits[0].matchedBy} 匹配 · 区块 #${hits[0].blockNumber}）`
        : '验真失败：联盟链上未找到该文件摘要，文件可能被篡改或从未存证',
    };
  });

  // ---------------- 链审计（篡改检测）
  app.get('/api/audit/chain', ({ query }) => {
    const r = chain.auditChain();
    return query.full === '1' ? r : { ...r, blocks: r.blocks.slice(-20) };
  });

  app.get('/api/audit/consistency', async () => {
    await p2p.broadcast(); // 实时刷新各节点高度与最新哈希，避免读到过期快照
    const me = { id: nodeId, name: nodeConf.name, height: chain.height, hash: latestHash(), self: true };
    const peers = p2p.networkStatus().filter((p) => p.online).map((p) => ({ id: p.id, height: p.height, hash: p.latestHash, self: false }));
    const all = [me, ...peers];
    const maxHeight = Math.max(...all.map((a) => a.height));
    const atMax = all.filter((a) => a.height === maxHeight);
    const consistent = atMax.length > 1 && new Set(atMax.map((a) => a.hash)).size === 1;
    return {
      nodes: all, maxHeight, total: all.length,
      quorum: Math.floor(all.length / 2) + 1, consistent,
      conclusion: consistent
        ? `多副本一致：${atMax.length} 个节点的最新区块哈希完全相同`
        : '存在节点高度/哈希不一致（可能正在同步，或该节点账本被篡改）',
    };
  });

  // ---------------- 演示：篡改与恢复
  function rewriteBlockFile() {
    fs.writeFileSync(chain.blockFile, chain.blocks.map((b) => JSON.stringify(b)).join('\n') + '\n');
  }

  /**
   * 回滚某个区块对世界状态的影响（用于篡改恢复）：
   * 由于本项目采用「出块即执行」的简化模型，篡改区块后本地状态没有变化；
   * 但若攻击者同时改写了状态库，则需要按区块号删除该区块产生的状态版本。
   */
  function revertBlockState(block) {
    let reverted = 0;
    for (const key of state.keys()) {
      const rec = state.record(key);
      if (rec && String(rec.version) === String(block.header.number)) { state.delete(key); reverted++; }
    }
    state.flush();
    return reverted;
  }

  app.post('/api/demo/tamper', ({ body }) => {
    const n = Number((body && body.blockNumber) || Math.max(1, chain.height - 1));
    const field = (body && body.field) || 'tx';
    const original = chain.getBlock(n);
    if (!original) throw Object.assign(new Error('区块不存在'), { status: 404 });
    const block = clone(original);
    let before = null;
    let changed = '';
    if (field === 'txRootOnly') {
      block.header.txRoot = sha256Hex('tampered-' + Date.now());
      changed = 'Merkle 根';
    } else {
      const tx = block.transactions.find((t) => t.type !== 'Genesis') || block.transactions[0];
      const p = tx.payload;
      const key = ['importer', 'destination', 'temperature', 'distributor', 'vessel', 'hsCode', 'quantity']
        .find((k) => p[k] !== undefined) || Object.keys(p).find((k) => typeof p[k] === 'string');
      if (key) {
        before = p[key];
        p[key] = typeof before === 'number' ? before + 999 : `${before}（被篡改）`;
        changed = `交易 ${tx.txId.slice(0, 12)}… 的 ${key} 字段`;
      } else {
        p.__tampered = true;
        changed = '交易载荷';
      }
    }
    chain.blocks[n] = block;
    rewriteBlockFile();
    log.warn(`⚠️  本地账本区块 #${n} 被直接篡改（${changed}），区块头哈希故意保持不变`);
    return {
      ok: true, blockNumber: n, field, changed, before,
      originalHash: original.hash,
      headerHashStillValid: block.header.hash === original.header.hash,
      message: `已直接改写区块 #${n} 的${changed}，但没有重算区块头哈希——这正是攻击者篡改数据库时的典型手法`,
    };
  });

  /** 对等节点的「客户端接口」地址（用于演示页从邻居拉取原始区块） */
  function peerClientUrl(pc) {
    const def = cfg.peers.find((x) => x.id === pc.id);
    return `http://127.0.0.1:${def ? def.port : Number(pc.port) - 1000}`;
  }

  async function repairLedgerFromPeers() {
    const online = p2p.networkStatus().filter((p) => p.online);
    if (!online.length) throw Object.assign(new Error('没有在线对等节点，无法恢复'), { status: 400 });
    const audit = chain.auditChain();
    const broken = audit.blocks.filter((b) => !b.valid).map((b) => b.number);
    if (!broken.length) return { ok: true, repaired: 0, peer: null, restoreKeys: 0, message: '账本本身一致，无需恢复' };
    for (const pc of online) {
      // 1) 从对等节点拉取原始区块
      const diffs = [];
      for (const n of broken) {
        const r = await getJson(peerClientUrl(pc), `/api/block/${n}`, 5000);
        if (r.ok && r.body && r.body.block) diffs.push({ n, block: r.body.block });
      }
      // 2) 逐块选出「自洽且链式正确」的副本：区块自身可通过完整校验，且父哈希与本地链衔接
      const good = diffs.filter(({ n, block: b }) => {
        const local = chain.getBlock(n);
        if (!local) return false;
        // 区块头哈希必须与本地一致（防御 replay 其他高度的区块）
        if (local.header && b.header.hash !== local.header.hash) return false;
        const prev = n === 0 ? null : chain.getBlock(n - 1);
        return !chain.validateBlock(b, prev);
      });
      if (!good.length) continue;
      // 3) 用校验通过的副本替换被篡改区块，并重新执行读写集
      let restoreKeys = 0;
      for (const { n, block: b } of good) {
        restoreKeys += revertBlockState(b);
        chain.blocks[n] = b;
        applyExecution(b);
      }
      rewriteBlockFile();
      chain.rebuildIndex();
      // 4) 把修复后的账本重新广播给其他节点（它们可能已因同步而持有坏副本，或需要重新确认）
      for (const { block: b } of good) p2p.broadcastBlock(b).catch(() => {});
      log.info(`🔧 已从节点 ${pc.id} 恢复 ${good.length} 个被篡改区块，回滚并重建 ${restoreKeys} 个状态键`);
      return { ok: true, repaired: good.length, peer: pc.id, restoreKeys, message: `已从节点 ${pc.id} 的多副本恢复 ${good.length} 个被篡改区块（回滚 ${restoreKeys} 个状态键）：少数服从多数，单点篡改无效` };
    }
    return { ok: false, repaired: 0, peer: null, restoreKeys: 0, message: '无法从对等节点获取到可校验的对应区块，未执行恢复' };
  }

  app.post('/api/demo/repair', () => repairLedgerFromPeers());

  /** 手动同步：向邻居请求最新区块并校验本地账本，发现损坏时用多副本恢复 */
  async function syncLedger() {
    await p2p.broadcast();
    if (typeof p2p.sync === 'function') await p2p.sync().catch(() => {});
    const before = chain.auditChain();
    const repair = before.valid ? null : await repairLedgerFromPeers();
    const after = chain.auditChain();
    return {
      ok: true, node: nodeId, height: chain.height, hash: latestHash(),
      integrity: after.valid, repaired: repair ? repair.repaired : 0,
      message: repair ? repair.message : '账本校验通过，已与邻居同步至最新高度',
      at: Date.now(),
    };
  }

  app.post('/api/node/sync', () => syncLedger());

  /** 对指定成员节点触发一次同步：本节点直接执行，其他节点通过客户端接口代理 */
  app.post('/api/nodes/:id/sync', async ({ params }) => {
    if (params.id === nodeId) return syncLedger();
    const def = cfg.peers.find((p) => p.id === params.id);
    if (!def) throw Object.assign(new Error('节点不存在'), { status: 404 });
    const r = await postJson(`http://127.0.0.1:${def.port}`, '/api/node/sync', {});
    if (!r.ok || !r.body) {
      throw Object.assign(new Error(`节点 ${params.id} 同步失败：${r.error || `HTTP ${r.status}`}`), { status: 502 });
    }
    return r.body;
  });

  // ---------------- P2P 服务
  // 节点的 P2P 通信使用 TCP + NDJSON 消息协议（backend/p2p/P2p.js），
  // 不再占用额外的 HTTP 端口提供 /p2p/* 接口。


  // ---------------------------------------------------------------- 启动 / 停止
  async function start() {
    log.debug('start(): 正在监听端口');
    await new Promise((resolve, reject) => {
      app.server.once('error', reject);
      app.server.listen(nodeConf.port, '127.0.0.1', resolve);
    });
    log.debug(`start(): 客户端端口 ${nodeConf.port} 就绪`);
    // P2P：启动 TCP 服务（老师 P2p.js 的 startServer），并连接联盟内其他节点
    await p2p.start();
    log.debug(`start(): P2P 端口 ${nodeConf.p2pPort} 就绪`);
    ws = new WSServer(app.server);

    // 单进程测试/开发模式下，进程没有其它事件循环引用，需要让服务句柄保持活跃
    // （独立进程部署时多此一举但无害）
    app.server.ref && app.server.ref();

    log.info(`🚀 节点启动 ${org.icon} ${org.name}(${org.id})  客户端端口=${nodeConf.port}  P2P端口=${nodeConf.p2pPort}`);
    log.info(`   加入通道=${org.channels.join(',')}  本地高度=${chain.height}`);

    await new Promise((r) => setTimeout(r, 300));
    await p2p.broadcast(); // 向邻居请求最新区块（P2P 心跳 / 同步）
    // 自适应轮值：只让实际启动的成员参与出块轮转
    await refreshRotation();
    rotationTimer = setInterval(() => { refreshRotation().catch(() => {}); }, 6000);

    if (outbound) {
      log.info('   模式=同步/校验节点（不出块）');
    } else {
      startConsensus();
      log.info(`   共识=PoA 轮值(${activeRotation.join('→')}) 出块间隔=${blockInterval}ms  本轮出块节点=${expectedLeader(chain.height + 1)}`);
    }
    return nodeObj;
  }

  function startConsensus() {
    consensusTimer = setInterval(() => {
      try {
        const leader = expectedLeader(chain.height + 1);
        isLeader = leader === nodeId;
        if (isLeader) mineIfLeader();
        // 非出块节点：定期追块（断线重连、区块广播丢失、并发同步都能自愈）
        if (!isLeader) {
          p2p.broadcast().then(() => p2p.sync()).catch(() => {});
        }
      } catch (e) {
        log.error('出块循环异常: ' + (e.stack || e));
      }
    }, Math.max(400, Math.floor(blockInterval / 2)));
  }

  function stop() {
    if (consensusTimer) clearInterval(consensusTimer);
    if (rotationTimer) clearInterval(rotationTimer);
    p2p.stop();
    try { state.flush(); } catch { /* noop */ }
    try { app.server.close(); } catch { /* noop */ }
  }

  const nodeObj = {
    nodeId, org, nodeConf, chain, state, chaincode, getState, p2p, log, metrics,
    mempool, ledger, receiveTx, endorse, simulate, start, stop, nodeInfo, networkSummary,
    // 供同进程测试/脚本使用的服务端实例
    appServer: () => app.server,
    p2pServer: () => p2p.raw.server,
  };
  // 注意：此处只创建对象、不启动服务，调用方需显式 await node.start()
  return nodeObj;
}

// ------------------------------------------------------------------ 命令行启动（独立进程模式）
if (require.main === module) {
  const args = process.argv.slice(2);
  const argOf = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
  const opts = {
    nodeId: argOf('node', 'node1'),
    interval: argOf('interval', null),
    outbound: args.includes('--outbound'),
    logLevel: argOf('log', 'info'),
  };
  createNode(opts).then((node) => {
    node.start().catch((e) => { console.error(e); process.exit(1); });
    const shutdown = (sig) => {
      node.log.info(`收到 ${sig}，正在关闭节点…`);
      node.stop();
      process.exit(0);
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('uncaughtException', (e) => node.log.error('未捕获异常: ' + (e.stack || e)));
  }).catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { createNode };
