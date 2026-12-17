'use strict';
/**
 * 权限模型 RBAC（链码层强制鉴权）
 * ------------------------------------------------------------------
 * 每一次上链调用都要经过四要素校验，任何一项不满足都会被链码拒绝，
 * 拒绝记录同样写入「拒绝台账」区块（可追溯谁试图越权）：
 *
 *   ① 通道（Channel）：交易通道必须是该组织加入的通道（通道隔离）
 *   ② 证书（Certificate）：交易携带的证书必须由 CA 签发、有效、未被吊销
 *   ③ 组织（Org）：证书必须属于该组织成员
 *   ④ 角色（Role）：组织的角色集合中必须包含该交易类型所需的角色
 */
const { TX_TYPES } = require('../chain/tx');

/** 各交易类型所需的角色（链码内的「背书/准入策略」） */
const POLICY = {
  [TX_TYPES.PROVENANCE]: ['producer', 'carrier', 'customs', 'distributor'],
  // 官方证书（检疫 / 质检 / 原产地证）只允许联盟链内的第三方检测认证机构签发，
  // 供应商自己无法给自己"盖章"，以此保证可信；EvidenceTx / AnchorTx 是文件摘要锚定，
  // 不是官方证书，任何业务方都可以用。
  [TX_TYPES.CERTIFICATE]: ['certifier'],
  [TX_TYPES.LOGISTICS]: ['carrier', 'customs'],
  [TX_TYPES.CUSTOMS]: ['carrier', 'customs'],
  [TX_TYPES.EVIDENCE]: ['producer', 'exporter', 'carrier', 'customs', 'regulator', 'distributor'],
  [TX_TYPES.ANCHOR]: ['producer', 'exporter', 'carrier', 'customs', 'regulator', 'distributor'],
  [TX_TYPES.AUDIT]: ['regulator', 'customs'],
};

/**
 * @param {object} tx      交易
 * @param {object} ctx     创世配置（channels/orgs/ca）
 * @returns {{ok:boolean, code?:string, reason?:string, role?:string, channelName?:string}}
 */
function authorize(tx, genesis) {
  const channel = genesis.channels.find((c) => c.name === tx.channel);
  if (!channel) return { ok: false, code: 'CHANNEL_NOT_FOUND', reason: `通道 ${tx.channel} 不存在` };

  const cert = (genesis.ca.issued || []).find((c) => c.certificateId === tx.certificateId);
  if (!cert) return { ok: false, code: 'CERT_UNKNOWN', reason: '证书未由 CA 签发' };
  if (cert.revoked) return { ok: false, code: 'CERT_REVOKED', reason: '证书已被吊销' };
  if (cert.orgId !== tx.orgId) return { ok: false, code: 'CERT_ORG_MISMATCH', reason: '证书不属于该组织' };

  const org = genesis.orgs.find((o) => o.id === tx.orgId);
  if (!org) return { ok: false, code: 'ORG_NOT_FOUND', reason: `组织 ${tx.orgId} 不属于联盟` };

  if (!channel.members.includes(org.id)) {
    return { ok: false, code: 'NOT_CHANNEL_MEMBER', reason: `组织 ${org.id} 未加入通道 ${channel.name}` };
  }

  const roles = org.roles || [];
  const required = POLICY[tx.type] || [];
  if (required.length && !roles.some((r) => required.includes(r))) {
    return { ok: false, code: 'ROLE_NOT_ALLOWED', reason: `组织 ${org.shortName}(${org.id}) 的角色 [${roles.join(',')}] 不具备执行 ${tx.type} 的权限（需要：${required.join('/')}）` };
  }
  return {
    ok: true,
    code: 'OK',
    reason: '鉴权通过',
    role: roles[0],
    channelName: channel.name,
    requiredRoles: required,
  };
}

/** 交易类型权限说明（供前端展示业务矩阵） */
function policyTable(genesis) {
  return Object.entries(POLICY).map(([type, roles]) => ({
    type,
    allowedOrgs: genesis.orgs.filter((o) => o.roles.some((r) => roles.includes(r))).map((o) => ({ id: o.id, name: o.name })),
  }));
}

module.exports = { authorize, policyTable, POLICY };
