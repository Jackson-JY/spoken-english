# 英语口语训练产品 · 技术方案

**对应 PRD：v0.4（2026-11-30）· 个人使用 MVP**

本方案只覆盖 PRD 范围内的能力，不引入多用户、实时流式反馈和正式等级测评。

---

## 1. 范围与非目标

### 1.1 本方案要交付的能力

| 能力 | 技术落点 |
| --- | --- |
| 四种训练（每日混合 / 日常对话 / 技术面试 / 发音跟读） | 统一会话引擎 + 选题器；模式决定题型，目标决定下一题 |
| 用户 / 管理员双角色 | `users.role` + 业务数据按 `user_id` 隔离 + 管理端独立 API |
| 目标驱动的自适应出题 | Planner 从本轮错误与掌握度算出目标，教练按目标造句并过校验 |
| 冷启动 10 分钟诊断 | 固定 `baseline_v1` 题组，产出基线、难度带与首周重点 |
| 每日汇总与趋势 | `day_summaries` 快照 + `/api/stats/*`，同模式同配置才可比 |
| 训练手册 | 训练后从记录生成并留存快照，是产物、不参与出题 |
| 录完再评，非实时 | 录音上传 → 异步任务 → 评测结果回填 |
| 无参考文本评估（自由说）+ 有参考文本评估（跟读） | Azure Speech SDK 连续发音评估，服务端执行 |
| 文本教练（角色回应、追问、语法建议、STAR 反馈） | 结构化输出的 LLM 调用层 + 降级模板 |
| 一次一题、首答无提示、最多三轮连续纠错、只给一个动作 | 会话状态机在服务端做强约束，LLM 只做内容不做流程 |
| 错误库 / 语块 / 复习队列（+1/+3/+6/+13） | 错误归并 + 指纹 + 调度表 |
| 回听、词级跳转、手动订正、疑似误判标记 | 签名 URL + 词级时间戳 + 双份转写 |
| 额度、隐私、删除、导出 | 本地计量账本 + 软删除 + 保留期清理任务 |
| 云端不可用时的独立练习 | 本地优先写入 + 降级矩阵 |

### 1.2 非目标

- 实时逐词纠音、边说边打分。
- 自动判定 CEFR 等级（PRD 明确由独立评估提供）。
- 多人账号、社交、分享。
- 自动核实面试故事里的"结果"是否真实（只允许标记 `pending_result`）。

---

## 2. 关键决策

| # | 决策 | 结论 | 理由 | 备选与代价 |
| --- | --- | --- | --- | --- |
| D1 | 客户端形态 | 响应式 PWA（手机优先），非原生 App | 个人使用、要 `getUserMedia` 录音、要快速迭代；免上架 | 原生 App：录音与后台更稳，但双端成本与审核成本不划算 |
| D2 | 评测执行位置 | **服务端**批量评测 | 幂等、任务重试、结果归档、额度账本、密钥不出服务端；浏览器只负责录音上传 | 浏览器直连 Azure（短期 token）：省一次上传，但计量、重试、持久化都要在端上补，且 iOS Safari 上的 SDK 体积与兼容性更差 |
| D3 | Azure 接入方式 | Speech **SDK**（服务端 Node）连续识别，而非 REST | REST 单请求有时长约 60s 的约束，PRD 要求 60–90s 连续评估；连续模式才能稳定拿到词/音节/音素级结果 | REST：实现最简，但长音频要切片，切点会破坏流利度与韵律 |
| D4 | 音频标准化 | 上传后 ffmpeg 转 **16kHz / 16bit / 单声道 WAV** | 统一 Safari 的 `audio/mp4` 与 Chrome 的 `audio/webm;opus`；SDK 对 PCM WAV 最稳 | 端上转码：多一套 WASM 依赖，且端上格式仍不稳定 |
| D5 | 会话节奏控制 | 服务端状态机 + LLM 受限输出 | "一次一步 / 三轮上限 / 只给一个动作" 是硬约束，不能交给模型自觉 | 纯 prompt 约束：容易在长对话里漂移，无法验收 |
| D6 | 异步通道 | 提交返 `202` + SSE 推送进度，轮询兜底 | 90s 音频端到端 15–40s，需要可解释的中间态 | 纯轮询：实现更简单，但状态切换频繁、体验差 |
| D7 | 存储 | Postgres（结构化）+ 对象存储（Azure Blob，留 S3 适配层） | 音频不进库；原始 JSON 留作审计与复算 | 直接存磁盘：备份与签名 URL 都要自己写 |
| D8 | 身份 | **用户 / 管理员双角色**：账号密码 + HttpOnly 会话 Cookie；业务数据按 `user_id` 隔离，管理端独立路由 | 需要区分练习者与运营管理者，但不需要 OAuth / 组织 / 复杂 RBAC | 完整 OAuth、多租户组织：当前无收益 |
| D9 | 部署形态 | **复用已有阿里云 ECS（2C2G / 1.6 GiB）+ Docker Compose；Postgres 复用现有实例，入口复用宿主 nginx** | 计算与磁盘是沉没成本；但只剩约 650 MiB 内存，必须加 swap 并对容器设上限。Postgres 依赖 fsync 与 POSIX 权限，Container Apps 的 Azure Files 跑不起来 | 新开 Azure VM 2C4G：+$15–21/月；本机升 4 GiB：+¥30–70/月 |
| D10 | 选题策略 | **目标驱动，运行时生成题目：固定的是"练什么"，不是题目本身** | 固定题单无法针对本轮错误，也做不出陌生场景迁移；目标由确定性代码算出，措辞交给模型 | 纯固定题单：可预测但练不到点上；完全自由生成：不可复现、质量不可控 |

> D2/D3 不是不可逆的：评测入口是一个 `Assessor` 接口，若后续改浏览器直连或换供应商，只替换实现。

---

## 3. 总体架构

```
┌──────────────────────────────┐
│  Mobile PWA (React + TS)     │
│  · 录音 MediaRecorder        │
│  · 会话流 / 逐条消息         │
│  · 回听 + 词级跳转           │
│  · IndexedDB 离线队列        │
└──────────────┬───────────────┘
               │ HTTPS (JSON / multipart / SSE)
┌──────────────▼───────────────┐
│  API 服务 (Node + Fastify)   │
│  · 会话状态机 / 题序          │
│  · 上传签名与入库            │
│  · 额度闸门 (270min/月)      │
│  · LLM 教练编排 (SSE)        │
└───┬─────────┬─────────┬──────┘
    │         │         │
    │    ┌────▼────┐  ┌─▼───────────────┐
    │    │Postgres │  │ Aliyun OSS      │
    │    │ 业务数据 │  │ 音频 + 原始 JSON │
    │    └─────────┘  └─────────────────┘
    │
┌───▼──────────────────────────┐        ┌──────────────────────┐
│ Worker (独立进程)            │───────▶│ Azure Speech         │
│ · ffmpeg 转码/裁剪           │        │ 发音评估 (SDK)       │
│ · 连续发音评估               │        └──────────────────────┘
│ · 结果规范化与写入            │        ┌──────────────────────┐
│ · 复习调度的日切任务          │───────▶│ LLM (OpenAI 兼容)    │
└──────────────────────────────┘        └──────────────────────┘
```

- **部署单位是一台 ECS**：`api` / `worker` 两个容器接入现有 Docker 网络，Postgres 复用已在跑的 `postgres:16` 实例，不新增数据库进程与数据盘。评测是重 IO + 长耗时，API 与 Worker 仍分进程。
- **入口复用宿主 nginx**：80/443 与证书已有，只加一个 `server_name` 反代到 `127.0.0.1:3000`；SSE 需关闭 `proxy_buffering`，上传需放开 `client_max_body_size`，省掉 Caddy 与端口冲突。
- **内存是这台机器的硬约束**：1.6 GiB 中已用约 950 MiB，余量约 650 MiB。加 2 GB swap，api 限 256m、worker 限 512m，并让 ffmpeg 与 Speech SDK 分阶段执行以压低峰值（附录 C.3）。
- **Postgres 复用现有实例**：只新建 `spoken` 库与角色，不挂网络文件系统、不新增卷；备份走 `pg_dumpall` + 系统盘自动快照（附录 C.4、C.5）。
- **选题器（Planner）在 API 内，是确定性代码**：从本轮错误与历史掌握度算出"下一题练什么"，再把目标注入教练 prompt；选题不让模型决定，也不采信模型自报的难度。
- **只有语音评测出境**：音频与转写文本送 Azure Speech（East Asia / Japan East），其余数据全部留在境内；这是唯一的跨境依赖，超时与重试按跨境网络设置。
- **任务队列**：MVP 用 Postgres 表 `jobs` + `FOR UPDATE SKIP LOCKED` 抢占，不引入 Redis；量级（每天十几条音频）完全够用。
- **HTTPS 是硬要求**：`getUserMedia` 只在安全上下文可用，必须配已备案域名 + 证书；本地开发用 `localhost` 例外。

---

## 4. 技术选型

| 层 | 选型 | 备注 |
| --- | --- | --- |
| 前端 | React 18 + TypeScript + Vite + TanStack Query | PWA，`vite-plugin-pwa` 做外壳缓存 |
| 样式 | Tailwind CSS | 手机优先，单列布局 |
| 录音 | `MediaRecorder` + `AudioContext` 电平表 | 编码探测：优先 `audio/webm;codecs=opus`，Safari 回落 `audio/mp4` |
| 后端 | Node 20 + Fastify + Zod | Zod schema 同时用于请求校验与 LLM 输出校验 |
| ORM / 迁移 | Drizzle ORM + drizzle-kit | 纯 SQL 友好，迁移可审阅 |
| 数据库 | PostgreSQL 16 | `jsonb` 存词级评测结果 |
| 对象存储 | 阿里云 OSS（`StorageDriver` 适配层，保留 Blob / S3 实现） | 私有 Bucket + 短时效签名 URL；ECS 走内网端点免流量费 |
| 语音评测 | `microsoft-cognitiveservices-speech-sdk` (Node) | 密钥仅服务端 |
| 音频处理 | ffmpeg / ffprobe | 转码、裁剪、时长 |
| LLM | OpenAI 兼容接口：境内用百炼 Qwen / DeepSeek，可选 Azure OpenAI | 通过 `CoachProvider` 抽象；境内模型免跨境、首字延迟更低 |
| 部署 | 已有阿里云 ECS（2C2G / 1.6 GiB，Ubuntu 24.04）+ Docker Compose + 宿主 nginx | 复用现有 Postgres 与 nginx；内存紧张，需 swap 与容器上限，详见附录 C |
| 观测 | pino 结构化日志 + 自建 `/ops` 页（任务、额度、失败率） | 个人项目不接 APM |

---

## 5. 数据模型

### 5.1 核心表

```sql
-- 训练日计划
create table users (
  id uuid primary key,
  role text not null default 'user',             -- user|admin
  username text not null unique,
  password_hash text not null,                   -- argon2id
  display_name text,
  status text not null default 'active',         -- active|disabled
  monthly_cap_minutes int not null default 60,   -- 个人额度，全局 cap 见 settings
  created_at timestamptz default now(),
  last_login_at timestamptz
);

create table day_plans (
  id            uuid primary key,
  day_no        int not null,                    -- Day 6 / Day 7
  goal          text,
  planned_minutes int,                           -- 约定计划时长（分钟）
  target_question_count int,                     -- 计划题量（软约束，实际以会话记录为准）
  track         text,                            -- 冷启动轨道：daily_mix|interview|pronunciation
  seed_question_ids uuid[],                      -- 可选：冷启动种子题，之后由选题器推进
  status        text not null,                   -- planned|active|completed
  created_at    timestamptz default now()
);

-- 题库（带版本，作答时快照到 session_question）
create table questions (
  id           uuid primary key,
  version      int  not null,
  mode         text not null,                    -- daily_mix|conversation|interview|shadowing
  prompt_en    text not null,
  reference_answer text,
  followups    jsonb,                            -- 预设追问树
  tags         text[],                           -- 过去时/词性/搭配/发音...
  glossary     text[],                           -- Redis/Kafka/ADR
  active       boolean default true
);

-- 一次训练会话
create table sessions (
  id            uuid primary key,
  day_plan_id   uuid references day_plans(id),
  mode          text not null,
  kind          text not null default 'training', -- training|diagnostic|review
  status        text not null,                   -- active|paused|completed
  cursor        jsonb,                           -- 当前题号/轮次/待执行动作
  started_at    timestamptz,
  ended_at      timestamptz,
  active_seconds int default 0                   -- 实际训练时长（心跳累计）
);

-- 会话内某道题（题序 + 轮次 + 状态）
create table session_questions (
  id              uuid primary key,
  session_id      uuid references sessions(id),
  question_id     uuid references questions(id), -- 生成题可为空，入池后才回填
  question_snapshot jsonb not null,              -- 题干+参考要点+目标快照，防后续改动影响回放
  origin          text not null,                 -- seed|generated|retest
  objective       jsonb,                         -- 这题练什么：tag/error/难度带
  generated_from_attempt_id uuid,                -- 由哪次作答触发
  seq             int not null,
  status          text not null,                 -- pending|in_progress|done|parked
  correction_rounds int default 0,               -- 已发生的纠错重答轮数，上限 3
  first_answer_independent boolean,              -- 首答是否无提示独立完成
  unique (session_id, seq)
);

-- 一次作答（录音 + 转写 + 评测）
create table attempts (
  id               uuid primary key,
  session_question_id uuid references session_questions(id),
  attempt_no       int not null,
  answer_type      text not null,                -- first_answer|post_hint|reanswer|transfer_retest
  hint_requested   boolean default false,
  client_attempt_id text not null,               -- 幂等键（端上生成）
  audio_key        text,                         -- 对象存储 key，删除后置空
  audio_ms         int,                          -- 音频时长（录音长度）
  eval_audio_ms    int,                          -- 实际送评时长（可能仅片段）
  raw_transcript   text,                         -- Azure 原始识别
  revised_transcript text,                       -- 用户订正后
  transcript_state text default 'raw',           -- raw|revised|unverified
  eval_mode        text,                         -- unscripted|scripted
  eval_config      jsonb,                        -- locale/granularity/prosody/miscue
  eval_status      text default 'queued',        -- queued|running|done|failed|quota_blocked|skipped
  scores           jsonb,                        -- overall/accuracy/fluency/completeness/prosody
  billing_status   text,                         -- billable|free|unknown
  submitted_at     timestamptz,
  unique (session_question_id, client_attempt_id)
);

-- 词级/音素级明细（体积大，单表放 jsonb，可裁剪）
create table attempt_evals (
  attempt_id   uuid primary key references attempts(id) on delete cascade,
  words        jsonb not null,                   -- [{w,startMs,durMs,acc,error,syllables,phonemes}]
  fluency      jsonb,                            -- {wpm, articulationWpm, pauseCount, longestPauseMs, fillerCount}
  raw_object_key text,                           -- 原始 Azure JSON 存对象存储
  azure_request_id text
);

-- 错误库
create table error_items (
  id          uuid primary key,
  kind        text not null,                     -- part_of_speech|collocation|tense|pronunciation|structure
  fingerprint text not null unique,              -- kind + 归一化文本，用于归并
  label       text not null,                     -- 展示名，如 "reliability 词性"
  mastery     text default 'shaky',              -- shaky|stable
  first_seen  timestamptz,
  last_seen   timestamptz,
  stable_since timestamptz,                      -- 升为 stable 的时间，算"已解决"曲线
  occurrences int default 0
);

create table error_occurrences (
  id          uuid primary key,
  error_item_id uuid references error_items(id),
  attempt_id  uuid references attempts(id) on delete cascade,
  quote       text,                              -- 原句片段
  correction  text,
  evidence    text                               -- text|audio|unverified
);

-- 语块 / 术语表 / 复习队列 / 额度账本
create table chunks (
  id uuid primary key, text text not null, meaning_zh text,
  tags text[], favorite boolean default false
);

-- 训练手册（产物快照，重新生成只新增不覆盖）
create table manuals (
  id            uuid primary key,
  day_no        int not null,
  generated_at  timestamptz default now(),
  source_session_ids uuid[] not null,            -- 生成时纳入的会话范围
  markdown      text not null,                   -- 沿用既有格式的成品
  model         text                             -- 生成所用模型，便于溯源
);
create index on manuals (day_no, generated_at desc);

-- 每日汇总：图表与次日重点的唯一数据源
create table day_summaries (
  id             uuid primary key,
  day_no         int not null,
  session_ids    uuid[] not null,
  generated_at   timestamptz default now(),
  actual_seconds int,                            -- 训练时长（心跳累计）
  audio_seconds  int,                            -- 送评音频时长
  metrics        jsonb not null,                 -- 见 §5.4
  summary_md     text not null,
  next_focus     jsonb not null,                 -- 次日练习重点
  model          text
);
create index on day_summaries (day_no, generated_at desc);

create table review_schedule (
  id          uuid primary key,
  item_type   text not null,                     -- error|chunk|question|pronunciation
  item_id     uuid not null,
  stage       int not null default 0,            -- 0..3 对应 +1/+3/+6/+13
  due_date    date not null,
  status      text default 'pending',            -- pending|done|skipped|rescheduled
  last_result text,                              -- pass|fail
  unique (item_type, item_id, stage)
);

create table usage_ledger (
  id           uuid primary key,
  period       text not null,                    -- '2026-11'
  source       text not null,                    -- assess|transcribe_retry|shadowing
  audio_ms     int not null,
  request_count int default 1,
  est_cost_usd numeric(10,4),
  created_at   timestamptz default now()
);

create table usage_reconciliation (
  id uuid primary key, period text not null,
  actual_audio_ms bigint, actual_cost_usd numeric(10,4),
  reconciled_at timestamptz, note text
);

create table settings (
  id int primary key default 1,
  retention_days int default 30,
  monthly_cap_minutes int default 270,
  prosody_enabled boolean default false,
  eval_scope text default 'full',                -- full|selection
  azure_tier text default 'F0'
);

-- 任务表（幂等 + 重试）
create table jobs (
  id uuid primary key,
  kind text not null,                            -- evaluate|coach_turn|review_rollover|purge
  payload jsonb not null,
  status text default 'pending',                 -- pending|running|done|failed
  attempts int default 0,
  run_after timestamptz default now(),
  last_error text,
  unique (kind, payload->>'dedupe_key')
);
```

### 5.2 设计要点

- **多用户作用域**：除 `users / settings / jobs` 外，业务表都带 `user_id`；`questions.owner_user_id = null` 表示系统题 / 模板。唯一约束与索引相应改为 `(user_id, ...)`；`usage_ledger` 同时保留个人与全局两份汇总。存量数据回填到初始管理员账号。
- **权限边界**：用户只看自己的练习、错误、手册、统计；管理员管用户、模板、基线版本、额度与全局用量，默认不看用户音频与转写正文（§13）。
- **题目快照**：`session_questions.question_snapshot` 固化题目版本，保证 Day 6 回放时看到的题目与当时一致。
- **转写双份**：`raw_transcript` 永不覆盖，`revised_transcript` 为用户确认后文本；教练只用 `revised ?? raw`，并记录用了哪一份。
- **音频可空**：删除录音只置空 `audio_key` 并删对象，评测分数与转写保留，历史趋势不断档。
- **掌握度是派生值**：`error_items.mastery` 与 `session_questions.first_answer_independent` 由作答规则计算后写入，便于队列与报表快速取数。
- **手册留快照**：每次生成新增一条 `manuals`，`markdown` 与 `source_session_ids` 一并存；导出读最新一条，历史版本可回溯，不会被重新生成覆盖。

### 5.3 选题：固定目标，不固定题目

题目不由固定题单驱动，而由**本轮暴露的问题**驱动。每天开始只确定三件事：目标、题量、时长；具体题目在会话中生成或挑选。

选题输入：

- 本轮点评产出的 `errors[]`（类型、原句、纠正）
- 考点历史：`error_items.mastery`、已复测轮次、上次间隔
- 当天已覆盖的 `tags`（避免 10 题反复练同一个点）
- 模式与难度带

选题规则（优先级从高到低）：

| 优先级 | 条件 | 下一题 |
| --- | --- | --- |
| 1 | 本轮出现影响理解的错误 | 同目标、换场景的最小变体，立刻再练一次 |
| 2 | 该目标 `shaky` 且已到复测期 | 陌生场景的 `transfer_retest` 变体 |
| 3 | 本轮无明显错误 | 同 tag 提高一档难度，或切到未覆盖的 tag |
| 4 | 当天 tags 覆盖不足 | 从缺口里挑一个目标起题 |
| 5 | 冷启动 / 无历史 | 先跑 §6.4 的 10 分钟诊断；跳过则用 track 的场景模板 + 个人术语表起题（手册不是题源） |

**手册是产物，不是输入**：手册（训练报告、错误库、核心语块、补充词汇、发音专项、参考答案、复习清单）在训练结束后从会话记录生成，供次日复习，并沿用既有格式。它能提供的是**目标**——错误库与语块决定"练什么"；题干本身来自场景模板、个人术语表与有效题池，不从手册里抄。

生成约束（服务端校验，不依赖模型自觉）：

| 约束 | 校验方式 |
| --- | --- |
| 题干只有英文，不含中文提示 | 语言检测 + 正则排除 CJK |
| 长度 1–2 句，词汇不超当前难度带 | 词数上限 + 词表检查 |
| 必须声明目标 | `objective` 必填，`tags` 非空 |
| 必须给出可评判的参考要点 | `reference_points` 非空 |
| 不得泄露答案或提示 | 题干与参考答案相似度低于阈值 |
| 跟读题必须带完整参考文本 | `reference_text` 必填 |

**发音跟读不能自由生成**：有参考文本评估依赖参考文本，跟读题只能从带 `reference_text` 的池子里选，或按模板拼最小对立对，不能由模型即兴造句。

存储与复用：

- 生成题随会话落 `session_questions`（`origin='generated'`），带 `objective` 与触发它的 attempt。
- 只有被证明有效的题（用户在该题上独立答对且目标匹配）才提升进 `questions` 复用，其余留在会话历史里。
- 每题落库即保存完整题干、参考要点与目标；验收回放的是"当时那道题"，不重新生成。

可复现性：`day_plan` 记 `track` 与种子题，会话记 `seed` 与每步生成结果。回放同一份会话记录，路径与当时一致；换 seed 才会走出不同路径。

### 5.4 每日汇总与次日重点

图表不直接扫明细现算，而是每天落一条 `day_summaries`。三个原因：

- **口径会变**：流利度算法调参、评分聚合方式调整后，历史图不能昨天一个数、今天另一个数
- **音频 30 天后删除**：明细还在，但没有汇总就无法稳定出趋势
- **次日重点需要持久化**：`next_focus` 是下一场训练的输入，不能只存在于上一轮的对话里

`metrics` 结构：

```json
{
  "questions": 9, "rounds": 17, "reanswers": 5,
  "firstPass":  { "rate": 0.62, "sample": 8 },
  "transfer":   { "rate": 0.50, "sample": 2 },
  "byMode": {
    "conversation": { "accuracy": 78, "fluency": 72, "n": 5, "configHash": "en-US/Phoneme/prosody:off" },
    "interview":    { "accuracy": 74, "fluency": 65, "n": 4, "configHash": "en-US/Phoneme/prosody:off" }
  },
  "fluency": { "wpm": 112, "articulationWpm": 131, "pauseCount": 14, "fillerCount": 6 },
  "errors":  { "new": 3, "repeated": 2, "stable": 1 }
}
```

`next_focus` 结构（供次日选题器直接消费）：

```json
[
  { "target": "tag:past_tense_irregular", "reason": "本周复现 3 次", "mode": "conversation", "priority": 1 },
  { "target": "tag:pronunciation_receipt", "reason": "复习到期 +1d", "mode": "shadowing", "priority": 2 }
]
```

口径约束：

- **首轮独立正确率** = `firstPass` 中未命中目标错误的次数 / `sample`，样本 < 5 只显示计数。
- **发音与流利度趋势只合并同 `mode` + 同 `configHash`**，否则同一张折线里混了不同配置的分数。
- 汇总在会话结束或用户要求生成手册时写入；重算新增一行，读取取最新，不覆盖历史。
- `next_focus` 与次日 `review_schedule` 到期项合并去重后，作为选题器优先级最高的输入。

---

## 6. 会话引擎（核心）

### 6.1 状态机

```
idle
 └─(开始/继续)─▶ question_shown
                  │  (用户录音或输入)
                  ▼
              answer_received ──(上传+幂等校验)──▶ evaluating
                                                      │
                                    ┌─────────────────┴──────────────┐
                                    ▼                                ▼
                              eval_done                        eval_unavailable
                                    │                                │
                                    └──────────┬─────────────────────┘
                                               ▼
                                          coaching  (LLM 生成点评 + 唯一动作)
                                               │
                    ┌──────────────┬───────────┼──────────────┬──────────────┐
                    ▼              ▼           ▼              ▼
              reanswer_same   answer_followup   next_question   finish_day
                    │              │                 │              │
                    └──────────────┴─────────────────┘              ▼
                          回到 question_shown                    completed
```

服务端在 `sessions.cursor` 中保存 `{sessionQuestionId, round, pendingAction, shownHint}`，中途退出后原样恢复。

### 6.2 硬约束（服务端校验，不依赖模型）

| 约束 | 实现 |
| --- | --- |
| 一次只发一题 | `next_question` 只能由状态机发出，LLM 无法直接改题 |
| 下一题练什么由选题器定 | 服务端先算 `objective` 再注入 prompt；模型只能按目标造句，不能自选考点 |
| 生成题必须过校验 | 未通过 §5.3 约束的题干不入库、不下发，降级用同 tag 的固定题 |
| 首答无提示 | `first_answer` 类型下前端不渲染提示入口；`hint_requested` 只在用户显式请求后置真 |
| 最多三轮连续纠错 | `correction_rounds < 3` 才允许 `reanswer_same_question`，达到 3 强制转为 `next_question` 并记录未掌握 |
| 每次只给一个动作 | LLM 输出 schema 中 `next_action` 为单值枚举；若模型给出多个，按 `finish_day > next_question > answer_followup > reanswer` 取第一个并记一条告警 |
| 内容追问与纠错重答分开计数 | `answer_type=answer_followup` 不增加 `correction_rounds` |
| 双击提交只建一个任务 | `client_attempt_id` 唯一索引 + `jobs.dedupe_key` |

### 6.3 首轮 / 提示后 / 复测的记录

| `answer_type` | 触发条件 | 学习含义 |
| --- | --- | --- |
| `first_answer` | 该题第一次作答，未请求提示 | 决定"首轮独立正确率"的分子/分母 |
| `post_hint` | 用户主动请求提示后作答 | 只说明可跟改，不算掌握 |
| `reanswer` | 点评后重说同一题 | 计入三轮上限 |
| `transfer_retest` | 复习队列中在**新场景**下复测同一考点 | 唯一能升级 `mastery=stable` 的证据 |

主指标 SQL（陌生场景首轮独立正确率）：

```sql
select
  count(*) filter (where t.error_hit = false)::float / nullif(count(*),0) as rate,
  count(*) as sample_size
from (
  select a.id,
         exists (
           select 1 from error_occurrences eo
           join error_items ei on ei.id = eo.error_item_id
           where eo.attempt_id = a.id and ei.mastery <> 'stable'
         ) as error_hit
  from attempts a
  join session_questions sq on sq.id = a.session_question_id
  join sessions s on s.id = sq.session_id
  where a.answer_type = 'transfer_retest' and a.eval_status = 'done'
    and s.started_at >= $1 and s.started_at < $2
) t;
```

报表强制同时展示 `sample_size`（PRD 要求），样本 < 5 时只显示计数不显示百分比。

### 6.4 冷启动：10 分钟诊断

首次进入且没有任何历史时，默认先跑一次诊断，而不是直接进正式训练。

**目的**：拿到四个维度的基线，用来定难度带、首周目标和次日重点，同时给图表一条参考线。

| # | 题型 | 覆盖维度 | 时长 |
| --- | --- | --- | --- |
| 1 | 跟读一句（有参考文本） | 发音、音素、完整度 | ~1 min |
| 2 | 自由说：日常陈述 | 流利度、时态 | ~2 min |
| 3 | 自由说：日常互动（换场景） | 迁移、互动 | ~2 min |
| 4 | 面试：项目或事故自述 | STAR 结构、技术表达 | ~3 min |
| 5 | 追问一句 | 追问应对 | ~1 min |
| 6 | 语法探测（过去时 / 条件句） | 准确性 | ~1 min |

**与正式训练不同的规则**：

- 每题只答一次，**不提示、不重说、不做逐轮纠错**，只采集表现
- 题目是**固定题组**（`baseline_v1`），不生成——否则两次诊断不可比
- 允许中途停止：已答部分照样形成基线，标 `incomplete`
- 允许跳过：跳过则回落到 track 模板起题（§5.3 规则 5）

**产出**：一条 `day_summaries`（`day_no=0`）基线、三条 `next_focus`、推荐难度带与 track。错误照常进 `error_items`，但**不计入首轮独立正确率的趋势**，只作为图表的参考线和"相对基线变化"的对照。

**复测**：30 天后或用户说"重新测一次"时跑同一题组；基线版本化（`baseline_v1`、`baseline_v2`），图表画最新一版并标日期，避免换了题组还连成一条线。

---

## 7. 录音与语音评测链路

### 7.1 端到端流程

```
[端] MediaRecorder 录音 ─┐
  可回听 / 重录 / 选片段 │ 用户点"发送"
                        ▼
[端] POST /api/attempts (multipart + Idempotency-Key)
                        ▼
[API] 校验额度闸门 → 落对象存储 → 建 attempt(queued) → 建 job → 202 {attempt_id}
                        ▼
[Worker] ffprobe 取时长 → ffmpeg 转 16k/mono/s16 WAV（或按 start/end 裁剪）
                        ▼
[Worker] Azure Speech SDK 连续识别 + 发音评估
                        ▼
[Worker] 规范化结果 → 写 scores / attempt_evals / usage_ledger → eval_status=done
                        ▼
[API] SSE 推送 eval_done → 自动触发 coaching
```

### 7.2 Azure 调用参数

| 场景 | 参考文本 | 关键配置 |
| --- | --- | --- |
| 自由说（日常/面试） | `""`（无参考文本） | `granularity=Phoneme`、`enableMiscue=false`、`requestWordLevelTimestamps=true`、`phonemeAlphabet=IPA` |
| 跟读（单词/句子） | 题目参考文本 | `granularity=Phoneme`、`enableMiscue=true`（单句场景）、IPA 音素 |
| 韵律（可选付费，默认关） | 同场景 | `enableProsodyAssessment=true`，**仅 en-US**；开启前弹窗显示区域、估算费用、预算 |

实现约定：

- 用 `SpeechConfig` + `AudioConfig.fromWavFileInput` + `SpeechRecognizer` 连续识别，直到 `sessionStopped`；超时保护设为音频时长的 3 倍。
- 采集 `RecognitionResult` 中的 `pronunciationAssessment`（整体/词/音节/音素）与 `wordLevelTiming`；offset 为 100ns tick，落库前换算成 ms。
- **只展示实际返回的字段**：缺 `prosody` 就不渲染韵律卡；缺词级时间就关闭词级跳转并提示"该片段无逐词时间"。
- Azure 返回 429 / 配额错误 → `eval_status=quota_blocked`，UI 提供"保存录音 / 继续无评分练习"。
- 已发出但结果不明（超时、连接中断）→ `eval_status=failed` 且 `billing_status=unknown`，进入"待核对"，不自动重试计费请求，需用户确认后重评。

### 7.3 长音频漏读/多读的对齐

连续模式不提供 `EnableMiscue`，跟读长文时在 Worker 内做对齐：

1. 参考文本与识别文本都做归一化（小写、去标点、数字转词、技术缩写保留）。
2. 以"词"为单位做编辑距离 DP，代价函数 = `0.6 * 字符相似度 + 0.4 * 音素近似度`（用评测返回的 IPA 音素序列粗匹配）。
3. 输出 `missing[]`（参考有、识别无）与 `extra[]`（识别有、参考无），并给出各自时间区间。
4. 对齐结果写 `attempt_evals.words[*].align = missed|extra|matched`，UI 用颜色标注。

### 7.4 额度闸门与计量

- **应用上限 270 分钟/月**（30 天 × 10 分钟 = 300，留 30 分钟余量）。提交前检查 `usage_ledger` 当月合计 + 本次 `eval_audio_ms` 是否超限；超限直接 `quota_blocked`，不向 Azure 发请求。
- **两层额度**：`settings.monthly_cap_minutes` 是全局硬顶（F0 的 5 小时由所有用户共享），`users.monthly_cap_minutes` 是个人配额；先校验个人，再校验全局，任一超限都拦截。
- **F0 单并发**：评测任务全局串行，多用户同时提交只排队，不并行打 Azure；前端显示排队位置。
- 计量单位统一用**秒**，落 `usage_ledger.audio_ms`，按 `source` 分开：`assess` / `transcribe_retry` / `shadowing`。
- 80% 时当日提示一次；100% 时只留"保存录音 / 无评分练习"。
- 两个数字分开展示：**应用估算**（自家账本）与 **Azure 实际**（`usage_reconciliation` 手工录入，记录 `reconciled_at`）。
- 30 分钟训练时长与云端处理时长分列：前者来自 `sessions.active_seconds` 心跳累加，后者来自 `eval_audio_ms` 之和；缺失时显示"未确认"。

### 7.5 评测结果规范化

```ts
type Words = Array<{
  w: string;
  startMs: number;
  durMs: number;
  accuracy: number;
  errorType?: 'Mispronunciation' | 'Omission' | 'Insertion' | 'UnexpectedBreak' | 'MissingBreak' | 'Monotone';
  syllables?: Array<{ s: string; accuracy: number }>;
  phonemes?: Array<{ p: string; accuracy: number }>;
  align?: 'matched' | 'missed' | 'extra';
}>;
```

`attempts.scores` 只放整体分数（小、常查）；`attempt_evals.words` 放明细；原始 Azure JSON 进对象存储，便于复算与验收比对。

### 7.6 流利度的拆解与判定

Azure 只返回一个 `FluencyScore`，不说明为什么低。用词级时间戳自己拆四个指标，才拿得出可执行的动作：

| 指标 | 算法 | 用途 |
| --- | --- | --- |
| 语速 wpm | 词数 / 音频时长 × 60 | 整体节奏 |
| 有效语速 | 词数 /（音频时长 − 停顿总时长）× 60 | 排除思考停顿后的真实语速 |
| 停顿 | 相邻词间隔 > 500 ms 计一次，并记录最长停顿位置 | 卡在哪，可跳到对应秒数回听 |
| 填充词 | 转写中匹配 um / uh / er / like / you know | 与停顿分开看，成因不同 |

判定规则：

- **分模式设基线，只做同模式同配置比较**（PRD 要求）。跟读约 120–150 wpm；自由说约 100–130；面试讲技术细节天然更慢。
- 低于基线**且**停顿集中在同一处 → 是表达未自动化，选题器把 `fluency` 当目标，出短句、语块、影子跟读，而不是加语法难度。
- 低于基线**但**停顿均匀、填充词多 → 是构思问题而非语言问题，此时不该记"流利度差"，应降低题目开放度或先给结构提示。
- 不把"说得快"当目标：面试题答得慢但信息完整，优于答得快而空。流利度只与同题型的自己比。

指标落 `attempt_evals.fluency`，趋势图与选题器共用同一份数据，避免两套算法得出两个结论。

---

## 8. 文本教练（LLM）

### 8.1 调用边界

- 输入只有：`day plan 摘要`、`当前题目快照`、`用户确认后的文本`、`最近 3 轮的摘要`、`该题相关历史错误`、`个人术语表命中项`、`输出 schema`。
- **不传音频、不传整段历史**。历史用滚动摘要（每轮生成 `turn_summary ≤ 80 字`）控制 token。
- 模型输出强校验：Zod schema 解析失败 → 重试 1 次（附错误信息）→ 仍失败则走模板降级。

### 8.2 输出 schema

```ts
const CoachTurn = z.object({
  ack: z.string().max(60),                       // 一句简短评价
  errors: z.array(z.object({
    type: z.enum(['part_of_speech','collocation','tense','structure','pronunciation','word_choice']),
    quote: z.string(),                           // 用户原句片段
    correction: z.string(),
    why_zh: z.string().max(80),
    chunk: z.string().optional(),                // 可复用短句/搭配
    evidence: z.enum(['text','audio','unverified']) // 发音结论必须有 audio，否则 unverified
  })).max(2),                                    // 优先 1–2 处
  improved_answer_en: z.string().max(400),       // 保留原意
  role_reply_en: z.string().max(200).optional(), // 日常模式角色回应
  followup_question_en: z.string().max(200).optional(),
  star_feedback: z.object({
    missing: z.array(z.enum(['situation','task','action','result'])),
    pending_result: z.boolean()                  // 结果未经确认时置真
  }).optional(),                                 // 仅面试模式
  next_question_en: z.string().max(300).optional(),        // 仅 next_action=next_question
  next_question_reference_points: z.array(z.string()).max(4).optional(),
  next_action: z.enum(['reanswer_same_question','answer_followup','next_question','finish_day']),
  mastery: z.enum(['shaky','stable']).optional()
});
```

`objective`（这题练什么）由服务端选题器算出并注入 prompt，不交给模型决定；模型只负责按目标造句，返回的题干还要通过 §5.3 的约束校验。

### 8.3 Prompt 组装顺序

1. 系统角色：只做教练，不换题、不提前给提示、一次只给一个动作。
2. 模式约束：`conversation` 只推进一个变化或问题；`interview` 按用户已说内容追问，不得虚构结果。
3. 题目快照 + 参考答案（参考答案在此处只作事实锚点，不直接输出给用户）。
4. 用户文本（标注 `transcript_source: revised|raw`）+ 该题历史错误。
5. 输出 schema 与 2 个 few-shot。

### 8.4 降级

| 情况 | 行为 |
| --- | --- |
| LLM 超时 / 5xx | 展示题库预置的点评模板 + "重试生成"，允许继续下一题 |
| 未配置付费模型 | 只给题库范例 + 自评表单（PRD 允许） |
| 输出解析失败两次 | 模板降级 + 记 `coach_fallback` 事件，供后续调 prompt |
| 音频无评测结果 | `errors[].evidence` 强制 `unverified`，发音条目不出结论 |

### 8.5 模型选型与路由

出题与点评是**同一次调用**——`next_question_en` 就在 `CoachTurn` 里返回，所以"出题模型"就是"教练模型"，不需要单独再接一个模型。

| 用途 | 默认 | 备选 | 理由 |
| --- | --- | --- | --- |
| 逐轮点评 + 出题 + 追问 | 百炼 `qwen-plus` | `deepseek-chat` | 延迟低、JSON 稳定、与 ECS/OSS 同一账单；英文题干自然度够用 |
| 每日手册 / 周总结 | `qwen-max` | `deepseek-chat` | 长文一次生成，训练后异步跑，不占交互延迟 |
| 冷启动诊断报告 | `qwen-plus` | 同左 | 以结构化输出为主 |
| 全部不可用 | 模板 + 题库范例 | — | 不阻塞训练 |

路由规则：

- 交互路径只走 `qwen-plus`，单次超时 8s，失败重试 1 次后切 `deepseek-chat`，仍失败走模板。
- 手册生成异步执行，可用更贵更强的模型，不占用用户等待时间。
- 系统提示 + few-shot + schema 放在 prompt 最前，命中上下文缓存，降低单位成本。
- **不用 Azure OpenAI 作默认**：跨境延迟 + 需申请配额；只有在已有资源时才列为第三备选。

成本量级：交互约 900 次/月，`qwen-plus` 约 ¥2–4；手册每月 30 次 `qwen-max` 约 ¥3–5；合计仍在 ¥5–10/月。

模型选择不靠直觉，M0/M1 用 20 条真实回答做一次对比：JSON 合规率、英文题干人工抽查自然度（20 条）、首字延迟、单次成本。四项里前三项任一不达标就换备选。

---

## 9. 错误库与复习调度

### 9.1 归并规则

`fingerprint = kind + ':' + normalize(target)`，其中 `normalize` 去标点、小写、把时态类错误归到 `verb+tense`。同一指纹只生成一条 `error_items`，每次命中累加 `occurrences` 并写 `error_occurrences`（保留原句与对应 attempt，支持回听）。

发音类指纹额外带音素位置，避免把不同音素问题并成一条。

### 9.2 调度

- 新条目创建时一次性生成 stage 0–3 四条：`+1 / +3 / +6 / +13` 天，`due_date` 基于 `first_seen`。
- 每天 00:10 的 `review_rollover` 任务把到期项整理成当日队列（不建冗余行）。
- 复测结果：
  - 独立正确 → `stage+1`，`mastery` 升级为 `stable`（需是 `transfer_retest`）；
  - 仍错 → `stage` 回退到 0，`due_date` 顺延 +1 天，`mastery` 回落 `shaky`。
- 允许改期：`POST /api/review/:id/reschedule` 只改 `due_date`，不改 stage。

### 9.3 队列接口的筛选维度

按 `error_items.kind`、`tags`（发音/搭配/组织结构）、`due_date`、`mastery` 过滤；重复项已归并，但展开可见全部原句与每次复测分数。

---

## 10. 音频回听与订正

- **播放**：`GET /api/attempts/:id/audio-url` 返回 10 分钟有效的签名 URL；前端 `<audio>` 设置 `playbackRate` 实现 0.75/1/1.25 倍速。
- **词级跳转**：点击词条 → `audio.currentTime = startMs/1000`。无词级时间时按钮置灰并提示原因。
- **原始 vs 修订对照**：双栏显示 `raw_transcript` 与 `revised_transcript`；编辑后 `PATCH` 只写 `revised_transcript` 并置 `transcript_state=revised`。
- **疑似误判标记**：给单词打 `suspected_misrecognition`，进入"待核查"，不参与 error 自动归并，教练点评时跳过该条。
- **删除**：`DELETE /api/attempts/:id/audio` → 删对象 + 清 `audio_key` + 让签名 URL 立即失效（TTL 短，天然失效快）；`DELETE /api/sessions/:id` 走软删除 + 24 小时内物理清理任务。

---

## 11. API 设计

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/login` | 用户名密码登录，返回会话 Cookie；限流 |
| POST | `/api/auth/logout` | 注销 |
| GET | `/api/auth/me` | 当前用户、角色、个人额度 |
| GET | `/api/day-plans/:day` | 取某日计划与进度 |
| POST | `/api/sessions` | 开始或继续（`{dayNo?, mode?, kind?}`）；`kind=diagnostic` 走 §6.4 |
| GET | `/api/sessions/:id` | 会话快照：游标、已有消息、当前题 |
| POST | `/api/sessions/:id/command` | 自然语言指令解析（"继续 Exercise 29"、"今天还剩多少"、"今天练了多久"） |
| GET | `/api/sessions/:id/stream` | SSE：`eval_progress` / `coach_delta` / `state` |
| POST | `/api/attempts` | multipart 上传；Header `Idempotency-Key`；返回 202 |
| GET | `/api/attempts/:id` | 轮询兜底：评测状态与分数 |
| PATCH | `/api/attempts/:id/transcript` | 提交订正文本 |
| POST | `/api/attempts/:id/retry-eval` | 显式重评（单独计量） |
| POST | `/api/attempts/:id/mark-suspicious` | 标记疑似误判词 |
| GET | `/api/attempts/:id/audio-url` | 签名播放地址 |
| DELETE | `/api/attempts/:id/audio` | 删除录音 |
| GET | `/api/review/queue` | 到期队列（支持筛选） |
| POST | `/api/review/:id/reschedule` | 改期 |
| GET | `/api/errors` | 错误库（聚合视图） |
| GET | `/api/usage` | 本月：已用分钟、估算剩余、Azure 层级、最近对账时间 |
| POST | `/api/usage/reconcile` | 录入 Azure 实际用量 |
| POST | `/api/manuals` | `{dayNo}` 从当日会话记录生成手册并存一份快照，不覆盖历史 |
| GET | `/api/manuals?day=7` | 取该日最新快照（Markdown），沿用既有格式；手册是产物，不参与出题 |
| GET | `/api/stats/overview?from&to` | 卡片：连续天数、题量、训练/音频时长、首轮独立正确率、样本量 |
| GET | `/api/stats/trends?metric&mode&from&to` | 折线；按 `mode` + `configHash` 分组，不同配置不合并 |
| GET | `/api/stats/errors?from&to` | 错误分布与生命周期：新增 / 复现 / 已稳定 |
| GET | `/api/stats/calendar?month` | 每日练习时长热力图 |
| GET/POST | `/api/questions` | 题库筛选、收藏、自建面试题 |
| GET/PUT | `/api/glossary` | 术语表（Redis / Kafka / ADR） |
| GET/PUT | `/api/settings` | 保留天数、月上限、韵律开关、评测范围；全局项仅管理员 |
| GET/POST | `/api/admin/users` | 管理员：用户列表、创建、重置密码、停用 |
| PATCH | `/api/admin/users/:id` | 管理员：角色、个人额度、状态 |
| GET | `/api/admin/usage` | 管理员：全局额度、各用户用量、Azure 对账 |
| GET/POST | `/api/admin/questions` | 管理员：题目模板、`baseline_*` 版本、系统词表 |
| GET | `/api/admin/audit-logs` | 管理员操作审计 |

**幂等约定**：`POST /api/attempts` 的 `Idempotency-Key` 与 `attempts.client_attempt_id` 一一对应，重复请求返回同一 `attempt_id` 与当前状态，不重复创建 job、不重复计费。

**SSE 事件示例**：

```
event: eval_progress
data: {"attemptId":"a1","stage":"uploaded"}
event: eval_progress
data: {"attemptId":"a1","stage":"assessing"}
event: coach_delta
data: {"attemptId":"a1","text":"Your answer was clear,"}
event: state
data: {"sessionId":"s1","cursor":{"seq":3,"round":1},"nextAction":"answer_followup"}
```

---

## 12. 异常与降级矩阵

| 异常 | 检测点 | 处理 | 用户可见 |
| --- | --- | --- | --- |
| 麦克风被拒 | `getUserMedia` reject | 允许直接输入文本作答；录音按钮说明原因 | 打字回答照常走教练与题库 |
| 断网 | `online` 事件 / fetch 失败 | 音频入 IndexedDB 队列，恢复后自动补传（幂等键不变） | "已保存，待联网评测" |
| 云端超时 | Worker 超时 / SDK 异常 | 重试 1 次（不计费请求需用户确认）；仍失败置 `failed` | "评测未完成，可手动订正或稍后重试" |
| 转写误识别 | 用户订正 / 标记 | 写 `revised_transcript`，发音结论标 `unverified`；澄清问题最多一次 | 双栏对照与"标记误判" |
| 无词级时间 | 结果缺 `wordLevelTiming` | 关闭词级跳转，只保留整段回放 | 明确提示原因 |
| 额度用尽 / 429 | 闸门 / Azure 错误码 | `quota_blocked`，提供"保存录音""继续无评分练习" | 只保留可用操作 |
| 双击提交 | 唯一索引 | 返回同一 attempt | 无感知 |
| LLM 不可用 | 超时 / 解析失败 | 模板点评 + 重试入口 | 仍能继续下一题 |

**原则**：任何异常都不得阻塞"录音—回听—进入下一题"这条最基础路径。

---

## 13. 隐私与安全

- Azure Speech 密钥只存在服务端环境变量，端上不出现任何订阅密钥或短期 token（D2 的直接收益）。
- 录音与转写文本会发往 Azure Speech（境外区域）评测，是方案中唯一的跨境数据传输；首次使用前明确告知，删除录音后不再保留副本。
- 所有音频对象私有；播放必须经签名 URL，TTL 10 分钟。
- 默认保留 30 天：每日 `purge` 任务删除超期音频对象并清 `audio_key`，保留文本与分数用于趋势；用户可提前删除或延长（`settings.retention_days`）。
- 删除录音后：对象删除 + `audio_key` 置空 + 相关签名 URL 立即失效（短 TTL 保证）；产品控制的副本（转码中间 WAV）在任务结束即删，不落持久层。
- 导出与日志不含音频二进制；日志中的文本截断到 120 字符。
- 认证：用户名 + 密码（argon2id）+ `HttpOnly; Secure; SameSite=Lax` 会话 Cookie；登录限流，所有写接口要求 CSRF token。
- 授权：中间件 `requireAuth` / `requireRole('admin')`；普通用户只能访问 `user_id = 自己` 的资源，隔离在仓储层强制过滤，不靠 Controller 记得加条件。
- 管理端边界：可管理用户、题目模板、基线版本、额度与全局用量；默认不看用户音频与转写正文，确需排障时临时授权并写审计日志。
- 审计：管理员操作写 `admin_audit_logs`（操作者、对象、时间、前后值）。

---

## 14. 可观测性与运维

| 指标 | 来源 | 告警阈值 |
| --- | --- | --- |
| 评测成功率 | `attempts.eval_status` | 近 20 条失败率 > 10% |
| 端到端评分延迟 P95 | attempt 创建 → `eval_status=done` | > 60s |
| 当月音频分钟 | `usage_ledger` | ≥ 216 分钟（80%） |
| Azure 计费与估算偏差 | 对账表 | 偏差 > 15% |
| 任务积压 | `jobs` pending 数 | > 20 或最老任务 > 10 分钟 |
| LLM 降级次数 | `coach_fallback` 事件 | 单日 > 3 |

`/ops` 页（仅本地/内网）展示以上数字与最近 20 条失败任务，带"重跑"按钮。

---

## 15. 验收与测试

### 15.1 与 PRD §6 对齐的验收用例

| 用例 | 验证点 |
| --- | --- |
| 回放 Day 6 购物 | 一次一题；首答无提示；缺货→换货→退款逐轮推进；第三轮出现用户主动提问；点评只给一个动作 |
| 回放 Day 7 配置事故 | 追问顺序为"确认根因 → 回滚 → 验证恢复 → 复盘 → 预防"；纠正 `stopped to print` → `stopped showing`；保留已述行动与结果；`star_feedback.pending_result=true` |
| 中途暂停恢复 | 退出后 `cursor` 保留原题与轮次；恢复后不回退已返回结果 |
| 进度查询 | "今天还剩多少 / 今天练了多久" 在原对话回答，不打断当前位置 |
| 三轮上限 | 第 4 次请求重答时强制转下一题，记录未掌握项 |
| 自适应选题 | 答错后下一题必须命中同一 `objective`；答对后提高难度或换 tag；生成题校验失败时自动降级到固定题 |
| 冷启动诊断 | 6 题固定组、不提示不重说；中途退出仍产出 `incomplete` 基线；30 天后复测版本递增且不与旧基线连成一条线 |
| 周节点 | Day 7 完成后对话内确认周进度，手册含第一周总结 |
| 幂等 | 同一 `Idempotency-Key` 并发两次，只产生 1 个 attempt、1 条 ledger |
| 额度 | 把上限临时调到 1 分钟，超限后只能"保存录音 / 无评分练习" |
| 删除 | 删除录音后旧签名 URL 失效，趋势数据仍在 |

### 15.2 接入验收（≥20 段真实录音）

写一个 `scripts/eval-bench` 脚本，读取 manifest（20 段，覆盖 60–90s 连续评估、日常/面试/跟读、receipt / refund / Redis / Kafka / ADR 等词）：

1. 逐条跑 `unscripted` 与 `scripted`，记录识别文本、返回字段清单、miscue/对齐结果、`eval_audio_ms`。
2. 输出 CSV：`clip, mode, locale, granularity, words_returned, has_word_timing, has_prosody, overall, audio_sec, azure_request_id`。
3. 与 Azure 门户用量核对，确认 1 音频秒 = 1 计价秒、F0 归集正确、韵律是否真的可计费。
4. 结论写入 `docs/azure-spike.md`，据此决定是否提高每日评测分钟数。

`receipt / red seat`、`refund`、技术词作为固定回归样本，每次改 prompt 或换模型都重跑识别对比。

### 15.3 需要早期确定的未知项（Spike）

| 未知 | 验证方式 | 失败时的退路 |
| --- | --- | --- |
| F0 是否支持连续发音评估与全部返回字段 | 20 段脚本 + 门户用量 | 降级 S0 或缩到短片段 |
| 韵律在 F0/S0 的可用性与计费 | 同上，开关对比 | 保持默认关闭，仅作说明 |
| iOS Safari `MediaRecorder` 的容器与 ffmpeg 兼容 | 真机录 10 段测试 | 回落 `audio/mp4` 或端上 WAV 编码 |
| 90s 连续评估的实际延迟 | 脚本计时 | 分段评估 + 结果拼接（流利度降级说明） |
| worker 峰值内存是否超过 512 MiB | 90s 最长音频 + `docker stats` 采样 | 上调到 768m，或把转码拆成独立短时容器 |

---

## 16. 交付顺序

| 阶段 | 内容 | 完成标志 |
| --- | --- | --- |
| M0 接入验证 | ECS + compose 骨架（nginx / api / worker / 复用现有 postgres）、swap 与内存上限、eval-bench 脚本、Azure F0 与跨境链路实测、模型对比 | 20 段回执通过，`docs/azure-spike.md` 落定 |
| M1 会话骨架 | 种子题、选题器（目标驱动）、day plan（目标/题量/时长）、会话状态机、文本作答、LLM 教练、冷启动诊断 | 能跑完 Day 7 的文字版，动作与选题约束生效 |
| M2 录音闭环 | 录音上传、转码、评测、SSE 进度、回听与词级跳转、手动订正 | Day 6 购物全程用语音完成 |
| M3 学习闭环 | 错误库归并、复习队列、+1/+3/+6/+13、每日汇总与趋势接口、首轮独立正确率报表 | 复测能把条目升级为 `stable`，趋势图可用 |
| M4 额度与隐私 | 闸门、账本、对账、删除、保留期清理、导出手册 | 额度用例与删除用例通过 |
| M5 打磨 | P1（题库收藏、术语表、对照趋势、语块提醒）、异常矩阵回归 | PRD §6 全部用例通过 |

---

## 17. 风险与取舍

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 转写误识别污染错误库 | 学到错的东西 | 双份转写 + 疑似标记 + 发音结论必须带音频证据 |
| LLM 在长对话中偏离"一次一步" | 验收失败 | 流程由状态机裁决，模型只产出内容；schema 校验 + 多动作告警 |
| 90s 音频端到端延迟偏高 | 打断训练节奏 | 上传即返回、进度可见、允许先看转写；重答可直接录不等待 |
| Azure 免费层限制与计费口径不明 | 预算失控 | 应用侧硬上限 270 分钟 + 估算/实际双轨 + 对账记录 |
| 手机浏览器录音兼容性 | 关键路径不可用 | 格式探测与回落；最坏允许"上传已录音文件" |
| 单机部署无高可用 | 个人使用可接受 | 每日备份 Postgres 与对象存储清单；失败重试幂等 |
| 跨境调用 Azure Speech 抖动 | 评测偶发超时 | 超时设 3× 音频时长、重试 1 次、失败标待核对；不阻塞下一题 |
| 1.6 GiB 内存余量薄 | worker 峰值可能拖垮宿主，连带翻译服务 | 2 GB swap + `mem_limit` + ffmpeg/SDK 分阶段；实测仍 OOM 则升 4 GiB |
| 生成题质量不可控 | 练到不自然的表达，浪费时间 | 服务端约束校验 + 目标必填 + 有效题才入池；跟读只从参考文本池选 |

---

## 附录 A · 环境变量

```
DATABASE_URL=postgres://app:***@postgres:5432/spoken
STORAGE_DRIVER=oss                 # oss | azure_blob | s3
OSS_ENDPOINT=oss-cn-hangzhou-internal.aliyuncs.com
OSS_BUCKET= OSS_ACCESS_KEY= OSS_SECRET_KEY=
AZURE_STORAGE_ACCOUNT= AZURE_STORAGE_KEY= AZURE_STORAGE_CONTAINER=audio   # 备选
S3_ENDPOINT= S3_BUCKET= S3_ACCESS_KEY= S3_SECRET_KEY=                     # 备选
AZURE_SPEECH_KEY= AZURE_SPEECH_REGION=
AZURE_SPEECH_VOICE_LOCALE=en-US
COACH_PROVIDER=openai|azure_openai|none
COACH_BASE_URL= COACH_API_KEY= COACH_MODEL=
APP_PASSPHRASE=
MONTHLY_CAP_MINUTES=270
RETENTION_DAYS=30
```

## 附录 B · 与 PRD 章节映射

| PRD | 本方案 |
| --- | --- |
| §2 产品范围 | §1、§2、§7 |
| §3 会话交互 | §6、§8 |
| §3 课后手册 | §9、§11（`/api/manuals`） |
| §4 辅助功能 | §9、§10、§11 |
| §5 额度与成本 | §7.4、§14 |
| §6 数据与验收 | §5、§12、§15、§13 |

---

## 附录 C · 部署形态与成本（阿里云 ECS + 自托管 Postgres）

### C.1 为什么不在 Container Apps 里跑 Postgres

| 持久卷类型 | 可用性 | 结论 |
| --- | --- | --- |
| Azure Files **SMB** | SMB/CIFS 挂载后无法修改文件与目录权限，Postgres 的 `initdb` 直接报 `could not change permissions of directory` | ❌ 起不来；即便绕过，SMB 也不满足硬链接与 fsync 语义，崩溃后有损坏风险 |
| Azure Files **NFS** | 需要 Container Apps 环境注入自定义 VNet，且文件共享须为 Premium 预配档 | ⚠️ 可用，但 100 GiB Premium 共享月费已超过托管 B1ms，成本反超 |
| `emptyDir` | 随副本销毁 | ❌ 无持久化 |

Container Apps 不支持 Azure Disk 卷，"挂一块盘"这条最自然的路走不通。因此"数据库必须跑在容器里"与"部署在 Container Apps 上"这两个要求不能同时满足。

### C.2 方案对比

| 方案 | 月增量成本 | 可靠性 | 运维面 | 结论 |
| --- | --- | --- | --- | --- |
| **A. 复用已有 ECS（2C2G）+ Compose，PG 复用现有实例** | ¥13–30 | 中（内存余量薄，需 swap） | 一台机器、一份 compose | ✅ 采用 |
| B. 新开 Azure VM + Compose | $15–21 | 高 | 同上，但多一份账单 | 备选（现机不可用时） |
| C. ACA 跑 api/worker + 小 VM 只跑 PG | $20–26 | 高 | 两套部署面，网络要打通 | ❌ 更贵更乱 |
| D. ACA + NFS Premium 共享 | $30+ | 高 | VNet + Premium 共享 | ❌ 成本反超 |
| E. ACA + SMB 共享 | +$2 | 低 | 需 root 与目录 hack | ❌ 不可用 |

**结论**：既有 ECS 是沉没成本，增量只有对象存储、模型调用与快照。但 1.6 GiB 内存是硬约束，方案 A 的前提是加 swap 并限制峰值——否则会波及已在运行的翻译服务。

### C.3 部署结构

机器现状：2 vCPU / 1.6 GiB / 40 GB 系统盘（余 30 GB）/ Ubuntu 24.04 / Docker 29.8.2，已跑翻译服务（frontend + backend + postgres:16）。因此本方案**不新增 Postgres 进程、不新增反向代理、不新增数据盘**。

```yaml
services:
  api:
    image: ghcr.io/<you>/spoken-api:latest
    mem_limit: 256m
    ports: ["127.0.0.1:3000:3000"]      # 只给宿主 nginx
    networks: [shared]
  worker:
    image: ghcr.io/<you>/spoken-worker:latest   # 含 ffmpeg + Speech SDK
    mem_limit: 512m
    networks: [shared]
networks:
  shared:
    external: true          # 即 translation-db 所在的网络
```

- **不装 Caddy**：宿主 nginx 已占 80/443 且已有证书，只加一个 `server_name`。
- **不新建 Postgres**：在现有实例里建独立库与角色（C.4），省下约 150 MB 常驻内存。
- **镜像拆两个**：api 镜像不含 ffmpeg 与 Speech SDK（RSS 约 100 MB），只有 worker 装，避免 API 背内存。
- **构建不在本机做**：1.6 GiB 跑 `docker build` 会 OOM，镜像在 GitHub Actions 构建推 GHCR，ECS 只 `pull`。
- **内存上限**：`mem_limit` 让越界发生在自身 cgroup 内，不会被内核 OOM killer 顺手杀掉翻译服务。

nginx 新增片段：

```nginx
server {
  listen 443 ssl http2;
  server_name spoken.example.com;          # 已备案域名
  ssl_certificate     /etc/letsencrypt/live/spoken.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/spoken.example.com/privkey.pem;

  client_max_body_size 25m;                # 音频上传

  location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;                   # SSE 必需
    proxy_read_timeout 300s;
  }
  location / {
    root /var/www/spoken;                  # 前端产物，CI 同步
    try_files $uri /index.html;
  }
}
```

swap 必做（优先级最高，先于任何容器启动）：

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile
mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
echo 'vm.swappiness=10' > /etc/sysctl.d/99-spoken.conf && sysctl --system
```

**峰值控制**：worker 内先把 ffmpeg 转码跑完并退出，再启动 Speech SDK，两个进程不叠加；同时只评一条音频（F0 单并发，多用户排队全局串行）。按此顺序峰值约 300 MB，而不是 450 MB。

### C.4 Postgres：复用现有实例

现有 `translation-db`（postgres:16-alpine，已健康运行 8 周）版本与本方案一致，直接复用一个独立库：

```sql
create role spoken login password '***';
create database spoken owner spoken encoding 'UTF8' template template0;
```

- 连接串：`postgres://spoken:***@translation-db:5432/spoken`，只在容器网络内，不经公网。
- 收益：省掉一个约 150 MB 的常驻进程，版本天然对齐。
- 代价：**故障域共享**。翻译服务若执行 `docker compose down -v`，会把我们的库一起删；主版本升级两边必须同步。备份按整实例做（C.5）。
- 若坚持隔离：另起一个 `postgres:16-alpine`（`mem_limit: 384m`、`shared_buffers=128MB`），但可用内存会从约 650 MiB 降到约 450 MiB，必须已有 swap。

复用实例时沿用其现有参数，不再改动 `shared_buffers`——改它会同时影响翻译服务。自己的库只需保证：

```sql
alter database spoken set timezone to 'UTC';
-- 聚合与排序依赖默认 collation，建库时用 template0 + UTF8 即可
```

单用户访问量极低，不需要连接池中间件，`max_connections` 的增量约 5 条。

### C.5 备份与恢复（自托管的主要代价）

| 项 | 做法 | 保留 |
| --- | --- | --- |
| 逻辑备份 | 每日 03:00 `pg_dump -Fc` → gzip → 上传 OSS `backups/pg/YYYY-MM-DD.dump`；失败即告警 | 14 天 |
| 恢复演练 | 每周 `pg_restore` 到临时库，校验关键表行数与最近一次 attempt 可读 | — |
| 磁盘快照 | 系统盘开启自动快照策略（按量计费） | 7 天 |
| 升级 | 小版本 `pull` + 重启；大版本只走 dump/restore，固定 16 不追新 | — |

备份体积很小（文本数据 < 50 MB/月）；音频在 OSS，不进数据库，删除录音不影响 PG 备份。

### C.6 成本

| 项目 | 规格 | 月成本 |
| --- | --- | --- |
| ECS | 已有 2 vCPU / 1.6 GiB | ¥0（沉没成本） |
| 系统盘 40 GB | 余 30 GB，音频只做临时落盘 | ¥0 |
| swap | 2 GB 文件，占系统盘 | ¥0 |
| 阿里云 OSS | 音频 < 20 GB + 备份，走内网端点 | ¥3–5 |
| Azure Speech F0 | 270 分钟（4.5h ≤ 5h） | $0 |
| 百炼 Qwen / DeepSeek | 约 900 次/月 | ¥5–15 |
| 系统盘自动快照 | 40 GB，按量 | ¥5–10 |
| **合计** | | **约 ¥13–30 / 月（$2–4.5）** |

若加 swap 与内存上限后仍频繁 OOM，升级到 2C4G 约 +¥30–70/月，总成本仍低于新开一台 Azure VM。

### C.7 跨境与合规

| 项 | 处理 |
| --- | --- |
| 域名备案 | 已备案域名解析到大陆 ECS，80/443 可直接对外；换域名或换地域需重新备案 |
| 录音出境 | 音频与转写文本送 Azure Speech（推荐 **East Asia / Japan East**）评测，是方案中唯一的跨境数据流；首次使用前明确告知 |
| 网络抖动 | 跨境单程 30–100 ms，偶发丢包会让 SDK 超时；超时设 3× 音频时长、失败重试 1 次，仍失败标"待核对"，不阻塞下一题 |
| 出网流量 | 90s WAV 约 2.9 MB，按 30 条/天计约 87 MB/月，公网出流量费用 < ¥0.1 |
| 区域选择 | Speech 选 East Asia（香港）延迟最低；建 F0 资源时确认该区域支持连续发音评估 |
| OSS 访问 | 用 `oss-cn-*-internal.aliyuncs.com` 内网端点，ECS→OSS 流量不计费 |

### C.8 运维清单

- 每月一次 `apt upgrade` + 镜像更新，重启前先跑 `pg_dump`。
- 监控：磁盘使用率 > 70%、`pg_dump` 未成功、容器重启次数、证书续期日志、当月音频分钟数。
- 单点故障属已知取舍：ECS 宕机时训练中断，恢复依赖快照 + `pg_dump`，音频在 OSS 不受影响。
- 迁移兜底：`pg_dump` + OSS 权限即可在新机器重建，成本约一次 `docker compose up`。

**参考**：[Could not change permissions using Azure Files](https://learn.microsoft.com/troubleshoot/azure/azure-kubernetes/storage/could-not-change-permissions-azure-files) · [Use storage mounts in Azure Container Apps](https://learn.microsoft.com/azure/container-apps/storage-mounts)
