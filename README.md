# @inteyvat-wiki/resource-tools

基于 AnimeStudio 的通用资源提取工具。输入是调用者指定的资源索引、块文件和对象清单；输出是 PNG、原始 Lua、原始对象字节或对象清单，以及对应的提取报告。它不下载游戏、不判断游戏条目与图片的关系，也不发布 Wiki 数据。地图组装、字幕解析与条目选材由 wiki-data 负责。

## 单独使用

要求 Node.js ≥20。仅验证已有 PNG 不需要游戏或 AnimeStudio。源码检出的原始提取桥接器须先构建（需要能构建 net8.0 目标的 .NET SDK）；使用已构建的 tarball 时不需要再次编译。真正提取时仍要提供兼容的 AnimeStudio、其运行时和同一客户端版本的资源。`npm pack` 会调用桥接器构建，不会发布 npm 包。

```sh
npm ci
node bin/resource-tools.cjs --help
node bin/resource-tools.cjs validate-png /path/to/icon.png
npm run build:helper
npm test
```

例如，先把要查的 Sprite 名称写成 JSON 字符串数组 `names.json`，再从实际 AssetMap 筛选候选。以下路径均需替换；输出使用新的路径：

```sh
node bin/resource-tools.cjs read-asset-map --map /inputs/client.map --studio /tools/AnimeStudio --types Sprite,Texture2D --names-file names.json --output candidates.json
node bin/resource-tools.cjs extract-images --plan image-plan.json --studio /tools/AnimeStudio --game GI --output image-run --selection largest
```

在 `candidates.json` 核对来源、名称、类型及 PathID，再把所选对象放入 `image-plan.json` 的 `entries` 数组。保留 AssetMap 的绝对 `Source`、`Offset` 和**十进制字符串 PathID**，不要用 JS 数字转换 64 位 ID。默认保留同名不同内容，显式 `largest` 才在候选中择大图；图片 XML 不能按 Offset 独立消歧，同标识但偏移冲突会拒绝。检查报告和产物，不要把失败目录当成已完成的缓存。

JS/TS 的 `extractImagesByPath({requests, map, resourceRoot, studio, game, output})` 按 AssetMap 的**完整资源路径**查询，不回退到同名文件。请求可用字符串，或指定 `{path, type: 'Sprite'}`；先核对对象类型和提取来源的 CAB，再按像素面积、文件字节数择大。若 AssetMap 只存散列，调用方须按客户端完整索引核验，再通过 `bindings` 提供精确候选；不能把短散列相同当作同一路径。

用同样的 CLI 可执行 `extract-lua`（只保留字节码）、`extract-raw --format payload|serialized`（明确所需格式）和 `inspect-resources`（显式列出块文件）。这些命令会实际执行提取；与 wiki-data 的预览模式不同。已存在的输出不会被覆盖。JS/TS 调用签名见 [index.d.ts](index.d.ts)。

要为 Wiki 同时准备图片、Lua、地图并登记缓存，请使用 [wiki-data 完整导出与发布指南](https://github.com/Inteyvat-Wiki/wiki-data#readme)。工具代码、外部软件和游戏资源的许可边界见 [LICENSE](LICENSE)、[NOTICES](NOTICES.md)。
