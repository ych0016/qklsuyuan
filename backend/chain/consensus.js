'use strict';
/**
 * PoA（Proof of Authority，权威证明）出块共识
 * ------------------------------------------------------------------
 * 联盟链由 N 个业务方组成，创世配置中固定了出块轮值顺序。
 * 第 h 个区块由轮值表第 (h + offset) % N 个节点头出块，其余节点负责同步与校验。
 *
 * 相比 PoW 挖矿：
 *   - 不需要算力，出块间隔确定（本项目 2s），适合政务/监管类高频业务；
 *   - 只有联盟成员（有证书的组织）能出块，「准入」由创世配置保证；
 *   - 安全性来自「多数派诚实假设」：N 个节点中只要 ≥ N/2+1 诚实，账本即不会分叉。
 */

function expectedLeaderHash(number, peers, offset = 0) {
  if (!peers.length) return null;
  const idx = ((number - 1 + offset) % peers.length + peers.length) % peers.length;
  return peers[idx];
}

/** 轮值表：从第 1 个区块开始的出块顺序 */
function rotationTable(peers, size = 8) {
  return Array.from({ length: size }, (_, i) => peers[i % peers.length]);
}

/**
 * 区块头校验：链式结构 + 轮值 + 时间单调
 * 返回 null 表示合法，否则返回错误描述
 */
function verifyBlockHeader(block, prevBlock, peers, offset = 0) {
  const h = block.header;
  if (!h || h.number !== prevBlock.header.number + 1) return `区块高度不连续: ${h && h.number}`;
  if (h.previousHash !== prevBlock.hash) return 'previousHash 不匹配（存在分叉或被篡改）';
  const expect = expectedLeaderHash(h.number, peers, offset);
  if (expect && h.miner !== expect) return `出块节点 ${h.miner} 不在轮值表位置（应为 ${expect}）`;
  if (h.timestamp < prevBlock.header.timestamp) return '区块时间戳早于父区块';
  return null;
}

module.exports = { expectedLeaderHash, rotationTable, verifyBlockHeader };
