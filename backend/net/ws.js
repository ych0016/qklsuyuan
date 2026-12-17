'use strict';
/**
 * 极简 WebSocket 服务端（RFC 6455，零依赖）
 * 仅支持文本帧推送（服务端 -> 浏览器），握手与帧编解码均按标准实现。
 */
const crypto = require('crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

class WSConnection {
  constructor(socket) {
    this.socket = socket;
    this.alive = true;
    this.buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => { this.alive = false; });
    socket.on('error', () => { this.alive = false; });
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buffer.length < 4) return;
        len = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buffer.length < 10) return;
        len = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      let maskKey = null;
      if (masked) {
        if (this.buffer.length < offset + 4) return;
        maskKey = this.buffer.slice(offset, offset + 4);
        offset += 4;
      }
      if (this.buffer.length < offset + len) return;
      let payload = this.buffer.slice(offset, offset + len);
      if (maskKey) for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i % 4];
      this.buffer = this.buffer.slice(offset + len);
      if (opcode === 0x8) { this.close(); return; }
      if (opcode === 0x9) { this._frame(0xA, payload); continue; }
      // 文本/二进制：服务端不处理业务上行
    }
  }

  _frame(opcode, payload) {
    if (!this.alive) return;
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
    let header;
    if (data.length < 126) {
      header = Buffer.from([0x80 | opcode, data.length]);
    } else if (data.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(data.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(data.length), 2);
    }
    try { this.socket.write(Buffer.concat([header, data])); } catch { this.alive = false; }
  }

  send(obj) { this._frame(0x1, JSON.stringify(obj)); }
  close() {
    if (!this.alive) return;
    this.alive = false;
    try { this._frame(0x8, Buffer.alloc(0)); this.socket.end(); } catch { /* noop */ }
  }
}

class WSServer {
  constructor(server) {
    this.clients = new Set();
    server.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket') {
        socket.destroy();
        return;
      }
      const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
      socket.write([
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n'));
      const conn = new WSConnection(socket);
      this.clients.add(conn);
      socket.on('close', () => this.clients.delete(conn));
      conn.send({ type: 'hello', at: Date.now() });
    });
  }

  broadcast(obj) {
    for (const c of this.clients) {
      if (c.alive) c.send(obj);
      else this.clients.delete(c);
    }
  }

  get size() { return this.clients.size; }
}

module.exports = { WSServer };
