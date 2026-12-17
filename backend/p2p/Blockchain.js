/**
 * Blockchain 区块链门面（与老师的教学项目对应）
 * ==================================================================
 * 老师的 Blockchain.js 提供这些方法，被 P2p.js / cli.js 直接调用：
 *
 *   ── 查询 ──
 *   latestBlock                          最新区块
 *   get()                                取整条链（数组）
 *   ── 校验 ──
 *   isValidChain(chain?)                 整条链是否合法
 *   jiaoyanQukuailianXiangqing(chain?)   详细校验，返回出错区块与原因
 *   isChainLonger(chain)                 新链是否更长
 *   ── 出块与同步 ──
 *   mine(data)                           出块并上链（本项目用 PoA 轮值，不挖矿）
 *   addBlock(block)                      追加一个外部区块
 *   replaceChain(chain)                  用邻居的链替换本地链
 *   ── 本地持久化 ──
 *   baocunBendiQukuailian()              保存账本到本地
 *   jiazaiBendiQukuailian()              从本地加载账本
 *
 * 本项目的完整账本内核在 backend/chain/blockchain.js（PoA 出块校验、Merkle 证明、
 * 溯源读写集、世界状态），上述方法通过 backend/p2p/blockchain-adapter.js 挂到原型上，
 * 因此可以直接这样用：
 *
 *   const Blockchain = require('./p2p/Blockchain');
 *   const chain = new Blockchain({ dataDir, peers, genesis });
 *   chain.addBlock(block);
 *   chain.isValidChain();
 *
 * 与老师项目的差异（详见 README「为什么联盟链用 PoA 不用 PoW」）：
 *   老师的 mine(data) 需要做 difficulty=3 的工作量证明挖矿；
 *   本项目的 mine(data) 由 PoA 轮值出块，出块确定、无需算力，适合政务监管场景。
 */

require('./blockchain-adapter'); // 给内核挂上 P2P / CLI 需要的兼容方法
const { Blockchain } = require('../chain/blockchain');
const Block = require('./Block');
const bendiCunchu = require('./bendiCunchu');

// 把区块类与本地存储工具挂到类上，方便外部直接使用
Blockchain.Block = Block;
Blockchain.bendiCunchu = bendiCunchu;
Blockchain.fromCore = (b) => Block.fromCore(b);

module.exports = Blockchain;
