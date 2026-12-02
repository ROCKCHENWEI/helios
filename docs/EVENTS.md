# agent-halo 事件协议 v0

hive: `~/.agent-halo/<session>/events.jsonl` — CLI 钩子只追加写，服务端只读。
前端经 SSE `GET /api/events?src=mock|hive` 接收，一次一条 JSON。

## 事件类型

| type | 字段 | 说明 |
|---|---|---|
| `tool_call` | `seq, cid?, tool, path, detail?, dur?, phase?` | 一次工具调用 = 一拍（驱动全部视觉）；`cid` 关联 result |
| `tool_result` | `seq?, cid?, tool, ok, error?, dur?, snippet?` | 调用返回；`error` 非空计入 ERRORS；`snippet` 为输出摘要（diff hunk / 测试结果），进检查器 |
| `agent_spawn` | `name, brief` | 子代理启动（WORKERS+1，粉色卡片） |
| `agent_done` | `name, ok` | 子代理落地（光束淡出，ok=false 红闪） |
| `token_usage` | `tokens, cost, model` | token/成本累计 |
| `phase` | `phase` | 会话阶段：PLAN/IMPLEMENT/TEST/DEBUG/VERIFY |
| `hello` | `src` | SSE 连接建立（服务端发出） |

## 约定

- `tool` ∈ Read / Write / Edit / Bash / Grep / Glob / Spawn（前端有对应色板，未知工具白底兼容）
- `path` 对 Bash 存命令文本；`detail` 存简注（TEST/BUILD…）
- 时间戳 `ts` 毫秒；`seq` 会话内递增
- 中断写半个 JSON 行是允许的，消费端逐行 try-parse 丢弃坏行

## 采集器

Claude Code：把 `hooks/claude-settings.json` 内容并入 `~/.claude/settings.json` 的 `hooks` 字段，
钩子脚本 `hooks/hook.mjs` 经 `node` 执行，从 stdin 读 hook JSON，写 hive。

## 多会话与回放

- `GET /api/events?src=hive&session=<dir>` 只收单个会话的事件（grid 页按此并行展示）
- `GET /api/replay?session=&from=&speed=` 定时重放
- `GET /api/sessions` 会话列表（标题 + 事件数）
