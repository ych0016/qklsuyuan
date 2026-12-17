/**
 * 本地账本持久化（bendiCunchu.js）
 * ==================================================================
 * 对应老师教学项目的 bendiCunchu.js —— 负责区块链的「落盘」与「读盘」：
 *
 *   syDuquQukuailian(文件路径)         从本地 JSON 文件读取区块链账本
 *   syBaocunQukuailian(文件路径, 区块数组) 将区块链账本写入本地 JSON 文件
 *
 * 本项目的账本文件格式与老师项目保持一致：整条链是一个 JSON 数组，
 * 每个元素是一个区块对象。区别在于区块内部字段（本项目的区块带
 * header / transactions，便于承载溯源读写集与 Merkle 证明）。
 *
 * 存储位置：data/<nodeId>/blocks.json
 */

const fs = require('fs');
const path = require('path');

/**
 * 确保存储目录存在，不存在时自动递归创建
 * @param {string} muluLujing 目录路径
 */
function querenMuluCunzai(muluLujing) {
  if (!fs.existsSync(muluLujing)) {
    fs.mkdirSync(muluLujing, { recursive: true });
  }
}

/**
 * 公共能力：从本地 JSON 文件读取区块链账本
 * @param {string} wenjianLujing 文件路径
 * @returns {Array|null} 区块数组；文件不存在或内容非法时返回 null
 */
function syDuquQukuailian(wenjianLujing) {
  if (!wenjianLujing || !fs.existsSync(wenjianLujing)) {
    return null;
  }

  try {
    const wenbenNeirong = fs.readFileSync(wenjianLujing, 'utf8');
    if (!wenbenNeirong.trim()) {
      return null;
    }
    const qukuaiShuzu = JSON.parse(wenbenNeirong);
    if (!Array.isArray(qukuaiShuzu) || qukuaiShuzu.length === 0) {
      return null;
    }
    return qukuaiShuzu;
  } catch (err) {
    console.log('=-=-=-=-=-=-', '读取本地账本文件失败:', err.message);
    return null;
  }
}

/**
 * 公共能力：将区块链账本写入本地 JSON 文件
 * 先写临时文件再原子替换，避免写到一半断电导致账本损坏
 * @param {string} wenjianLujing 文件路径
 * @param {Array}  qukuaiShuzu   区块数组
 * @param {boolean} pretty       是否格式化输出（默认 false，节省空间）
 */
function syBaocunQukuailian(wenjianLujing, qukuaiShuzu, pretty = false) {
  if (!wenjianLujing) {
    return;
  }
  const muluLujing = path.dirname(wenjianLujing);
  querenMuluCunzai(muluLujing);
  const linshi = `${wenjianLujing}.tmp`;
  fs.writeFileSync(linshi, JSON.stringify(qukuaiShuzu, null, pretty ? 2 : 0), 'utf8');
  fs.renameSync(linshi, wenjianLujing);
}

/**
 * 追加单个区块到账本文件（出块时使用，避免每次全量重写）
 * @param {string} wenjianLujing 文件路径
 * @param {object} qukuai        单个区块
 */
function zhuijiaQukuai(wenjianLujing, qukuai) {
  if (!wenjianLujing || !qukuai) return;
  querenMuluCunzai(path.dirname(wenjianLujing));
  fs.appendFileSync(wenjianLujing, JSON.stringify(qukuai) + '\n', 'utf8');
}

/**
 * 从 JSON 账本文件迁移到 NDJSON 追加型账本（兼容旧数据 / 首次转换）
 * @param {string} jsonFile
 * @param {string} ndjsonFile
 */
function zhuanHuanWeiNdjson(jsonFile, ndjsonFile) {
  const chain = syDuquQukuailian(jsonFile);
  if (!chain) return 0;
  querenMuluCunzai(path.dirname(ndjsonFile));
  fs.writeFileSync(ndjsonFile, chain.map((b) => JSON.stringify(b)).join('\n') + '\n', 'utf8');
  return chain.length;
}

module.exports = {
  syDuquQukuailian,
  syBaocunQukuailian,
  zhuijiaQukuai,
  zhuanHuanWeiNdjson,
  querenMuluCunzai,
  // 兼容拼音大小写混写的调用
  syBaoCunQukuailian: syBaocunQukuailian,
};
