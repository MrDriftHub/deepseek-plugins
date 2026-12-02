# dsh-plugin-chart-image

DSH 的**静态图表图片**插件：调用方给数据，插件把它画成出版级 PNG/SVG 文件并返回路径与像素尺寸。
不查库、不交互、不绑定业务口径、不含模板：它与 `db_chart`（对话内交互图，直连数据库）互补，互不替代。

- 工具名：`chart_image`，在具有工作目录及写入权限的会话中可用，无需打开浏览器。
- ECharts 6 在 Host 渲染 SVG，`@resvg/resvg-js` 可将它转为 PNG。输出字节通过当前会话的执行服务写入工作区。
- 确定性：同一入参两次调用输出**逐字节一致**（PNG 不写入时间戳等易变元数据）。
- 中文：走系统字体（Windows 微软雅黑、macOS 苹方、Linux Noto/文泉驿），默认字体栈可覆盖。

---

## 1. 安装与启用

插件以 bundle 形式安装进 profile（示例为 `desktop`）：

```text
plugin_manager install_bundle  target = file:C:/path/to/dsh-plugin-chart-image-0.2.2-rc.3-1.0.4.tgz
```

也可以在 **Plugins** 页面离线安装本地 tgz。安装后 `chart_image` 立即出现在工具列表；
`cordis.patch.yml` 由 bundle 自带，通常无需改 profile：

```yaml
- insert:
    - id: chart-image
      name: dsh-plugin-chart-image
      config:
        outputDir: .cache/charts     # 未传 outputPath 时的目录（相对会话工作目录）
        width: 1600                  # 默认画布宽
        height: 900                  # 默认画布高
        pixelRatio: 2                # 默认像素倍率
        fontFamily: "'Microsoft YaHei','PingFang SC',sans-serif"
```

关闭插件：`plugin_manager set_bundle  target=dsh-plugin-chart-image  enabled=false`
（或 Plugins 页面开关）。关闭后 `chart_image` 从工具列表消失，已生成文件不受影响。

## 2. 依赖来源与包体积增量

DSH 自身**没有** echarts，也没有 Node 侧 SVG 光栅化能力，因此依赖随插件安装
（pnpm 从 registry 解析到 profile 的 `node_modules`，不进 tgz）：

| 依赖 | 版本 | 用途 | 解包体积 |
|---|---|---|---|
| `echarts` | 6.1.0 | 图表 option 引擎，SSR 直出 SVG（`renderer:'svg'` + `ssr:true`） | 约 57.5 MB |
| `@resvg/resvg-js` | 2.6.2 | SVG→PNG 光栅化（含 win32-x64 原生二进制） | 约 4.4 MB |

- 插件本体的 tgz 只有 **约 40 KB**（`lib/` 6 个 ESM 模块 + locale + 图标 + 文档）。
- profile 磁盘增量约 **62 MB**（上表合计）；无安装脚本、无编译、无网络运行时依赖。
- 对比：`db_chart` 自带的 echarts 只跑在浏览器里，与本插件的 Node 侧渲染互不复用。

## 3. 图表类型（共 38 种 + `panels` 组合）

| 分组 | chartType |
|---|---|
| 比较 | `bar` `hbar` `grouped_bar` `stacked_bar` `percent_stacked_bar` `diverging_bar` `radar` `lollipop` `dumbbell` |
| 趋势 | `line` `smooth_line` `step_line` `area` `stacked_area` `dual_axis` `band` `candlestick` |
| 构成 | `pie` `donut` `rose` `waterfall` `funnel` `treemap` `sunburst` |
| 分布统计 | `histogram` `boxplot` `scatter` `bubble` `heatmap` `parallel` |
| 关系/指标 | `sankey` `graph` `tree` `gauge` `progress` |
| 地图（需 GeoJSON） | `map` `geo_scatter` |
| 组合 | `panels`（1×2 / 1×3 / 2×2 …，最多 6 格） |

**组合类**（`lollipop`/`dumbbell`/`waterfall`/`bubble`/`band`/`progress`）都由同一套基础图元拼装，
没有引入第二个图表库。

## 4. 数据形态（按图类型选一种，不强制统一）

| 形态 | 结构 | 适用 chartType |
|---|---|---|
| 单序列 | `{labels, values}` | bar/hbar/line/pie/… |
| 宽表 | `{categories, series:[{name, data}]}` | bar/grouped_bar/stacked_bar/line/dual_axis/radar/parallel |
| 长表 | `{rows:[{category, series?, value}]}` | 同上（内部转宽表，结果与宽表逐字节一致） |
| 矩阵 | `{matrix, xLabels, yLabels}` | heatmap |
| 层次 | `{tree:{name, value?, children?}}` | treemap/sunburst/tree |
| 连线 | `{nodes:[{name}], links:[{source, target, value}]}` | sankey/graph |
| K 线 | `{ohlcv:[[open,close,low,high]], times}` | candlestick |
| 坐标点 | `{points:[{x, y, size?, group?, lng?, lat?}]}` | scatter/bubble/geo_scatter |
| 箱线样本 | `{groups:[{name, values:[…原始数值]}]}` | boxplot |
| 直方样本 | `{values:[…原始数值]}` | histogram |
| 仪表 | `{value, min?, max?}` | gauge |
| 子图 | `{panels:[{title?, chartType, data, xLabel?, yLabel?, unit?}], cols?}` | panels |

地图必须由调用方提供 `data.geoJSON`（不联网抓取边界），缺失时返回 `BAD_ARGS`。

## 5. 入参

| 参数 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `chartType` | enum | 必填（panels 模式可省略或传 `panels`） | 见第 3 节 |
| `data` | object | 必填 | 见第 4 节 |
| `title` | string | 必填 | 标题；非空，兼作默认文件名 slug |
| `subtitle` | string | — | 副标题 |
| `unit` | string | — | 拼进**数值轴标题**与数值标签（分类轴不拼），如 `起`、`分`、`%` |
| `xLabel` / `yLabel` | string | — | 轴标题；横向柱状图里 x 是数值轴、y 是分类轴 |
| `yAxis2Name` | string | — | `dual_axis` 右轴标题 |
| `sort` | `none/asc/desc` | `none` | 按"各序列合计"重排分类 |
| `topN` | integer 1–100 | — | 保留合计前 N 项，其余合并为 **其他**（固定 `#cbd5e1`，不参与色板轮转） |
| `numberFormat` | `plain/thousand/percent` | `thousand` | `percent` 只加 `%`，不做数值换算 |
| `decimals` | integer 0–4 | `0` | 数值小数位；饼图/百分比标签至少 1 位 |
| `showValueLabels` | boolean | `true` | 数值标签（受第 6 节标签预算约束） |
| `legend` | `auto/top/right/none` | `auto` | 单序列不画；panels 内 `auto` 不画（子图各有标题） |
| `annotations` | object | — | `{mean:true\|数值, target:数值, threshold:数值, area:[下限,上限]}`，作用于首条序列 |
| `xAxisType` | `category/time/log` | `category` | `time` 要求标签可被 `Date.parse` 解析 |
| `yAxisType` | `category/log` | `category` | `log` 要求数值全部 > 0 |
| `stack` | `none/normal/percent` | `none` | 柱/面积堆叠；与 `stacked_bar` 等类型参数等价 |
| `palette` | string[] ≤10 | 规范 10 色 | 覆盖默认色板 |
| `theme` | `default/print` | `default` | print 用更深的文字/轴线 |
| `width` / `height` | integer | `1600` / `900` | 逻辑画布尺寸 |
| `pixelRatio` | 1–4 | `2` | PNG 像素 = 宽高 × 倍率 |
| `fontFamily` | string | 系统中文栈 | 字体栈 |
| `backgroundColor` | 颜色 | `#ffffff` | 支持 `transparent`（PNG 带透明通道） |
| `format` | `png/svg` | `png` | SVG 时忽略 `pixelRatio` |
| `outputPath` | string | 自动 | 会话工作区内的文件路径。相对路径以会话工作目录为准，扩展名可省略 |

返回：

```json
{"ok":true,"path":"…/.cache/charts/chart-20261126-110051791-bar.png","width":3200,"height":1800,"bytes":115093,"panels":4}
```

失败时返回 `{"ok":false,"error":{"code":"BAD_ARGS","message":"data.series: 不能为空"}}`，
错误信息为中文并指出字段，可直接转述。

## 6. 默认视觉与优先级

- 白底；留白按画布等比缩放（1600×900 基准：上 72 / 右 48 / 下 64 / 左 88）；网格只画在数值轴（`#e2e8f0` 0.5px）。
- 标题 16px 加粗左对齐，副标题 11px `#657286`；图例 10px 无边框；轴标题 10px；数值标签 10px。
- 默认 10 色板（顺序固定以保证可复现）：
  `#174a7a #245f96 #9a6500 #ad3838 #287a55 #657286 #4b7bab #b8873a #7a4b8a #3f6b5a`；"其他"固定 `#cbd5e1`。
- 无动画、无 tooltip、无 hover 高亮；折线 2px；柱宽 ≤ 分类带宽 60%。
- 分类 > 8 时标签旋转 30°，分类轴最多画 20 个刻度标签；数值标签在分类 > 20（或热力单元 > 60、
  散点 > 30、层次节点 > 60、桑基/关系节点 > 40、树 > 40）时自动关闭——这是"出版级、不糊屏"的
  固定策略，避免上百个标签互相压盖，也让 100 类 × 3 序列稳定在 1 秒级。
- 饼图/环图超过 8 个扇区并入"其他"；百分比用最大余数法取整，合计严格 100%。
- **优先级**：`theme`、`palette`、`width`、`height`、`pixelRatio`、`legend`、`numberFormat` 等全局参数
  对整张图生效；`panels` 内**只能**用 `title/xLabel/yLabel/unit` 做局部覆盖，其余以全局为准
  （面板里写 `theme`、`palette` 不生效）。每个面板的色板从第一色重新开始，保证各格独立可读。

## 7. 落盘、确定性与性能

- 默认目录 `<会话工作目录>/.cache/charts/`，文件名 `chart-<YYYYMMDD-HHmmssSSS>-<slug>.<ext>`。父目录会自动创建，图片通过同目录临时文件原子替换。
- 工作目录和目标路径由 Cordis 的 `workingDirectory`、`fs` 服务解析，写入范围由 `sandboxPolicy` 校验。企业 Web 通过本账号的 SSH `subprocess`，把字节交给固定的工作区写入程序。原版会话使用本地执行服务和进程沙箱。
- 会话必须有工作区写入权限。写入限于当前会话目录，拒绝链接目标和附件输入目录。图表产物留在所选工作区，渲染失败或传输未完成时保留既有文件。
- 同一输入（含 `outputPath` 相同的两次调用）字节一致，sha256 相同；文件名带时间戳，因此默认路径不覆盖旧图。
- 实测（本机 Windows，1600×900、pixelRatio=2、系统字体）：
  - 100 类 × 3 序列柱状图：**约 0.9 s**；
  - 2×2 组合图（柱/线/饼/箱线）：**约 2.1 s**；
  - 并发 3 次互不干扰（无共享 canvas/实例），总耗时约 3.0 s。
- 单次渲染不持有全局 ECharts 实例，调用结束即 `dispose()`；并发安全。

## 8. 错误码

| code | 触发 |
|---|---|
| `BAD_ARGS` | 参数/数据不合法（含超限：类别 >100、序列 >10、子图 >6、`topN` 越界、缺少 `geoJSON`、`time` 标签不可解析、`log` 轴出现 ≤0） |
| `EMPTY_DATA` | 保留了该码以兼容契约；当前"空数据/全 0"按规范生成空态图并返回 `ok:true` |
| `RENDER_FAILED` | ECharts/resvg 渲染异常 |
| `WRITE_FAILED` | 目录或文件写入失败（含路径为目录、无权限） |

空数据（`labels:[]` 或全部为 0/null）会生成中性空态图：白底 + 标题 + 居中"无可绘制数据"，仍返回 `ok:true`；
`panels` 中某一格为空时该格单独留空态，其余正常渲染。

## 9. 五个可直接复制的调用示例

**① 柱状图（宽表）**

```json
{
  "chartType": "bar",
  "title": "各专业扣分对比",
  "unit": "分", "xLabel": "专业", "yLabel": "扣分",
  "data": {
    "categories": ["土建", "电气", "仪表", "工艺"],
    "series": [{"name": "本季度", "data": [12, 18, 9, 22]}, {"name": "上季度", "data": [15, 14, 11, 18]}]
  }
}
```

**② 折线 + 双轴（数量与占比）**

```json
{
  "chartType": "dual_axis",
  "title": "隐患数量与整改率",
  "unit": "起", "xLabel": "月份", "yLabel": "数量", "yAxis2Name": "整改率",
  "data": {
    "categories": ["7月", "8月", "9月"],
    "series": [{"name": "数量", "data": [120, 98, 150]}, {"name": "整改率", "data": [82, 76, 91]}]
  }
}
```

**③ 饼图（9 个扇区自动合并"其他"）**

```json
{
  "chartType": "pie",
  "title": "问题类型占比",
  "data": {
    "labels": ["高处作业", "动火作业", "受限空间", "临时用电", "吊装作业", "交叉作业", "消防", "危化品", "其他隐患"],
    "values": [32, 21, 14, 11, 9, 6, 4, 2, 1]
  }
}
```

**④ 热力矩阵（色阶线性映射）**

```json
{
  "chartType": "heatmap",
  "title": "部门×月份扣分热力",
  "unit": "分", "xLabel": "月份", "yLabel": "部门",
  "data": {
    "xLabels": ["1月", "2月", "3月", "4月", "5月"],
    "yLabels": ["安全部", "生产部", "设备部", "综合部"],
    "matrix": [[12, 18, 9, 22, 15], [8, 11, 14, 9, 12], [21, 16, 19, 24, 18], [5, 7, 6, 9, 8]]
  }
}
```

**⑤ 2×2 组合图（柱 / 折线 / 环图 / 箱线）**

```json
{
  "chartType": "panels",
  "title": "安全指标综合分析",
  "subtitle": "2026 年第三季度",
  "data": {
    "cols": 2,
    "panels": [
      {"title": "(a) 各专业扣分", "chartType": "bar", "unit": "分", "yLabel": "扣分",
       "data": {"labels": ["土建", "电气", "仪表", "工艺"], "values": [12, 18, 9, 22]}},
      {"title": "(b) 月度趋势", "chartType": "line", "yLabel": "起",
       "data": {"labels": ["7月", "8月", "9月"], "values": [42, 38, 51]}},
      {"title": "(c) 问题构成", "chartType": "donut",
       "data": {"labels": ["高处", "动火", "用电", "其他"], "values": [40, 25, 20, 15]}},
      {"title": "(d) 样本分布", "chartType": "boxplot", "yLabel": "分",
       "data": {"groups": [
         {"name": "土建", "values": [12, 15, 18, 22, 25, 40]},
         {"name": "电气", "values": [8, 9, 11, 14, 16, 18]},
         {"name": "仪表", "values": [5, 6, 8, 9, 12, 30]}
       ]}}
    ]
  }
}
```

工具调用示例（模型侧）：

```text
chart_image chartType=bar title="各专业扣分对比" unit="分" data={…} outputPath=".cache/charts/bar.png"
```

## 10. 验收记录

完整记录见 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)：第 11 节 18 项全部通过，含 37 种图表类型的
覆盖渲染、确定性与并发；示例图在 `examples/`。

## 11. 明确不做

交互、动画、3D、在线地图瓦片、实时刷新；和弦图、小提琴图（用箱线+散点近似）、散点矩阵（用 panels 拼）、
LaTeX 公式排版。插件不查库、不写业务口径、不内置任何业务模板。

## 12. 开发

```sh
pnpm install                    # echarts + @resvg/resvg-js
node --import ./tests/register-loader.mjs tests/acceptance.mjs   # 18 项验收
node --import ./tests/register-loader.mjs tests/coverage.mjs     # 37 类覆盖
node --import ./tests/register-loader.mjs tests/bench.mjs        # 性能/并发
pnpm pack --pack-destination dist
```

`tests/register-loader.mjs` 只把 `@deepseek-ai/dsh-tools`、`@deepseek-ai/schemastery`
指向本地桩，以便在 DSH 之外跑同一套渲染代码；参数校验与 schema 编译由 DSH 内的真包负责。
