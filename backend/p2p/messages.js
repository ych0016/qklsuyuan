/**
 * 消息构造器（与老师的教学项目一致）
 * ------------------------------------------------------------------
 * 所有 P2P 消息都由这里的静态方法生成，保证消息格式统一：
 *   Messages.sendLatestBlock(block) -> { type: RECEIVE_LATEST_BLOCK, data: block }
 */

const messageType = require('./messages-type.js');
const {
  REQUEST_LATEST_BLOCK,
  RECEIVE_LATEST_BLOCK,
  REQUEST_LATEST_BLOCKCHAIN,
  RECEIVE_LATEST_BLOCKCHAIN,
  HANDSHAKE,
  RECEIVE_TRANSACTION,
  RECEIVE_AUDIT,
} = messageType;

class Messages {
  // 请求最新区块的消息函数
  static getLatestBlock() {
    return {
      type: REQUEST_LATEST_BLOCK,
    };
  }

  // 响应最新区块的消息函数（将最新的区块发送给请求方）
  static sendLatestBlock(block) {
    return {
      type: RECEIVE_LATEST_BLOCK,
      data: block,
    };
  }

  // 请求整个区块链的消息函数
  static getBlockchain() {
    return {
      type: REQUEST_LATEST_BLOCKCHAIN,
    };
  }

  // 响应整个区块链的消息函数（将整个区块链发送给请求方）
  static sendBlockchain(blockchain) {
    return {
      type: RECEIVE_LATEST_BLOCKCHAIN,
      data: blockchain,
    };
  }

  // 发送握手消息，包含本节点的监听端口
  static sendHandshake(port) {
    return {
      type: HANDSHAKE,
      data: { port },
    };
  }

  // 广播一笔新交易（溯源事件 / 证书存证 / 报关单 ...）
  static sendTransaction(tx) {
    return {
      type: RECEIVE_TRANSACTION,
      data: tx,
    };
  }

  // 请求对端做一次账本一致性巡检
  static requestAudit() {
    return {
      type: RECEIVE_AUDIT,
    };
  }
}

module.exports = Messages;
