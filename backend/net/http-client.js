'use strict';
/**
 * HTTP 客户端小工具（节点之间同步账本、篡改恢复时使用）
 * ------------------------------------------------------------------
 * 说明：节点之间的区块链同步采用 TCP + NDJSON 消息协议（见 backend/p2p/P2p.js），
 * 这里只保留「基于 HTTP 的区块查询」用于演示页面的篡改恢复功能。
 */
const http = require('http');

function getJson(baseUrl, pathname, timeout = 4000) {
  return new Promise((resolve) => {
    let url;
    try { url = new URL(pathname, baseUrl); } catch { return resolve({ ok: false, error: 'URL 非法' }); }
    const req = http.get({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      timeout,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* 非 JSON */ }
        resolve({ ok: res.statusCode < 400, status: res.statusCode, body: json, text });
      });
    });
    req.on('error', (e) => resolve({ ok: false, error: e.message }));
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

function postJson(baseUrl, pathname, body, timeout = 5000) {
  return new Promise((resolve) => {
    let url;
    try { url = new URL(pathname, baseUrl); } catch { return resolve({ ok: false, error: 'URL 非法' }); }
    const data = Buffer.from(JSON.stringify(body ?? {}));
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': data.length },
      timeout,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* 非 JSON */ }
        resolve({ ok: res.statusCode < 400, status: res.statusCode, body: json, text });
      });
    });
    req.on('error', (e) => resolve({ ok: false, error: e.message }));
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.write(data);
    req.end();
  });
}

module.exports = { getJson, postJson };
