# 验收记录 · chart_image

## DSH 0.2.2-rc.3 工作区写入验证

`npm test` 覆盖二进制写入、只读会话、目录越界、符号链接，以及传输失败时保留已有图片。构建包另使用 Debian SSH 的部署管理员和普通成员作用域验证。两个账号均可生成并回读各自的 PNG 与 SVG，跨工作区目标均被拒绝，测试文件已清理。

## 初版渲染验证记录

按交付单第 11 节逐条验收。两条链路：

1. **DSH 内真实调用**：插件已安装进 `desktop` profile（`application: applied`），由 `chart_image` 工具走
   真实 `defineTool` 参数校验 + 执行器 + 会话工作目录解析。
2. **离线回归**：`tests/acceptance.mjs` 用同一套 `lib/` 代码（仅把 `@deepseek-ai/dsh-tools`、
   `@deepseek-ai/schemastery` 指向本地桩）跑 18 项断言、37 类覆盖与性能/并发。

环境：Windows · Node v24.21.0 · DSH 0.2.2-rc.3 · ECharts 6.1.0 · @resvg/resvg-js 2.6.2 ·
画布 1600×900、pixelRatio=2（输出 3200×1800）· 系统字体 微软雅黑。

初版渲染断言通过 18 项。

## 一、第 11 节 18 项

| # | 用例 | 结论 | 关键证据 |
|---|---|---|---|
| 1 | bar：6 中文分类 + 2 序列，1600×900，中文无豆腐块 | ✅ | `case-01-bar.png`、`tool-bar.png`；3200×1800；结构断言 2 条柱序列 / 6 分类 / 数值轴有网格、分类轴无网格 |
| 2 | hbar + 排序 TopN（20 类取 Top10 聚合「其他」） | ✅ | `tool-hbar-topn.png`；保留 95,87,84,78,71,66,61,58,55,49，其他=231，合计 935 不变；「其他」=`#cbd5e1`；最大项在顶部 |
| 3 | line：12 月 2 序列，单位与轴标题正确，网格只在数值轴 | ✅ | `case-03-line.png`、`tool-line.png`；y 轴标题「隐患数（起）」；x 轴「月份」；线宽 2px |
| 4 | pie：9 扇区触发「其他」，百分比合计 100% | ✅ | `tool-pie.png`；合并为 8 扇区，末项「其他」灰色，占比合计 100.0% |
| 5 | stacked_bar + percent：每根柱合计 100% | ✅ | `case-05-percent-stacked.png`；4 根柱逐根断言 =100% |
| 6 | waterfall：3 项增减拆解，验算首尾差值 | ✅ | `tool-waterfall.png`；底 0/10/6/0，合计柱 13 = Σ(+10,−4,+7) |
| 7 | histogram：连续数值自动分箱，箱高合计=样本数 | ✅ | `case-07-histogram.png`；200 样本 → 15 箱（⌈√200⌉），合计 200 |
| 8 | boxplot：3 组，四分位与离群点合理 | ✅ | `case-08-boxplot.png`；甲组五数 [1,3.25,5.5,7.75,10]（R-7 手算一致）；乙组 100 为离群点 |
| 9 | heatmap：5×4 矩阵，色阶线性映射 | ✅ | `tool-heatmap.png`；visualMap 连续，min/max = 5/24（数据最小/最大）；单元格 [列,行,值] |
| 10 | dual_axis：柱+折线双轴，两侧刻度独立 | ✅ | `case-10-dual-axis.png`；yAxis 两个、共享网格，序列 yAxisIndex 0/1 |
| 11 | sankey：5 节点 6 连线，流量守恒 | ✅ | `case-11-sankey.png`；中间节点入=出（登记 40/40、整改 34/34、复核 30/30） |
| 12 | panels：2×2（柱/折线/饼/箱线），统一标题与色板 | ✅ | `tool-panels.png`（真实工具，`panels:4`）、`case-12-panels.png`；5 个 title、3 个 grid、共享色板 |
| 13 | 长表 rows 渲染 grouped_bar 与宽表一致 | ✅ | `case-13-wide.png` 与 `case-13-long.png` sha256 相同 |
| 14 | 空数据 labels=[] → ok，生成空态图 | ✅ | `case-14-empty.png`；`ok:true`，标题 + 居中「无可绘制数据」，不画零值柱；全 0 数据同样按空态处理 |
| 15 | 非法参数 → BAD_ARGS 并指出字段 | ✅ | 6 类输入：`data.series` / `data` / `chartType` / `topN` / `data.matrix` / `data.geoJSON`，均为中文并带字段 |
| 16 | 确定性：同输入两次 sha256 相同 | ✅ | 离线 `case-16-determinism-{a,b}.png` 同哈希；DSH 内两次 bar 调用 sha256 均 `3B003803068A9137…` |
| 17 | 落盘：outputPath 目录自动创建；不传落到默认缓存目录 | ✅ | 嵌套路径创建成功；默认 `chart-<时间戳>-bar.png` 落在 `<工作目录>/.cache/charts/` |
| 18 | 覆盖测试：palette / theme / width / height / pixelRatio 各改一次 | ✅ | 换色板像素变化；print 主题标题色 `#111827`；800×600→1600×1200；pixelRatio=1→1600×900；互不干扰 |

## 二、37 种图表类型覆盖

`tests/coverage.mjs` 对每种类型各渲染一次：**37/37 成功**（约 0.28–0.81 s/张），
包括 `map` / `geo_scatter`（带最小 GeoJSON：两块区域 + 两点）。

## 三、性能与并发（1600×900 @2x）

| 场景 | 实测 | 预算 |
|---|---|---|
| 100 类 × 3 序列柱状图 | 929 ms | ≤ 3 s |
| 2×2 子图（柱/线/饼/热力，各 30/30/20/24 项） | 2088 ms | ≤ 5 s |
| 并发 3 次（100 类折线） | 3002 ms 总计，三文件互不干扰 | 互不干扰 |

说明：resvg 的耗时与 **SVG 文本元素数量**近似线性（本机约 24 ms/个），因此插件对标签设了可见预算
（分类轴 ≤20 个刻度、数值标签在分类 >20 / 热力单元 >60 / 散点 >30 / 层次 >60 / 节点 >40 时自动关闭）。
该策略同时是"出版级不糊屏"的取舍，已在 README 第 6 节写明。

## 四、真实工具调用记录（DSH 内）
| 调用 | 返回 |
|---|---|
| bar（含副标题/单位/双序列） | `ok:true` 3200×1800，115 093 B，`.cache/charts/example-bar.png` |
| 同参数再调一次 | 115 093 B，sha256 与上一张完全相同 |
| line（12 月，注解均值线+目标线） | 161 735 B |
| pie（9 扇区） | 146 513 B |
| heatmap（5×4，单位 分） | 96 041 B |
| panels 2×2（chartType=panels） | `ok:true`，`panels:4`，148 956 B |
| hbar（sort=desc, topN=10） | 91 137 B |
| waterfall（3 项） | 69 794 B |

`Tool.listTools` 复核：`chart_image` 的 `parameters.chartType.enum` 含 38 个类型 + `panels`，
`required = [data, title]`，参数描述与代码一致。

**终检**（安装 1.0.2 之后）：卸载重装后 `application: applied`、版本 1.0.2；
同参数两次 `pie` 调用输出 sha256 均 `3A013C5FD5F08CC5…`（102 207 B，3200×1800）；
安装目录内 `locale/en.json`、`locale/zh.json`、`icon.svg`、`docs/DETAIL*.md`、`docs/preview.svg`、
`README.md`、`docs/ACCEPTANCE.md` 均存在且字节数与打包一致。

## 五、依赖来源与体积

| 项 | 值 |
|---|---|
| 自带依赖 | `echarts@6.1.0`（57.5 MB 解包）+ `@resvg/resvg-js@2.6.2`（4.4 MB，含 win32-x64 原生二进制） |
| 复用 DSH | 仅 `@deepseek-ai/dsh-tools`（`defineTool`）、`@deepseek-ai/schemastery`（`Config`），随 DSH 提供，不额外占体积 |
| 插件 tgz | 约 40 KB（`lib/` 6 个模块 + locale + icon + docs + README） |
| profile 增量 | 约 62 MB（仅首次安装，registry 解析） |

## 六、未验证 / 已知限制

- 未在 macOS / Linux 上实跑（字体回退路径已按平台常见字体写好，但未实测）。
- 插件面板页（Plugins → 详情）在浏览器中的渲染未截图核验：已核对 `locale/en.json`、`locale/zh.json`
  的 title/description/detail 路径、`docs/DETAIL*.md` 的单图结构、`docs/preview.svg` 与 `icon.svg`
  的合法 SVG 结构；渲染呈现仍需页面确认。
- 地图仅为"调用方给 GeoJSON 才画"，不含内置行政区边界，不联网。
- 柱/线数值标签在分类过多时自动关闭（见第三节说明），属既定策略而非缺陷。
