# HELIOS · Agent Runtime Thermography

把 AI agent 的真实运行事件流渲染成一台**热度成像仪**：核心脉冲、轨道调用节点、halo 射线拖尾、worker 光束——所有色彩由运行强度确定性驱动（冷→热），永不随机变色。

![HELIOS 主界面](screenshots/ui-polished.png)

> 架构思想：**hook 侧信道采集 → 文件协议（hive / state.db）→ 只读渲染**，对 agent 上下文零注入。
> 视觉层为原创 Canvas 引擎，不含任何第三方代码或音频资产。

## 一键运行

```sh
node server/server.js          # 零依赖，http://127.0.0.1:8488/
```

| 入口 | 说明 |
|---|---|
| `/` | mock 模拟会话（PLAN → IMPLEMENT → TEST → DEBUG → VERIFY 循环） |
| `/?src=hive[&session=<dir>]` | 真实事件流：Claude Code hooks 或 Hermes 适配器写入 `~/.agent-halo/<session>/events.jsonl` |
| `/grid.html` | 多会话并排 grid，点标签放大 |
| `/?wallpaper=1` | 壁纸模式（只留光环）；`wallpaper/` 为 Wallpaper Engine 工程 |
| `/api/events?src=…` | SSE 事件流 · `/api/replay?session=&from=&speed=` 回放 · `/api/sessions` 会话列表 |

按键：`R` 回放条（1–16×，可跳转）· `M` 生成式电子交响配乐（纯 WebAudio，无采样）· `Esc` 关闭检查器 · 点击任意节点打开调用检查器（参数 / diff 片段 / 结果 / 错误）。

## 语义映射

| 视觉元素 | 语义 |
|---|---|
| 核心颜色 + 背景辉光 | **热度** `ENGINE.heat`（调用率 EMA，慢热慢冷）→ 6 档热成像色标 navy→teal→green→amber→orange→red |
| 射线密度 / 彗星 / 运镜踢动 | **爆发度** `ENGINE.burst`（短窗密度，快攻快衰） |
| 轨道节点 | 真实调用：工具名 / 文件路径 / 耗时条，按工具着色，发射拖尾沿来路渐隐 |
| 粉色光束 | 子 agent / worker 调用 |
| 环带刻度 bezel | 每拍踢动的仪表环 |
| 顶栏强调色 | 当前会话相位（PLAN 青 → IMPLEMENT 紫 → TEST 粉 → DEBUG 红 → VERIFY 绿） |
| 左侧相位轨 | 五阶段调用计数 · 底部 T+ 日志 · KPI：TOOL CALLS / TOKENS / COST / WORKERS / ERRORS |

状态覆盖：BOOT · STANDBY（等待首个信号）· LIVE · REPLAY · WALLPAPER · OFFLINE。

## 接入真实 agent

**Claude Code**：把 `hooks/claude-settings.json` 的 `hooks` 字段并入 `~/.claude/settings.json`（路径改为本机绝对路径）。

**Hermes Agent**：

```sh
node scripts/hermes-adapter.mjs            # 跟随最新会话，--backfill 可回填
```

事件 schema 见 [`docs/EVENTS.md`](docs/EVENTS.md)，设计依据（OpenDesign：中性 80% + 唯一强调热轴 + 错误红 / worker 粉）见 [`docs/DESIGN.md`](docs/DESIGN.md)。

## 布局

```
server/server.js          零依赖 Node：静态服务 + SSE + mock 发生器 + hive tailer + replay
app/index.html            HELIOS 主页面（引擎 + chrome + SYMPH 配乐 + 检查器 + 回放条）
app/grid.html             多会话 grid
app/directions/           chrome 方向稿（iframe 活引擎 + CSS 注入，a/b/c）
scripts/hermes-adapter.mjs  Hermes state.db → hive 事件适配器
hooks/hook.mjs            Claude Code 钩子采集器
wallpaper/                Wallpaper Engine 工程
docs/                     EVENTS.md 事件协议 · DESIGN.md 设计依据
screenshots/              界面截图
```

## 许可

[MIT](LICENSE) © 2026 ROCKCHENWEI。

视觉灵感来自 [haloflux](https://github.com/Ryder191/haloflux)（PolyForm Noncommercial）——本仓库代码与资产均为原创重写，不含其任何代码或音频；haloflux 时期的实验版本不在本历史中。
