# 自贸港跨境商品溯源与存证联盟链（FTZ-Chain）

> 区块链技术原理及应用 · 课程设计 / 考核作业
>
> 基于**联盟链（Consortium Blockchain）** 的自贸港跨境商品溯源与存证系统，
> 6 个联盟成员 / 3 个核心业务方节点 / PoA 权威证明共识 / 双通道隔离。
>
> **纯 Node.js 实现，零第三方依赖**，不需要 Docker、不需要 Hyperledger Fabric、不需要联网。

---

## 一、为什么是「三个业务方 + 一条联盟链」

跨境商品溯源天然是**多方协作**：一件海南芒果要经过生产方 → 出口商 → 承运方 → 海关 → 进口商的
反复交接。传统中心化平台存三个硬伤：数据可被平台方单方面修改、各业务方的数据孤岛互不信任、
出问题后无法自证清白。联盟链把这些问题一次性解决：**多方共同记账、只有联盟成员能写、谁都改不了历史**。

本系统按真实业务设计了 6 个联盟成员，其中 **3 个是必须在线才能闭环的核心业务方节点**：

| 节点 | 组织 | MSP | 在业务中的角色 |
|---|---|---|---|
| **node1** | 海南奇珍生态农业有限公司 | ProducerMSP | 生产方 + 出口商：生产登记、质检证书、收储、出口申报 |
| **node2** | 洋浦海关 | CustomsMSP | 监管方：海关申报审核、口岸放行、稽查抽检 |
| **node3** | 中远海运物流有限公司 | ShippingMSP | 承运方：装船、在途冷链、报关单、保税仓储 |
| node4（扩展） | TradeMax Pte. Ltd. | ImporterMSP | 境外进口商：分销零售 |
| node5（扩展） | 自贸港区块链运营中心 | AdminMSP | 联盟运营：监管审计通道 |
| node6（扩展） | 海南省农产品质量检测中心 | LabMSP | 检测机构：唯一具备签发官方证书权限的角色 |

**通道（Channel）隔离**：
- `trace-channel` —— 跨境商品溯源通道（生产方 / 海关 / 物流 / 进口商 / 检测机构）
- `audit-channel` —— 监管审计通道（海关 / 运营方 / 生产方 / 物流 / 检测机构），业务数据与监管数据分离

---

## 二、快速开始（3 条命令）

```bash
npm run dev       # ① 一键启动联盟链（3 个核心业务方节点，首次运行自动初始化）
npm run demo      # ② 另开一个终端，自动执行完整的跨境溯源 + 存证业务流程
npm run stop      # ③ 停止联盟链（或在运行 npm run dev 的终端按 Ctrl + C）
```

启动后浏览器打开 **http://127.0.0.1:7201** 进入「溯源与存证控制台」，
打开 **:7202** / **:7203** 看到的是海关 / 物流方的本节点视图。

`npm run dev` 会自动处理各种情况，不会抛出 `EADDRINUSE` 堆栈：

| 情况 | 行为 |
|---|---|
| 首次运行（未初始化） | 自动执行初始化，生成身份密钥与创世配置 |
| 端口被本项目的链占用 | 提示「联盟链已在运行」，并列出各节点地址 |
| 端口被其他程序占用 | 列出占用进程 PID 与三种处理方式 |
| 加 `--force` | 自动结束占用端口的进程后启动 |

```bash
npm run dev -- --nodes 5       # 启动 5 个节点
npm run dev -- --interval 1000 # 出块间隔 1 秒
npm run dev -- --force         # 端口被占用时强制重启
```

常用命令：

| 命令 | 说明 |
|---|---|
| **`npm run dev`** | **一键启动联盟链（推荐）**，前台运行，`Ctrl+C` 停止 |
| **`npm run stop`** | **停止全部节点**（兼容 dev / up / nodeX 三种启动方式） |
| `npm run demo` | 跑完整业务演示（溯源 12 步 + 存证 + 攻击演示 + 查询验证） |
| `npm run node1` / `node2` / `node3` | 以独立进程方式逐个启动节点（最贴近真实部署，需开 3 个终端） |
| `npm run up` | 后台常驻方式启动节点，日志写入 `logs/` |
| `npm run status` | 查看各节点高度、交易数、最新区块哈希 |
| `npm run selftest` | 25 项区块链功能自检（共识 / 同步 / Merkle / RBAC / 篡改检测） |
| `npm run e2e` | 浏览器端到端测试（真实点击按钮提交交易、篡改与恢复） |
| `npm run reset` | 清空账本并重新初始化 |

---

## 三、区块链核心技术的落地位置

| 区块链原理 | 在本系统中的实现 | 代码位置 |
|---|---|---|
| 区块与哈希链 | 区块头含 `previousHash`，逐块串联，改任一字节后续全断 | `backend/chain/blockchain.js` |
| Merkle 树 | 交易叶子哈希 → Merkle 根写入区块头，支持 SPV 证明 | `backend/lib/merkle.js` |
| PoA 共识 | 联盟成员按创世配置轮值出块，出块间隔可配（默认 2s） | `backend/chain/consensus.js` |
| P2P 网络 | 节点间 HTTP 广播区块/交易、心跳、孤儿块、断线追块 | `backend/net/p2p.js` |
| 非对称加密与签名 | secp256k1（同比特币/以太坊）：业务方私钥签名，节点公钥验签 | `backend/lib/crypto.js` |
| 国密算法 | 纯 JS 实现 GB/T 32905-2016 **SM3**（已通过官方测试向量），文件双摘要 | `backend/lib/sm3.js` |
| 智能合约（链码） | 溯源状态机、证书防重复、冷链阈值告警、批量锚定 | `backend/chain/chaincode.js` |
| 成员身份 / RBAC | 通道 + 证书 + 组织 + 角色 四要素鉴权，拒绝记录留痕 | `backend/chain/rbac.js` |
| 通道隔离 | 两条通道，成员资格由创世配置决定 | `config/genesis.json` |
| 世界状态 | 链码读写集落地为 KV 状态库（类比 Fabric LevelDB） | `backend/chain/state.js` |
| 防重放 / 防双花 | 交易时间窗校验 + txId 去重 + 交易池冲突预检 | `backend/chain/tx.js` |

### 溯源状态机（链码强制）

```
生产登记 → 收储入库 → 出口申报 → 港口装运 → 国际运输 → 海关报关 → 通关放行 → 保税仓储 → 终端销售
   create   receive     export      load       transit     declare      clear      storage   distribute
```

每一步只能由对应组织执行，且**上一步没完成就不能执行下一步**；
违反规则（越权、跳步、伪造签名、未授权通道）的交易会被链码拒绝并写入拒绝台账。

---

## 五、P2P 网络（与教学项目同构）

节点之间采用 **TCP 长连接 + NDJSON 消息协议**，文件结构与老师的教学项目一致：

```
backend/p2p/
├── P2p.js             # P2P 网络主体：TCP 服务、连接邻居、消息处理、区块同步
├── messages-type.js   # 消息类型常量
├── messages.js        # 消息构造器（静态方法）
├── Block.js           # 区块类（index / previousHash / hash / txRoot / transactions）
├── Blockchain.js      # 区块链门面（与教学项目命名一致的全部方法）
├── bendiCunchu.js     # 本地账本持久化（syDuquQukuailian / syBaocunQukuailian）
├── blockchain-adapter.js  # 把教学项目的方法约定挂到账本内核上
└── channel.js         # 适配层：给节点业务代码提供「广播 / 同步 / 状态」接口
```

**`Blockchain.js` 方法与教学项目一一对应**：

| 教学项目方法 | 本项目 | 说明 |
|---|---|---|
| `latestBlock` / `get()` | ✅ | 最新区块 / 整条链 |
| `isValidChain(chain?)` | ✅ | 整链校验 |
| `jiaoyanQukuailianXiangqing(chain?)` | ✅ | 详细校验，返回出错区块与原因 |
| `isChainLonger(chain)` | ✅ | 新链是否更长 |
| `addBlock(block)` | ✅ | 追加区块（含哈希 / Merkle / 父链校验） |
| `replaceChain(chain)` | ✅ | 更长且合法才替换 |
| `mine(data)` | ✅ | 出块（差异见下） |
| `baocunBendiQukuailian()` / `jiazaiBendiQukuailian()` | ✅ | 本地持久化（`bendiCunchu.js`） |

**消息类型**（`messages-type.js`）：

| 编号 | 消息 | 说明 |
|---|---|---|
| 0 | `REQUEST_LATEST_BLOCK` | 请求最新区块 |
| 1 | `RECEIVE_LATEST_BLOCK` | 响应最新区块 |
| 2 | `REQUEST_LATEST_BLOCKCHAIN` | 请求整条链（本地账本异常或落后很多时） |
| 3 | `RECEIVE_LATEST_BLOCKCHAIN` | 响应整条链 |
| 4 | `HANDSHAKE` | 握手，交换监听端口 |
| 5 | `RECEIVE_TRANSACTION` | 广播一笔新交易（溯源 / 存证） |

**区块同步逻辑**（`P2p.js → handleReceivedLatestBlock`）：

1. 收到邻居的最新块 → 与本地最新块比较哈希
2. 完全相同 → 忽略
3. 对方块正好接在本地链尾 → `addBlock()` 追加，并向其他邻居转播
4. 对方链更长 / 同高度不同哈希（分叉） → 请求整条链
5. 收到整链 → `replaceChain()` 校验「更长且每块合法」才替换，否则拒绝
6. 本地账本已被篡改（`isValidChain() === false`） → 主动向邻居请求整链恢复

---

## 五之二、为什么联盟链用 PoA，而不用工作量证明（PoW）

教学项目用 `difficulty = 3` 的工作量证明挖矿来演示区块链原理，这是**公有链**的共识方式；
本系统的场景是**自贸港政务监管联盟链**，因此改用 PoA（权威证明）。原因如下：

| 维度 | PoW（教学项目） | PoA（本系统） | 联盟链为何需要 PoA |
|---|---|---|---|
| 出块速度 | 需要不断试 random nonce，耗时不确定 | 轮值直接出块，间隔固定 2 秒 | 溯源业务高频写入，必须确定可预期 |
| 算力消耗 | 每个节点都要挖 | 不需要算力 | 政务系统不应为共识耗费资源 |
| 成员准入 | 任何人都能挖矿 | 只有联盟成员（有证书）能出块 | **联盟链的本质就是准入制** |
| 出块者身份 | 无法确定下一块谁出 | 轮值表事先确定 | 监管场景需要明确责任主体 |
| 能耗 | 高 | 极低 | 绿色低碳 |

**关键点**：PoW 解决的是「陌生人之间如何取得信任」；联盟链解决的是「已知互不信任的
机构之间如何协作」。前者需要经济激励与算力竞争，后者只需要成员资格与多数派诚实假设
（N 个节点中 ≥ N/2+1 诚实，账本即不可被单点篡改）。用 PoW 来做联盟链，属于用例错配。

本系统中与 PoW 等价的安全保障体现在别处：
- **不可篡改**：区块头哈希 + Merkle 根 + 父哈希链（篡改检测页可一键验证）
- **防伪造**：secp256k1 数字签名（私钥签名、公钥验签）
- **防越权**：RBAC 四要素鉴权（通道 / 证书 / 组织 / 角色）
- **防单点作恶**：多副本 + 多数派纠正（篡改后可从邻居恢复）

---

## 六、控制台功能

| 页面 | 内容 |
|---|---|
| 联盟链总览 | 区块/交易/节点/世界状态/拒绝数统计、最新区块、通道成员、实时出块流 |
| 网络拓扑与共识 | 节点 P2P 拓扑图、PoA 轮值出块表、多副本一致性、通道隔离 |
| 跨境商品溯源 | 完整业务链路时间线（每步对应区块 + Merkle 叶子 + 交易哈希）、证书、冷链、稽查 |
| 证书与证据存证 | EvidenceTx / AnchorTx / CustomsTx / AuditTx 存证记录与摘要 |
| 文件验真 | 本地计算 SHA-256（+SM3）→ 与链上摘要比对，文件不出浏览器 |
| 业务方提交入链 | 以任意业务方身份签名提交交易；一键「篡改后再提交」演示验签失败 |
| 区块浏览器 | 区块头明细、Merkle 树图形化、交易载荷、SPV 证明验证 |
| 交易与拒绝台账 | 全部上链交易 + 被拒绝的越权/非法交易（留痕可追溯） |
| 篡改检测与恢复 | 一键篡改账本 → 审计发现异常 → 从对等节点多副本恢复 |
| 原理与设计 | 技术映射表、交易生命周期、安全性分析 |

---

## 七、安全性验证（演示脚本会自动执行）

| 攻击方式 | 防御机制 | 演示结果 |
|---|---|---|
| 物流方冒充生产方登记 | RBAC：动作与组织绑定 | `ACTION_NOT_ALLOWED` 拒绝 |
| 跳过装船直接报关 | 链码状态机 | `STAGE_MISMATCH` / `PRODUCT_NOT_FOUND` 拒绝 |
| 签名后篡改交易载荷 | 数字签名 | `BAD_SIGNATURE` 拒绝 |
| 访问未加入的通道 | 通道隔离 | `CHANNEL_NOT_FOUND` 拒绝 |
| 同一证书编号重复存证 | 证书唯一性约束 | `CERT_DUPLICATE` 拒绝 |
| 直接篡改本节点账本文件 | 区块头哈希 + Merkle 根 | 审计发现异常区块 |
| 单节点数据被改 | 多副本多数派 | 自动从对等节点恢复 |

---

## 八、目录结构

```
├── contracts/                 # 链码（智能合约）：shuruShangLian.js 溯源与存证业务规则
├── config/genesis.json        # 创世配置（联盟成员、证书、通道、PoA 轮值表）
├── data/                      # 运行时数据（账本、世界状态、私钥）—— 由 npm run init 生成
│   ├── keys/                  #   各业务方私钥（生产环境应在业务方本地保管）
│   └── node1..5/              #   每个节点独立的账本 blocks.ndjson + state.json
├── backend/
│   ├── node.js                # 节点主程序（接入层 / 背书层 / 共识层 / 网络层 / 存储层）
│   ├── lib/                   # 工具库：config、crypto（签名）、sm3（国密）、merkle、util
│   ├── chain/                 # 链核心：blockchain、consensus、chaincode、rbac、state、tx
│   ├── p2p/                   # P2P 网络（与教学项目同构）
│   │   ├── P2p.js             #   TCP 服务 + 消息处理 + 区块同步
│   │   ├── messages-type.js   #   消息类型常量
│   │   ├── messages.js        #   消息构造器
│   │   ├── Block.js           #   区块类
│   │   ├── Blockchain.js      #   区块链门面（方法名与教学项目一致）
│   │   ├── bendiCunchu.js     #   本地账本持久化（syDuquQukuailian / syBaocunQukuailian）
│   │   ├── blockchain-adapter.js  # 给内核挂 P2P / CLI 需要的兼容方法
│   │   └── channel.js         #   适配层（业务代码 ↔ P2P）
│   └── net/                   # 网络辅助：http（零依赖服务框架）、ws（WebSocket）、http-client
├── frontend/                  # 控制台（原生 JS + CSS，零依赖）
├── scripts/                   # init / dev / stop / demo / selftest / e2e / status / reset
└── shots/                     # 界面截图
```

---

## 九、与 Hyperledger Fabric 的对应关系

| Fabric 概念 | 本系统 |
|---|---|
| Peer 节点 / Orderer | 每个业务方一个 Peer；PoA 轮值节点兼任排序 |
| Channel / MSP | `trace-channel`、`audit-channel`，成员由 genesis 决定 |
| Chaincode（Go/Java） | `contracts/shuruShangLian.js`（读写集模型一致） |
| Endorsement Policy | `backend/chain/rbac.js` 的 POLICY + 链码动作绑定 |
| LevelDB 状态库 | `backend/chain/state.js` |
| Gossip 协议 | `backend/p2p/P2p.js`（TCP + NDJSON 消息广播 + 整链同步） |

区别在于本系统用 PoA 替代 Raft 排序、用 TCP 原生套接字 + JSON 消息替代 gRPC，
实现更轻量，便于在单机上完整演示「多节点共识 + 账本同步 + 篡改检测」的全过程。
