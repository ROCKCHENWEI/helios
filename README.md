# agent-halo

AI-agent 运行时可视化控制台 —— 把 haloflux 的节拍驱动光环接上真实 LLM agent 事件流。
架构思想来自 CrommaCode：**hook 侧信道采集 → hive 文件协议 → 只读渲染**，零上下文注入。

视觉层为 **agent-halo 原创引擎**（orbital console：核心脉冲 + 轨道调用节点 + 光束/涟漪 + worker 卫星 + token 弧），
自 v5 (commit `feat: rewrite visual layer`) 起不再包含 HALOFLUX 代码与资产（含 BGM 音频），商用无许可障碍。
早期基于 HALOFLUX（PolyForm Noncommercial 1.0.0）的版本完整归档在 `~/Documents/Coding/halo`（含全部 git 历史）。

## 运行

```sh
node server/server.js        # http://127.0.0.1:8488/  默认 mock 模式
```

- `http://127.0.0.1:8488/` — mock 模拟会话（PLAN → IMPLEMENT → TEST → DEBUG → VERIFY 循环）
- `http://127.0.0.1:8488/?src=hive` — 真实 agent 会话（hive 目录，可加 `&session=<dir>` 只看单个）
- `http://127.0.0.1:8488/grid.html` — 多会话并排视图（每个 hive 会话一格，点标签放大）
- `?wallpaper=1` — 壁纸模式（隐藏全部 UI 只留光环）；`wallpaper/` 为 Wallpaper Engine 工程（需本地 server），Lively 直接填 `http://127.0.0.1:8488/?src=hive&wallpaper=1`
- `C 键` 调参面板（56 项），`F` 全屏，`M` 音乐

## 接入真实 agent（Claude Code）

把 `hooks/claude-settings.json` 的 hooks 字段并入 `~/.claude/settings.json`
（命令里的路径按需改成绝对路径）。钩子每次工具调用向
`~/.agent-halo/<session_id>/events.jsonl` 追加一行 JSON，服务端 tail 后经 SSE 推给前端。
连接晚的客户端自动回放最近 40 条。

## 映射

| 视觉元素 | 语义 |
|---|---|
| 每次节拍 | 一次工具调用（无调用时环境时钟维持呼吸感） |
| 环带卡片 | 真实调用：工具名 / 文件路径 / 耗时条，按工具着色 |
| KPI 表头 | TOOL CALLS / TOKENS / COST / WORKERS / ERRORS |
| 状态栏 | 会话阶段 + 调用数 + 连接状态 |
| FEED 面板 | 最近调用流水 |
| 光束 / 彗星 | 调用密度与突发（继承 haloflux 节奏机制） |

事件协议见 `docs/EVENTS.md`。

## 布局

```
server/server.js   零依赖 Node：静态服务 + SSE + mock 发生器 + hive tailer
app/index.html     haloflux lab.html 改造版（HALO AGENT BRIDGE 段为新增）
hooks/hook.mjs     Claude Code 钩子采集器
docs/EVENTS.md     事件 schema
```
