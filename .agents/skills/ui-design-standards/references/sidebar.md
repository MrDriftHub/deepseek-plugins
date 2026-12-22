# 侧边栏

先分清它承载的是导航、目录，还是详情信息；按内容决定排列和收起方式，不把所有侧边区域做成同一种图标栏。

- **（1）对齐图标与文字。** 同类菜单的图标占用稳定的起始位置，文字从同一条线开始；侧栏标题与菜单内容也应有清楚的对齐关系。图标在视觉上略小于文字，图文之间保留明确而一致的距离，不让图标大小或标签长短带动整列跳动。
- **（2）给菜单行足够空间。** 行内上下留白既要让文字易扫读，也要让整行便于点击。图标、文字、计数和选中背景围绕同一行对齐；不要只把图标做成可点击区域。字号、圆角和行距在同类菜单中保持一致。
- **（3）用间距表达分组。** 同组菜单靠近，不同组之间留出明显大于行距的空间。组名只在帮助用户识别类别时出现；不要依靠多余边框、每项一张卡片或重复说明来制造层次。
- **（4）区分悬停、焦点与选中。** 悬停是临时反馈，选中状态应持续对应当前页面；键盘焦点必须可见。三种状态不能混成同一个高亮，也不能出现高亮已切换而页面内容仍停在旧项的情况。
- **（5）按分组移动选中高亮。** 同组切换时，高亮可在菜单行之间平滑滑动；跨组切换时，让原高亮淡出、新高亮在目标项淡入，不让它扫过组间空白和无关项目。动效通常为 150–250 毫秒，并服从产品已有节奏。使用 View Transitions 时，各组使用不同的 `view-transition-name`；其他实现方式也要保持相同的分组边界。
- **（6）先决定是否适合收成图标栏。** 图标本身足够好认、菜单较简短时，可以保留窄图标栏；目录、长列表或依赖组名和文字辨认的导航，更适合整块收起。不要为了保留一条窄栏，把重要文字和状态压成难以理解的圆点。
- **（7）图标栏保持图标原位。** 收起后图标仍沿原来的轴线排列，窄栏宽度由两侧留白和图标尺寸构成；选中项仍可辨认。名称隐藏时，可在悬停和键盘聚焦时显示提示；重要计数或状态不能只靠无含义的小点表达。
- **（8）按顺序收放文字与宽度。** 收起为图标栏时，先隐藏文字，再缩窄侧栏；展开时，先恢复足够宽度，再显示文字。避免文字在过渡中换行、被挤扁，或图标横向乱跑。连续点击收放按钮时，以最后一次操作为准，不排队播放旧动画。
- **（9）整块收起时保留入口。** 目录或长列表整块滑出时，内部菜单不在动画中重新排版；展开开关留在稳定、可找到的位置。主内容获得空间时应平稳调整，不能遮挡原有操作。
- **（10）详情面板不照搬导航图标栏。** 右侧详情面板承载状态、负责人等需要文字解释的信息时，收起整个面板；仍需随时可见的关键信息可移到主内容标题附近。不要把这些信息压成一排图标，让用户失去具体含义。
- **（11）检查完整状态。** 对照展开、收起、选中和快速切换后的实际画面，检查长名称、计数、组间移动、窄屏、滚动位置、键盘操作与减少动态效果设置；确认文字不乱换行、图标不漂移、高亮不跨组扫过无关项，收起后仍能找到入口并理解当前位置。

## 树与行末操作

树与宿主侧栏并列时，对照同级行的悬停底色起点、图标和文字基线。展开箭头与图标可原位切换，叶节点不为缺失的箭头额外缩进。逐一悬停行主体和行末按钮。指针进入图标按钮时，只在按钮点击范围内显示圆角底色，保留当前行已有选中态，文字和图标位置保持稳定。悬停或键盘聚焦时，优先在按钮下方居中显示宿主的深色短提示，有实际快捷键时一并展示。移出、失焦或展开菜单后收起提示，避免原生提示与组件提示重叠。左侧栏的菜单优先从按钮左下方向内容区展开，靠近边界时翻转。用有子项、无子项和长名称各检查一次。

## 代码对照

下面的 HTML、CSS 和 JavaScript 只演示结构与状态；实际开发按目标平台和技术栈实现。反例是未按本规范开发时，AI 容易生成的代码，不代表任何现有产品。

### 短导航收为图标栏

**不合格：先缩窄宽度，文字仍参与排版；选中仅靠字重。**

```html
<nav class="nav collapsed">
  <a class="active" href="/overview"><span>⌂</span><span>概览</span></a>
  <a href="/calendar"><span>▦</span><span>日历</span></a>
</nav>
<style>
  .nav { width: 220px; transition: width .2s; }
  .nav.collapsed { width: 48px; }
  .nav a { display: flex; justify-content: space-between; padding: 8px; }
  .nav .active { font-weight: 700; }
</style>
```

宽度先变窄会挤压文字；没有固定的图标列，图标会随内容移动，当前页和键盘焦点也难以辨认。

**合格：先隐藏名称，再缩窄；图标列固定，选中与焦点分别可见。**

```html
<button id="nav-toggle" type="button" aria-controls="nav" aria-expanded="true">收起</button>
<nav id="nav" class="nav" aria-label="主导航">
  <a href="/overview" aria-current="page" aria-label="概览" data-label="概览">
    <span class="icon" aria-hidden="true">⌂</span><span class="label">概览</span>
  </a>
  <a href="/calendar" aria-label="日历" data-label="日历">
    <span class="icon" aria-hidden="true">▦</span><span class="label">日历</span>
  </a>
</nav>
<style>
  .nav { width: 220px; transition: width .18s; }
  .nav a { position: relative; display: flex; align-items: center; gap: 12px;
           min-height: 40px; padding: 0 12px; }
  .nav .icon { flex: 0 0 20px; width: 20px; }
  .nav .label { white-space: nowrap; transition: opacity .06s .18s; }
  .nav[data-collapsed] { width: 48px; transition-delay: .06s; }
  .nav[data-collapsed] .label { opacity: 0; visibility: hidden;
                                transition: opacity .06s, visibility 0s .06s; }
  .nav a[aria-current="page"] { background: #e6edff; border-radius: 8px; }
  .nav a:focus-visible { outline: 2px solid #315cd5; }
  .nav[data-collapsed] a:is(:hover, :focus-visible)::after {
    content: attr(data-label); position: absolute; left: 100%; top: 0;
    white-space: nowrap; padding: 4px 8px; background: #222; color: #fff;
  }
  @media (prefers-reduced-motion: reduce) {
    .nav, .nav .label { transition: none; }
  }
</style>
<script>
  const nav = document.querySelector("#nav");
  const toggle = document.querySelector("#nav-toggle");
  toggle.addEventListener("click", () => {
    const collapsed = nav.toggleAttribute("data-collapsed");
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.textContent = collapsed ? "展开" : "收起";
  });
</script>
```

检查收起、展开与快速反复切换时文字是否换行、图标是否漂移；选中项、悬停提示与键盘焦点是否可辨认。颜色和尺寸只是示例值。

### 长目录整块收起

**不合格：无论目录名称与层级是否依赖文字，都强行压成图标栏。**

```html
<aside class="tree collapsed">
  <nav aria-label="目录">
    <a href="/docs/quarter-one"><span>▣</span><span class="name">第一季度资料</span></a>
    <a href="/docs/quarter-two"><span>▣</span><span class="name">第二季度资料</span></a>
  </nav>
</aside>
<style>
  .tree.collapsed { width: 48px; }
  .tree.collapsed .name { display: none; }
</style>
```

名称消失后两个入口只剩同一个图标，用户无法判断要打开哪项；收起开关若放在侧栏内部也可能随之消失。

**合格：目录保持固定内部宽度，整块离场，展开入口留在外部。**

```html
<button id="tree-toggle" type="button" aria-controls="tree" aria-expanded="true">收起</button>
<div id="layout" class="layout">
  <div class="tree-slot">
    <aside id="tree" class="tree-panel">
      <nav aria-label="目录">
        <a href="/docs/quarter-one">第一季度资料</a>
        <a href="/docs/quarter-two">第二季度资料</a>
      </nav>
    </aside>
  </div>
  <main>正文内容</main>
</div>
<style>
  .layout { display: grid; grid-template-columns: 16rem minmax(0, 1fr);
            transition: grid-template-columns .18s; }
  .tree-slot { overflow: hidden; min-width: 0; }
  .tree-panel { width: 16rem; transition: transform .18s; }
  .layout.is-closed { grid-template-columns: 0 minmax(0, 1fr); }
  .layout.is-closed .tree-panel { transform: translateX(-100%); }
  @media (prefers-reduced-motion: reduce) {
    .layout, .tree-panel { transition: none; }
  }
</style>
<script>
  const layout = document.querySelector("#layout");
  const tree = document.querySelector("#tree");
  const treeToggle = document.querySelector("#tree-toggle");
  treeToggle.addEventListener("click", () => {
    const closed = layout.classList.toggle("is-closed");
    tree.inert = closed;
    treeToggle.setAttribute("aria-expanded", String(!closed));
    treeToggle.textContent = closed ? "展开" : "收起";
  });
</script>
```

检查收起时目录文字是否不重排、展开入口是否始终可找到，以及主内容是否平稳获得空间。右侧详情面板若承载负责人、状态等信息，应按详情面板规则处理，不套用图标导航。
