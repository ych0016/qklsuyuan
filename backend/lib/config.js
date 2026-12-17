'use strict';
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data');
const GENESIS = path.join(ROOT, 'config', 'genesis.json');

const readJson = (f, def = null) => {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; }
};
const writeJson = (f, obj) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(obj, null, 2), 'utf8');
};

const genesis = readJson(GENESIS);
if (!genesis) {
  throw new Error('未找到 config/genesis.json，请先运行 npm run init 初始化联盟链');
}

module.exports = {
  networkName: 'FTZ-Chain 自贸港跨境商品溯源与存证联盟链',
  root: ROOT,
  dataDir: DATA,
  frontendDir: path.join(ROOT, 'frontend'),
  genesis,
  channels: genesis.channels,
  orgs: genesis.orgs,
  peers: genesis.peers,
  ca: genesis.ca,
  block: Object.assign({}, genesis.consensus, {
    intervalMs: genesis.consensus.intervalMs,
    maxTxPerBlock: genesis.consensus.maxTxPerBlock,
  }),
  consensus: genesis.consensus,
  p2p: { requestTimeoutMs: 4000, retryIntervalMs: 5000, syncBatch: 300 },
  mempool: { maxSize: 5000 },
  readJson,
  writeJson,
};
