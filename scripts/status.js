'use strict';
/** 查询联盟链各节点运行状态：node scripts/status.js */
const http = require('http');
const cfg = require('../backend/lib/config');

function get(port, p, timeout = 1500) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: p, timeout }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c));
      res.on('end', () => { try { resolve(JSON.parse(s)); } catch { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

(async () => {
  console.log('\n节点状态');
  console.log('─'.repeat(78));
  console.log('节点    组织            端口   状态   高度   交易数  最新区块哈希');
  console.log('─'.repeat(78));
  let online = 0;
  for (const p of cfg.peers) {
    const s = await get(p.port, '/api/status');
    const org = cfg.orgs.find((o) => o.id === p.orgId);
    if (s) {
      online++;
      console.log(`${p.id.padEnd(8)}${(org.shortName || '').padEnd(16)}${String(p.port).padEnd(7)}🟢     ${String(s.chain.height).padEnd(7)}${String(s.chain.txCount).padEnd(8)}${s.node.latestHash.slice(0, 20)}…`);
    } else {
      console.log(`${p.id.padEnd(8)}${(org.shortName || '').padEnd(16)}${String(p.port).padEnd(7)}⚪ 离线`);
    }
  }
  console.log('─'.repeat(78));
  console.log(`在线节点：${online}/${cfg.peers.length}    PoA 出块轮值：${cfg.consensus.rotation.join(' → ')}\n`);
})();
