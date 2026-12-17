'use strict';
/**
 * 启动联盟链
 * ------------------------------------------------------------------
 * 方式一（推荐，真实分布式部署）：每个业务方一台服务器/一个进程
 *     npm run node1   # 终端1：生产方节点 peer0.producer.ftz
 *     npm run node2   # 终端2：海关节点
 *     npm run node3   # 终端3：物流节点
 *     npm run node4   # 终端4：进口商节点（可选）
 *     npm run node5   # 终端5：联盟运营节点（可选）
 *   5 个节点互不相同、各自独立进程与账本，通过 P2P 组网。
 *
 * 方式二（单机一键启动，适合答辩演示）：一个进程承载多个节点实例
 *     node scripts/dev.js --nodes 3
 *
 * 方式三（后台常驻）：node scripts/up.js
 *     子进程方式拉起各节点，日志写入 logs/<node>.log，npm run down 停止。
 *
 * 参数：
 *   --nodes 3|5        启动 3 个核心业务方节点（默认）或 5 个节点
 *   --interval 2000    PoA 出块间隔（毫秒）
 *   --inproc           强制使用单进程模式（受限沙箱环境推荐）
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const cfg = require('../backend/lib/config');
const LOGS = path.join(ROOT, 'logs');
fs.mkdirSync(LOGS, { recursive: true });

const args = process.argv.slice(2);
const argOf = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const count = Number(argOf('nodes', 3));
const interval = argOf('interval', null);
const forceInproc = args.includes('--inproc');
const targets = cfg.peers.slice(0, count);

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
function readPid(name) {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(LOGS, `${name}.pid.json`), 'utf8'));
    return p.pid && alive(p.pid) ? p.pid : null;
  } catch { return null; }
}

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function probe(port) {
  const http = require('http');
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/status', timeout: 1500 }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c));
      res.on('end', () => { try { resolve(JSON.parse(s)); } catch { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

async function launchDetached() {
  const started = [];
  for (const p of targets) {
    const existing = readPid(p.id);
    if (existing) { console.log(`ℹ️  ${p.id} 已在运行 (pid=${existing})`); continue; }
    const fd = fs.openSync(path.join(LOGS, `${p.id}.log`), 'a');
    const nodeArgs = [path.join(ROOT, 'backend', 'node.js'), '--node', p.id];
    if (interval) nodeArgs.push('--interval', String(interval));
    const child = spawn(process.execPath, nodeArgs, { cwd: ROOT, detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
    child.on('error', () => {});
    child.unref();
    fs.writeFileSync(path.join(LOGS, `${p.id}.pid.json`), JSON.stringify({ pid: child.pid, port: p.port, at: Date.now() }));
    started.push(p.id);
  }
  let ready = [];
  for (let i = 0; i < 12; i++) {
    await wait(600);
    ready = await Promise.all(targets.map(async (p) => ({ p, s: await probe(p.port) })));
    if (ready.every((r) => r.s)) break;
  }
  return ready;
}

function banner(rows) {
  console.log('\n══════════ 自贸港跨境商品溯源与存证联盟链 ══════════');
  console.log(`联盟成员：${cfg.orgs.map((o) => `${o.icon}${o.shortName}`).join(' · ')}`);
  console.log(`通道：${cfg.channels.map((c) => c.name).join(' / ')}    共识：PoA 轮值出块`);
  console.log('\n节点：');
  for (const r of rows) {
    const s = r.s;
    console.log(`  ${s ? '🟢' : '🔴'} ${r.p.id} [${r.p.orgShortName}] 高度=${s ? s.chain.height : '-'}  http://127.0.0.1:${r.p.port}`);
  }
  console.log(`\n🌐 浏览器打开任意节点地址即为「业务方客户端」（不同身份权限不同）`);
  console.log('🧪 npm run demo    自动跑一遍完整跨境溯源 + 存证业务');
  console.log('🧪 npm run selftest 运行 25 项区块链功能自检');
  console.log('⏹  npm run down     停止（仅对后台常驻模式有效）\n');
}

async function main() {
  if (!forceInproc) {
    const rows = await launchDetached();
    const okAll = rows.every((r) => r.s);
    if (okAll) {
      banner(rows);
      return;
    }
    console.log('⚠️  子进程模式启动失败（受限沙箱环境常见），自动切换到单进程模式…\n');
  }
  // 单进程模式：前台常驻，Ctrl+C 退出
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'dev.js'), '--nodes', String(count), ...(interval ? ['--interval', String(interval)] : [])], { cwd: ROOT, stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code || 0));
}

main();
