## 本地开发手册（conda + nvm + docker）

目标：后端用 **conda** 管理 Python 环境；前端用 **nvm** 固定 Node 版本；数据库/Redis/MinIO 用 **Docker Compose** 一键启动。

---

### 0. 前置依赖

- **Docker Desktop**（用于启动 Postgres/Redis/MinIO）
- **conda**（Miniconda/Anaconda 均可）
- **nvm**（Node 版本管理）

---

### 1. 启动基础依赖（仅数据库/Redis/MinIO）

在仓库根目录执行：

```bash
docker compose up -d postgres redis minio
```

检查端口：
- Postgres：`localhost:5432`
- Redis：`localhost:6379`
- MinIO：`localhost:9000`（console：`localhost:9001`）

默认 MinIO 账号（开发态）：
- user：`minio`
- pass：`minio123456`

---

### 2. 后端（API）本地开发（conda）

进入后端目录：

```bash
cd apps/api
```

创建并激活 conda 环境：

```bash
conda env create -f environment.yml
conda activate shuziren-api
```

准备环境变量（示例，开发态）：

推荐做法：复制示例文件为 `.env`（后端启动会自动加载，无需手动 export）：

```bash
cp .env.example .env
```

或你也可以选择在当前终端手动 export（仅对当前终端生效）：

```bash
export APP_ENV=dev
export DATABASE_URL="postgresql+psycopg://shuziren:shuziren@localhost:5432/shuziren"
export REDIS_URL="redis://localhost:6379/0"
export S3_ENDPOINT="http://localhost:9000"
export S3_ACCESS_KEY="minio"
export S3_SECRET_KEY="minio123456"
export S3_BUCKET="shuziren"
export JWT_SECRET="dev-secret-change-me"
export APP_MASTER_KEY="dev-master-key-change-me"
```

首次初始化（迁移 + seed 管理员/默认数据）：

```bash
python -m app.migrate
```

启动 API：

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

验证：
- 健康检查：`http://localhost:8000/healthz`

---

### 3. 前端（Web）本地开发（nvm）

回到仓库根目录：

```bash
cd ../..
```

使用 `.nvmrc` 指定 Node 版本（当前为 20）：

```bash
nvm install
nvm use
node -v
```

安装依赖（workspace）：

```bash
npm install
```

启动 Web：

推荐做法：复制示例文件为 `.env.local`（Next.js 会自动加载）：

```bash
cp apps/web/.env.example apps/web/.env.local
```

然后启动：

```bash
npm -w apps/web run dev
```

访问：
- 用户端/管理端：`http://localhost:3000`

---

### 4. 管理后台与默认账号

若你通过 `python -m app.migrate` 初始化，默认会 seed 一个管理员账号（见 `docker-compose.yml` 的 migrate 环境变量）：
- email：`admin@example.com`
- password：`admin123456`

入口：
- 登录：`http://localhost:3000/admin/login`
- 后台：首页 `http://localhost:3000/admin`

---

### 5. 常见问题（Troubleshooting）

#### 5.1 `npm install` 访问了错误镜像源（如 taobao registry 403）
- 检查是否设置了 npm registry：

```bash
npm config get registry
```

- 如不是 `https://registry.npmjs.org/`，可临时在当前终端设置：

```bash
npm config set registry https://registry.npmjs.org/
```

#### 5.2 端口冲突
- Postgres/Redis/MinIO/API/Web 端口被占用时，先停止冲突服务或改 compose 端口映射。

#### 5.3 WS 连不上
- 确认 API 已运行在 `:8000`
- Web 环境变量（开发态默认）：
  - `NEXT_PUBLIC_API_BASE=http://localhost:8000`
  - `NEXT_PUBLIC_WS_BASE=ws://localhost:8000`

