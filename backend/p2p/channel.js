'use strict';
/**
 * P2P 适配层：把老师的 P2p.js（TCP + NDJSON 消息）包装成节点内部使用的接口
 * ------------------------------------------------------------------
 * 节点（node.js）原本调用的是 HTTP 版 P2P 的几个方法，这里在不改变业务代码的前提下，
 * 底层换成老师教学项目里的 TCP P2P 实现：
 *   channel.broadcast()        —— 向邻居请求最新区块（相当于一次握手心跳）
 *   channel.sync()             —— 向邻居请求整条链（本地链异常或落后时用）
 *   channel.broadcastBlock(b)  —— 广播新区块
 *   channel.broadcastTx(tx)    —— 广播新交易
 *   channel.networkStatus()    —— 邻居列表（供前端拓扑图/状态接口）
 */

const PeerToPeer = require('./P2p');
const cfg = require('../lib/config');

class P2PChannel {
  /**
   * @param {object} opts
   *   nodeId    本节点 id
   *   orgId     本节点所属组织
   *   port      P2P 监听端口
   *   chain     Blockchain 实例（需先 require('../p2p/blockchain-adapter')）
   *   peers     邻居配置 [{ id, p2pPort }]
   *   onTx      收到交易时的回调
   *   onBlock   收到区块时的回调
   *   log       日志对象
   */
  constructor({ nodeId, orgId, port, chain, peers, onTx, onBlock, log }) {
    this.nodeId = nodeId;
    this.orgId = orgId;
    this.peers = peers || [];
    this.log = log;
    this.p2p = new PeerToPeer(chain, {
      log,
      onTransaction: (tx) => { if (onTx) onTx(tx); },
      onBlock: (b) => { if (onBlock) onBlock(b); },
      onPeerChange: () => {},
    });
    this.port = port;
    this.chain = chain;
  }

  /** 启动 TCP 服务并连接所有邻居 */
  async start() {
    this.p2p.startServer(this.port);
    await new Promise((r) => setTimeout(r, 150));
    this.p2p.discoverPeers(this.peers.map((p) => ({ host: '127.0.0.1', port: p.p2pPort })));
    this.p2p.startReconnect(4000);
  }

  stop() {
    this.p2p.stop();
  }

  /**
   * 心跳 / 刷新：向所有邻居请求最新区块
   * （返回 Promise 以兼容原有调用方式）
   */
  async broadcast() {
    this.p2p.syncWithPeers();
    await new Promise((r) => setTimeout(r, 120));
    return this.networkStatus();
  }

  /** 向邻居请求整条链（本地链异常/落后时） */
  async sync() {
    if (this.p2p.peers.length === 0) return { ok: true, synced: 0 };
    this.p2p.broadcast(require('./messages').getBlockchain());
    await new Promise((r) => setTimeout(r, 300));
    return { ok: true, synced: 0, height: this.chain.height };
  }

  /** 广播新区块（把自己刚出的块推给邻居） */
  async broadcastBlock(block) {
    this.p2p.broadcast(require('./messages').sendLatestBlock({ index: block.header.number, ...block, hash: block.header.hash, previousHash: block.header.previousHash }));
    return this.networkStatus().map((p) => ({ peer: p.id, accepted: p.online }));
  }

  /** 广播交易 */
  async broadcastTx(tx) {
    this.p2p.broadcastTransaction(tx);
    return this.networkStatus().map((p) => ({ peer: p.id, accepted: p.online }));
  }

  /** 把交易转发给指定节点（PoA 轮值出块需要） */
  async forwardTx(peerId, tx) {
    const target = this.p2p.peers.find((peer) => peer.peerInfo.nodeId === peerId
      || this.peers.find((p) => p.id === peerId && p.p2pPort === Number(peer.peerInfo.port)));
    if (!target) return { ok: false, error: '节点未连接' };
    this.p2p.write(target, require('./messages').sendTransaction(tx));
    return { ok: true };
  }

  /** 邻居状态（兼容旧接口的字段） */
  networkStatus() {
    const list = this.p2p.getPeerList();
    return this.peers.map((p) => {
      const f = list.find((x) => Number(x.port) === Number(p.p2pPort));
      return {
        id: p.id,
        name: p.name,
        online: !!f,
        height: f ? f.height : null,
        latestHash: f ? f.latestHash : null,
        latency: null,
        lastSeen: f ? f.connectedAt : null,
        error: f ? null : '未连接',
        host: f ? f.host : '127.0.0.1',
        port: p.p2pPort,
      };
    });
  }

  /** 底层 PeerToPeer 实例，便于调试 */
  get raw() { return this.p2p; }
}

module.exports = { P2PChannel };
