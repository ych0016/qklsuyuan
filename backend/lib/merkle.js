'use strict';
/**
 * Merkle 树 —— 区块链「区块头只存一个哈希，就能验证任意一笔交易」的核心数据结构
 * 默认使用 SHA-256；每个节点提供对应的证明路径（Merkle Proof，O(log n) 验证）。
 */
const { sha256Hex } = require('./util');

const H = (a, b) => sha256Hex(a + b);

function buildLeaves(values) {
  return values.map((v) => sha256Hex(v));
}

/**
 * 构建 Merkle 树，返回 { root, levels }
 * levels[0] 为叶子哈希层，最后一层为根
 */
function merkleTree(values) {
  if (!values.length) return { root: sha256Hex(''), levels: [[]] };
  let level = buildLeaves(values);
  const levels = [level];
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : left; // 奇数个则复制最后一个
      next.push(H(left, right));
    }
    levels.push(next);
    level = next;
  }
  return { root: level[0], levels };
}

function merkleRoot(values) {
  return merkleTree(values).root;
}

/** 生成第 index 个叶子的 Merkle 证明路径 */
function merkleProof(values, index) {
  const { root, levels } = merkleTree(values);
  const path = [];
  let idx = index;
  for (let l = 0; l < levels.length - 1; l++) {
    const layer = levels[l];
    const isRight = idx % 2 === 1;
    const siblingIdx = isRight ? idx - 1 : idx + 1;
    const sibling = siblingIdx < layer.length ? layer[siblingIdx] : layer[idx];
    path.push({ position: isRight ? 'left' : 'right', hash: sibling });
    idx = Math.floor(idx / 2);
  }
  return { root, index, leaf: levels[0][index], path, authenticated: true };
}

/** 校验 Merkle 证明：仅用叶子哈希 + 路径 + 根，即可确认交易确实在该区块内 */
function verifyMerkleProof(leaf, path, root) {
  let cur = leaf;
  for (const step of path) {
    cur = step.position === 'left' ? H(step.hash, cur) : H(cur, step.hash);
  }
  return cur === root;
}

module.exports = { merkleTree, merkleRoot, merkleProof, verifyMerkleProof };
