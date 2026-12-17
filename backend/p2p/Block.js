/**
 * Block 区块类（与老师的教学项目对应）
 * ==================================================================
 * 一个区块由「区块头」和「区块体（交易列表）」组成：
 *
 *   {
 *     index        区块高度（从 0 的创世区块开始）
 *     previousHash 上一个区块的哈希 —— 正是它把区块串成不可篡改的链
 *     hash         本区块哈希 = SHA256(除 hash 外的全部区块头字段)
 *     timestamp    出块时间
 *     miner        出块节点（PoA 轮值出块者）
 *     txRoot       Merkle 根 —— 区块体内所有交易的指纹
 *     transactions 交易列表（溯源事件 / 证书 / 报关单 ...）
 *   }
 *
 * 说明：本项目的区块实现分为「简化视图」与「完整内核」两层：
 *   - Block（本文件）：对外/教学使用的简化视图，字段与老师项目一致
 *   - backend/chain/blockchain.js：真正的内核，含读写集、状态根、轮值校验等完整逻辑
 * 二者通过 toBlockView() 互转，保证 P2P 消息与业务逻辑使用同一套区块语义。
 */

const crypto = require('crypto');
const { stableStringify } = require('../lib/util');
const { merkleRoot } = require('../lib/merkle');

/** 计算区块哈希：对除 hash 外的全部字段做确定性序列化后取 SHA-256 */
function calculateHash(block) {
  const { hash, ...rest } = block;
  return crypto.createHash('sha256').update(stableStringify(rest)).digest('hex');
}

class Block {
  /**
   * @param {object} opts
   *   { index, previousHash, transactions, timestamp, miner, txRoot, channel, networkId, stateRoot, extraData }
   */
  constructor(opts = {}) {
    this.index = opts.index ?? 0;
    this.previousHash = opts.previousHash ?? '0'.repeat(64);
    this.transactions = opts.transactions ?? [];
    this.timestamp = opts.timestamp ?? Date.now();
    this.miner = opts.miner ?? 'Orderer';
    this.channel = opts.channel ?? 'trace-channel';
    this.networkId = opts.networkId ?? null;
    this.stateRoot = opts.stateRoot ?? '';
    this.extraData = opts.extraData ?? '';
    this.txRoot = opts.txRoot ?? merkleRoot(this.transactions.map(txFingerprint));
    this.hash = opts.hash ?? calculateHash(this.toJSON(false));
  }

  /** 交易指纹：用作 Merkle 树的叶子 */
  static txFingerprint = txFingerprint;

  /** 重新计算并更新哈希（出块时使用） */
  computeHash() {
    this.hash = calculateHash(this.toJSON(false));
    return this.hash;
  }

  /** 转成纯对象（hash=true 时包含 hash 字段） */
  toJSON(includeHash = true) {
    const obj = {
      index: this.index,
      previousHash: this.previousHash,
      timestamp: this.timestamp,
      miner: this.miner,
      channel: this.channel,
      networkId: this.networkId,
      txRoot: this.txRoot,
      txCount: this.transactions.length,
      stateRoot: this.stateRoot,
      extraData: this.extraData,
    };
    return includeHash ? { ...obj, hash: this.hash } : obj;
  }

  /** 校验区块自身是否合法（哈希是否与内容一致） */
  isValid() {
    return calculateHash(this.toJSON(false)) === this.hash;
  }

  /**
   * 把本项目的完整区块对象（chain/blockchain.js 产生的结构）转成 Block 简化视图
   * 区间：{ header: { number, previousHash, hash, txRoot, ... }, transactions: [...] }
   */
  static fromCore(coreBlock) {
    if (!coreBlock) return null;
    if (coreBlock instanceof Block) return coreBlock;
    if (!coreBlock.header) {
      // 已经是简化格式
      return new Block({
        index: coreBlock.index ?? coreBlock.number,
        previousHash: coreBlock.previousHash,
        transactions: coreBlock.transactions || [],
        timestamp: coreBlock.timestamp,
        miner: coreBlock.miner,
        txRoot: coreBlock.txRoot,
        hash: coreBlock.hash,
      });
    }
    const h = coreBlock.header;
    return new Block({
      index: h.number,
      previousHash: h.previousHash,
      transactions: coreBlock.transactions || [],
      timestamp: h.timestamp,
      miner: h.miner,
      channel: h.channel,
      networkId: h.networkId,
      txRoot: h.txRoot,
      stateRoot: h.stateRoot || '',
      extraData: h.extraData || '',
      hash: h.hash,
    });
  }

  /** 把 Block 简化视图还原成本项目完整区块结构（用于写回账本） */
  toCore() {
    return {
      header: {
        version: 1,
        channel: this.channel,
        networkId: this.networkId,
        number: this.index,
        previousHash: this.previousHash,
        txRoot: this.txRoot,
        txCount: this.transactions.length,
        timestamp: this.timestamp,
        miner: this.miner,
        stateRoot: this.stateRoot,
        extraData: this.extraData,
        hash: this.hash,
      },
      transactions: this.transactions,
    };
  }
}

/** 交易指纹函数：与 Merkle 树、区块校验保持一致 */
function txFingerprint(tx) {
  return crypto.createHash('sha256').update(stableStringify(tx)).digest('hex');
}

module.exports = Block;
