# AGENTS.md — ai-systems-architect

《代码之后：成为 AI 系统架构师》开源书仓库（MDBook + GitHub Pages，CC BY 4.0）。
任何 agent 在此仓库工作前必须读完本文件。

## 仓库性质（最重要）

这是**书稿仓库，不是代码项目**。主体内容是 Markdown 章节稿：
`src/chapter_*.md`（正文章节）、`src/appendix_*.md`（附录）、`book.toml`（MDBook 配置）、
`SUMMARY.md`（目录，在 `src/` 下）。

## 硬性约束

1. **SUMMARY.md 子条目不能带 `file.md#anchor` 形式的锚点链接**——MDBook 会构建失败。
   只写纯文件路径（如 `- [章节名](chapter_03.md)`）。
2. **中文书稿**：所有正文内容用中文写作，术语首次出现可附英文原文。
3. **不要动**：`mermaid.min.js`、`theme/`（如存在）、`LICENSE`、`metadata.yaml`。
4. ** mermaid 图**：章节内用 ```mermaid 代码块；注意已有约定——slabOf 需要 z=height 属性，
   moving group 不要双重偏移。
5. 修改章节前先读该章节现有内容，保持行文风格、比喻密度和证据分级习惯一致。

## 构建与验证

```bash
mdbook build                    # 本地构建到 book/ 目录
mdbook serve                    # 本地预览（可选）
```

- PR 前必须 `mdbook build` 通过、无 WARN（链接断裂、SUMMARY 锚点会在这里暴露）。
- Pages 部署走 GitHub Actions（源选 Actions），agent 不要手动碰 deploy 配置。

## Git 约定

- 主分支 `main`；工作分支用 issue ID 命名（如 `ASA-12-fix-ch5-diagram`）。
- PR 标题带 issue ID 前缀，便于 Multica 自动关联 issue。
- 提交信息中文，一行说明改了哪章/什么性质（内容修正/结构/构建修复）。

## 常见任务

| 任务 | 做法 |
|---|---|
| 新增章节 | 先改 `src/SUMMARY.md`（纯路径），再建 `src/chapter_XX.md` |
| 修图 | 改对应章节的 mermaid 块，构建验证无渲染错误 |
| 错别字/表述 | 直接小 PR，不需要走完整评审 |
| 结构调整（大章重建） | 删段落重插；表格走 append + block_move_after，锚点取文档末块 |

## 内容红线

- 版权：全书 CC BY 4.0，引用外部内容必须注明出处。
- 苹果竞争风险类论断要保持诚实话基调（不夸大、不回避）。
