# 设置页与表单

先判断用户是在逐项查看、调整设置，还是按顺序填写字段并统一提交。两者虽然都有标签和控件，但不应直接共用一种排列方式。

- **（1）设置页一项占一行。** 对名称简短、控件较小、各项可以独立生效的设置，名称放左侧，当前值、开关、选择器或操作放右侧。同组各行的名称起点、控件末端和行内对齐保持一致，不让控件随着名称长短左右跳动。开关、步进器等小控件保持合适的自身尺寸，不为填满一行而拉宽。
- **（2）按实际用途分组。** 把完成同一类任务的设置放在一起；只有分组能帮助用户定位时才加组名。组与组之间的留白应明显大于组内各行的间距，使用户不依赖多余说明也能看出层次。组名不要复述页面标题，也不要为每一行再加一段解释小字。
- **（3）减少重复容器。** 页面已有明确范围、内部设置也已分组时，不再给整页套一层只起装饰作用的卡片或边框。避免“页面外框—分组卡片—单项卡片”层层包裹，让边界、背景和留白各承担一次清晰的分组作用。确实需要容器承载内容时可以使用卡片，这条不禁止卡片本身。
- **（4）连续填写的表单采用上下排。** 注册、创建、提交等流程需要用户依次填写多个字段时，把字段标签放在输入框上方，输入框使用合理表单列的可用宽度，按填写顺序向下排列。字段较长、多行输入或需要校验时，给内容和字段下方的错误提示留足空间，不把它们挤进左右两列中的半列。
- **（5）内容不适合左右排时及时调整。** 设置名称变长、控件变复杂、出现必要的补充信息，或屏幕宽度不足时，可以把该项改为上下排；不要靠截断关键名称、压窄控件或挤压错误提示来维持左右布局。布局由任务顺序、文字长度、控件尺寸和反馈空间决定。
- **（6）让反馈留在对应位置。** 字段校验信息紧邻该字段，用户能看出哪里需要修改；独立设置的状态和结果应能对应到原设置项。操作结果的文案与 Toast 遵循现有 UI 设计标准，不因改成表单布局就增加说明段落或额外错误页面。
- **（7）交付时检查真实内容。** 分别查看常规设置、较长名称、窄屏和字段校验状态：名称与控件是否稳定对齐，组间层次是否明显，是否有多余外框，输入与错误信息是否有足够空间，用户能否按预期顺序完成操作。

## 代码对照

以下用原生 HTML/CSS 演示结构与状态，实际实现按目标技术栈转换。**不合格代码**展示模型缺少本规范时容易生成的结果，不代表已有产品。

### 独立生效的设置

**不合格代码**

```html
<div class="settings-card">
  <div class="card"><label>夜间显示 <input type="checkbox"></label><small>切换夜间显示模式</small></div>
  <div class="card"><label>减少动画效果 <input type="checkbox"></label><small>开启后减少动画效果</small></div>
</div>
```

每项又套卡片并重复解释名称，开关紧跟不同长度的文字，位置不齐。

**合格代码**

```html
<section class="settings" aria-label="显示">
  <div class="setting-row"><label for="night">夜间显示</label><input id="night" type="checkbox"></div>
  <div class="setting-row"><label for="motion">减少动画效果</label><input id="motion" type="checkbox"></div>
</section>
<style>
  .setting-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 16px;
    min-height: 44px;
  }
</style>
```

检查两行的名称起点和开关末端是否对齐，切换反馈是否对应原设置项。名称很长或控件复杂时改为上下排，不挤压文字和控件。

### 连续填写的表单

**不合格代码**

```html
<form class="form">
  <div class="line"><label for="title">标题</label><input id="title"></div>
  <div class="line"><label for="body">内容</label><textarea id="body"></textarea></div>
  <p class="error">标题必填</p>
  <button>确认并保存条目</button>
</form>
<style>.line { display: grid; grid-template-columns: 120px 120px; }</style>
```

把多行输入挤进窄列，字段错误远离标题输入框，按钮也重复表达确认和对象。

**合格代码**

```html
<form class="form">
  <div class="field">
    <label for="title">标题</label>
    <input id="title" aria-invalid="true" aria-describedby="title-error">
    <p id="title-error" role="alert">标题必填</p>
  </div>
  <div class="field">
    <label for="body">内容</label>
    <textarea id="body"></textarea>
  </div>
  <button type="submit">保存</button>
</form>
<style>
  .form { max-width: 36rem; }
  .field { display: grid; gap: .5rem; margin-bottom: 1rem; }
  .field :is(input, textarea) { width: 100%; box-sizing: border-box; }
</style>
```

检查填写顺序、窄屏下输入宽度和字段错误的位置；操作结果仍按全局反馈规则处理。
