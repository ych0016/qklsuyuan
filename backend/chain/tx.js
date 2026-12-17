'use strict';
/**
 * 交易（Transaction）构造与规范化
 * ------------------------------------------------------------------
 * 一笔交易的完整生命周期：
 *   1. 业务方 SDK 构造交易（类型 / 通道 / 身份证书 / 业务载荷 / 时间戳）
 *   2. 依据「除签名外的全部字段」做确定性哈希，得到 digest
 *   3. 用业务方私钥对 digest 签名（DER hex）
 *   4. 广播到 P2P 网络，节点验签后进入交易池 Mempool
 *   5. PoA 节点打包出块，链码执行，世界状态更新
 */
const crypto = require('crypto');
const { stableStringify, sha256Hex, clone } = require('../lib/util');

const TX_TYPES = {
  PROVENANCE: 'ProvenanceTx', // 全链路溯源事件（生产/出口/装运/报关/运输/清关/仓储/分销）
  CERTIFICATE: 'CertificateTx', // 资质/检验检疫证书存证
  LOGISTICS: 'LogisticsTx',   // 物流温湿度等 IoT 数据存证
  CUSTOMS: 'CustomsTx',       // 海关报关单存证
  EVIDENCE: 'EvidenceTx',     // 一般电子证据存证（合同、发票、原产地证、检测报告）
  ANCHOR: 'AnchorTx',         // 批量锚定：一次上链锚定多份文件摘要
  AUDIT: 'AuditTx',           // 监管抽检 / 稽查结论存证
};

const TX_TYPE_CN = {
  Genesis: '创世交易',
  ProvenanceTx: '溯源事件',
  CertificateTx: '证书存证',
  LogisticsTx: '物流数据存证',
  CustomsTx: '海关报关存证',
  EvidenceTx: '电子证据存证',
  AnchorTx: '批量锚定存证',
  AuditTx: '监管稽查存证',
};

/**
 * 规范化交易：补齐默认值。
 * 但**不得修改已签名交易的内容**——签名是对「除 signature 外的全部字段」的哈希，
 * 任何字段变化都会导致验签失败（这正是区块链不可否认性的来源）。
 */
function normalizeTx(raw) {
  const tx = clone(raw);
  delete tx.digest;
  if (!tx.txId) tx.txId = sha256Hex(stableStringify({ ...tx, _nonce: Math.random() }));
  if (!tx.createdAt) tx.createdAt = Date.now();
  return tx;
}

/**
 * 校验交易结构是否合法（结构层面，不涉及业务语义）
 */
function validateTxShape(tx) {
  const errors = [];
  if (!tx || typeof tx !== 'object') return ['交易必须为对象'];
  if (!tx.txId || typeof tx.txId !== 'string') errors.push('缺少 txId');
  if (!tx.type) errors.push('缺少交易类型 type');
  if (!tx.channel || typeof tx.channel !== 'string') errors.push('缺少通道 channel');
  if (!tx.orgId || typeof tx.orgId !== 'string') errors.push('缺少组织 orgId');
  if (!tx.certificateId || typeof tx.certificateId !== 'string') errors.push('缺少证书 certificateId');
  if (!tx.payload || typeof tx.payload !== 'object') errors.push('缺少业务载荷 payload');
  if (!tx.signature || typeof tx.signature !== 'string') errors.push('缺少数字签名 signature');
  if (typeof tx.createdAt !== 'number' || !Number.isFinite(tx.createdAt)) errors.push('createdAt 时间戳非法');
  // 时间戳防重放：交易时间不能超过当前 5 分钟，也不能早于 24 小时
  const now = Date.now();
  if (Number.isFinite(tx.createdAt)) {
    if (tx.createdAt - now > 5 * 60 * 1000) errors.push('交易时间戳超前（疑似重放攻击）');
    if (now - tx.createdAt > 24 * 60 * 60 * 1000) errors.push('交易已过期');
  }
  return errors;
}

module.exports = { TX_TYPES, TX_TYPE_CN, normalizeTx, validateTxShape };
