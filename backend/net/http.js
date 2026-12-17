'use strict';
/**
 * 极简 HTTP 服务框架（零依赖）：路由 + 静态文件 + JSON 请求体解析
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function createServer({ staticDir, logger } = {}) {
  const routes = [];
  const add = (method, pattern, handler) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/\/:([A-Za-z0-9_]+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '$');
    routes.push({ method, re, keys, handler });
  };

  function send(res, status, body, headers = {}) {
    const isObj = typeof body === 'object' && body !== null && !Buffer.isBuffer(body);
    const isBuf = Buffer.isBuffer(body);
    const data = isBuf ? body : Buffer.from(isObj ? JSON.stringify(body) : String(body), 'utf8');
    res.writeHead(status, {
      'Content-Type': isBuf ? 'application/octet-stream' : (isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8'),
      'Content-Length': data.length,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
      ...headers,
    });
    res.end(data);
  }

  function serveStatic(res, pathname) {
    if (!staticDir) return send(res, 404, { error: 'Not Found' });
    let rel = decodeURIComponent(pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const baseDir = path.resolve(staticDir);
    const file = path.resolve(baseDir, '.' + path.posix.normalize('/' + rel));
    if (!file.startsWith(baseDir)) return send(res, 403, { error: 'Forbidden' });
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, { error: 'Not Found', path: rel });
      send(res, 200, data, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    });
  }

  const server = http.createServer(async (req, res) => {
    const t0 = Date.now();
    let url;
    try { url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); } catch { return send(res, 400, { error: 'Bad Request' }); }
    const pathname = decodeURIComponent(url.pathname);
    res.on('finish', () => {
      if (logger && (pathname.startsWith('/api') || pathname.startsWith('/p2p'))) {
        logger.debug(`${req.method} ${pathname} -> ${res.statusCode} (${Date.now() - t0}ms)`);
      }
    });

    if (req.method === 'OPTIONS') return send(res, 204, '');
    const isApi = pathname.startsWith('/api/') || pathname.startsWith('/p2p/');
    if (!isApi) {
      if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(res, pathname);
      return send(res, 405, { error: 'Method Not Allowed' });
    }

    const route = routes.find((r) => r.method === req.method && r.re.test(pathname));
    if (!route) return send(res, 404, { error: `未知接口 ${req.method} ${pathname}` });
    const m = pathname.match(route.re);
    const params = {};
    route.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });

    const chunks = [];
    let size = 0;
    await new Promise((resolve) => {
      req.on('data', (c) => { size += c.length; if (size > 20 * 1024 * 1024) { req.destroy(); resolve(); } else chunks.push(c); });
      req.on('end', resolve);
      req.on('error', resolve);
    });
    const raw = Buffer.concat(chunks).toString('utf8');
    let parsed = {};
    if (raw) {
      try { parsed = JSON.parse(raw); } catch { return send(res, 400, { error: '请求体不是合法 JSON' }); }
    }
    try {
      const result = await route.handler({ req, res, params, query: Object.fromEntries(url.searchParams), body: parsed });
      if (result !== undefined && !res.writableEnded) send(res, 200, result);
    } catch (e) {
      if (logger) logger.error(`接口异常 ${pathname}: ${e.stack || e.message}`);
      if (!res.writableEnded) send(res, e.status || 500, { error: e.message || '内部错误' });
    }
  });

  server.on('clientError', (err, socket) => { try { socket.destroy(); } catch { /* noop */ } });
  return { server, add, get: (p, h) => add('GET', p, h), post: (p, h) => add('POST', p, h) };
}

module.exports = { createServer };
