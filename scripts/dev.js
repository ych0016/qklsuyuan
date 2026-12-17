'use strict';
/**
 * 一键启动联盟链（开发 / 演示模式）—— npm run dev
 * ------------------------------------------------------------------
 * 在同一个 Node 进程内承载多个「节点实例」，便于在单机上一键拉起整条联盟链：
 *   - 每个节点仍然有独立的 HTTP 客户端端口、独立的 P2P 端口、独立的账本目录与私钥
 *   - 节点之间仍然通过真实的 HTTP P2P 协议互相广播区块、同步账本、心跳保活
 *   - 共识（PoA 轮值）、验签、RBAC、通道隔离、Merkle 证明等逻辑与独立进程完全一致
 *
 * 启动前会自动检查：
 *   1. 联盟链是否已初始化（否则自动执行 init）
 *   2. 端口是否被占用（否则给出明确提示，而不是抛 EADDRINUSE 堆栈）
 *
 * 用法：
 *   npm run dev                 启动 3 个节点（默认，端口 7201/7202/7203）
 *   npm run dev -- --nodes 5    启动 5 个节点
 *   npm run dev -- --interval 1000   调整出块间隔
 *   npm run dev -- --force      端口被占用时强制结束占用进程后启动
 */
const path = require('path');
const fs = require('fs');
const net = require('net');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const GENESIS_FILE = path.join(ROOT, 'config', 'genesis.json');

// 首次运行（克隆仓库后未初始化）先初始化，再加载配置：
// backend/lib/config 在加载时即要求创世配置存在，因此必须放在这之后
if (!fs.existsSync(GENESIS_FILE)) {
  console.log('\n⚠️  未检测到创世配置，正在自动初始化联盟链…\n');
  const r = spawnSync(process.execPath, [path.join(__dirname, 'init.js')], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0 || !fs.existsSync(GENESIS_FILE)) {
    console.error('\n✘ 初始化失败，请手动执行：npm run init\n');
    process.exit(1);
  }
  console.log('');
}

const cfg = require('../backend/lib/config');

const args = process.argv.slice(2);
const argOf = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const count = Math.max(3, Math.min(Number(argOf('nodes', 3)), 5));
const interval = Math.max(300, Number(argOf('interval', cfg.block.intervalMs || 2000)));
const force = args.includes('--force');

const pidFile = path.join(ROOT, 'logs', 'dev.pid');

/* ---------------------------------------------------------------- 工具 */
const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[90m',
  green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', cyan: '\x1b[36m',
};

/** 检查端口是否空闲 */
function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', (e) => resolve(e.code !== 'EADDRINUSE'));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}

/** 找到占用某端口的进程 PID（Windows / Linux 通用） */
function findPidOnPort(port) {
  try {
    if (process.platform === 'win32') {
      const r = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' });
      const line = (r.stdout || '').split('\n').find((l) => l.includes(`:${port} `) && /LISTEN/i.test(l));
      if (!line) return null;
      const parts = line.trim().split(/\s+/);
      return Number(parts[parts.length - 1]) || null;
    }
    const r = spawnSync('sh', ['-c', `lsof -ti tcp:${port} -sTCP:LISTEN`], { encoding: 'utf8' });
    return Number((r.stdout || '').trim().split('\n')[0]) || null;
  } catch { return null; }
}

function killPid(pid) {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/PID', String(pid)], { stdio: 'ignore' });
    else process.kill(pid, 'SIGKILL');
    return true;
  } catch { return false; }
}

/** 读取某端口上正在运行的节点信息（如果它其实是本项目的节点，视为"已在运行"） */
function probeNode(port) {
  return new Promise((resolve) => {
    const req = require('http').get({ host: '127.0.0.1', port, path: '/api/info', timeout: 1200 }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c));
      res.on('end', () => { try { resolve(JSON.parse(s)); } catch { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------------------------------------------------------- 主流程 */
async function main() {
  console.log(`\n${C.cyan}${'═'.repeat(74)}${C.reset}`);
  console.log(`${C.cyan}${C.bold}  自贸港跨境商品溯源与存证联盟链 · FTZ-Chain${C.reset}`);
  console.log(`${C.cyan}${'═'.repeat(74)}${C.reset}`);

  // ① 创世配置已在模块加载阶段检查/初始化

  const targets = cfg.peers.slice(0, count);

  // ② 检查端口占用
  console.log(`${C.dim}  正在检查端口…${C.reset}`);
  const conflicts = [];
  for (const p of targets) {
    for (const port of [p.port, p.p2pPort]) {
      // eslint-disable-next-line no-await-in-loop
      if (!(await portFree(port))) conflicts.push({ peer: p.id, port });
    }
  }

  if (conflicts.length) {
    // 如果占用者就是本项目的节点（进程还活着），说明联盟链已在运行，直接提示即可
    const running = [];
    for (const p of targets) {
      // eslint-disable-next-line no-await-in-loop
      const info = await probeNode(p.port);
      if (info && info.orgId) running.push({ ...info, port: p.port });
    }
    if (running.length === targets.length) {
      console.log(`\n${C.green}✔ 联盟链已在运行，无需重复启动${C.reset}\n`);
      for (const r of running) {
        console.log(`  🟢 ${r.id.padEnd(6)} ${r.icon || ''} ${r.orgName}  高度=${r.height}   http://127.0.0.1:${r.port}`);
      }
      console.log(`\n  🌐 浏览器打开 ${C.bold}http://127.0.0.1:${running[0].port}${C.reset} 进入控制台`);
      console.log(`  ⏹  要重新启动，请先结束占用进程：${C.yellow}npm run stop${C.reset}（或加 --force）\n`);
      process.exit(0);
    }

    console.log(`\n${C.red}✘ 端口被占用：${conflicts.map((c) => `${c.port}(${c.peer})`).join('、')}${C.reset}`);
    for (const c of conflicts) {
      const pid = findPidOnPort(c.port);
      console.log(`   端口 ${c.port} 被进程 ${pid ? `PID ${pid}` : '未知'} 占用`);
    }
    if (!force) {
      console.log(`\n  处理方式：`);
      console.log(`    ${C.yellow}npm run stop${C.reset}      结束本项目的全部节点进程（推荐）`);
      console.log(`    ${C.yellow}npm run dev -- --force${C.reset}   自动结束占用端口的进程后启动`);
      console.log(`    或者手动结束：${C.dim}taskkill /F /PID <PID>${C.reset}\n`);
      process.exit(1);
    }
    // --force：结束占用者
    for (const c of conflicts) {
      const pid = findPidOnPort(c.port);
      if (pid && killPid(pid)) console.log(`   已结束进程 PID ${pid}（端口 ${c.port}）`);
    }
    await sleep(800);
  }

  // ③ 启动各节点
  console.log(`\n  联盟成员  ${cfg.orgs.map((o) => `${o.icon}${o.shortName}`).join(' · ')}`);
  console.log(`  通道      ${cfg.channels.map((c) => `${c.name}(${c.members.length}个成员)`).join('  /  ')}`);
  console.log(`  共识      PoA 权威证明 · 轮值出块 · 间隔 ${interval}ms`);
  console.log(`${'─'.repeat(74)}\n`);

  const { createNode } = require('../backend/node');
  const nodes = [];
  for (const p of targets) {
    // eslint-disable-next-line no-await-in-loop
    const n = await createNode({ nodeId: p.id, interval });
    // eslint-disable-next-line no-await-in-loop
    await n.start();
    nodes.push(n);
    await sleep(250);
  }

  // 全网互相握手
  await sleep(500);
  for (const n of nodes) await n.p2p.broadcast();
  await sleep(800);
  for (const n of nodes) await n.p2p.broadcast();

  console.log(`\n${'─'.repeat(74)}`);
  console.log('  节点列表');
  console.log(`${'─'.repeat(74)}`);
  for (const n of nodes) {
    console.log(`  🟢 ${n.nodeId.padEnd(6)} ${n.org.icon} ${n.org.name.padEnd(20, ' ')} 高度=${String(n.chain.height).padEnd(3)} 客户端 http://127.0.0.1:${n.nodeConf.port}   P2P :${n.nodeConf.p2pPort}`);
  }
  console.log(`${'─'.repeat(74)}`);
  console.log(`\n  🌐 ${C.bold}浏览器打开 http://127.0.0.1:${nodes[0].nodeConf.port}${C.reset} 进入「溯源与存证控制台」`);
  if (nodes[1]) console.log(`      也可打开 :${nodes[1].nodeConf.port}${nodes[2] ? ` / :${nodes[2].nodeConf.port}` : ''} 查看海关 / 物流方的本节点视图`);
  console.log(`\n  🧪 另开一个终端执行 ${C.cyan}npm run demo${C.reset} 自动跑完整业务流程`);
  console.log(`  ⏹  按 ${C.yellow}Ctrl + C${C.reset} 停止全部节点\n`);

  // 记录 PID，便于 npm run stop 结束
  fs.mkdirSync(path.dirname(pidFile), { recursive: true });
  fs.writeFileSync(pidFile, JSON.stringify({ pid: process.pid, at: Date.now(), nodes: nodes.map((n) => n.nodeId) }));

  const shutdown = () => {
    console.log(`\n${C.dim}正在关闭全部节点…${C.reset}`);
    nodes.forEach((n) => { try { n.stop(); } catch { /* noop */ } });
    try { fs.rmSync(pidFile, { force: true }); } catch { /* noop */ }
    setTimeout(() => process.exit(0), 200);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('exit', () => { try { fs.rmSync(pidFile, { force: true }); } catch { /* noop */ } });
}

main().catch((e) => {
  console.error(`\n${C.red}✘ 启动失败：${e.message}${C.reset}`);
  if (/EADDRINUSE/.test(e.message)) {
    console.error(`  ${C.yellow}端口被占用，请执行 npm run stop 后重试，或使用 npm run dev -- --force${C.reset}`);
  }
  process.exit(1);
});
