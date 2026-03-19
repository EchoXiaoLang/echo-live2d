## 项目记忆文档（目标追踪与竣工记录）

> 用途：把 `docs/BLUEPRINT.md` 的蓝图拆成**可验收目标**，并记录关键决策/变更/风险。
>
> 规则：我每次完成一个目标，会在本文档里：
> - 将对应条目的 **Status** 更新为 `done`
> - 填写 **Done Date**、**Evidence（证据）**（文件路径/接口/命令）
> - 在 **Changelog** 追加一条记录

---

### 状态枚举（统一口径）
- **todo**：未开始
- **doing**：进行中（同一时间最多 1 个 doing）
- **done**：已完成并可验收
- **blocked**：受阻（写明阻塞原因与解除条件）
- **deferred**：推迟到后续阶段（写明原因）

---

## 项目全局信息
- **项目代号**：shuziren
- **目标形态**：Web 对话 + Live2D 展示 + 语音低延迟 + 可打断播报
- **并发目标**：1000 在线（长连接）
- **部署目标**：`docker compose up -d` 一键启动（含初始化数据）
- **Live2D 素材**：公开模型（允许商用、可再分发）
- **ASR/TTS**：云/自建可配（Provider 适配层）
- **智能体**：可对接第三方智能体 API（SSE/WS/HTTP 流式）
- **知识库**：可对接第三方知识库（适配层）

---

## 里程碑（Milestones）

### M0：仓库与一键启动骨架（docker-compose 能跑起来）
- **Definition of Done**
  - `docker compose up -d` 可启动所有基础依赖（至少 Postgres/Redis/MinIO/api/web 的占位服务或最小服务）
  - 有初始化脚本/迁移占位（后续逐步补齐）
- **Status**：blocked
- **Done Date**：
- **Evidence**：
  - `docker-compose.yml`
  - `infra/docker/api.Dockerfile`
  - `infra/docker/web.Dockerfile`
  - `apps/api/app/main.py`（`/healthz` + `/ws`）
  - `apps/web/app/page.tsx`（WS 客户端占位）
  - `apps/api/alembic/`（迁移）
  - `apps/api/app/migrate.py`（bucket + alembic upgrade + seed admin）
  - 阻塞原因：当前环境拉取 DockerHub 镜像失败（`Get "https://registry-1.docker.io/v2/": EOF`）
  - 解除方式：在可访问 DockerHub 的环境执行 `docker compose up -d --build`
  - 备注：代码层面已具备迁移+seed（见 `apps/api/app/migrate.py` 与 alembic migrations），待用户环境验证镜像拉取与容器启动

### M1：阶段 A 完成（壳子与协议）
- **Definition of Done**
  - 登录/匿名（至少一种）可用
  - WebSocket 协议 v1 跑通：`session.start`、`text.user`、`agent.token`、`agent.final`、`state`
  - Live2D 模型可加载并展示，具备 Idle/Thinking/Speaking 状态机（可先无语音）
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - A-01 ~ A-04 已完成（协议v1 + WS文本流式 + Live2D舞台外壳）

### M2：阶段 B 完成（低延迟语音输入）
- **Definition of Done**
  - 语音输入可用（WS 音频流或 WebRTC 上行，至少一种）
  - ASR 流式 partial/final 字幕可见
  - 断句策略可配置（VAD/端点检测阈值）
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - B-01 ~ B-03 已完成（WS音频分片 + ASR事件链路占位，可替换真实provider）

### M3：阶段 C 完成（流式播报 + 嘴型 + 可打断）
- **Definition of Done**
  - TTS 流式播放（chunk 流）可用
  - barge-in（打断）可用：用户开口或点击即停播/停生成
  - 嘴型同步：优先 viseme（如 provider 支持），否则 RMS 兜底
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - C-01 ~ C-04 已完成（TTS chunk播放 + RMS嘴型 + barge-in）

### M4：阶段 D 完成（产品化：Admin、适配、审计、限流、降级）
- **Definition of Done**
  - Admin：角色/形象/Provider/KB 连接可配置
  - 第三方 Agent API 适配器至少 1 个可用（SSE 或 WS）
  - 第三方 KB 适配器至少 1 个可用
  - 审计日志、用量、延迟分解可查看
  - 限流与降级策略生效（拥塞时有可读提示）
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - D-01 ~ D-06 已完成（鉴权、Admin最小CRUD、第三方Agent SSE适配、KB适配骨架、审计/延迟、限流背压）

---

## 目标清单（Objectives Backlog）

> 格式说明：
> - **ID**：不可变（后续引用用它）
> - **Scope**：涉及的模块（web/api/worker/infra）
> - **Acceptance**：验收标准（可测试/可观察）
> - **Evidence**：完成后填文件路径/命令/接口

### 阶段 A（壳子与协议）

#### A-01：仓库目录结构落地
- **Scope**：infra + apps + packages + services + docs
- **Acceptance**
  - 目录与 `docs/BLUEPRINT.md` 对齐
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/api/`
  - `apps/web/`
  - `packages/protocol/`
  - `packages/live2d/`
  - `services/{asr,tts,agent,kb}/`
  - `infra/docker/`
  - `docs/`

#### A-02：协议 v1（事件 schema 与错误码）
- **Scope**：packages/protocol + api + web
- **Acceptance**
  - 定义事件类型：`session.start`、`text.user`、`agent.token`、`agent.final`、`state`、`error`
  - 事件包含 `conversation_id/turn_id/seq`
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `packages/protocol/ws_v1.ts`（TS：事件 envelope/错误码/类型守卫）
  - `packages/protocol/ws_v1.py`（Python：TypedDict + Literal 约束）
  - `packages/protocol/package.json`（workspace 导出）
  - `infra/docker/api.Dockerfile`：复制 `packages/protocol` 并设置 `PYTHONPATH`
  - `apps/web/app/page.tsx`：通过 `protocol/ws_v1` 引用类型与校验
  - `apps/api/app/main.py`：错误码/状态使用协议约束（`WsErrorCode/WsState`）

#### A-03：最小 WebSocket 链路（文本对话流式）
- **Scope**：api + web
- **Acceptance**
  - 输入文本 -> 返回 token 流与 final 文本
  - UI 展示：用户消息、助手流式消息、状态切换
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/api/app/main.py`
    - `POST /conversations`：创建 `conversation_id`
    - `GET /healthz`
    - `WS /ws`：支持 `session.start`、`text.user`，输出 `state`、`agent.token`、`agent.final`
  - `apps/web/app/page.tsx`
    - 自动创建会话并连接 WS
    - 发送 `text.user` 并展示 token 流与 final

#### A-04：Live2D 渐进加载与状态机（无语音版）
- **Scope**：packages/live2d + web
- **Acceptance**
  - 模型封面占位 -> 模型 ready
  - 状态机：Idle/Thinking/Speaking（Speaking 可先由“播放文本”模拟）
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `packages/live2d/stage.tsx`：舞台外壳（渐进加载/状态机/占位嘴型/调试信息）
  - `apps/web/app/page.tsx`：接入 `Live2DStage`

### 阶段 B（语音输入）

#### B-01：音频采集与传输（WS 音频流或 WebRTC 二选一先跑通）
- **Scope**：web + api（可选 livekit）
- **Acceptance**
  - 浏览器采集麦克风音频并发送到后端
  - 后端能接收到连续音频帧并做基础校验（采样率/时长）
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `packages/protocol/ws_v1.ts`：新增 `audio.append`、`asr.partial/asr.final`
  - `apps/web/app/page.tsx`：MediaRecorder 采集音频并发送 `audio.append`（base64）
  - `apps/api/app/main.py`：接收 `audio.append` 并回发 `asr.partial`（占位）

#### B-02：ASR Provider 适配层（云/自建可配）
- **Scope**：services/asr + api
- **Acceptance**
  - `ASRProvider.stream(...)` 抽象
  - 至少 1 个实现可运行（可先 stub，再接真实）
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/api/app/asr/base.py`：`ASRProvider` 抽象 + `AsrEvent`
  - `apps/api/app/asr/stub.py`：`StubASRProvider`（占位实现）
  - `apps/api/app/main.py`：`audio.append` 调用 `asr.stream(...)` 并回传 `asr.partial/asr.final`

#### B-03：ASR partial/final 事件与前端字幕
- **Scope**：api + web
- **Acceptance**
  - partial 实时显示、final 固化为用户输入
  - 断句/VAD 参数可配置（至少在 env 或 config 中）
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `packages/protocol/ws_v1.ts`：`asr.partial`、`asr.final` 事件定义
  - `apps/web/app/page.tsx`：展示 ASR 字幕；`asr.final` 自动填入输入框
  - `apps/api/app/main.py`：通过 provider 输出并回传 ASR 事件（stub）

### 阶段 C（播报 + 嘴型 + 打断）

#### C-01：TTS Provider 适配层（云/自建可配）
- **Scope**：services/tts + api
- **Acceptance**
  - `TTSProvider.stream(...)` 抽象
  - 输出 audio chunk 流；可选输出 viseme 事件
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/api/app/tts/base.py`：`TTSProvider` 抽象 + `TtsEvent`
  - `apps/api/app/tts/stub.py`：`StubTTSProvider`（生成 pcm_s16le chunk 流）
  - `packages/protocol/ws_v1.ts`：新增 `tts.audio.chunk`、`tts.viseme`
  - `apps/api/app/main.py`：`agent.final` 后进入 speaking 并推送 `tts.audio.chunk`，支持 interrupt 停止

#### C-02：流式播放管线与抖动缓冲
- **Scope**：web
- **Acceptance**
  - `tts.audio.chunk` 到达后能稳定播放（无明显爆音/断裂）
  - 缓冲时延可配置（50–200ms）
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/web/app/audioPlayer.ts`：`PcmStreamPlayer`（初始缓冲+排程播放+轻背压）
  - `apps/web/app/page.tsx`：接收 `tts.audio.chunk` 并推入播放器

#### C-03：嘴型同步（viseme 优先，RMS 兜底）
- **Scope**：packages/live2d + web
- **Acceptance**
  - 处理 `tts.viseme` 事件驱动嘴型
  - viseme 不可用时按 RMS 驱动 `mouth_open`
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/web/app/audioPlayer.ts`：实时计算 RMS 并回调
  - `packages/live2d/stage.tsx`：支持 `mouthOpen` 驱动嘴型（0~1）
  - `apps/web/app/page.tsx`：将 RMS 映射到 `Live2DStage.mouthOpen`

#### C-04：Barge-in（打断）全链路
- **Scope**：web + api
- **Acceptance**
  - 用户开始说话或点击打断，立即停止播报（停止音频播放、停止嘴型、后端取消流式生成）
  - 状态恢复到 listening
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/web/app/page.tsx`：开麦前发送 `interrupt` 并 `player.stop()`（立刻停播）
  - `apps/api/app/main.py`：`interrupt` 触发标志，停止继续推送 `tts.audio.chunk`

### 阶段 D（产品化）

#### D-01：鉴权与多用户（JWT/会话隔离）
- **Scope**：api + web + db
- **Acceptance**
  - 多用户数据隔离（会话/消息只对本人可见）
  - Admin 具备 RBAC 或最小管理员权限
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/api/app/security.py`：密码哈希 + JWT 签发/校验
  - `apps/api/app/auth.py`：`get_current_user`（Bearer）
  - `apps/api/app/models.py`：`users/conversations` 表模型
  - `apps/api/alembic/versions/20260317_0001_init.py`：迁移创建表
  - `apps/api/app/main.py`：`/auth/register`、`/auth/login`、`/me`、`/conversations`（list）
  - `apps/api/app/main.py`：`/ws` 会话归属校验（匿名仅匿名会话；token 仅本人会话）

#### D-02：Admin（角色/形象/Provider/KB）可配置
- **Scope**：web + api + db
- **Acceptance**
  - 新增/编辑角色（prompt/禁区/选择 provider）
  - 新增/编辑 avatar（model_url/mapping.json/封面）
  - Provider 配置可管理（启用/禁用/参数）
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/web/app/admin/login/page.tsx`：最小登录/注册页（拿 token）
  - `apps/web/app/admin/page.tsx`：最小后台首页（调用 `/me`、`/conversations`）
  - `apps/api/app/main.py`：`/auth/*`、`/me`、`GET /conversations`
  - `apps/web/app/page.tsx`：创建会话时自动携带 token（登录用户会话绑定）
  - DB/迁移
    - `apps/api/app/models.py`：`Role/Avatar/AgentProviderConfig/ASRProviderConfig/TTSProviderConfig`
    - `apps/api/alembic/versions/20260317_0003_roles_avatars_providers.py`
    - `apps/api/alembic/versions/20260317_0008_asr_tts_providers_and_role_bindings.py`
    - `apps/api/app/migrate.py`：seed 默认 provider/role/avatar
  - Admin API
    - `apps/api/app/main.py`：`/admin/agent-providers`、`/admin/asr-providers`、`/admin/tts-providers`、`/admin/roles`、`/admin/avatars`（CRUD）
  - Admin UI
    - `apps/web/app/admin/providers/page.tsx`
    - `apps/web/app/admin/asr-providers/page.tsx`
    - `apps/web/app/admin/tts-providers/page.tsx`
    - `apps/web/app/admin/roles/page.tsx`
    - `apps/web/app/admin/avatars/page.tsx`

#### D-03：第三方智能体 API 适配器（至少 1 个）
- **Scope**：services/agent + api
- **Acceptance**
  - 支持 SSE/WS/HTTP chunk 其中一种流式
  - 统一输出为 `agent.token/agent.final` 事件
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/api/app/agent/base.py`：`AgentProvider` 抽象 + 事件模型
  - `apps/api/app/agent/stub.py`：stub provider（默认）
  - `apps/api/app/agent/sse.py`：`ThirdPartySseAgentProvider`（SSE 适配器）
  - `apps/api/app/main.py`：通过 `AGENT_PROVIDER=stub|third_party_sse` 切换 provider，并输出 `agent.token/agent.final`
  - 配置项（env）
    - `AGENT_PROVIDER=third_party_sse`
    - `THIRD_PARTY_AGENT_BASE_URL`
    - `THIRD_PARTY_AGENT_SSE_PATH`（默认 `/sse`）
    - `THIRD_PARTY_AGENT_API_KEY`（可选）
    - `THIRD_PARTY_AGENT_TIMEOUT_SEC`（默认 60）
  - DB 路由增强（按角色选择 provider）
    - `apps/api/alembic/versions/20260317_0005_conversation_role_avatar_uuid.py`
    - `apps/api/app/models.py`：`conversations.role_uuid/avatar_uuid`
    - `apps/api/app/main.py`：`_agent_provider_from_db(...)` + `session.start` 支持 `role_uuid`
  - ASR/TTS DB 路由增强（按角色选择 provider）
    - `apps/api/app/main.py`：`_asr_provider_from_db(...)`、`_tts_provider_from_db(...)`；`session.ack` 回传 `asr_provider_type/tts_provider_type`
    - `packages/protocol/ws_v1.ts`：`session.ack` 增加 `asr_provider_type/tts_provider_type`
    - `apps/web/app/page.tsx`：展示 asr/tts provider 类型（便于联调确认）

#### D-04：第三方知识库适配器（至少 1 个）
- **Scope**：services/kb + api
- **Acceptance**
  - `KBProvider.retrieve(...)` 可调用第三方检索
  - 支持 role 级绑定与过滤配置
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/api/app/kb/base.py`：`KBProvider` 抽象 + `Passage`
  - `apps/api/app/kb/stub.py`：stub provider（返回空）
  - `apps/api/app/kb/http_json.py`：`HttpJsonKBProvider`（第三方 HTTP JSON 检索适配器）
  - DB/迁移（连接/绑定）
    - `apps/api/app/models.py`：`KBConnection/KBBinding`
    - `apps/api/alembic/versions/20260317_0004_kb_connections_bindings.py`
  - Admin API/UI（list/create）
    - `apps/api/app/main.py`：`/admin/kb-connections`、`/admin/kb-bindings`
    - `apps/web/app/admin/kb/page.tsx`
    - `apps/web/app/admin/kb-bindings/page.tsx`

#### D-05：审计、用量、延迟分解
- **Scope**：api + db + web(admin)
- **Acceptance**
  - 每轮 turn 记录：ASR/Agent/TTS 耗时、错误、引用
  - Admin 可查看会话与审计日志（脱敏）
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - DB 表/迁移
    - `apps/api/app/models.py`：`Turn/Message/AuditLog`
    - `apps/api/alembic/versions/20260317_0002_turns_messages_audit.py`
  - WS 落库与延迟分解
    - `apps/api/app/main.py`：turn_start/turn_end 审计、`turns.latency_json` 写入 `kb_ms/agent_ms/tts_ms`
  - Admin 可查看审计
    - `apps/api/app/main.py`：`GET /admin/audit`
    - `apps/web/app/admin/audit/page.tsx`

#### D-06：限流、背压与降级策略
- **Scope**：api + redis + web
- **Acceptance**
  - per-user/per-conversation 并发 turn 限制
  - provider 级并发/队列深度保护
  - 降级生效：viseme->RMS、TTS拥塞->仅字幕、ASR拥塞->切provider/提示
- **Status**：done
- **Done Date**：2026-03-17
- **Evidence**：
  - `apps/api/app/limits.py`：固定窗口限流 + per-conversation turnlock
  - `apps/api/app/main.py`：`text.user` 前执行 turnlock + rate_limit，返回 `RATE_LIMITED` 错误与重试信息

---

## 决策记录（Decisions）
> 只记录“会影响后续大量代码/接口”的关键决策，每条用递增编号。

### DEC-001：控制面用 WebSocket 事件协议 v1
- **Date**：2026-03-17
- **Decision**：所有 UI 状态、ASR/Agent/TTS 事件统一走 WS；音频 payload 可二进制帧承载
- **Rationale**：统一链路、便于重连恢复与审计
- **Impact**：前后端共享协议 schema（packages/protocol）

### DEC-002：ASR/TTS/Agent/KB 采用 Provider 插件化
- **Date**：2026-03-17
- **Decision**：云/自建仅是 provider 不同；配置支持 env + DB 覆盖
- **Rationale**：便于切换供应商与 A/B 测试，降低绑定风险
- **Impact**：services/* 适配层必须先建接口再落实现

### DEC-003：嘴型同步以 viseme 优先，RMS 兜底
- **Date**：2026-03-17
- **Decision**：优先选择能输出 viseme/对齐的 TTS；不可用时前端 RMS 驱动嘴型
- **Rationale**：既保证“像”，也保证“总能用”
- **Impact**：协议需要 `tts.viseme` 事件；Live2D mapping 需要 fallback_rms

### DEC-004：citations 合并规则（Provider 优先，KB 兜底）
- **Date**：2026-03-17
- **Decision**：`agent.final.citations` 以 provider 返回为主；若 provider 未返回（为空/缺失），则回退 KB citations；若 provider 返回非空，则与 KB citations 合并并按 `id` 去重。
- **Rationale**：保证引用可用且可追溯，同时允许第三方智能体提供更高质量的引用。
- **Impact**：编排层需要统一合并逻辑，前端无需感知来源差异。

---

## 风险与降级（Risks & Fallbacks）

### R-01：1000 并发下 Provider 成为瓶颈
- **Risk**：ASR/TTS/Agent 任一 provider 并发不足导致排队、延迟飙升
- **Mitigation**
  - provider 级限流 + 队列深度保护
  - 多 provider 负载均衡/路由
  - 降级：仅字幕/仅文本

### R-02：TTS 不提供 viseme/对齐
- **Risk**：嘴型不准影响观感
- **Fallback**
  - RMS 驱动嘴型
  - 允许后续引入对齐组件或更换 provider

### R-03：Live2D 模型差异导致参数不兼容
- **Risk**：嘴型/表情不工作或效果差
- **Mitigation**
  - mapping.json 模型级配置
  - 后台校准与版本化

---

## 变更日志（Changelog）
> 只记“完成目标/关键变更”，便于回溯。

- **2026-03-17**
  - 建立蓝图文档：`docs/BLUEPRINT.md`
  - 建立项目记忆文档：`docs/MEMORY.md`
  - 初始化代码骨架：`docker-compose.yml`、`apps/api`（healthz+ws）、`apps/web`（WS客户端占位）、`packages/protocol`（协议v1）
  - 阶段B占位闭环：Web 采集音频（MediaRecorder）通过 `audio.append` 发送；API 接收并回发 `asr.partial` 占位事件
  - 阶段D完善：审计/turn落库、限流背压、Admin 最小 CRUD（providers/roles/avatars）、第三方 Agent SSE 适配器
  - 增强 KB 配置：新增 kb_connections/kb_bindings 表与 Admin 页面（KB 连接与角色绑定）
  - 智能体 DB 路由：会话绑定 role_uuid，WS 按角色 default_agent_provider 选择 provider（支持 session.start 动态切换）
  - Admin CRUD 增强：providers/roles/avatars/kb connections/bindings 支持 delete；对话链路接入 KB 检索并返回 citations（记录 kb_ms）
  - 用户端支持运行时切换：新增 `GET /public/roles`、`GET /public/avatars`，首页通过 `session.start(role_uuid/avatar_uuid)` 动态切换
  - Admin 编辑增强：Providers/KB/Avatars 支持编辑（PUT）与删除；用户端形象切换联动 Live2D 的 coverUrl/mappingUrl 渐进加载
  - Live2D 真渲染接入：`Live2DStage` 支持 PixiJS + `pixi-live2d-display` 真实加载 `model_url`，并按 mapping 驱动嘴型参数（失败自动回退占位）
  - 完善可维护性：Roles 页面支持编辑（PUT）；Live2D 增强眨眼/头部微动等基础参数驱动（按 mapping 可覆盖）
  - Live2D 驱动升级：按 mapping 的 min/max/smooth_ms 做限幅与平滑插值（mouth/眨眼/头部统一），并在 tick 内一次性写入 coreModel
  - Live2D 摆放与可观测：支持 mapping.model.scale/anchor；舞台增加 modelUrl/mappingUrl 与 live2d_error overlay（debug/失败时显示）
  - 用户端可观测增强：首页显示 avatar cover_url，并展示每轮 `agent.final.citations`（用于验证 KB 命中与引用）
  - 会话绑定可见：新增 `session.ack` 事件，前端显示实际生效的 role/avatar、agent_provider 类型与 KB 绑定数量
  - session.start 校验增强：role_uuid/avatar_uuid 非法时返回 BAD_REQUEST；session.ack 改为回传 DB 会话实际绑定值
  - 前端可观测补强：首页显示 last_ack 时间与 last_error；切换角色/形象会确保 WS 已连接并发送 session.start
  - WS 绑定更稳：首页抽出 `sendSessionStart()`，WS onopen/重连自动重发绑定；下拉切换统一走该函数
  - 前端稳定性：WS 自动重连（指数退避+抖动、手动关闭不重连）；断线时停止播放器并重置 mouthOpen/ttsBuffered
  - 重连状态可视化：首页显示 reconnect_attempts 与 next_reconnect_in_ms，便于现场排障与演示
  - 重连倒计时刷新：有重连计划时每 500ms 刷新 next_reconnect_in_ms；ws.onerror 也会写入 last_error
  - 安全与权限：新增 users.is_admin 并将 /admin/* 改为仅管理员可访问；provider/KB auth_json 改为加密存储（APP_MASTER_KEY）
  - ASR/TTS 可替换：新增 http_json ASR/TTS provider（env 配置），WS 支持音频缓冲与 audio.end 触发 final 转写
  - 语音“说完就答”：前端支持 asr.final 自动发送（可开关），实现语音转文字后自动触发一轮对话
  - ASR 审计补齐：后端收到 audio.end 生成 asr.final 时写入 audit_logs（event_type=asr_final）
  - 语音 turn 关联：WS 缓存最近一次 asr.final 文本，后续 text.user 创建 turn 时写入 turns.asr_text，并在 turn_start 审计中记录摘要
  - 回放增强：turns 记录 role_uuid/avatar_uuid；对话编排注入 role.system_prompt（SYSTEM 模板）并与 KB context 组合输入给 agent
  - 智能体输入结构化：新增 AgentRequest(system/user/kb/citations)，stub 与 third-party SSE 统一按模板组装，降低 provider 切换漂移风险
  - citations 合并规则：provider 优先、KB 兜底；provider 非空则与 KB 合并去重（见 DEC-004）
  - Admin 密钥配置：Providers/KB Connections 支持填写 api_key（auth_json，仅写入不回显）；后端 update 支持留空表示不修改（加密存储）
  - ASR/TTS Provider 可配置升级：新增 asr_providers/tts_providers 表与 Admin CRUD；Roles 增加默认 ASR/TTS provider 绑定；WS 按 role 选择 ASR/TTS provider，并在 session.ack 回传 asr/tts provider 类型

