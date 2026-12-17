'use strict';
/**
 * 区块链核心：账本存储 + 区块生成 + 区块校验 + 链同步
 * ------------------------------------------------------------------
 * 每个节点都持有一份完整的账本副本（Blockchain 实例）。
 * 区块结构：
 *   { header: { version, channel, number, previousHash, txRoot, txCount,
 *               timestamp, miner, stateRoot, extraData, hash },
 *     transactions: [ tx... ] }
 */
const fs = require('fs');
const path = require('path');
const { stableStringify, sha256Hex } = require('../lib/util');
const { merkleRoot, merkleProof, verifyMerkleProof } = require('../lib/merkle');
const { verifySignature } = require('../lib/crypto');
// 本地账本持久化（对应老师教学项目的 bendiCunchu.js）
const { syDuquQukuailian, syBaocunQukuailian, zhuijiaQukuai } = require('../p2p/bendiCunchu');

/** 区块头哈希：对除 hash 外的全部头字段签名式哈希 */
function computeBlockHash(header) {
  const { hash, ...rest } = header;
  return sha256Hex(stableStringify(rest));
}

/** 交易在区块中的叶子哈希（Merkle 叶子 = 交易内容摘要） */
function txLeaf(tx) {
  return sha256Hex(stableStringify(tx));
}

class Blockchain {
  /**
   * @param {object} opts { dataDir, genesisPeers, genesis }
   */
  constructor({ dataDir, peers, genesis }) {
    this.dataDir = dataDir;
    this.peers = peers;          // PoA 轮值节点列表（peer id 数组）
    this.genesisConfig = genesis;
    this.blocks = [];
    this.blockFile = path.join(dataDir, 'blocks.ndjson');
    this.txIndex = new Map();    // txId -> { blockNumber, index }
    this.load();
  }

  load() {
    // 兼容旧数据：若存在 JSON 账本（老师项目的存储格式）则先转换
    this.migrateFromJson();
    if (!fs.existsSync(this.blockFile)) return;
    const lines = fs.readFileSync(this.blockFile, 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      let b;
      try { b = JSON.parse(line); } catch { continue; /* 忽略残损行 */ }
      // 严格按高度顺序装载，避免重复/乱序导致账本错乱
      if (b.header.number !== this.blocks.length) continue;
      this.blocks.push(b);
      b.transactions.forEach((tx, i) => this.txIndex.set(tx.txId, { blockNumber: b.header.number, index: i }));
    }
  }

  /** 兼容：把 data/<node>/blocks.json（JSON 数组格式）转换成 NDJSON 追加式账本 */
  migrateFromJson() {
    const jsonFile = path.join(this.dataDir, 'blocks.json');
    if (!fs.existsSync(jsonFile) || fs.existsSync(this.blockFile)) return;
    try {
      const chain = syDuquQukuailian(jsonFile);
      if (!chain || !chain.length) return;
      fs.mkdirSync(this.dataDir, { recursive: true });
      for (const b of chain) zhuijiaQukuai(this.blockFile, b);
      fs.renameSync(jsonFile, `${jsonFile}.bak`);
      console.log(`  ↑ 已将 ${chain.length} 个区块从 blocks.json 迁移到 ${path.basename(this.blockFile)}`);
    } catch (e) {
      console.warn('  迁移旧账本失败：', e.message);
    }
  }

  /**
   * 全量保存账本到本地文件（对应老师的 syBaocunQukuailian）
   * 用于替换整链、篡改恢复等场景；NDJSON 为增量追加，全量快照另存 blocks.full.json
   */
  save() {
    syBaocunQukuailian(path.join(this.dataDir, 'blocks.full.json'), this.blocks, false);
  }

  _append(block, persist = true) {
    this.blocks.push(block);
    block.transactions.forEach((tx, i) => this.txIndex.set(tx.txId, { blockNumber: block.header.number, index: i }));
    if (persist) fs.appendFileSync(this.blockFile, JSON.stringify(block) + '\n');
  }

  get height() { return this.blocks.length - 1; }
  get latest() { return this.blocks[this.blocks.length - 1]; }
  get size() { return this.blocks.length; }

  getBlock(n) {
    const b = this.blocks[n];
    return b || null;
  }

  /** 重建交易索引（替换区块后调用） */
  rebuildIndex() {
    this.txIndex.clear();
    for (const block of this.blocks) {
      block.transactions.forEach((tx, i) => this.txIndex.set(tx.txId, { blockNumber: block.header.number, index: i }));
    }
    return this.txIndex.size;
  }

  getTx(txId) {
    const loc = this.txIndex.get(txId);
    if (!loc) return null;
    const block = this.blocks[loc.blockNumber];
    return { tx: block.transactions[loc.index], blockNumber: loc.blockNumber, index: loc.index, blockHash: block.header.hash };
  }

  range(from, to) {
    return this.blocks.slice(Math.max(0, from), Math.min(this.blocks.length, to + 1));
  }

  /**
   * 生成新区块（PoA 出块节点调用）
   * @param {object[]} txs 已通过背书（验签+RBAC+链码执行）的交易
   * @param {object} opts { miner, channel, stateRoot, timestamp, executionResults }
   */
  proposeBlock(txs, { miner, channel = 'trace-channel', stateRoot = '', timestamp = Date.now(), executionResults = [] }) {
    const prev = this.latest;
    const number = prev.header.number + 1;
    const root = merkleRoot(txs.map(txLeaf));
    const header = {
      version: 1,
      channel,
      networkId: prev.header.networkId,
      number,
      previousHash: prev.header.hash,
      txRoot: root,
      txCount: txs.length,
      timestamp,
      miner,
      stateRoot,
      extraData: '',
    };
    header.hash = computeBlockHash(header);
    const block = {
      header,
      hash: header.hash,       // 兼容字段：与 header.hash 一致
      transactions: txs,
      executionResults,
      blockSize: Buffer.byteLength(JSON.stringify(txs)),
    };
    // 校验自身产物（防御性编程）
    const err = this.validateBlock(block, prev);
    if (err) throw new Error(`生成的区块校验失败: ${err}`);
    this._append(block, true);
    return block;
  }

  /**
   * 校验区块（同步/接收其他节点区块时调用）
   * @returns {string|null} 错误信息，null 表示合法
   */
  /**
   * 校验区块（同步/接收其他节点区块时调用）
   * @param {object} block
   * @param {object|null} prevBlock 父区块；传 null 表示校验创世区块
   * @returns {string|null} 错误信息，null 表示合法
   */
  validateBlock(block, prevBlock) {
    if (!block || !block.header) return '缺少区块头';
    const h = block.header;
    const prev = prevBlock === undefined ? this.latest : prevBlock;
    if (!prev) {
      // 创世区块：只校验自身完整性
      if (h.number !== 0) return '首个区块必须是创世区块';
      if (h.previousHash !== '0'.repeat(64)) return '创世区块的 previousHash 必须为全 0';
    } else {
      if (h.number !== prev.header.number + 1) return `区块高度不连续 (${h.number} != ${prev.header.number + 1})`;
      if (h.previousHash !== prev.header.hash) return 'previousHash 与父区块不匹配';
      if (h.timestamp < prev.header.timestamp) return '时间戳早于父区块';
    }
    if (!Array.isArray(block.transactions)) return '缺少交易列表';
    if (h.txCount !== block.transactions.length) return 'txCount 与交易数量不一致';
    // PoA 轮值校验（创世块由 Orderer 生成，不参与轮值）
    if (this.peers.length && h.number > 0) {
      const expect = this.peers[(h.number - 1) % this.peers.length];
      if (h.miner !== expect) return `出块节点 ${h.miner} 不是本轮值节点 ${expect}`;
    }
    // Merkle 根校验
    const root = merkleRoot(block.transactions.map(txLeaf));
    if (root !== h.txRoot) return 'Merkle 根校验失败（交易被篡改）';
    // 区块哈希
    const calc = computeBlockHash(h);
    if (calc !== h.hash) return '区块哈希校验失败（区块头被篡改）';
    // 交易唯一性（允许跳过自身已存在的交易，便于校验替换场景）
    const seen = new Set();
    for (const tx of block.transactions) {
      if (seen.has(tx.txId)) return `区块内交易重复 ${tx.txId}`;
      seen.add(tx.txId);
      const loc = this.txIndex.get(tx.txId);
      if (loc && loc.blockNumber !== block.header.number) return `交易 ${tx.txId} 已存在于既往区块（防重复上链）`;
    }
    return null;
  }

  /**
   * 追加从其他节点同步来的区块
   * @returns {{ok:boolean, error?:string}}
   */
  appendExternalBlock(block) {
    const err = this.validateBlock(block, this.latest);
    if (err) return { ok: false, error: err };
    this._append(block, true);
    return { ok: true };
  }

  /**
   * 全链完整性校验（「篡改检测」的底层手段）
   * 返回每个区块的校验明细
   */
  auditChain() {
    const results = [];
    let prev = null;
    for (const block of this.blocks) {
      const h = block.header;
      const issues = [];
      const calcHash = computeBlockHash(h);
      if (calcHash !== h.hash) issues.push({ field: 'hash', expect: calcHash, actual: h.hash, message: '区块头哈希与内容不符' });
      if (prev) {
        if (h.previousHash !== prev.header.hash) issues.push({ field: 'previousHash', expect: prev.header.hash, actual: h.previousHash, message: '父哈希断裂' });
        if (h.number !== prev.header.number + 1) issues.push({ field: 'number', actual: h.number, message: '高度不连续' });
      }
      const root = merkleRoot(block.transactions.map(txLeaf));
      if (root !== h.txRoot) issues.push({ field: 'txRoot', expect: h.txRoot, actual: root, message: 'Merkle 根不匹配（交易数据被改动）' });
      results.push({
        number: h.number,
        hash: h.hash,
        previousHash: h.previousHash,
        txCount: block.transactions.length,
        txRoot: h.txRoot,
        calculatedTxRoot: root,
        valid: issues.length === 0,
        issues,
      });
      prev = block;
    }
    const broken = results.filter((r) => !r.valid);
    return {
      height: results.length - 1,
      blocks: results,
      valid: broken.length === 0,
      brokenCount: broken.length,
      checkedAt: Date.now(),
      method: '逐块重算 区块头哈希 + Merkle 根 + 父子指针（篡改任一字节都会导致后续所有区块校验失败）',
    };
  }

  /** 交易 Merkle 证明（SPV 轻节点验证） */
  merkleProofOf(blockNumber, txId) {
    const block = this.getBlock(blockNumber);
    if (!block) return null;
    const index = block.transactions.findIndex((t) => t.txId === txId);
    if (index < 0) return null;
    // 用「账本中存储的原始叶子」构树：即便区块交易被篡改，也能给出被篡改后的根，
    // 再由审计流程发现它不等于区块头中的 txRoot。
    return { block: block.header, ...merkleProof(block.transactions.map(txLeaf), index) };
  }

  /** 统计信息 */
  stats() {
    const channelCount = {};
    let txCount = 0;
    for (const b of this.blocks) {
      for (const tx of b.transactions) {
        txCount++;
        channelCount[tx.channel] = (channelCount[tx.channel] || 0) + 1;
      }
    }
    return {
      height: this.height,
      blockCount: this.blocks.length,
      txCount,
      latestHash: this.latest.header.hash,
      channelCount,
      sizeBytes: fs.existsSync(this.blockFile) ? fs.statSync(this.blockFile).size : 0,
    };
  }
}

module.exports = { Blockchain, computeBlockHash, txLeaf, verifyMerkleProof, verifySignature };
