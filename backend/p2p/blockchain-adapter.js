'use strict';
/**
 * Blockchain 的 P2P 接口适配层
 * ------------------------------------------------------------------
 * 老师的教学项目里 Blockchain.js 提供了这些小工具方法，P2p.js 依赖它们：
 *   blockchain.latestBlock     最新区块
 *   blockchain.get()           取整条链（数组）
 *   blockchain.addBlock(块)     追加一个区块（含校验）
 *   blockchain.isValidChain()  校验本地链是否完整
 *   blockchain.replaceChain()  用邻居的链替换本地链（更长才替换）
 *
 * 本项目的区块链内核是 backend/chain/blockchain.js（不可篡改账本 + PoA + Merkle），
 * 这里把上面这些名字挂到它的原型上，让 P2p.js 可以像老师的项目那样直接调用，
 * 而内部依然走完整的区块校验逻辑（区块头哈希、Merkle 根、父哈希、轮值出块者）。
 */
const { Blockchain, txLeaf, computeBlockHash } = require('../chain/blockchain');
const { merkleRoot } = require('../lib/merkle');

if (!Blockchain.prototype.__p2pAdapter) {
  Blockchain.prototype.__p2pAdapter = true;

  /** 最新区块 */
  Object.defineProperty(Blockchain.prototype, 'latestBlock', {
    get() {
      const b = this.latest;
      if (!b) return null;
      // 对外暴露成老师的区块格式（index / previousHash / hash），保留原始字段
      return { index: b.header.number, ...b, hash: b.header.hash, previousHash: b.header.previousHash };
    },
  });

  /** 取整条链（数组），每项是简化后的区块对象 */
  Blockchain.prototype.get = function get() {
    return this.blocks.map((b) => ({ index: b.header.number, ...b, hash: b.header.hash, previousHash: b.header.previousHash }));
  };

  /**
   * 追加区块（对应老师的 addBlock）
   * 与 appendExternalBlock 等价：先校验父哈希/Merkle 根/区块哈希/轮值出块者，再落账
   * @returns {object} 追加后的区块
   */
  Blockchain.prototype.addBlock = function addBlock(block) {
    // 兼容传入 { index, ... } 或 { header, transactions } 两种格式
    const b = block.header ? block : this.normalizeIncoming(block);
    const res = this.appendExternalBlock(b);
    if (!res.ok) throw new Error(res.error);
    return this.latest;
  };

  /** 把"老师格式"的区块还原成本项目的区块结构 */
  Blockchain.prototype.normalizeIncoming = function normalizeIncoming(raw) {
    const { index, hash, previousHash, ...rest } = raw;
    if (rest.header) return rest;
    const header = {
      version: raw.version || 1,
      channel: raw.channel || 'trace-channel',
      networkId: raw.networkId,
      number: raw.number ?? index,
      previousHash: raw.previousHash,
      txRoot: raw.txRoot || merkleRoot((raw.transactions || []).map(txLeaf)),
      txCount: (raw.transactions || []).length,
      timestamp: raw.timestamp,
      miner: raw.miner,
      stateRoot: raw.stateRoot || '',
      extraData: raw.extraData || '',
    };
    header.hash = raw.headerHash || computeBlockHash(header);
    return { header, hash: header.hash, transactions: raw.transactions || [], executionResults: raw.executionResults || [] };
  };

  /** 校验本地链是否完整（篡改任意区块都会返回 false） */
  Blockchain.prototype.isValidChain = function isValidChain(chain) {
    if (Array.isArray(chain)) return this.jiaoyanQukuailianXiangqing(chain).valid;
    const audit = this.auditChain();
    return audit.valid;
  };

  /**
   * 详细校验整条区块链，返回出错区块索引与原因（对应老师的 jiaoyanQukuailianXiangqing）
   * @param {Array} chain 可选，默认校验本地链
   * @returns {{valid:boolean, invalidIndex:number, reason:string}}
   */
  Blockchain.prototype.jiaoyanQukuailianXiangqing = function jiaoyanQukuailianXiangqing(chain) {
    const blocks = chain || this.blocks;
    if (!Array.isArray(blocks) || blocks.length === 0) {
      return { valid: false, invalidIndex: 0, reason: '区块链为空' };
    }
    // 逐块重新计算哈希 / Merkle 根 / 父子指针
    let prev = null;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (!b || !b.header) {
        return { valid: false, invalidIndex: i, reason: `区块 #${i} 结构不完整` };
      }
      const calc = computeBlockHash(b.header);
      if (calc !== b.header.hash) {
        return { valid: false, invalidIndex: b.header.number, reason: `区块 #${b.header.number} 的哈希与内容不匹配（数据可能被篡改）` };
      }
      const root = merkleRoot((b.transactions || []).map(txLeaf));
      if (root !== b.header.txRoot) {
        return { valid: false, invalidIndex: b.header.number, reason: `区块 #${b.header.number} 的 Merkle 根不匹配（交易数据被篡改）` };
      }
      if (prev) {
        if (prev.header.hash !== b.header.previousHash) {
          return { valid: false, invalidIndex: b.header.number, reason: `区块 #${b.header.number} 的 previousHash 与上一区块不匹配` };
        }
        if (prev.header.number + 1 !== b.header.number) {
          return { valid: false, invalidIndex: b.header.number, reason: `区块 #${b.header.number} 的索引不连续` };
        }
      }
      prev = b;
    }
    return { valid: true, invalidIndex: -1, reason: '区块链校验通过，所有区块完整未被篡改' };
  };

  /** 新链是否比本地链更长（对应老师的 isChainLonger） */
  Blockchain.prototype.isChainLonger = function isChainLonger(chain) {
    return Array.isArray(chain) && chain.length > this.blocks.length;
  };

  /**
   * 出块并上链（对应老师的 mine(data)）
   * 说明：本项目用 PoA 轮值共识，不需要挖矿；这里把「业务数据」打包成一个区块追加。
   *       data 可以是单笔交易数组，也可以是任意业务对象。
   * @param {Array|object} data 交易列表或业务数据
   * @param {string} miner 出块节点
   * @returns {object} 新区块（对外结构）
   */
  Blockchain.prototype.mine = function mine(data, miner) {
    const txs = Array.isArray(data) ? data : [{ type: 'DataTx', channel: this.defaultChannel || 'trace-channel', payload: data, createdAt: Date.now(), txId: require('crypto').randomUUID() }];
    const leader = this.peers[(this.height) % this.peers.length];
    if (miner && leader && miner !== leader) {
      throw new Error(`当前轮值出块者应为 ${leader}，${miner} 无权出块`);
    }
    const block = this.proposeBlock(txs, { miner: miner || leader, channel: txs[0].channel || 'trace-channel' });
    return { index: block.header.number, ...block, hash: block.header.hash, previousHash: block.header.previousHash };
  };

  /** 保存本地账本（对应老师的 baocunBendiQukuailian） */
  Blockchain.prototype.baocunBendiQukuailian = function baocunBendiQukuailian() {
    this.save();
  };

  /** 加载本地账本（对应老师的 jiazaiBendiQukuailian） */
  Blockchain.prototype.jiazaiBendiQukuailian = function jiazaiBendiQukuailian() {
    this.blocks = [];
    this.txIndex.clear();
    this.load();
    return this.blocks.length;
  };

  /**
   * 用邻居的整条链替换本地链（对应老师的 replaceChain）
   * 规则：只有「更长 且 每一块都能通过校验」时才替换；否则保持本地不变
   * @returns {boolean} 是否发生了替换
   */
  Blockchain.prototype.replaceChain = function replaceChain(chain) {
    if (!Array.isArray(chain) || chain.length === 0) return false;
    if (chain.length <= this.blocks.length) return false;
    const incoming = chain.map((b) => (b.header ? b : this.normalizeIncoming(b)));
    // 逐块校验（用独立的临时链实例做校验，避免污染本地账本）
    const tmp = Object.create(Blockchain.prototype);
    tmp.blocks = [];
    tmp.txIndex = new Map();
    tmp.peers = this.peers;
    tmp.genesisConfig = this.genesisConfig;
    tmp.blockFile = this.blockFile;
    tmp.dataDir = this.dataDir;
    for (const b of incoming) {
      const prev = tmp.blocks[tmp.blocks.length - 1] || null;
      const err = tmp.validateBlock(b, prev);
      if (err) throw new Error(`区块 #${b.header.number} 校验失败: ${err}`);
      tmp.blocks.push(b);
    }
    // 替换本地链并重建索引
    this.blocks = incoming;
    this.rebuildIndex();
    return true;
  };
}

module.exports = Blockchain;
