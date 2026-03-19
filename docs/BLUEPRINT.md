## 数字人 Web 应用蓝图（Live2D + 语音低延迟 + 可插拔 ASR/TTS/Agent）

### 目标与约束
- **产品形态**：网页对话 + 虚拟人展示（Live2D）
- **交互**：语音输入（低延迟流式）+ 流式播报（可打断 / barge-in）+ 文本输入兜底
- **嘴型**：优先 **viseme/音素对齐**，不可用时用 **RMS 音量驱动**兜底
- **知识库**：可对接第三方知识库（检索/RAG 适配层）
- **智能体**：可对接第三方智能体 API（SSE/WS/HTTP 流式），也支持本地编排模式
- **部署**：支持 `docker compose up -d` 一键启动（含初始化数据）
- **并发目标**：1000 在线（长连接），可水平扩展
- **素材许可**：公开 Live2D 模型，允许商用、可再分发（可作为默认演示模型）

---

## 端到端流程（伪代码）

### 核心链路
```text
用户进入网页 -> 登录/匿名 -> 选择角色(role)与形象(avatar)

按住说话/自动VAD开始:
  前端采集麦克风音频帧
  -> 发送到媒体入口(WS音频流 或 WebRTC上行)
  -> ASR流式识别(partial/final)
  -> 前端实时显示字幕(partial)

当ASR判定一句话结束(final):
  -> 对话编排/代理路由(本地Agent or 第三方Agent API)
  -> LLM流式输出 token
  -> 前端边显示助手文本(token流)

同时(或LLM完成后)触发TTS:
  -> TTS流式生成音频chunk
  -> 生成/携带口型对齐(viseme事件+时间戳)（若无则RMS兜底）
  -> 前端播放音频chunk + 按viseme驱动Live2D嘴型
  -> 动作状态: Idle -> Speaking -> Idle（带平滑过渡）

用户随时插话(barge-in):
  -> 前端发 interrupt
  -> 后端停止TTS/停止当前播报，取消未完成LLM流
  -> 立即回到聆听状态
```

---

## 架构总览（面向 1000 并发）

### 原则
- **控制面与媒体面分离**
  - **控制面**：WebSocket/HTTP（字幕、token流、状态、指令、配置）
  - **媒体面**：音频上行/下行（可 WS 音频流；追求更稳/更低延迟可选 WebRTC）
- **插件化**：ASR/TTS/Agent/Kb 全部按 Provider 适配器实现（云/自建只是不同 provider）
- **无状态扩展**：API 多副本，状态与限流在 Redis，主数据在 Postgres，大文件走对象存储/（可选）CDN
- **可观测**：每轮对话输出延迟分解与用量，支持审计追溯

### 组件清单（逻辑）
- **`web`**：Next.js（用户端 + 管理后台）
- **`api`**：FastAPI（HTTP + WebSocket，鉴权、会话、路由、限流、审计）
- **`worker`**：异步任务（知识库同步、离线评测、日志归档等）
- **`postgres`**：主数据（多用户、角色、会话、配置、审计）
- **`redis`**：会话状态、限流、短缓存、队列（可与 worker 配合）
- **`minio`**：Live2D 资产（模型/贴图/动作/封面）、音频缓存等
- **（可选）`nginx`**：反代、静态资源、WS Upgrade、统一入口
- **（可选）`livekit`**：WebRTC 音频上行（低延迟与稳定性更好）

---

## 技术栈建议

### 前端（Web）
- **框架**：Next.js + React + TypeScript
- **渲染**：PixiJS + Live2D Cubism Web SDK（或社区封装）
- **实时**：WebSocket（控制事件）；媒体可选 WS 音频流 / WebRTC 上行
- **音频**：Web Audio（流式播放、抖动缓冲、RMS 分析兜底嘴型）
- **管理后台**：同一套 Next.js 工程内（路由与权限隔离）

### 后端（Python）
- **网关与 WS**：FastAPI（异步）
- **任务**：Celery/RQ + Redis
- **数据库**：PostgreSQL
- **对象存储**：MinIO（S3 兼容）
- **（可选）WebRTC**：LiveKit（建议优先）

---

## 产品功能蓝图（对标“好用”的市面方案）

### 用户端（对话 + Live2D）
- **语音输入（低延迟）**
  - ASR partial 实时字幕
  - 断句（VAD 或端点检测）输出 final
  - 文本输入兜底（无麦/弱网）
- **流式播报（TTS）**
  - 边合成边播放（chunk 流）
  - **可打断（barge-in）**：用户开口/点击打断，立即停播与停生成
- **Live2D 展示**
  - 渐进加载：封面占位 -> 资源加载 -> 模型 ready
  - Idle / Speaking / Thinking 状态机（平滑过渡）
  - 嘴型同步：viseme 优先；RMS 兜底
  - 自然感：眨眼、呼吸、头部微动、注视点（可开关）
- **质量反馈**
  - 显示当前状态与网络质量
  - 每轮延迟分解（ASR/Agent/TTS）可选对用户隐藏、对调试打开

### 管理后台（Admin）
- **角色管理**
  - system prompt、人设、禁区、安全策略
  - 选择 Agent provider（本地/第三方），参数可配置
  - 工具权限（是否允许调用业务接口/知识库）
- **形象管理（Live2D）**
  - 资产（model/贴图/动作/封面）管理
  - 参数映射与在线校准（嘴型灵敏度/表情强度/平滑时间）
- **知识源管理**
  - 第三方知识库连接（API Key/空间ID/索引ID）
  - 绑定到角色（过滤规则、权限）
- **会话与审计**
  - 会话记录、引用证据、工具调用轨迹
  - 延迟、用量、错误分布

---

## Live2D 常见痛点与内置解决方案

### 痛点 1：加载慢/白屏
- **方案**：模型预加载 + 渐进式加载（封面 -> 贴图/动作 -> 完整可交互）
- **方案**：对象存储/（可选）CDN 强缓存，资源按内容 hash 版本化
- **方案**：低端机/弱网降级（降低纹理分辨率、禁用重物理）

### 痛点 2：不同模型参数不一致，嘴型/表情对不上
- **方案**：每个模型一份 **参数映射 JSON**（统一内部标准参数）
- **方案**：后台提供“校准面板”，可保存为该模型配置版本

### 痛点 3：流式 TTS 下口型不同步/延迟明显
- **方案**：TTS 输出 **viseme + 时间戳**（最优）
- **兜底**：前端 RMS 驱动 `mouth_open`，永远可用
- **方案**：音频抖动缓冲（50–200ms 可配置）保障音画一致性

### 痛点 4：动作/表情抖动、切换生硬
- **方案**：状态机带最短保持时间 + 过渡曲线（ease-in/out）
- **方案**：表情队列与优先级（避免互相抢占）

### 痛点 5：移动端卡顿
- **方案**：FPS/内存监测，动态降级渲染质量
- **方案**：调试面板（仅管理员/开发模式可见）

---

## Provider 适配层（ASR/TTS/Agent/KB 可插拔）

### 统一抽象接口（后端内部）
- **ASR**
  - `ASRProvider.stream(audio_frames, sample_rate, lang, ...) -> events(partial|final|vad|error)`
- **TTS**
  - `TTSProvider.stream(text, voice, rate, emotion, format) -> (audio_chunks, viseme_events?)`
- **Agent**
  - `AgentProvider.stream(messages, tools, kb, user_ctx) -> events(token|tool_call|final|citations|error)`
- **KB**
  - `KBProvider.retrieve(query, user_ctx, filters) -> passages[]`

### 配置策略（环境变量 + 数据库）
- **环境变量**：默认 provider、密钥、全局限额（方便一键部署）
- **数据库**：每个角色/租户可指定 provider 与参数（支持 A/B 测试与灰度切换）

---

## WebSocket 事件协议（建议固定为 v1）

### 连接与标识
- 先 `POST /conversations` 创建会话，返回 `conversation_id`
- 再 `wss://.../ws?conversation_id=...`
- 所有事件带：`conversation_id`、`turn_id`、`seq`（便于乱序/重连恢复）

### 客户端 -> 服务端（JSON）
- **`session.start`**：`{role_id, avatar_id, asr_cfg, tts_cfg, agent_cfg}`
- **`audio.append`**：音频帧（建议二进制帧；或 JSON 引用 `chunk_id`）
- **`audio.end`**：用户一句话结束（或由 VAD 自动触发）
- **`text.user`**：`{text}`
- **`interrupt`**：打断当前播报/生成
- **`client.ping`**：心跳

### 服务端 -> 客户端（JSON + 可选二进制）
- **`state`**：`idle|listening|thinking|speaking|error`
- **`asr.partial`**：`{text, stability, t_ms}`
- **`asr.final`**：`{text, t_ms}`
- **`agent.token`**：`{delta, seq}`
- **`agent.final`**：`{text, citations[], tool_traces?}`
- **`tts.audio.chunk`**：`{chunk_id, format, sample_rate, bytes_len, t_start_ms}` + 二进制 payload
- **`tts.viseme`**：`{t_ms, viseme, weight}`
- **`metrics`**：`{latency: {asr_ms, agent_ms, tts_ms}, queue_depth, provider_info}`
- **`error`**：`{code, message, retriable}`

---

## Live2D 参数映射 JSON（规范）
每个 `avatar` 绑定一份 `mapping.json`，用于统一嘴型/表情/头部等参数：

```json
{
  "model": {
    "url": "s3://avatars/demo/model3.json",
    "scale": 1.0,
    "anchor": { "x": 0.5, "y": 1.0 }
  },
  "params": {
    "mouth_open": { "name": "ParamMouthOpenY", "min": 0.0, "max": 1.0, "smooth_ms": 60 },
    "mouth_form": { "name": "ParamMouthForm", "min": -1.0, "max": 1.0, "smooth_ms": 80 },
    "eye_blink_l": { "name": "ParamEyeLOpen", "min": 0.0, "max": 1.0 },
    "eye_blink_r": { "name": "ParamEyeROpen", "min": 0.0, "max": 1.0 },
    "head_x": { "name": "ParamAngleX", "min": -30, "max": 30, "smooth_ms": 120 },
    "head_y": { "name": "ParamAngleY", "min": -30, "max": 30, "smooth_ms": 120 }
  },
  "viseme_map": {
    "A": { "mouth_open": 0.8, "mouth_form": 0.2 },
    "E": { "mouth_open": 0.5, "mouth_form": -0.3 },
    "I": { "mouth_open": 0.4, "mouth_form": -0.6 },
    "O": { "mouth_open": 0.7, "mouth_form": 0.4 },
    "U": { "mouth_open": 0.6, "mouth_form": 0.6 },
    "SIL": { "mouth_open": 0.0, "mouth_form": 0.0 }
  },
  "fallback_rms": {
    "enabled": true,
    "attack_ms": 30,
    "release_ms": 120,
    "gain": 1.6
  }
}
```

---

## 数据库蓝图（Postgres）

### 最小表（支持多用户）
- **`users`**：账号、密码哈希、状态、创建时间
- **`roles`**：角色名称、system prompt、安全策略、默认 agent provider
- **`avatars`**：模型 URL、封面 URL、参数映射 URL、许可证信息
- **`conversations`**：会话归属 user、绑定 role/avatar、状态、最后活跃时间
- **`turns`**：每轮 turn 的 ASR 文本、用户文本、助手文本、耗时分解
- **`messages`**：细粒度消息（user/assistant/tool），meta 记录引用/工具调用
- **`agent_providers` / `asr_providers` / `tts_providers`**：provider 配置（密钥加密存储）
- **`kb_connections`**：第三方知识库连接（密钥加密、索引/空间配置）
- **`kb_bindings`**：role 与 kb_connection 的绑定与过滤规则
- **`audit_logs`**：审计事件（含关键请求与安全相关操作）
- **`rate_limits`**（可选）：限流策略（也可配置化放 Redis/配置文件）

### 安全要求
- provider 凭证使用服务端主密钥加密（不明文落库）
- 审计日志记录：用户、会话、事件类型、关键参数（脱敏）

---

## Docker 一键部署蓝图（docker-compose）

### 目标
- 运行 `docker compose up -d` 后：
  - 自动数据库迁移
  - 自动创建默认管理员账号
  - 自动创建默认 role 与默认 avatar（指向可再分发公开模型资源）
  - 打开 `http://localhost:3000` 即可体验

### compose 服务（建议）
- **`web`**：Next.js（用户端+admin）
- **`api`**：FastAPI（HTTP+WS）
- **`worker`**：异步任务
- **`postgres`**
- **`redis`**
- **`minio`**
- **`migrate`**：启动时跑迁移与初始化数据
- **（可选）`nginx`**：统一入口与反代
- **（可选）`livekit`**：启用 WebRTC 音频上行时加入

---

## 并发 1000 的关键设计点
- **长连接**：1000 WebSocket 连接（api 必须异步、无阻塞）
- **限流与背压**
  - 每用户/每会话并发 turn 限制（避免刷爆 ASR/TTS/Agent）
  - provider 级并发上限与队列深度保护（超限返回可读错误并降级）
- **水平扩展**
  - `api` 多副本（无状态），会话状态与限流在 Redis
  - 大文件与模型资产走 MinIO/（可选）CDN
- **降级策略（产品必须内置）**
  - viseme 不可用 => RMS 嘴型
  - TTS 拥塞 => 仅字幕或延迟播报
  - ASR 拥塞 => 切 provider / 降采样率 / 调整断句阈值

---

## 目录结构建议（后续实现按此落仓库）
```
repo/
  apps/
    web/                 # Next.js (user + admin)
    api/                 # FastAPI (HTTP + WebSocket)
  packages/
    protocol/            # WS事件schema、共享类型、错误码
    live2d/              # Live2D渲染封装、参数映射、性能降级
  services/
    asr/                 # ASR providers (local/cloud)
    tts/                 # TTS providers (local/cloud)
    agent/               # Agent providers (local orchestration / third-party)
    kb/                  # KB providers (third-party adapters)
  infra/
    docker/
      docker-compose.yml
      nginx/
      init/              # 初始化脚本: default admin/role/avatar
  migrations/
  docs/
    BLUEPRINT.md
```

---

## 开发阶段（我后续将按此蓝图推进）
- **阶段 A（壳子与协议）**：登录 + WS 协议 + 文本对话流式 + Live2D 加载与状态机
- **阶段 B（低延迟语音）**：音频上行 + 流式 ASR（partial/final）+ 字幕
- **阶段 C（播报与口型）**：流式 TTS + viseme 嘴型 + barge-in
- **阶段 D（产品化）**：Admin 配置、第三方 Agent 适配、第三方 KB 适配、审计与限流、性能降级

