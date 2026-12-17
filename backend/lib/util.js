'use strict';
/**
 * 基础工具：确定性 JSON 序列化、哈希、时间格式化、校验和工具
 */
const crypto = require('crypto');

/** 确定性序列化：保证同样的数据永远得到同样的字符串（哈希/签名前提） */
function stableStringify(value) {
  const seen = new WeakSet();
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v)) throw new Error('存在循环引用');
    seen.add(v);
    let out;
    if (Array.isArray(v)) {
      out = v.map(walk);
    } else {
      out = {};
      Object.keys(v).sort().forEach((k) => { if (v[k] !== undefined) out[k] = walk(v[k]); });
    }
    seen.delete(v);
    return out;
  };
  return JSON.stringify(walk(value));
}

const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');

/** 深拷贝（仅用于普通 JSON 结构） */
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** 北京时间格式化 */
function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const nowIso = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(3, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const hh = String(Math.floor(Math.abs(off) / 60)).padStart(2, '0');
  const mm = String(Math.abs(off) % 60).padStart(2, '0');
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T` +
    `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}.${pad(d.getMilliseconds())}${sign}${hh}:${mm}`;
};

/** 银行/海关常用 Luhn 模 10 校验，生成 20 位提单号（如 CMEC3518290466） */
function luhnCheckDigit(base) {
  let sum = 0; let alt = true;
  for (let i = base.length - 1; i >= 0; i--) {
    let d = Number(base[i]);
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d; alt = !alt;
  }
  return String((10 - (sum % 10)) % 10);
}
function luhnCreate(prefix, length) {
  const digits = length - prefix.length - 1;
  let body = '';
  for (let i = 0; i < digits; i++) body += Math.floor(Math.random() * 10);
  const base = prefix + body;
  return base + luhnCheckDigit(base);
}
function luhnValid(code) {
  if (!/^\d+$/.test(code) || code.length !== 20) return false;
  let sum = 0; let alt = false;
  for (let i = code.length - 1; i >= 0; i--) {
    let d = Number(code[i]);
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d; alt = !alt;
  }
  return sum % 10 === 0;
}

/** 生成业务单号：FTZU + 时间戳 + 随机 */
function genId(prefix) {
  return prefix + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase();
}

module.exports = { stableStringify, sha256Hex, clone, fmtTime, nowIso, luhnCreate, luhnValid, genId };
