'use strict';
/**
 * 联盟链初始化脚本
 * ------------------------------------------------------------------
 * 1. 生成 6 个联盟成员组织的密钥对（私钥只在本地 keys/ 目录，不入链）
 * 2. 组成 3 个核心业务方节点 + 3 个扩展节点，形成 PoA 轮值联盟链
 *    核心 3 方：供应商（node1） / 海关（node2） / 物流（node3）
 *    扩展 3 方：进口商（node4） / 联盟运营（node5） / 检测机构（node6）
 * 3. 定义 2 条通道：trace-channel（跨境商品溯源）、audit-channel（监管审计）
 * 4. 生成创世配置 config/genesis.json 与各节点创世区块
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { sha256Hex } = require('../backend/lib/util');
const { publicKeyHex } = require('../backend/lib/crypto');
const { buildGenesis, GENESIS_TS } = require('../backend/chain/genesis');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const KEYS = path.join(DATA, 'keys');
const GENESIS_FILE = path.join(ROOT, 'config', 'genesis.json');

const ORGS = [
  {
    id: 'producer', mspId: 'ProducerMSP', name: '海南奇珍生态农业有限公司', shortName: '供应商', enName: 'Hainan Qizhen Eco-Agriculture',
    roles: ['producer', 'exporter'], color: '#16a34a', icon: '🌴', region: '海南三亚',
    desc: '热带农产品供应商，负责生产登记、收储与出口申报',
  },
  {
    id: 'customs', mspId: 'CustomsMSP', name: '洋浦海关', shortName: '海关', enName: 'Yangpu Customs',
    roles: ['customs', 'regulator'], color: '#2563eb', icon: '🛃', region: '海南洋浦',
    desc: '口岸监管机构，负责报关申报、查验放行、稽查抽检',
  },
  {
    id: 'shipping', mspId: 'ShippingMSP', name: '中远海运物流有限公司', shortName: '物流', enName: 'COSCO Shipping Logistics',
    roles: ['carrier'], color: '#ea580c', icon: '🚢', region: '上海/洋浦',
    desc: '国际运输与保税仓储服务商，负责装运、在途冷链监测、保税仓储',
  },
  {
    id: 'importer', mspId: 'ImporterMSP', name: 'TradeMax Pte. Ltd.', shortName: '进口商', enName: 'TradeMax Pte. Ltd.',
    roles: ['distributor'], color: '#7c3aed', icon: '🏬', region: '新加坡',
    desc: '境外进口/分销企业，负责分销零售环节的上链',
  },
  {
    id: 'lab', mspId: 'LabMSP', name: '海南省农产品质量检测中心', shortName: '检测机构', enName: 'Hainan Agri-Product Quality Testing Center',
    roles: ['certifier'], color: '#d97706', icon: '🧪', region: '海口',
    desc: '第三方农产品检测认证机构，联盟链内唯一具备签发官方检疫 / 质检证书的角色',
  },
  {
    id: 'admin', mspId: 'AdminMSP', name: '自贸港区块链运营中心', shortName: '联盟运营', enName: 'FTZ Blockchain Ops Center',
    roles: ['regulator'], color: '#0891b2', icon: '🏛️', region: '海口',
    desc: '联盟链运营与监管方，负责通道管理、跨通道监管审计',
  },
];

// 联盟链节点：3 个核心业务方 + 3 个扩展节点
const PEERS = [
  { id: 'node1', name: '供应商节点', orgId: 'producer', port: 7201, p2pPort: 8201, addr: 'peer0.producer.ftz' },
  { id: 'node2', name: '海关节点', orgId: 'customs', port: 7202, p2pPort: 8202, addr: 'peer0.customs.ftz' },
  { id: 'node3', name: '物流节点', orgId: 'shipping', port: 7203, p2pPort: 8203, addr: 'peer0.shipping.ftz' },
  { id: 'node4', name: '进口商节点', orgId: 'importer', port: 7204, p2pPort: 8204, addr: 'peer0.importer.ftz' },
  { id: 'node5', name: '联盟运营节点', orgId: 'admin', port: 7205, p2pPort: 8205, addr: 'peer0.admin.ftz' },
  { id: 'node6', name: '检测机构节点', orgId: 'lab', port: 7206, p2pPort: 8206, addr: 'peer0.lab.ftz' },
];

const CHANNELS = [
  {
    name: 'trace-channel', title: '跨境商品溯源通道', type: 'trace',
    desc: '自贸港跨境商品全链路溯源：生产 → 收储 → 出口 → 装运 → 运输 → 报关 → 放行 → 仓储 → 分销',
    members: ['producer', 'customs', 'shipping', 'importer', 'lab'],
    msp: ['ProducerMSP', 'CustomsMSP', 'ShippingMSP', 'ImporterMSP', 'LabMSP'],
    color: '#0ea5e9',
  },
  {
    name: 'audit-channel', title: '监管审计通道', type: 'audit',
    desc: '监管专线通道：稽查抽检、跨通道一致性审计、检测机构资质审计，仅海关 / 联盟运营 / 检测机构可见',
    members: ['customs', 'admin', 'producer', 'shipping', 'lab'],
    msp: ['CustomsMSP', 'AdminMSP', 'ProducerMSP', 'ShippingMSP', 'LabMSP'],
    color: '#8b5cf6',
  },
];

function makeKey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
  return { pem, pubPem, hex: publicKeyHex(pem) };
}

function main() {
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(KEYS, { recursive: true });

  const issued = [];
  // CA 根证书
  const caRoot = sha256Hex('FTZ-Chain-CA').slice(0, 40).toUpperCase();
  const ca = {
    name: 'FTZ-Chain 联盟根 CA（基于 secp256k1 的证书签发机构）',
    rootFingerprint: caRoot,
    algorithm: 'ECDSA secp256k1 / SHA-256',
    describe: '证书由 CA 统一签发，节点通过创世配置中的 MSP 校验交易证书',
    issued,
  };
  // CA 自身
  const caKey = makeKey();
  issued.push({ certificateId: 'ca.org.ftz', name: '联盟根 CA', orgId: 'admin', roles: ['ca'], issuer: null, publicKey: caKey.hex, validFrom: GENESIS_TS, validUntil: GENESIS_TS + 10 * 365 * 864e5, revoked: false, ca: true });

  // 各组织密钥
  const keyIndex = {};
  const orgOut = ORGS.map((o) => {
    const primary = makeKey();
    const certId = `FKey-${primary.hex.slice(0, 40).toUpperCase()}`;
    const memberKeyId = `${o.id}-key1`;
    fs.writeFileSync(path.join(KEYS, `${memberKeyId}.json`), JSON.stringify({
      keyId: memberKeyId, orgId: o.id, orgName: o.name, certificateId: certId,
      mspId: o.mspId, roles: o.roles, privatePem: primary.pem, publicPem: primary.pubPem,
      publicKey: primary.hex, issuedAt: GENESIS_TS,
    }, null, 2));
    issued.push({
      certificateId: certId, name: `${o.name} 主身份证书`, orgId: o.id, roles: o.roles,
      issuer: caRoot, publicKey: primary.hex, validFrom: GENESIS_TS, validUntil: GENESIS_TS + 5 * 365 * 864e5, revoked: false,
    });
    keyIndex[o.id] = { keyId: memberKeyId, certificateId: certId, publicKey: primary.hex };
    return {
      ...o, certificateId: certId, publicKey: primary.hex, keyId: memberKeyId,
      channels: CHANNELS.filter((c) => c.members.includes(o.id)).map((c) => c.name),
      desc: o.desc,
    };
  });

  // 被吊销证书样例（用于前端演示「证书失效后交易被拒绝」）
  const rogue = makeKey();
  const rogueCert = `FKey-${rogue.hex.slice(0, 40).toUpperCase()}`;
  issued.push({
    certificateId: rogueCert, name: '已吊销的旧身份证书（演示：证书吊销后交易被拒）', orgId: 'shipping', roles: ['carrier'],
    issuer: caRoot, publicKey: rogue.hex, validFrom: GENESIS_TS, validUntil: GENESIS_TS + 365 * 864e5, revoked: true,
  });

  const peers = PEERS.map((p) => {
    const o = orgOut.find((x) => x.id === p.orgId);
    return { ...p, mspId: o.mspId, orgName: o.name, orgShortName: o.shortName, color: o.color, icon: o.icon, certificateId: o.certificateId };
  });

  const consensus = {
    name: 'PoA', nameCn: '权威证明',
    intervalMs: 2000, maxTxPerBlock: 100,
    rotation: PEERS.map((p) => p.id),
    rotationDesc: '按创世配置固定轮值出块，只有联盟成员可出块；任意多数节点（≥N/2+1）诚实即可保证账本不被篡改',
  };

  const genesisCfg = {
    networkName: 'FTZ-Chain',
    title: '自贸港跨境商品溯源与存证联盟链',
    version: '1.1.0',
    createdAt: GENESIS_TS,
    consensus, peers, orgs: orgOut, channels: CHANNELS, ca,
  };

  // 生成创世区块并写入每个节点目录
  const genesisBlock = buildGenesis({
    peers, orgs: orgOut, channels: CHANNELS,
    consensus: { name: 'PoA', intervalMs: consensus.intervalMs, maxTxPerBlock: consensus.maxTxPerBlock },
  });

  fs.mkdirSync(path.dirname(GENESIS_FILE), { recursive: true });
  fs.writeFileSync(GENESIS_FILE, JSON.stringify(genesisCfg, null, 2));

  for (const p of PEERS) {
    const dir = path.join(DATA, p.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'blocks.ndjson'), JSON.stringify(genesisBlock) + '\n');
    fs.writeFileSync(path.join(dir, 'genesis-block.json'), JSON.stringify(genesisBlock, null, 2));
  }
  fs.writeFileSync(path.join(DATA, 'genesis-block.json'), JSON.stringify(genesisBlock, null, 2));

  fs.writeFileSync(path.join(DATA, 'demo-keys.json'), JSON.stringify({
    ogKey: { keyId: 'shipping-key1', orgId: 'shipping', note: '物流方主私钥（泄露用于伪造行为）' },
    rogueCert,
    hint: '演示「越权交易被拒」时，用物流方私钥以供应商名义签名，节点验签失败',
  }, null, 2));

  console.log('✅ 联盟链初始化完成');
  console.log(`   联盟成员：${orgOut.map((o) => `${o.shortName}(${o.id})`).join('、')}`);
  console.log(`   节点数量：${peers.length} 个（${peers.map((p) => p.id).join(',')}）`);
  console.log(`   通道：${CHANNELS.map((c) => `${c.name}[${c.members.join(',')}]`).join(' | ')}`);
  console.log(`   创世区块：${genesisBlock.hash}`);
  console.log('   下一步：npm run up 启动联盟链，然后 npm run demo 跑业务演示');
}

main();
