'use strict';
/**
 * 交易签名与验签（非对称加密）
 * ------------------------------------------------------------------
 * 区块链上「谁发的交易」不能靠账号密码，而要靠**数字签名**：
 *   业务方私钥签名 -> 交易上链 -> 任何一个节点用公钥验签
 * 本项目使用 secp256k1（与比特币/以太坊、Fabric 的椭圆曲线体系一致），
 * 私钥仅在业务方本地保存，网关转发时携带签名，节点侧验签后才入池。
 */
const crypto = require('crypto');
const { stableStringify, sha256Hex } = require('./util');

/** 交易签名载荷：对除签名之外的全部字段做确定性序列化后哈希 */
function txPayload(tx) {
  const { signature, ...rest } = tx;
  return sha256Hex(stableStringify(rest));
}

function loadPrivateKey(pem) {
  const key = crypto.createPrivateKey({ key: pem, format: 'pem' });
  return key;
}

function publicKeyFromPem(pem) {
  return crypto.createPublicKey({ key: pem, format: 'pem' });
}

/** 由私钥推导出压缩公钥（33 字节 hex），作为链上身份 "账号" */
function publicKeyHex(pem) {
  const raw = rawPublicKey(pem);
  const compressed = Buffer.alloc(33);
  compressed[0] = (raw[64] & 1) === 1 ? 0x03 : 0x02;
  raw.copy(compressed, 1, 1, 33);
  return compressed.toString('hex');
}

/** 未压缩公钥点（65 字节：04 || X || Y），用于从压缩公钥还原 */
function rawPublicKey(pem) {
  const pub = crypto.createPublicKey(crypto.createPrivateKey({ key: pem, format: 'pem' }));
  const jwk = pub.export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
}

/** 用私钥对交易签名，返回 DER 编码 hex */
function signTx(tx, privatePem) {
  const digest = txPayload(tx);
  const signer = crypto.createSign('SHA256');
  signer.update(digest);
  signer.end();
  const sig = signer.sign(loadPrivateKey(privatePem));
  return { signature: sig.toString('hex'), digest };
}

/** 用公钥验签 */
function verifySignature(tx, publicPem, signatureHex) {
  if (!signatureHex) return false;
  try {
    const digest = txPayload(tx);
    const verifier = crypto.createVerify('SHA256');
    verifier.update(digest);
    verifier.end();
    return verifier.verify(publicKeyFromPem(publicPem), Buffer.from(signatureHex, 'hex'));
  } catch {
    return false;
  }
}

module.exports = { txPayload, signTx, verifySignature, publicKeyHex, publicKeyFromPem, rawPublicKey };
