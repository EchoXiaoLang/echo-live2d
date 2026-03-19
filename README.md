## shuziren（数字人 Web 应用）

本仓库按 `docs/BLUEPRINT.md` 与 `docs/MEMORY.md` 迭代实现。

### 本地开发（推荐：conda + nvm；依赖用 docker）
详见：`docs/DEV_LOCAL.md`

### 一键启动（开发态）
> 首次启动会初始化数据库与默认数据。

```bash
docker compose up -d --build
```

### 访问
- Web（用户端/管理端）：`http://localhost:3000`
- API（健康检查）：`http://localhost:8000/healthz`

### 用户端：切换角色/形象
首页左侧支持切换：
- **角色**：来自 `GET /public/roles`
- **形象**：来自 `GET /public/avatars`

连接 WebSocket 后会发送 `session.start`，携带 `role_uuid/avatar_uuid`，后端会更新会话绑定并按角色路由智能体与知识库。

> 开箱演示：默认 seed 的 Avatar 已配置 Live2D 官方样例（Hiyori），无需你手动填写 `model3.json` 即可看到真实模型。

### 管理后台
- 登录/注册：`http://localhost:3000/admin/login`
- 后台首页：`http://localhost:3000/admin`
- 审计日志：`http://localhost:3000/admin/audit`
- 配置（最小版）：
  - Agent Providers：`http://localhost:3000/admin/providers`
  - Roles：`http://localhost:3000/admin/roles`
  - Avatars：`http://localhost:3000/admin/avatars`

### 第三方智能体（SSE）对接（可选）
后端支持通过环境变量切换智能体 provider：
- **stub（默认）**：本地占位 token 流
- **third_party_sse**：通用 SSE 适配器

在 `docker-compose.yml` 的 `api` 服务增加/覆盖环境变量：
- `AGENT_PROVIDER=third_party_sse`
- `THIRD_PARTY_AGENT_BASE_URL=<你的第三方服务地址>`
- `THIRD_PARTY_AGENT_SSE_PATH=/sse`（可选）
- `THIRD_PARTY_AGENT_API_KEY=<可选>`

同时也支持 **DB 配置**（推荐）：
- 进入 `Admin -> Providers` 创建一个 `type=third_party_sse` 的 provider
- 在 `Admin -> Roles` 创建/选择角色，并设置 `default_agent_provider` 指向该 provider
- WS 建连后发送 `session.start` 时携带 `role_uuid`，即可按角色路由到对应 provider（后端会回退 env 作为默认）

### 密钥与敏感配置
- `APP_MASTER_KEY`：用于加密存储 provider/KB 的 `auth_json`（例如 API Key）。开发态已在 `docker-compose.yml` 提供默认值；生产请替换为安全随机值并妥善保管。

### 第三方知识库（HTTP JSON）对接（可选）
- 在 `Admin -> KB` 创建一个 `type=http_json` 的 KB connection（base_url + config_json 里的 path/timeout）
- 在 `Admin -> KB Bindings` 将某个角色绑定到该 KB connection
- 对话时后端会按会话 `role_uuid` 检索 KB，并将片段注入智能体输入，同时在 `agent.final` 返回 citations，并记录 `kb_ms`

### ASR/TTS 替换 stub（HTTP JSON 适配器，可选）
默认 ASR/TTS 为 stub（用于验证链路）。如需接入自建/云服务，有两种方式：

- **方式 A（推荐）：DB 配置（按角色路由）**
  - 进入 `Admin -> ASR` 创建一个 provider
    - `type=http_json`
    - `base_url=<你的 ASR 服务地址>`
    - `api_key`（可选，仅写入不回显）
    - `config_json`（可选）支持：
      - `partial_path`：默认 `/asr/partial`
      - `final_path`：默认 `/asr/final`
      - `timeout_sec`：默认 30
  - 进入 `Admin -> TTS` 创建一个 provider
    - `type=http_json`
    - `base_url=<你的 TTS 服务地址>`
    - `api_key`（可选，仅写入不回显）
    - `config_json`（可选）支持：
      - `path`：默认 `/tts`
      - `sample_rate`：默认 16000
      - `timeout_sec`：默认 60
  - 进入 `Admin -> Roles`，把该角色的 `default_asr_provider/default_tts_provider` 指向上面创建的 provider
  - 回到首页切换该角色（会发送 `session.start(role_uuid=...)`），你会看到左侧状态里：
    - `asr_provider` / `tts_provider` 显示为 `http_json`（来自 `session.ack`），表示链路已按角色生效

- **方式 B：环境变量（全局）**

- **ASR**
  - `ASR_PROVIDER=http_json`
  - `ASR_HTTP_BASE_URL`
  - `ASR_HTTP_PARTIAL_PATH`（默认 `/asr/partial`）
  - `ASR_HTTP_FINAL_PATH`（默认 `/asr/final`）
  - `ASR_HTTP_API_KEY`（可选）

- **TTS**
  - `TTS_PROVIDER=http_json`
  - `TTS_HTTP_BASE_URL`
  - `TTS_HTTP_PATH`（默认 `/tts`）
  - `TTS_HTTP_API_KEY`（可选）
  - `TTS_HTTP_SAMPLE_RATE`（默认 16000）

接口约定见：
- `apps/api/app/asr/http_json.py`
- `apps/api/app/tts/http_json.py`

### 内置免费 TTS（edge_tts / gTTS）
本项目还内置了两种**无需自行申请 key** 的 TTS provider（适合开发/演示）：

- **`edge_tts`**：基于 Microsoft Edge 的语音合成能力（依赖 `edge-tts` 包）
- **`gtts`**：Google Text-to-Speech（依赖 `gTTS` 包）

使用方式（推荐：按角色路由）：
- 进入 `Admin -> TTS` 创建一个 provider，`type` 选择 `edge_tts` 或 `gtts`
- 进入 `Admin -> Roles`，把该角色的 `default_tts_provider` 指向上面创建的 provider
- 回到首页切换该角色（会发送 `session.start(role_uuid=...)`），后端会按会话角色生效

#### `gtts` 需要 ffmpeg（重要）
`gtts` 生成的是 **MP3**，后端会用 `ffmpeg` 转成前端需要的 `pcm_s16le` 流。因此：

- **Docker 方式运行 API**：已在 `infra/docker/api.Dockerfile` 安装 `ffmpeg`，无需额外处理。
- **mac 本地运行 API（conda/venv）**：请先安装 `ffmpeg`：

```bash
brew install ffmpeg
```

> 如果你选择 `gtts` 作为 TTS provider 但机器上没有 `ffmpeg`，会表现为“有 TTS 任务但没声音/无法播放”。

### 文档
- 蓝图：`docs/BLUEPRINT.md`
- 记忆/进度：`docs/MEMORY.md`

