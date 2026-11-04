# 资源提取与数据导出的完整流程

更新：2026-11-01。本文区分已经实现的通用能力、现有兼容入口和仍待研究的地图解析。
本包尚未发布 npm；当前使用本地依赖或 `npm pack` 生成的包。

## 职责与流向

资源链路：客户端资源 → resource-tools 提取与验证 → GenshinData-scripts 解析游戏含义 → genshin-db 查询 → wiki-data 展示转换 → Wiki 服务端与前端。

| 所在位置 | 负责什么 | 不负责什么 |
| --- | --- | --- |
| resource-tools | 调用外部 AnimeStudio；精确提取 PNG、Lua 字节码、二进制内容、Unity 原始对象；校验和来源报告 | 游戏表关联、ID 特判、Lua 执行、地图条件推测、自动上传 |
| GenshinData-scripts | 资源哈希/路径解析、原始配置和 Lua 的静态解析、游戏关系和少量版本特判、完整记录缓存 | Wiki 展示命名和页面布局 |
| genshin-db | 为固定记录快照建立索引，公开查询 | 复制一份资源缓存、重新解析资源包 |
| wiki-data | 导出目录、键名手动映射、文本转义、展示数据转换；用通用工具验证/选择/复制已有图片 | 读取 Lua 或地图对象并解释原始字段 |
| wiki-contracts / Wiki | 共享已转换结构；服务端接收、前端渲染 | 接受未经 wiki-data 映射的上游枚举、修补原始 ID |

当前 wiki-data 的图片准备、导入脚本是兼容入口；仍可调用 resource-tools，但新增的游戏资源关联应放在 GenshinData-scripts。
`wiki-map-data` 不加入新依赖链，也不重新作为维护入口；现有手工地图资料和输出保留作对照，未经验证不替换。

## 一次提取的六个阶段

1. **固定输入。** 明确客户端版本/修订、原始表版本、资源索引、所用 AnimeStudio。基础包和热更新包分别保留来源；不要把同名资源、相同 PathID 或两套 Lua 数量相加当作去重依据。
2. **定位资源。** 已有 AnimeStudio `.map` 用 `readAssetMap` 读取，可按类型、名称、字符串 PathID 过滤。无名组件等索引缺项可用 `inspectResourceFiles` 直接读取指定资源块的对象表，无需先建 `.map`。游戏表中的 UInt64 资源键、路径索引、更新覆盖关系由上游解析。当前包不自动扫描整盘或重建 `.map`；按名字找图时仍先建立所需范围的名称索引。
3. **生成精确计划。** 每项包含 `Source + Offset + Type + PathID`，保留 `Name/Container`；PathID 必须是十进制字符串。`inputs` 列出生成计划所依赖的索引、配置或报告。Lua/raw 必须提供 Offset；图片 XML 的 Offset 限制见 README。
4. **提取至新目录。** 显式调用下表的命令。不会覆盖既有目录、修改游戏输入或在 npm 安装时提取；同一块内的 Lua/raw 一次加载，输出仍按计划顺序编号。
5. **验证与解析。** 检查 `extraction-report.json` 的 `status`，校验输入/工具和产物 SHA-256。`complete` 仅代表所请求资源提取完成，不代表整个目录齐全或语义已解析。GenshinData-scripts 再进行版本对应、引用完整性和静态语义校验。
6. **消费与发布。** 使用已验证的上游缓存生成 genshin-db 索引；wiki-data 查询并转换，图片另经验证/选择/复制。最后才运行项目原有上传流程；提取工具绝不隐式上传。

同一完整计划可保存为 JSON，通过 npm 包的 API 或 CLI 调用；不要求外部使用者安装 Wiki、genshin-db 或启动前端。

| 目的 | CLI | 产物与边界 |
| --- | --- | --- |
| 资源块内的对象清单 | `inspect-resources --plan PLAN --studio STUDIO --game GI --output NEW_DIR` | 计划使用绝对路径 `sources` 数组；输出完整已加载对象表、CAB、外部引用表，不猜名字、不加载外部依赖 |
| UI、地图纹理图片 | `extract-images --plan PLAN --studio STUDIO --game GI --output NEW_DIR` | PNG 候选、CRC/解码验证、尺寸和哈希；默认保留同名不同内容，显式 `largest` 才选大图 |
| Lua | `extract-lua --plan PLAN --studio STUDIO --game GI --output NEW_DIR` | 原始 `.luac`；仅检查签名并保真，不运行、不反编译、不自行命名任务文件 |
| 二进制配置、资源路径索引 | `extract-raw --format payload --plan PLAN --studio STUDIO --game GI --output NEW_DIR` | `.bin` 内容及来源；不把不认识的二进制当 JSON |
| 地图预制体、组件、材质、网格、Shader | `extract-raw --format serialized --type-tree --plan PLAN --studio STUDIO --game GI --output NEW_DIR` | `.serialized.bin`、CAB 与外部引用表、可用时的字段定义文本；不自动拼成地图 |

表中命令前加 `npm exec -- resource-tools`，或直接调用包导出的函数。命令中占位路径由调用方明确提供。
`read-asset-map --ids-file IDS_JSON` 的文件是字符串数组，例如 `["-8724748406799300048"]`；不要先把 Int64 当 JavaScript number 读取再转换成字符串。

## 三条业务路径

### 图片

普通图标由上游给出准确名字；千星奇域、头像框等使用上游完整 UInt64 资源索引解析结果。只按名字排序、取首条或截断哈希不能代替定位。

保留所有精确候选，并按来源分离提取，防止同名覆盖。Wiki 当前选择大图的需求采用显式 `selection: 'largest'`，按像素面积、文件大小、路径比较；这不是所有资源的普遍语义规则。地图中同名纹理的不同用途尤其不能仅凭大小合并。

现有入口：GenshinData-scripts 的 `resources/extract-miliastra-images.js` 消费其资源缓存；wiki-data 的 `scripts/prepare_misc_images.cjs` 只准备计划，两个现有图片导入器复用通用校验。暂不改动已经验证的正式图片。

### Lua

先从精确资源中提取字节码，再由 GenshinData-scripts 的 `extract/subtitles` 静态读取常量、任务逻辑和字幕关系。资源名可能是哈希，不能靠名称是否带 `lua` 判断内容；`1B 4C 75 61` 是字节码签名，也不代表它适合直接执行。

生产 Lua 输入通过 `GENSHIN_LUA_PATH` / `Lua_folder` 选择。切换前必须对完整输入比较覆盖范围、字节哈希、脚本身份和字幕输出，而不能用一两个样本替换 29,000 多段现有输入。编号只保证提取目录内唯一，不是稳定的任务 ID。

本轮真实样本与原研究缓存逐字节一致，批量顺序、错误 Offset、非 Lua 拒绝路径均通过；尚未进行全部生产 Lua 的重提取/切换。任务字幕继续走原有正式输入。

### 地图

地图不仅需要图片，至少包含以下几类数据：

| 层次 | 需要保留 | 当前处理原则 |
| --- | --- | --- |
| 表与配置 | 场景、区域、层、组、地图区域、地点名称规则 | 已有可读表交由上游；不按最小 ID 推测默认层 |
| 预制体 | GameObject、Transform/RectTransform、MonoBehaviour、组件内有序引用 | 必须沿 PPtr 与 CAB 外部引用解析；对象树顺序不能替代组件引用顺序 |
| 渲染 | Sprite/Texture2D、Material、Shader、Mesh、组件颜色/alpha、UV | 图片之外保留材质参数与几何数据；不能对所有图片套同一蒙版 |
| 条件 | Quest、LevelTag、OpenState、变量、Ability、场景点解锁等 | 未找到写入点不等于服务端专属；点位解锁也不直接等于地图层显示 |
| 二进制配置 | ConfigMapArea、MultilayerMapUIConfig 等 | 先保全字节和来源；无当前字段定义时明确未知，不套旧版布局 |

已复核 `map` 会话中的关键发现：部分覆盖图经 Material 的 `_MiniMap` 关联纹理；控件名并不总等于实际图片；个别图片有独立组件 alpha；软边材质还受开关和参数控制。不能把这些差异抹平成图片列表。

本轮重新提取验证了 ConfigMapArea、一个 MonoMapArea、MultilayerMapUIConfig 和一个地图材质。它们缺少内嵌 type tree；原始对象与外部引用表已经可复用，但**字段解析、完整 PPtr 依赖闭包、坐标投影、显示条件和最终渲染还不是本包已完成的功能**。Texture/Mesh/Shader 可能引用独立流资源，原始对象单文件并非完整资源。

后续补充了两项通用能力：`inspectResourceFiles` 不依赖类解析直接读取对象表；`createResourceIndex` 按已知 PPtr 的 `fileID + PathID` 在对象清单中解析目标。前者在指定地图块找到 1,257 个序列化文件、7,262 个对象，补齐 `.map` 中缺失的 RectTransform，并成功导出其 108 字节。后者只解析调用方提供的真实引用，不猜 PPtr 在二进制中的位置、不自动追依赖或扫描缺失的文件。外部 CAB 缺失、重复或对象不唯一均明确返回状态；基础包与更新包的版本选择仍由上游负责。

下一步应在 GenshinData-scripts 中建立地图解析模块，先处理已确认的表和组件关系，再产出可验证的记录快照。对缺失的配置字段保留诊断；通过真实地图对照后才替换 wiki-data 的手工地图数据。地图研究不需要新开一个资源提取实现。

## 缓存与更新

resource-tools 是无隐式缓存的执行库；它只写调用方明确指定的提取目录。GenshinData-scripts 维护解析缓存和记录快照；游戏输入、原始资源缓存均不写 `node_modules`。解析缓存默认仍用既有上游用户缓存机制，调试提取目录可放调用方忽略的 `.cache`。

需要区分两类失效：

- **资源提取失效：** 被选中的源块、资源索引、精确计划、提取工具/bridge 或提取选项改变，需要重新提取；文件丢失/哈希不符不得复用。
- **语义解析失效：** Excel/Bin/TextMap、历史统计、Lua 输入、原始资源或解析代码改变，需要重建相关记录快照；仅解析逻辑改变不必重新提取同样的资源字节。

新结果写新目录，全部校验通过再由上游选择使用。失败报告及残留用于排查，不能当成可用缓存；不自动删除旧结果。当前 resource-tools 未实现自动资源缓存查找/提升，地图专用缓存也尚未接入正式 provider；以上是后续接入应遵守的失效边界，不代表已存在自动地图缓存。

下游仍按固定快照构建索引，wiki-data 只消费查询结果。发布只包含代码、类型、文档、自有 bridge 与许可；`.cache`、`tmp`、图片、Lua、资源包、地图二进制与外部 AnimeStudio 不进入 npm 或 Git。
