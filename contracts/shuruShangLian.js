/**
 * 溯源链码 —— shuruShangLian.js（自贸港跨境商品溯源与存证）
 * ==================================================================
 * 链码（Chaincode）就是运行在区块链节点上的业务逻辑，对应 Hyperledger Fabric 的
 * Chaincode。本文件是「跨境商品溯源 + 存证」业务的入口，按老师项目的命名习惯放在
 * contracts/ 目录下。
 *
 * 业务链路（状态机）：
 *   生产登记 → 收储入库 → 出口申报 → 港口装运 → 国际运输
 *        → 海关报关 → 通关放行 → 保税仓储 → 终端销售
 *
 * 每一步只能由对应组织执行，且「上一步没完成，下一步不能上链」。
 *
 * 实际实现在 backend/chain/chaincode.js（含读写集、状态机校验、证书防重、冷链阈值），
 * 这里做一层业务化的封装，让答辩/演示时可以从 contracts/ 目录直接看懂业务规则。
 */

const { Chaincode, ACTIONS, ACTION_MAP } = require('../backend/chain/chaincode');
const { TX_TYPES } = require('../backend/chain/tx');

/* ------------------------------------------------------------------ *
 * 一、业务动作定义（链码内强制调用的状态机）
 * ------------------------------------------------------------------ */
const SHANG_BU_DONGZUO = ACTIONS;

/* ------------------------------------------------------------------ *
 * 二、链码主体
 * ------------------------------------------------------------------ */
class ShuruShangLianCode extends Chaincode {
  constructor(genesis) {
    super(genesis);
  }

  /**
   * 执行交易（由节点在背书阶段调用）
   * @param {object}   tx        交易对象 { type, channel, orgId, certificateId, payload, ... }
   * @param {function} getState  读取世界状态 (key) => value
   * @returns {{ok:boolean, code?:string, message?:string, writes?:object[]}}
   */
  execute(tx, getState) {
    return super.execute(tx, getState);
  }

  /** 查询某件跨境商品的完整溯源链路 */
  queryTrace(productId, getState) {
    return super.queryTrace(productId, getState);
  }
}

/* ------------------------------------------------------------------ *
 * 三、业务便捷方法（演示 / 测试时直接调用，省去手工拼 payload）
 * ------------------------------------------------------------------ */

/** 生成一笔「生产登记」交易载荷 */
function shengChanDengJi({ productId, name, batchNo, origin, quantity, unit = '箱', qualityReport }) {
  return {
    type: TX_TYPES.PROVENANCE,
    payload: { action: 'create', productId, name, batchNo, origin, quantity, unit, qualityReportFile: qualityReport },
  };
}

/** 生成一笔「证书存证」交易载荷 */
function zhengShuCunZheng({ certNo, type, productId, issuer, digest }) {
  return {
    type: TX_TYPES.CERTIFICATE,
    payload: { certificate: { certNo, type, productId, issuer, digest } },
  };
}

/** 生成一笔「冷链数据上链」交易载荷 */
function lengLianShangLian({ productId, temperature, humidity, position, maxTemp = 8 }) {
  return {
    type: TX_TYPES.LOGISTICS,
    payload: { productId, temperature, humidity, position, maxTemp },
  };
}

/** 生成一笔「报关单存证」交易载荷 */
function baoGuanCunZheng({ productId, declarationNo, hsCode, duty, declarePort, digest }) {
  return {
    type: TX_TYPES.CUSTOMS,
    payload: { productId, declarationNo, hsCode, duty, declarePort, digest },
  };
}

module.exports = {
  ShuruShangLianCode,
  SHANG_BU_DONGZUO,
  ACTION_MAP,
  TX_TYPES,
  shengChanDengJi,
  zhengShuCunZheng,
  lengLianShangLian,
  baoGuanCunZheng,
};
