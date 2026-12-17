'use strict';
/**
 * 分布式 KV 世界状态存储
 * ------------------------------------------------------------------
 * 类比 Fabric 的 LevelDB State Database：
 *   - 链上只保存交易的「不可篡改账本」，查询效率依赖世界状态
 *   - 世界状态由区块内交易按 order 顺序执行得到，可随时由链重建
 *   - 每个 key 带版本号（区块高度+交易序号），便于溯源「某商品在哪个区块被登记」
 */
const fs = require('fs');
const path = require('path');

class StateStore {
  constructor(file) {
    this.file = file;
    this.map = new Map(); // key -> { value, version, updatedAt, txId }
    this.dirty = false;
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      Object.entries(raw).forEach(([k, v]) => this.map.set(k, v));
    } catch { /* 首次启动无状态文件 */ }
  }

  static saveTimer = null;

  /** 异步落盘，避免出块时阻塞 */
  scheduleSave() {
    this.dirty = true;
    if (StateStore.saveTimer) return;
    StateStore.saveTimer = setTimeout(() => {
      StateStore.saveTimer = null;
      this.flush();
    }, 200);
    if (StateStore.saveTimer.unref) StateStore.saveTimer.unref();
  }

  flush() {
    if (!this.dirty) return;
    const obj = {};
    for (const [k, v] of this.map) obj[k] = v;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, this.file);
    this.dirty = false;
  }

  get(key) {
    const e = this.map.get(key);
    return e ? JSON.parse(JSON.stringify(e.value)) : undefined;
  }

  record(key) {
    return this.map.get(key);
  }

  has(key) { return this.map.has(key); }

  set(key, value, version, txId) {
    this.map.set(key, { value, version, updatedAt: Date.now(), txId });
    this.scheduleSave();
  }

  delete(key) {
    this.map.delete(key);
    this.scheduleSave();
  }

  keys(prefix = '') {
    const out = [];
    for (const k of this.map.keys()) if (k.startsWith(prefix)) out.push(k);
    return out.sort();
  }

  entries(prefix = '') {
    return this.keys(prefix).map((k) => ({ key: k, ...this.map.get(k) }));
  }

  get size() { return this.map.size; }

  applySnapshot(entries, version, txId) {
    for (const e of entries) {
      if (e.op === 'delete') this.delete(e.key);
      else this.set(e.key, e.value, version, txId);
    }
  }
}

module.exports = StateStore;
module.exports.StateStore = StateStore;
