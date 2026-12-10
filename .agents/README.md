# .agents 目录索引

> 本目录存放本仓库 AI 助手与开发者的通用编码规范和项目级技术指南，按需查阅。

## 路由表

| 场景 | 读取文件 |
| --- | --- |
| 首次进入仓库 / 了解整体架构与命令 | 根目录 `AGENTS.md` |
| 编写或修改前端 / 后端代码 | `.agents/rules/coding-style.md` |
| 编写或调试 `ATable`（虚拟滚动、内滚、列宽、固定列、单行省略） | `.agents/skills/project-guides/antdv-table-layout.md` |
| 维护观众端与管理后台实时预览一致性 | `.agents/skills/project-guides/viewer-and-preview.md` |
| 生产服务器（VPS）发布、Cloudflare 同步与项目踩坑 | `.agents/skills/project-guides/ops-and-deploy.md` |
| 后端改造与实施规格 | 根目录 `BACKEND-REDESIGN.md`、`BACKEND-IMPLEMENTATION.md` |

## 目录职责

- `rules/`：长期生效的编码与风格约定（命名、Antdv-Next 用法、格式化与提交规范）。
- `skills/project-guides/`：项目内反复查阅的技术踩坑与架构结论（`SKILL.md` 为入口索引）。
