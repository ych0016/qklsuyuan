'use strict';
/** 停止联盟链所有节点 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LOGS = path.join(ROOT, 'logs');

if (!fs.existsSync(LOGS)) { console.log('没有运行中的节点'); process.exit(0); }

const files = fs.readdirSync(LOGS).filter((f) => f.endsWith('.pid.json'));
let killed = 0;
for (const f of files) {
  const file = path.join(LOGS, f);
  try {
    const { pid } = JSON.parse(fs.readFileSync(file, 'utf8'));
    try {
      if (process.platform === 'win32') execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
      else process.kill(pid, 'SIGTERM');
      killed++;
      console.log(`⏹  已停止 ${f.replace('.pid.json', '')} (pid=${pid})`);
    } catch { /* 已退出 */ }
  } catch { /* 文件损坏 */ }
  fs.rmSync(file, { force: true });
}
console.log(killed ? `\n共停止 ${killed} 个节点` : '没有运行中的节点');
