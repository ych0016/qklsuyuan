/**
 * 消息类型常量（与老师的教学项目一致）
 * ------------------------------------------------------------------
 * P2P 节点之间通过 TCP 长连接互相发送 JSON 消息，每条消息以换行符 \n 结尾（NDJSON）。
 * 消息结构：
 *   {
 *     type: 消息类型编号,
 *     data: 消息携带的数据（区块 / 整条链 / 监听端口 ...）
 *   }
 */

const messageType = {
  REQUEST_LATEST_BLOCK: 0,      // 请求最新的区块
  RECEIVE_LATEST_BLOCK: 1,      // 响应最新的区块（将最新的区块发送给请求方）
  REQUEST_LATEST_BLOCKCHAIN: 2, // 请求整个区块链
  RECEIVE_LATEST_BLOCKCHAIN: 3, // 响应整个区块链（将整个区块链发送给请求方）
  HANDSHAKE: 4,                 // 握手消息，交换节点的监听端口信息

  // —— 本联盟链扩展的消息类型（老师基础版本没有，但业务需要）——
  RECEIVE_TRANSACTION: 5,       // 广播一笔新的溯源/存证交易（进交易池）
  RECEIVE_AUDIT: 6,             // 广播审计请求（可选，用于一致性巡检）
};

module.exports = messageType;
