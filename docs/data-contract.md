# 发布产物数据契约（v1 冻结）

> 状态：v1 冻结。本文从 [BACKEND-REDESIGN.md](../BACKEND-REDESIGN.md) 第 4 节与 [BACKEND-IMPLEMENTATION.md](../BACKEND-IMPLEMENTATION.md) 第 4 节展开，是后端发布器投影层、观众侧消费端与 22 主播 Golden Parity 契约测试的唯一依据。

---

## 1. 总则与兼容性策略

1. **读写隔离**：观众侧是纯静态站，只读取本文约定的静态 JSON 与背景图文件，不请求管理侧 API、不接数据库、不携带 Cookie。
2. **显式投影隔离**：数据库表行**禁止**直接 `SELECT *` 序列化发布，必须经过投影层转换为 `PublishedConfig` / `PublishedSong`，彻底隔离数据库内部字段。
3. **v1 兼容原则**：
   - 不重命名、不删除现有观众侧已消费的任何字段；
   - 只允许新增可选字段，且观众侧在忽略新增字段时必须能正常工作；
   - 任何涉及本文字段语义、派生规则或排序规则的变更，必须同步更新本文与 `test/parity.test.ts`。

---

## 2. 发布目录结构与 HTTP 缓存约定

```text
<publish-root>/
  streamers.json                       # 首页入驻清单与中文别名反查表：[{ id, config }]
  streamers/<id>/config.json           # 单主播配置：PublishedConfig（对应前端 StreamerMeta）
  streamers/<id>/songs.json            # 单主播歌单：PublishedSong[]（对应前端 Song[]，不含运行时 id）
  bg/<id>/<hash>-mobile.webp           # 移动端优化背景图（长边 ≤ 1080，WebP q=45）
  bg/<id>/<hash>-desktop.webp          # 桌面端优化背景图（长边 ≤ 1920，WebP q=50）
```

### 2.1 主播 `id` 规范

- 只允许小写 ASCII slug，正则：`^[a-z0-9][a-z0-9-]{0,31}$`。
- 不允许中文、大写、下划线、空格或路径分隔符；中文访问路径仅通过 `aliases` 表达。
- 查询与路由匹配时显式 `toLowerCase()`，保持大小写不敏感。

### 2.2 缓存头与 CORS

| 路径 | `Cache-Control` | `Access-Control-Allow-Origin` | 说明 |
|---|---|---|---|
| `/streamers.json` | `public, max-age=0, must-revalidate` | `*` | 协商缓存，保证入驻清单/别名/标题及时生效 |
| `/streamers/<id>/*.json` | `public, max-age=0, must-revalidate` | `*` | 协商缓存，发布后刷新即可拿到新歌单 |
| `/bg/<id>/<hash>-*.webp` | `public, max-age=31536000, immutable` | `*` | 文件名带原图内容哈希，换图生成新路径不吃旧缓存 |

### 2.3 背景图 URL 规则

```ts
function bgUrl(base: string, streamerId: string, hash: string, variant: 'mobile' | 'desktop'): string {
  const normalizedBase = base.replace(/\/+$/, '')
  return `${normalizedBase}/bg/${streamerId}/${hash}-${variant}.webp`
}
```

- `PUBLIC_BASE_URL` 为空（同源部署，如本地 `data-publish/` 或方案 A 香港 Nginx）：输出相对路径 `/bg/<id>/<hash>-mobile.webp`。
- `PUBLIC_BASE_URL` 非空（独立数据源，如 `https://data.vupsong.com`）：输出绝对 URL `https://data.vupsong.com/bg/<id>/<hash>-mobile.webp`。
- v1 统一输出 WebP，不做 JPEG 回退。

---

## 3. `streamers/<id>/config.json` 契约

对应观众侧 [src/types.ts](../src/types.ts) 中的 `StreamerMeta`。

### 3.1 字段投影与空值规则

| JSON 字段 | 类型 | 数据来源 | 必填 / 省略规则 |
|---|---|---|---|
| `title` | `string` | `streamers.title` | **必填**，trim 后非空，否则阻止发布 |
| `subtitle` | `string` | `streamers.subtitle` | 空/null 时**省略** |
| `avatar` | `string` | `streamers.avatar` | 空/null 时**省略** |
| `avatarManual` | `boolean` | `streamers.avatar_manual` | **仅 `true` 时输出**，`false` 省略 |
| `mobileCols` | `1 \| 2` | `streamers.mobile_cols` | **仅 `2` 时输出**，默认 `1` 省略（前端缺省为 1） |
| `bg` | `{ mobile: string; desktop: string }` | `background_images`（`status = 'active'`） | 存在 active 记录时输出两项 URL；无则**省略** |
| `orderTemplate` | `string` | `streamers.order_template` | 空/null 时**省略** |
| `uid` | `string` | `accounts.uid`（经 `streamers.account_id` 关联） | **必填**（每个主播必有账号，账号只禁用不硬删） |
| `userProfileUrl` | `string` | 派生：`https://space.bilibili.com/<uid>` | 随 `uid` 始终输出（保持与现有 JSON 兼容） |
| `liveroomId` | `string` | `streamers.liveroom_id` | 空/null 时**省略** |
| `liveUrl` | `string` | 派生：`https://live.bilibili.com/<liveroom_id>` | `liveroom_id` 非空时输出，否则**省略** |
| `favicon` | `string` | `streamers.favicon` | 空/null 时**省略** |
| `theme` | `string` | `streamers.theme` | hex 种子色；空/null 时**省略** |
| `themeForced` | `boolean` | `streamers.theme_forced` | **仅 `true` 时输出**，`false` 省略 |
| `aliases` | `string[]` | `streamer_aliases.alias_display` | 按 `alias_display` 列表输出；空数组时**省略** |
| `songsUpdatedAt` | `string` | `streamers.songs_updated_at` | `YYYY-MM-DD`（Asia/Shanghai）；空/null 时**省略** |

### 3.2 关键语义约定

- **不入库、只派生的字段**：`uid`（取自 `accounts.uid`）、`userProfileUrl`、`liveUrl`、`bg`、`aliases`。
- **`theme` 与 `themeForced`**：
  - `themeForced = false` 时，`streamers.theme` 在写入阶段已做过 `deriveSeed()` 适合性调整；
  - `themeForced = true` 时，`streamers.theme` 保留原色，观众侧主色按原色渲染、其余梯度色仍按适合性调整色派生。
- **`avatarManual`**：`true` 时观众侧只使用静态 `avatar`，不通过 `uid` 走第三方头像解析服务。
- **`songsUpdatedAt`**：仅在歌曲内容变化（增删改、排序、导入歌曲、恢复快照）时更新为当日（Asia/Shanghai）；仅修改站点配置、别名、背景图时不更新该字段。
- **禁止输出字段**：`account_id`、`display_order`、`data_rev`、`published_rev`、`published_config_json`、`last_published_at`、`created_at`、`updated_at` 等管理侧内部字段一律不输出。

### 3.3 示例

```json
{
  "title": "某某的歌单",
  "subtitle": "点击卡片复制点歌口令",
  "avatar": "https://i0.hdslb.com/bfs/face/example.jpg",
  "mobileCols": 2,
  "bg": {
    "mobile": "/bg/demo/abc123-mobile.webp",
    "desktop": "/bg/demo/abc123-desktop.webp"
  },
  "orderTemplate": "点歌 {title} {singer}",
  "uid": "123456",
  "userProfileUrl": "https://space.bilibili.com/123456",
  "liveroomId": "7890",
  "liveUrl": "https://live.bilibili.com/7890",
  "theme": "#1677FF",
  "aliases": ["示例别名"],
  "songsUpdatedAt": "2026-11-29"
}
```

---

## 4. `streamers/<id>/songs.json` 契约

输出为 JSON 数组 `PublishedSong[]`。

### 4.1 筛选与排序

1. **过滤软删**：只输出 `songs.deleted_at IS NULL` 的行。
2. **稳定排序**：严格按 `ORDER BY position ASC, id ASC` 输出。
3. **前台编号**：观众侧通过 `withIds()` 按数组行序生成运行时 `id`（1 起），与数据库自增主键彻底解耦。

### 4.2 字段投影与空值规则

| JSON 字段 | 类型 | 数据来源 | 规则 |
|---|---|---|---|
| `title` | `string` | `songs.title` | **始终输出**，非空字符串 |
| `singer` | `string` | `songs.singer` | **始终输出**，空值输出 `""`（由导入器决定是否写「未知」，发布器不改写） |
| `lang` | `string` | `songs.lang` | **始终输出**，空值输出 `""`，原样保留多语种分隔符（`/`, `+`, `＋`, `,`, `、`, `;` 等） |
| `genre` | `string` | `songs.genre` | **始终输出**，空值输出 `""`，原样保留多类型分隔符（`;`, `；`, `,`, `，`, `、`, `/`） |
| `sc` | `string` | `songs.sc` | 非空且不等于 `"0"` 时统一按**字符串**输出；为空、null 或 `"0"` 时**省略** |
| `paid` | `string` | `songs.paid` | 非空时输出；空/null 时**省略** |
| `remark` | `string` | `songs.remark` | 非空时输出；空/null 时**省略** |
| `video` | `string` | `songs.video` | 非空时输出；空/null 时**省略** |

### 4.3 明确禁止输出的字段

以下数据库内部字段**严禁**出现在 `songs.json` 中：

- `id`、`streamer_id`、`position`、`normalized_title`、`source`、`field_provenance`、`deleted_at`、`created_at`、`updated_at`
- 已废弃的历史键 `style`（不读不写）

### 4.4 示例

```json
[
  {
    "title": "晴天",
    "singer": "周杰伦",
    "lang": "国语",
    "genre": "流行/怀旧",
    "sc": "30",
    "paid": "30SC",
    "remark": "降调唱",
    "video": "BV1xx411c7mD"
  }
]
```

---

## 5. `streamers.json` 清单契约

用于观众侧首页「入驻主播」列表渲染，以及在直查 `config.json` 404 时按 `aliases` 反查真实主播 `id`。

### 5.1 结构与排序

```json
[
  {
    "id": "shio",
    "config": { "...": "PublishedConfig" }
  }
]
```

- **收录条件**：仅包含 `published_rev > 0` 的已发布主播；从未发布的新主播不进入清单。
- **展示顺序**：由 SQL `ORDER BY (display_order IS NULL), display_order ASC, id ASC` 决定，取代原 `data-local/streamers/order.json`。
- **防止未发布配置泄漏**：
  - 发布主播 A 时，清单中主播 A 使用本次刚生成的新 `config`；
  - 清单中其他已发布主播**必须**读取它们上次成功发布保存的 `streamers.published_config_json`，严禁读取数据库里尚未发布的草稿配置。
- **观众侧依赖字段**：首页与别名反查至少消费 `id` 与 `config.{title, avatar, avatarManual, uid, aliases}`，发布时保留完整 `PublishedConfig`。

---

## 6. 发布前校验与一致性模型

### 6.1 空歌单保护与自检

以下任一条件不满足时，**中止发布且不得替换已有线上产物**：

1. 有效歌曲数 `activeSongs.length === 0` → 拒绝发布，返回 `422 PUBLISH_BLOCKED_EMPTY`（避免观众侧 `withIds()` 抛错导致页面变「没有找到主播」）。
2. `config.title.trim()` 为空 → 拒绝发布。
3. 关联账号 `accounts.uid` 为空 → 拒绝发布。
4. 存在 active 背景图记录时，对应的 `mobile_path` 与 `desktop_path` 优化图文件必须存在。
5. 生成的 `config.json`、`songs.json`、`streamers.json` 均可 `JSON.parse`，且 `streamers.json` 每项均包含合法 `id` 与 `config`。

### 6.2 各 `PublishTarget` 一致性约定

| Target | 写出策略 | 中间态 |
|---|---|---|
| `LocalDirTarget`（v1 默认） | 单文件 `.tmp-<uuid>` → `rename` 原子替换；`streamers.json` 最后写出；不整目录 swap | 允许清单短暂滞后一个发布周期，不丢其他主播文件 |
| `CfWorkerTarget`（阶段 4，方案 B） | 组装全部已发布产物的完整资产清单与 `_headers`，单次部署整包原子生效 | 无中间态 |
| `NginxTarget`（阶段 4，方案 A） | 每次写**完整发布根快照**（所有已发布主播）到 `releases/<ts>/`，再原子切换软链 | 无中间态 |

---

## 7. Golden Parity 契约测试口径

切换线上数据源前，必须对现有 22 个主播全量通过 `bun run test:parity`：

1. **流程**：从 `data-local/streamers/<id>/{config,songs}.json` 导入临时 SQLite → 调用发布器生成临时发布目录 → 与原始 JSON 逐主播深比较。
2. **`config.json` 比较规则**：
   - 所有已知契约字段逐一精确比较；
   - 允许忽略 `songsUpdatedAt`（迁移/发布日期差异）与 `bg` 的域名/哈希路径差异（但有图/无图状态必须一致）；
   - 默认省略字段（如 `avatarManual: false`、`themeForced: false`、`mobileCols: 1`、`aliases: []`）与显式默认值视为语义等价。
3. **`songs.json` 比较规则**：
   - 数组长度与歌曲顺序必须完全一致；
   - 逐项比对 `title` / `singer` / `lang` / `genre` / `sc` / `paid` / `remark` / `video`；
   - `sc` 的 `number` 与 `string`（如 `30` vs `"30"`）视为等价，`0` / `""` / 缺省视为无；
   - 确认输出中不含任何数据库内部字段或废弃 `style` 字段。
4. **`streamers.json` 比较规则**：
   - 主播 `id` 顺序与 `order.json` 规则完全一致；
   - 每项 `title`、`uid`、`aliases` 逐一匹配。
