'use strict';
/**
 * 创世区块与网络配置生成
 * ------------------------------------------------------------------
 * 联盟链的「准入」体现在创世配置里：谁有这个文件，谁就是联盟成员。
 * 配置中固定了各组织的 MSP ID（Member Service Provider）、证书、角色、
 * 所属通道以及 PoA 出块轮值顺序。
 */
const { sha256Hex } = require('../lib/util');
const { merkleRoot } = require('../lib/merkle');
const { txLeaf, computeBlockHash } = require('./blockchain');

const GENESIS_TS = Date.UTC(2026, 0, 1, 0, 0, 0); // 2026-01-01T00:00:00Z

function buildGenesis({ peers, orgs, channels, consensus }) {
  const genesisTx = {
    txId: sha256Hex('FTZ-Chain-genesis'),
    type: 'Genesis',
    channel: '_system',
    orgId: 'OrdererMSP',
    certificateId: 'ca.org.gov.ftz',
    payload: {
      networkName: 'FTZ-Chain 自贸港跨境商品溯源与存证联盟链',
      consensus: consensus.name,
      channels: channels.map((c) => c.name),
      members: orgs.map((o) => o.name),
    },
    createdAt: GENESIS_TS,
    submittedAt: GENESIS_TS,
    timestamp: GENESIS_TS,
    signature: '0'.repeat(128),
  };
  const transactions = [genesisTx];
  const header = {
    version: 1,
    channel: '_system',
    networkId: sha256Hex('FTZ-Chain'),
    number: 0,
    previousHash: '0'.repeat(64),
    txRoot: merkleRoot(transactions.map(txLeaf)),
    txCount: transactions.length,
    timestamp: GENESIS_TS,
    miner: 'Orderer',
    stateRoot: '',
    extraData: 'FTZ-Chain Genesis / 联盟链创世区块',
  };
  header.hash = computeBlockHash(header);
  return {
    header,
    hash: header.hash,
    transactions,
    executionResults: [],
    blockSize: Buffer.byteLength(JSON.stringify(transactions)),
  };
}

module.exports = { buildGenesis, GENESIS_TS };
