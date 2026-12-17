class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.handlers = []; }

  connect() {
    return new Promise((resolve, reject) => {
      const crypto = require('crypto');
      const url = new URL(this.wsUrl);
      const key = crypto.randomBytes(16).toString('base64');
      const sock = require('net').connect(url.port, url.hostname);
      this.sock = sock;
      let buf = Buffer.alloc(0);
      let upgraded = false;
      sock.on('connect', () => {
        sock.write(`GET ${url.pathname} HTTP/1.1\r\nHost: ${url.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      });
      sock.on('error', reject);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        if (!upgraded) {
          const idx = buf.indexOf('\r\n\r\n');
          if (idx < 0) return;
          upgraded = true;
          buf = buf.slice(idx + 4);
          resolve();
        }
        // 解析帧（服务端->客户端帧不掩码）
        while (buf.length >= 2) {
          const len0 = buf[1] & 0x7f;
          let off = 2; let len = len0;
          if (len0 === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
          else if (len0 === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
          if (buf.length < off + len) return;
          const payload = buf.slice(off, off + len).toString();
          buf = buf.slice(off + len);
          let msg;
          try { msg = JSON.parse(payload); } catch { continue; }
          if (msg.id && this.pending.has(msg.id)) { this.pending.get(msg.id)(msg); this.pending.delete(msg.id); }
          else if (msg.method) this.handlers.forEach((h) => h(msg));
        }
      });
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, (m) => (m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)));
      const data = Buffer.from(JSON.stringify({ id, method, params }));
      const mask = require('crypto').randomBytes(4);
      let header;
      if (data.length < 126) header = Buffer.from([0x81, 0x80 | data.length]);
      else { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(data.length, 2); }
      const masked = Buffer.from(data);
      for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
      this.sock.write(Buffer.concat([header, mask, masked]));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(`CDP 超时 ${method}`)); } }, 30000);
    });
  }

  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception && r.exceptionDetails.exception.description || 'JS 异常');
    return r.result && r.result.value;
  }
}


module.exports = CDP;
