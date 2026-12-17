'use strict';
/** 重置联盟链：清除全部账本、状态与日志，重新生成身份与创世配置 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
for (const d of ['data', 'logs']) fs.rmSync(path.join(ROOT, d), { recursive: true, force: true });
console.log('🧹 已清除 data/ 与 logs/');

// 以独立进程执行初始化脚本（避免模块缓存/副作用问题）
execFileSync(process.execPath, [path.join(__dirname, 'init.js')], { cwd: ROOT, stdio: 'inherit' });
