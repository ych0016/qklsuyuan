/**
 * P2P 网络层（与老师的教学项目一致：TCP Socket + NDJSON 消息）
 * ==================================================================
 * 设计说明
 * ------------------------------------------------------------------
 * 联盟链里每个业务方（生产方 / 海关 / 物流方 ...）各自运行一个节点，
 * 节点之间通过 TCP 长连接组成 P2P 网络：
 *
 *   ┌──────────┐   TCP   ┌──────────┐   TCP   ┌──────────┐
 *   │  node1   │◄───────►│  node2   │◄───────►│  node3   │
 *   │ 生产方   │         │  海关    │         │ 物流方   │
 *   └──────────┘         └──────────┘         └──────────┘
 *
 * 消息协议（见 messages-type.js）：
 *   HANDSHAKE                 握手，交换各自的监听端口
 *   REQUEST_LATEST_BLOCK      请求最新区块
 *   RECEIVE_LATEST_BLOCK      响应最新区块
 *   REQUEST_LATEST_BLOCKCHAIN 请求整条链
 *   RECEIVE_LATEST_BLOCKCHAIN 响应整条链
 *   RECEIVE_TRANSACTION       广播一笔新交易（进入交易池）
 *
 * 每条消息是「一行 JSON」，用 \n 作为消息边界（NDJSON），
 * 这样 TCP 流里的粘包/半包都能正确处理。
 */

const net = require('net'); // 引入 Node.js 的网络模块，用于创建 TCP 连接
const messageType = require('./messages-type.js'); // 引入消息类型
const Messages = require('./messages.js'); // 引入消息模块
const {
  REQUEST_LATEST_BLOCK,
  RECEIVE_LATEST_BLOCK,
  REQUEST_LATEST_BLOCKCHAIN,
  RECEIVE_LATEST_BLOCKCHAIN,
  HANDSHAKE,
  RECEIVE_TRANSACTION,
  RECEIVE_AUDIT,
} = messageType;

class PeerToPeer {
  /**
   * 构造函数，初始化 P2P 网络
   * @param {object} blockchain 区块链实例（Blockchain.js）
   * @param {object} hooks      业务回调：收到交易 / 节点状态变化时通知节点
   *                            { onTransaction(tx), onPeerChange(peers), log }
   */
  constructor(blockchain, hooks = {}) {
    this.peers = [];                 // 存储已连接的节点（socket）
    this.blockchain = blockchain;    // 引用区块链实例
    this.serverPort = null;          // 存储本节点的监听端口
    this.server = null;              // 存储 TCP 服务实例
    this.hooks = hooks;              // 业务回调
    this.knownPeers = new Set();     // 已知邻居 "host:port"，用于重连
    this.reconnectTimer = null;      // 断线重连定时器
  }

  // ---------------------------------------------------------------- 日志
  log(lvl, msg) {
    if (this.hooks.log && this.hooks.log[lvl]) this.hooks.log[lvl](msg);
    else console.log(msg);
  }

  // ---------------------------------------------------------------- 启动服务
  // 启动服务器监听指定端口
  startServer(port, host = '127.0.0.1') {
    if (this.server) return this.server;
    this.serverPort = port;
    this.server = net.createServer((socket) => {
      this.initConnection(socket);
    });
    this.server.on('error', (err) => {
      this.log('error', `P2P 服务启动失败（端口 ${port}）：${err.message}`);
    });
    this.server.listen(port, host, () => {
      this.log('info', `+++++++++++ P2P 服务已启动，监听端口: ${port}`);
    });
    return this.server;
  }

  // 停止 P2P 服务
  stop() {
    if (this.reconnectTimer) clearInterval(this.reconnectTimer);
    this.closeConnection();
    if (this.server) {
      try { this.server.close(); } catch (err) { /* noop */ }
      this.server = null;
    }
  }

  // 发现对等节点功能（通过启动参数 --peers 或联盟配置指定）
  discoverPeers(peers = []) {
    for (const p of peers) {
      const port = typeof p === 'number' ? p : p.port;
      const host = (typeof p === 'object' && p.host) || '127.0.0.1';
      if (!port || Number(port) === Number(this.serverPort)) continue;
      this.connectToPeer(host, port);
    }
    this.log('info', `发现对等节点 ${this.knownPeers.size} 个：${[...this.knownPeers].join(', ') || '无'}`);
  }

  // 连接到指定的对等节点
  connectToPeer(host, port) {
    const mubiaoDuankou = Number(port);
    if (!host || !Number.isInteger(mubiaoDuankou) || mubiaoDuankou <= 0) {
      throw new Error('无效的节点地址或端口');
    }
    const key = `${host}:${mubiaoDuankou}`;
    this.knownPeers.add(key);

    // 避免重复连接到同一个目标节点
    const yijingLianjie = this.peers.find((peer) => {
      return peer.peerInfo?.host === host && Number(peer.peerInfo?.port) === mubiaoDuankou;
    });
    if (yijingLianjie) {
      this.log('debug', `---------- 节点 ${key} 已连接，跳过重复连接`);
      return;
    }

    const socket = net.connect(mubiaoDuankou, host, () => {
      this.log('info', `+++++++++++ 已连接到邻居节点 ${key}`);
      socket.targetHost = host;
      socket.targetPort = mubiaoDuankou;
      this.initConnection(socket);
    });

    socket.on('error', (err) => {
      this.log('debug', `=-=-=-=-=-=- 连接邻居节点 ${key} 失败: ${err.message}`);
    });
    return socket;
  }

  // 断线重连（节点掉线后自动恢复，联盟链必须保证节点间连接不断）
  startReconnect(intervalMs = 5000) {
    if (this.reconnectTimer) clearInterval(this.reconnectTimer);
    this.reconnectTimer = setInterval(() => {
      for (const key of this.knownPeers) {
        const [host, port] = key.split(':');
        const lianjie = this.peers.find((p) => p.peerInfo?.host === host && Number(p.peerInfo?.port) === Number(port));
        if (!lianjie) this.connectToPeer(host, Number(port));
      }
    }, intervalMs);
    if (this.reconnectTimer.unref) this.reconnectTimer.unref();
  }

  // 关闭所有连接
  closeConnection() {
    this.peers.forEach((peer) => {
      try {
        peer.end();
      } catch (err) {
        this.log('debug', `=-=-=-=-=-=- 关闭连接出错: ${err.message}`);
      }
    });
    this.peers = [];
    this.log('debug', '---------- 所有 P2P 连接已关闭');
  }

  // ---------------------------------------------------------------- 广播与同步
  // 广播最新区块
  broadcastLatest() {
    if (!this.blockchain.latestBlock) return;
    this.broadcast(Messages.sendLatestBlock(this.blockchain.latestBlock));
  }

  // 广播一笔新交易，通知邻居记账
  broadcastTransaction(tx) {
    this.broadcast(Messages.sendTransaction(tx));
  }

  // 主动向已连接节点请求同步（本地链异常时直接请求整链，正常时请求最新块对比）
  syncWithPeers() {
    if (this.peers.length === 0) {
      return false;
    }
    if (!this.blockchain.isValidChain()) {
      this.log('warn', '---------- 本地账本校验未通过，向邻居请求整条区块链');
      this.broadcast(Messages.getBlockchain());
    } else {
      this.broadcast(Messages.getLatestBlock());
    }
    return true;
  }

  // 向所有连接的节点广播消息
  broadcast(message) {
    this.peers.forEach((peer) => {
      this.write(peer, message);
    });
  }

  // 向指定节点发送消息，使用换行符作为消息边界（NDJSON）
  write(peer, message) {
    if (!peer || peer.destroyed || !peer.writable) {
      return;
    }
    peer.write(JSON.stringify(message) + '\n');
  }

  // ---------------------------------------------------------------- 连接管理
  // 初始化新连接
  initConnection(connection) {
    const yicunzai = this.peers.find((peer) => {
      return peer.remoteAddress === connection.remoteAddress && peer.remotePort === connection.remotePort;
    });
    if (yicunzai) {
      return;
    }

    connection.peerInfo = {
      host: connection.targetHost || connection.remoteAddress,
      port: connection.targetPort || connection.remotePort,
      connectedAt: new Date(),
      nodeId: null,        // 握手后由对端告知
      orgId: null,
    };

    this.peers.push(connection);
    this.initMessageHandler(connection);
    this.initErrorHandler(connection);

    // 如果本节点已经启动了服务器，发送握手消息告知对方自己的监听端口
    if (this.serverPort) {
      this.write(connection, Messages.sendHandshake(this.serverPort));
    }

    this.write(connection, Messages.getLatestBlock());
    this.emitPeerChange();
  }

  // 初始化消息处理器（按换行符拆包）
  initMessageHandler(connection) {
    let huancun = ''; // 用于处理 TCP 粘包的数据缓冲区
    connection.on('data', (shuju) => {
      huancun += shuju.toString('utf8');
      const xiaoxiLiebiao = huancun.split('\n');
      // 最后一项可能是不完整的半包，留回缓冲区等待下一次数据
      huancun = xiaoxiLiebiao.pop();

      for (let i = 0; i < xiaoxiLiebiao.length; i++) {
        const hangWenben = xiaoxiLiebiao[i].trim();
        if (!hangWenben) {
          continue;
        }
        try {
          const xiaoxi = JSON.parse(hangWenben);
          this.handleMessage(connection, xiaoxi);
        } catch (err) {
          this.log('warn', `=-=-=-=-=-=- 解析 P2P 消息失败: ${err.message}`);
        }
      }
    });
  }

  // 初始化错误与断开处理器
  initErrorHandler(connection) {
    connection.on('error', (err) => {
      this.log('debug', `=-=-=-=-=-=- P2P 连接异常: ${err.message}`);
      this.peers = this.peers.filter((peer) => peer !== connection);
      this.emitPeerChange();
    });

    connection.on('close', () => {
      const jiedianBiaoshi = `${connection.peerInfo?.host || connection.remoteAddress}:${connection.peerInfo?.port || connection.remotePort}`;
      this.log('debug', `---------- P2P 连接断开: ${jiedianBiaoshi}`);
      this.peers = this.peers.filter((peer) => peer !== connection);
      this.emitPeerChange();
    });
  }

  emitPeerChange() {
    if (this.hooks.onPeerChange) this.hooks.onPeerChange(this.getPeerList());
  }

  // 当前邻居列表（给前端拓扑图 / 状态接口使用）
  getPeerList() {
    return this.peers.map((peer) => ({
      host: peer.peerInfo.host,
      port: peer.peerInfo.port,
      nodeId: peer.peerInfo.nodeId,
      orgId: peer.peerInfo.orgId,
      height: peer.peerInfo.height ?? null,
      latestHash: peer.peerInfo.latestHash ?? null,
      connectedAt: peer.peerInfo.connectedAt,
    }));
  }

  // ---------------------------------------------------------------- 消息处理
  // 处理接收到的消息
  handleMessage(peer, message) {
    switch (message.type) {
      case HANDSHAKE:
        if (message.data && message.data.port) {
          peer.peerInfo.port = message.data.port;
          peer.peerInfo.nodeId = message.data.nodeId || peer.peerInfo.nodeId;
          peer.peerInfo.orgId = message.data.orgId || peer.peerInfo.orgId;
          this.log('info', `+++++++++++ 收到握手信息，节点 ${message.data.nodeId || ''} 端口更新为 ${message.data.port}`);
        }
        break;
      case REQUEST_LATEST_BLOCK:
        this.write(peer, Messages.sendLatestBlock(this.blockchain.latestBlock));
        break;
      case REQUEST_LATEST_BLOCKCHAIN:
        this.write(peer, Messages.sendBlockchain(this.blockchain.get()));
        break;
      case RECEIVE_LATEST_BLOCK:
        this.handleReceivedLatestBlock(message, peer);
        break;
      case RECEIVE_LATEST_BLOCKCHAIN:
        this.handleReceivedBlockchain(message);
        break;
      case RECEIVE_TRANSACTION:
        if (this.hooks.onTransaction && message.data) {
          this.hooks.onTransaction(message.data);
        }
        break;
      case RECEIVE_AUDIT:
        this.write(peer, Messages.sendBlockchain(this.blockchain.get()));
        break;
      default:
        this.log('warn', `=-=-=-=-=-=- 收到未知消息类型: ${message.type}`);
    }
  }

  // 处理接收到的最新区块
  handleReceivedLatestBlock(message, peer) {
    const chuanruQukuai = message.data;
    const bendiZuixinQukuai = this.blockchain.latestBlock;
    if (!chuanruQukuai) {
      return;
    }
    // 记录对端状态，供前端拓扑展示
    peer.peerInfo.height = chuanruQukuai.index;
    peer.peerInfo.latestHash = chuanruQukuai.hash;

    const bendiLianYouxiao = this.blockchain.isValidChain();

    // 若本地链已被篡改失效，直接向邻居请求整条合法链进行纠偏恢复
    if (!bendiLianYouxiao) {
      this.log('warn', '---------- 检测到本地账本异常，向邻居请求整条区块链恢复');
      this.write(peer, Messages.getBlockchain());
      return;
    }

    // 本地链有效且对方最新块与本地完全一致时直接忽略
    if (chuanruQukuai.hash === bendiZuixinQukuai.hash) {
      return;
    }

    // 刚好可接在本地链末尾
    if (bendiZuixinQukuai.hash === chuanruQukuai.previousHash) {
      try {
        this.blockchain.addBlock(chuanruQukuai);
        this.log('info', `📥 接收区块 #${chuanruQukuai.index} from ${peer.peerInfo.nodeId || peer.peerInfo.host}`);
        // 收到新区块后继续向其他邻居转播，让整个联盟链尽快收敛
        this.broadcastLatest();
        if (this.hooks.onBlock) this.hooks.onBlock(chuanruQukuai);
      } catch (err) {
        this.log('warn', `=-=-=-=-=-=- 同步追加区块失败: ${err.message}`);
      }
      return;
    }

    // 对方链更长，或同高度但哈希不同（分叉或本地账本异常），请求整条链对比
    if (chuanruQukuai.index >= bendiZuixinQukuai.index) {
      this.log('info', '---------- 检测到链状态差异，向邻居请求整条区块链同步');
      this.write(peer, Messages.getBlockchain());
    }
  }

  // 处理接收到的整个区块链
  handleReceivedBlockchain(message) {
    const chuanruLian = message.data;
    if (!Array.isArray(chuanruLian) || chuanruLian.length === 0) {
      return;
    }

    try {
      const shifouTihuan = this.blockchain.replaceChain(chuanruLian);
      if (!shifouTihuan) {
        this.log('debug', '---------- 收到的区块链不比本地更长，保持当前链不变');
      } else {
        this.log('info', `🔁 已用邻居的区块链替换本地链，当前高度 ${chuanruLian.length - 1}`);
        if (this.hooks.onBlock) this.hooks.onBlock(this.blockchain.latestBlock);
      }
    } catch (err) {
      this.log('warn', `=-=-=-=-=-=- 拒绝无效的外部区块链: ${err.message}`);
    }
  }
}

module.exports = PeerToPeer;
