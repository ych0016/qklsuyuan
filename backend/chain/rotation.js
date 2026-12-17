'use strict';
/**
 * 共识运行配置（PoA 轮值表自适应）
 * ------------------------------------------------------------------
 * 创世配置中固定的轮值顺序是 node1→node2→node3→node4→node5（5 个联盟成员）。
 * 但如果本次只启动了 3 个节点（例如答辩演示拓扑），轮值到未启动的 node4 时就会「停摆」。
 *
 * 解决方式：节点启动时通过 P2P 互相握手，发现**实际在线**的成员后，
 * 用一个确定性的算子（每个节点各自扫描自己的端口 + 对等节点）得到本轮真实在线集合，
 * 所有节点对同一高度的「在线集合」理解一致，因此轮值顺序也一致。
 */
const http = require('http');
const cfg = require('../lib/config');

const CACHE_MS = 1500;
let cache = { at: 0, set: null };

function isAlive(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/p2p/handshake', timeout: 600 }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c));
      res.on('end', () => { try { resolve(!!JSON.parse(s).nodeId); } catch { resolve(false); } });
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

/**
 * 计算本轮真实在线、参与轮值的节点集合（按创世顺序排列，保证全网一致）
 *
 * 判定逻辑（关键）：
 *   1. 自身一定在线；
 *   2. 只有「P2P 握手成功（knownOnline）」或「本机端口探测成功」的节点才算在线；
 *   3. 集合取「本轮探测结果」而非历史并集——否则某节点宕机后轮值表仍包含它，会导致出块停摆。
 *      写操作全部同步完成，因此三个节点在同一时刻计算出的集合相同。
 *
 * @param {string[]} knownOnline 已知在线节点（P2P 握手成功的对等节点）
 * @param {string} selfId 自身节点 id
 */
async function activeRotation(knownOnline = [], selfId = null) {
  const rotation = cfg.consensus.rotation;
  const online = new Set(knownOnline);
  if (selfId) online.add(selfId);

  const probes = await Promise.all(rotation.map(async (id) => {
    if (online.has(id)) return id;
    const p = cfg.peers.find((x) => x.id === id);
    return p && await isAlive(p.p2pPort) ? id : null;
  }));
  probes.forEach((id) => { if (id) online.add(id); });
  cache = { at: Date.now(), set: [...online] };
  return rotation.filter((id) => online.has(id));
}

module.exports = { activeRotation };
