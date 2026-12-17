'use strict';
/**
 * 停止联盟链的全部节点（npm run stop）
 * ------------------------------------------------------------------
 * 同时兼容三种启动方式：
 *   1. npm run dev    —— 单进程多节点（按 logs/dev.pid 结束）
 *   2. npm run up     —— 后台子进程（按 logs/<node>.pid.json 结束）
 *   3. npm run nodeX  —— 各终端手动启动（按端口占用扫描后结束）
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LOGS = path.join(ROOT, 'logs');
const cfg = require('../backend/lib/config');

const killed = new Set();
const C = { reset: '\x1b[0m', dim: '\x1b[90m', green: '\x1b[32m', yellow: '\x1b[33m', red: '\x1b[31m', bold: '\x1b[1m' };

function kill(pid, label) {
  if (!pid || killed.has(pid)) return;
  killed.add(pid);
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' });
    else process.kill(pid, 'SIGTERM');
    console.log(`  ${C.green}⏹${C.reset} 已停止 ${label} (PID ${pid})`);
  } catch {
    console.log(`  ${C.dim}·${C.reset} ${label} (PID ${pid}) 已退出`);
  }
}

function pidFromFile(file, label) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j.pid) kill(j.pid, label);
  } catch { /* 文件不存在 */ }
  try { fs.rmSync(file, { force: true }); } catch { /* noop */ }
}

function pidOnPort(port) {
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

console.log(`\n${C.bold}正在停止联盟链${C.reset}\n`);

// 1) dev 模式
if (fs.existsSync(LOGS)) pidFromFile(path.join(LOGS, 'dev.pid'), 'dev 模式联盟链');

// 2) up 模式
if (fs.existsSync(LOGS)) {
  for (const f of fs.readdirSync(LOGS).filter((x) => x.endsWith('.pid.json'))) {
    pidFromFile(path.join(LOGS, f), f.replace('.pid.json', ''));
  }
}

// 3) 按端口扫描（覆盖手动 npm run nodeX 的情况）
for (const p of cfg.peers) {
  for (const port of [p.port, p.p2pPort]) {
    const pid = pidOnPort(port);
    if (pid) kill(pid, `端口 ${port} 上的节点`);
  }
}

if (!killed.size) console.log(`  ${C.dim}没有正在运行的节点${C.reset}`);
console.log(`\n${C.green}✔ 完成${C.reset}  重新启动：${C.yellow}npm run dev${C.reset}\n`);
