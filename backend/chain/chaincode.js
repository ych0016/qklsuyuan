'use strict';
/**
 * 链码（Chaincode / 智能合约）
 * ------------------------------------------------------------------
 * 链码是运行在联盟链节点上的业务逻辑，负责：
 *   1. 状态机校验：一条溯源链路必须「上一步已上链，下一步才能上链」
 *      （防止跳步、乱序、重复扫码、冒用他人身份）
 *   2. 写世界状态：把交易结果落到 KV 状态库
 *   3. 返回执行结果 / 读写集（模拟 Fabric 的 read-write set）
 *
 * 溯源码的生命周期（阶段机）：
 *   create 生产登记 -> receive 收储 -> export 出口申报 -> load 装运
 *   -> transit 国际运输 -> declare 报关 -> clear 清关放行 -> storage 保税仓储
 *   -> distribute 分销零售
 */
const { TX_TYPES } = require('./tx');

const ACTIONS = [
  {
    code: 'create', name: '生产登记', org: 'producer', stage: '原材料生产', kind: 'create', next: ['receive', 'export'],
    fields: ['name', 'batchNo', 'category', 'origin', 'spec', 'quantity', 'unit', 'productionDate', 'qualityReportFile'],
  },
  {
    code: 'receive', name: '收储入库', org: 'producer', stage: '产地收储', kind: 'append', from: ['create'], next: ['export'],
    fields: ['warehouse', 'operator', 'note'],
  },
  {
    code: 'export', name: '出口商采购申报', org: 'producer', stage: '出口申报', kind: 'append', from: ['create', 'receive'], next: ['load'],
    fields: ['exporter', 'importer', 'destination', 'contractNo', 'tradeTerms', 'unitPrice', 'totalValue', 'currency', 'blNo'],
  },
  {
    code: 'load', name: '装船装运', org: 'shipping', stage: '港口装运', kind: 'append', from: ['export'], next: ['declare', 'transit'],
    fields: ['vessel', 'voyage', 'containerNo', 'sealNo', 'portOfLoading', 'departureTime', 'blNo'],
  },
  {
    code: 'transit', name: '在途运输监测', org: 'shipping', stage: '国际运输', kind: 'append', from: ['load', 'transit'], next: ['declare', 'transit'],
    fields: ['position', 'temperature', 'humidity', 'note'],
  },
  {
    code: 'declare', name: '海关报关', org: 'customs', stage: '海关申报', kind: 'append', from: ['load', 'transit'], next: ['clear'],
    fields: ['declarationNo', 'hsCode', 'duty', 'declarationFile', 'declarePort'],
  },
  {
    code: 'clear', name: '口岸放行', org: 'customs', stage: '通关放行', kind: 'append', from: ['declare'], next: ['storage', 'distribute'],
    fields: ['clearanceNo', 'arrivalPort', 'arrivalTime', 'inspectionResult'],
  },
  {
    code: 'storage', name: '保税仓储', org: 'shipping', stage: '保税仓储', kind: 'append', from: ['clear'], next: ['distribute'],
    fields: ['warehouse', 'temperature', 'stockQty'],
  },
  {
    code: 'distribute', name: '分销零售', org: 'importer', stage: '终端销售', kind: 'append', from: ['clear', 'storage'], next: [],
    fields: ['distributor', 'channel', 'salePrice', 'region'],
  },
];

const ACTION_MAP = Object.fromEntries(ACTIONS.map((a) => [a.code, a]));

class Chaincode {
  constructor(genesis) {
    this.genesis = genesis;
  }

  orgName(id) {
    const o = (this.genesis.orgs || []).find((x) => x.id === id);
    return o ? o.name : id;
  }

  /** 组织是否加入某通道（通道隔离） */
  channelMembers(channelName) {
    const c = (this.genesis.channels || []).find((x) => x.name === channelName);
    return c ? c.members : [];
  }

  /**
   * 执行交易（纯函数：不修改状态，只返回读写集）
   * @param {object} tx
   * @param {function} getState (key) => value
   */
  execute(tx, getState) {
    const p = tx.payload || {};
    switch (tx.type) {
      case TX_TYPES.PROVENANCE: return this.executeProvenance(tx, p, getState);
      case TX_TYPES.CERTIFICATE: return this.executeCertificate(tx, p, getState);
      case TX_TYPES.LOGISTICS: return this.executeLogistics(tx, p, getState);
      case TX_TYPES.CUSTOMS: return this.executeCustoms(tx, p, getState);
      case TX_TYPES.EVIDENCE: return this.executeEvidence(tx, p, getState);
      case TX_TYPES.ANCHOR: return this.executeAnchor(tx, p, getState);
      case TX_TYPES.AUDIT: return this.executeAudit(tx, p, getState);
      default: return { ok: false, code: 'UNKNOWN_TX_TYPE', message: `未知交易类型 ${tx.type}` };
    }
  }

  // ---------------------------------------------------------------- 溯源事件
  executeProvenance(tx, pIn, getState) {
    // 溯源动作的「执行方」以交易签名身份（tx.orgId）为准，不接受载荷自报组织
    const p = Object.assign({}, pIn, { orgId: tx.orgId });
    const action = ACTION_MAP[p.action];
    if (!action) return { ok: false, code: 'ACTION_UNKNOWN', message: `未知溯源动作 ${p.action}` };
    if (!p.productId) return { ok: false, code: 'PRODUCT_ID_REQUIRED', message: '必须携带商品溯源码 productId' };
    const productKey = `product:${p.productId}`;
    const prod = getState(productKey);
    if (p.orgId !== action.org) {
      if (action.kind === 'create') {
        return { ok: false, code: 'ACTION_NOT_ALLOWED', message: `动作「${action.name}」只能由 ${this.orgName(action.org)}(ID: ${action.org}) 执行，当前提交方为 ${this.orgName(p.orgId)}(ID: ${p.orgId})` };
      }
      if (!prod) return { ok: false, code: 'PRODUCT_NOT_FOUND', message: `商品 ${p.productId} 不存在或尚未上链，无法执行「${action.name}」` };
      if (!this.channelMembers(tx.channel).includes(p.orgId)) {        return { ok: false, code: 'NOT_CHANNEL_MEMBER', message: `组织 ${this.orgName(p.orgId)} 未加入通道 ${tx.channel}，无权提交交易` };
      }
      return { ok: false, code: 'ACTION_NOT_ALLOWED', message: `动作「${action.name}」只能由 ${this.orgName(action.org)}(ID: ${action.org}) 执行，当前提交方为 ${this.orgName(p.orgId)}(ID: ${p.orgId})` };
    }

    let nextProduct;
    let seq;
    if (action.kind === 'create') {
      if (prod) return { ok: false, code: 'DUPLICATE_PRODUCT', message: '该溯源码已登记，禁止重复登记' };
      if (!p.name || !p.batchNo) return { ok: false, code: 'REQUIRED_FIELD', message: '生产登记必须填写商品名称 name 与批次号 batchNo' };
      seq = 0;
      nextProduct = {
        productId: p.productId,
        name: p.name,
        batchNo: p.batchNo,
        category: p.category || '其他',
        origin: p.origin || '',
        spec: p.spec || '',
        quantity: p.quantity ?? null,
        unit: p.unit || '',
        productionDate: p.productionDate || '',
        qualityReportHash: p.qualityReportFile ? p.qualityReportFile.sha256 : '',
        unitPrice: null,
        totalValue: null,
        currency: 'USD',
        exporter: '',
        importer: '',
        destination: '',
        contractNo: '',
        blNo: '',
        currentStage: 'create',
        currentStageName: action.stage,
        events: 1,
        status: 'normal',
        createdAt: tx.createdAt,
        createdBy: p.orgId,
        channel: tx.channel,
        lastTxId: tx.txId,
      };
    } else {
      if (!prod) return { ok: false, code: 'PRODUCT_NOT_FOUND', message: '商品不存在或尚未上链' };
      if (!action.from.includes(prod.currentStage)) {
        const need = action.from.map((c) => ACTION_MAP[c].name).join(' 或 ');
        return {
          ok: false, code: 'STAGE_MISMATCH',
          message: `当前环节为「${prod.currentStageName}」，不能直接执行「${action.name}」（需先完成：${need}）`,
        };
      }
      if (prod.events >= 90) return { ok: false, code: 'EVENT_LIMIT', message: '单商品存证事件过多' };
      if (p.blNo && prod.blNo && p.blNo !== prod.blNo) {
        return { ok: false, code: 'BL_CONFLICT', message: '提单号与商品已存证的提单号不一致' };
      }
      seq = prod.events;
      const upd = {
        ...prod,
        currentStage: action.code,
        currentStageName: action.stage,
        events: prod.events + 1,
        lastTxId: tx.txId,
      };
      if (p.blNo) upd.blNo = p.blNo;
      if (p.vessel) upd.vessel = p.vessel;
      if (p.containerNo) upd.containerNo = p.containerNo;
      if (p.declarationNo) upd.declarationNo = p.declarationNo;
      if (p.clearanceNo) upd.clearanceNo = p.clearanceNo;
      if (p.importer && !upd.importer) upd.importer = p.importer;
      if (action.code === 'export') {
        if (p.exporter) upd.exporter = p.exporter;
        if (p.destination) upd.destination = p.destination;
        if (p.contractNo) upd.contractNo = p.contractNo;
        if (p.unitPrice !== undefined) upd.unitPrice = p.unitPrice;
        if (p.totalValue !== undefined) upd.totalValue = p.totalValue;
        if (p.currency) upd.currency = p.currency;
      }
      if (p.distributor) upd.distributor = p.distributor;
      if (action.code === 'load') upd.status = 'shipping';
      if (action.code === 'declare') upd.status = 'declaring';
      if (action.code === 'clear') upd.status = 'cleared';
      if (action.code === 'distribute') upd.status = 'distributed';
      if (p.temperature !== undefined && Number(p.temperature) > 8) upd.status = 'alarm';
      nextProduct = upd;
    }

    const event = {
      seq,
      action: action.code,
      actionName: action.name,
      stage: action.stage,
      orgId: p.orgId,
      orgName: this.orgName(p.orgId),
      operator: p.operator || this.orgName(tx.orgId),
      location: p.location || p.portOfLoading || p.portOfCall || p.warehouse || p.arrivalPort || '',
      data: sanitize(p),
      txId: tx.txId,
      channel: tx.channel,
      timestamp: tx.createdAt,
    };

    return {
      ok: true,
      code: 'OK',
      message: action.kind === 'create' ? '商品已登记上链' : `「${action.name}」事件已上链`,
      writes: [
        { key: productKey, op: 'put', value: nextProduct },
        { key: `evt:${p.productId}:${seq}`, op: 'put', value: event },
      ],
      events: [{ name: action.kind === 'create' ? 'ProductCreated' : 'StageAdvanced', payload: { productId: p.productId, stage: action.code } }],
    };
  }

  // ---------------------------------------------------------------- 证书存证
  executeCertificate(tx, p, getState) {
    const c = p.certificate || p;
    if (!c.certNo || !c.type) return { ok: false, code: 'INVALID_CERT', message: '证书必须包含证书编号 certNo 与类型 type' };
    const key = `cert:${c.certNo.toLowerCase()}`;
    if (getState(key)) return { ok: false, code: 'CERT_DUPLICATE', message: '该证书编号已上链存证，禁止重复存证（防止一证多用）' };
    if (!c.digest || !(c.digest.sha256 || c.digest.sm3)) {
      return { ok: false, code: 'DIGEST_REQUIRED', message: '证书必须提供文件摘要 digest.sha256 / digest.sm3' };
    }
    if (c.productId && !getState(`product:${c.productId}`)) {
      return { ok: false, code: 'PRODUCT_NOT_FOUND', message: '关联商品尚未上链，不能先存证其证书' };
    }
    const rec = {
      certNo: c.certNo,
      type: c.type,
      issuer: c.issuer || this.orgName(tx.orgId),
      orgId: tx.orgId,
      productId: c.productId || '',
      subject: c.subject || '',
      validFrom: c.validFrom || '',
      validUntil: c.validUntil || '',
      digest: c.digest,
      algorithm: c.digest.sm3 ? 'SHA-256+SM3' : 'SHA-256',
      remark: c.remark || '',
      txId: tx.txId,
      channel: tx.channel,
      status: 'valid',
      createdAt: tx.createdAt,
    };
    return {
      ok: true,
      code: 'OK',
      message: '证书摘要已上链存证',
      writes: [{ key, op: 'put', value: rec }],
      events: [{ name: 'CertificateAnchored', payload: { certNo: c.certNo, productId: c.productId } }],
    };
  }

  // ---------------------------------------------------------------- IoT 物流数据
  executeLogistics(tx, p, getState) {
    if (!p.productId) return { ok: false, code: 'PRODUCT_ID_REQUIRED', message: '物流数据必须关联溯源码' };
    const prod = getState(`product:${p.productId}`);
    if (!prod) return { ok: false, code: 'PRODUCT_NOT_FOUND', message: '商品尚未上链' };
    const temp = Number(p.temperature);
    if (p.temperature === undefined || p.temperature === null || !Number.isFinite(temp)) {
      return { ok: false, code: 'TEMP_INVALID', message: '必须提供数值型温度 temperature' };
    }
    const max = p.maxTemp !== undefined ? Number(p.maxTemp) : 8;
    const min = p.minTemp !== undefined ? Number(p.minTemp) : -2;
    const alarm = temp > max || temp < min;
    const rec = {
      productId: p.productId,
      temperature: temp,
      humidity: p.humidity ?? null,
      position: p.position || '',
      vessel: p.vessel || '',
      maxTemp: max,
      minTemp: min,
      alarm,
      alarmReason: alarm ? `温度 ${temp}℃ 超出 [${min}, ${max}]℃ 区间` : '',
      orgId: tx.orgId,
      txId: tx.txId,
      createdAt: tx.createdAt,
    };
    const writes = [{ key: `iot:${p.productId}:${prod.events}:${tx.txId.slice(0, 8)}`, op: 'put', value: rec }];
    if (alarm) writes.push({ key: `product:${p.productId}`, op: 'put', value: { ...prod, status: 'alarm', events: prod.events + 1 } });
    return {
      ok: true,
      code: 'OK',
      message: alarm ? `冷链异常：${temp}℃ 超出阈值，已上链留痕` : '物流监测数据已上链',
      writes,
      events: [{ name: alarm ? 'ColdChainAlarm' : 'IoTAnchored', payload: { productId: p.productId, temperature: temp } }],
    };
  }

  // ---------------------------------------------------------------- 报关单存证
  executeCustoms(tx, p, getState) {
    if (!p.productId) return { ok: false, code: 'PRODUCT_ID_REQUIRED', message: '必须关联溯源码' };
    if (!getState(`product:${p.productId}`)) return { ok: false, code: 'PRODUCT_NOT_FOUND', message: '商品尚未上链' };
    if (!p.declarationNo) return { ok: false, code: 'REQUIRED_FIELD', message: '必须填写报关单号 declarationNo' };
    const key = `customs:${p.declarationNo.toLowerCase()}`;
    if (getState(key)) return { ok: false, code: 'CUSTOMS_DUPLICATE', message: '该报关单号已存证' };
    const rec = {
      declarationNo: p.declarationNo,
      productId: p.productId,
      hsCode: p.hsCode || '',
      duty: p.duty ?? null,
      declarePort: p.declarePort || '',
      digest: p.digest || null,
      orgId: tx.orgId,
      txId: tx.txId,
      createdAt: tx.createdAt,
    };
    return {
      ok: true, code: 'OK', message: '报关单摘要已上链存证',
      writes: [{ key, op: 'put', value: rec }],
      events: [{ name: 'CustomsAnchored', payload: { productId: p.productId, declarationNo: p.declarationNo } }],
    };
  }

  // ---------------------------------------------------------------- 一般电子证据
  executeEvidence(tx, p, getState) {
    if (!p.title) return { ok: false, code: 'REQUIRED_FIELD', message: '存证必须填写标题 title' };
    if (!p.digest || !(p.digest.sha256 || p.digest.sm3)) return { ok: false, code: 'DIGEST_REQUIRED', message: '存证必须提供文件摘要 digest' };
    if (p.productId && !getState(`product:${p.productId}`)) return { ok: false, code: 'PRODUCT_NOT_FOUND', message: '关联商品尚未上链' };
    const evidenceId = p.evidenceId || `EVI-${tx.txId.slice(0, 16).toUpperCase()}`;
    const key = `evidence:${evidenceId}`;
    if (getState(key)) return { ok: false, code: 'EVIDENCE_DUPLICATE', message: '该存证编号已存在' };
    const rec = {
      evidenceId,
      title: p.title,
      type: p.type || 'general',
      productId: p.productId || '',
      digest: p.digest,
      fileName: p.fileName || '',
      remark: p.remark || '',
      orgId: tx.orgId,
      txId: tx.txId,
      channel: tx.channel,
      status: 'valid',
      createdAt: tx.createdAt,
    };
    return {
      ok: true, code: 'OK', message: '电子证据摘要已上链存证',
      writes: [{ key, op: 'put', value: rec }],
      events: [{ name: 'EvidenceAnchored', payload: { evidenceId } }],
    };
  }

  // ---------------------------------------------------------------- 批量锚定（Merkle 批量存证）
  executeAnchor(tx, p, getState) {
    const items = Array.isArray(p.items) ? p.items : [];
    if (!items.length) return { ok: false, code: 'EMPTY_ANCHOR', message: '锚定批次不能为空' };
    if (items.length > 500) return { ok: false, code: 'ANCHOR_TOO_LARGE', message: '单次最多锚定 500 份文件' };
    const writes = [];
    const evs = [];
    for (const it of items) {
      if (!it.fileName || !it.sha256) return { ok: false, code: 'INVALID_ITEM', message: '每个锚定项必须包含 fileName 与 sha256' };
      const anchorId = `ANC-${it.sha256.slice(0, 16)}`;
      if (getState(`anchor:${anchorId}`)) return { ok: false, code: 'ANCHOR_DUPLICATE', message: `文件 ${it.fileName} 已锚定` };
      const rec = {
        anchorId, fileName: it.fileName, sha256: it.sha256, sm3: it.sm3 || '',
        productId: it.productId || '', orgId: tx.orgId,
        batchId: p.batchId || `B-${tx.txId.slice(0, 8)}`,
        txId: tx.txId, createdAt: tx.createdAt, status: 'valid',
      };
      writes.push({ key: `anchor:${anchorId}`, op: 'put', value: rec });
      evs.push({ name: 'FileAnchored', payload: { anchorId } });
    }
    return { ok: true, code: 'OK', message: `已锚定 ${items.length} 份文件摘要`, writes, events: evs };
  }

  // ---------------------------------------------------------------- 监管稽查
  executeAudit(tx, p, getState) {
    const product = getState(`product:${p.productId}`);
    if (!product) return { ok: false, code: 'PRODUCT_NOT_FOUND', message: '被稽查商品尚未上链' };
    const auditId = `AUD-${tx.txId.slice(0, 12).toUpperCase()}`;
    const rec = {
      auditId, productId: p.productId, result: p.result || 'pass',
      findings: p.findings || '', inspector: p.inspector || this.orgName(tx.orgId),
      txId: tx.txId, createdAt: tx.createdAt,
    };
    const upd = { ...product, status: p.result === 'fail' ? 'flagged' : product.status };
    return {
      ok: true,
      code: 'OK',
      message: p.result === 'fail' ? '稽查发现异常，商品状态已标记为 flagged' : '稽查未发现异常，已上链留痕',
      writes: [
        { key: `audit:${auditId}`, op: 'put', value: rec },
        { key: `product:${p.productId}`, op: 'put', value: upd },
      ],
      events: [{ name: 'AuditRecorded', payload: { auditId, result: rec.result } }],
    };
  }

  /**
   * 读取：商品完整溯源链路（按 seq 排序）
   * 说明：IoT 告警也会递增 product.events，因此这里做一次范围扫描，避免漏事件
   */
  queryTrace(productId, getState) {
    const product = getState(`product:${productId}`);
    if (!product) return null;
    const events = [];
    for (let i = 0; i <= product.events + 40; i++) {
      const e = getState(`evt:${productId}:${i}`);
      if (e) events.push(e);
    }
    events.sort((a, b) => a.seq - b.seq);
    return { product, events };
  }
}

function sanitize(p) {
  const out = {};
  for (const [k, v] of Object.entries(p)) {
    if (['productId', 'action', 'orgId'].includes(k)) continue;
    if (v === undefined || v === null || v === '') continue;
    out[k] = v;
  }
  return out;
}

module.exports = { Chaincode, ACTIONS, ACTION_MAP };
