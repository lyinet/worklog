<div align="center">

# 工作簿 · Worklog

**拿起手机、打一句、回车。3 秒把刚做的事记下来。**

不做项目管理，不做打卡 KPI，不做积分养成。<br>
只解决一件事：让你在想记的那一秒，记录不被界面耽误。

![CI](https://github.com/lyinet/worklog/actions/workflows/ci.yml/badge.svg)
![version](https://img.shields.io/badge/version-1.10.0-7ee2a8)
![tests](https://img.shields.io/badge/tests-865%20passed-7ee2a8)
![platform](https://img.shields.io/badge/Android-7.0%2B%20%C2%B7%20PWA-3ddc84)
![license](https://img.shields.io/badge/license-MIT-4b8bbe)
![deps](https://img.shields.io/badge/dependencies-7-informational)

</div>

<p align="center">
  <img src="docs/screenshots/app-timeline.png" width="270" alt="时间线：按天分组，行内 #标签 高亮" />
  <img src="docs/screenshots/app-stats.png" width="270" alt="统计：连续记录天数、最近 30 天热力图、标签分布" />
  <img src="docs/screenshots/app-menu.png" width="270" alt="菜单：导出 Markdown / JSON 备份恢复 / 通知栏快捷记录" />
</p>

<p align="center">
  <sub>左：时间线（#标签 行内高亮、按天分组）　中：统计（连续天数 / 热力图 / 标签分布）　右：菜单</sub>
</p>

---

## 为什么不写进备忘录

备忘录能打字，但它不为你「回看」和「汇总」服务；todo 类 App 又要你先建任务、选项目、定截止时间——记录前先做十秒决策，那三秒就没了。

工作簿的取舍是反过来的：

| 常见做法 | 这里怎么做 |
| --- | --- |
| 先建列表 / 建项目 | 没有列表，只有一个输入框，打开即聚焦 |
| 选分类、拖标签 | 正文里写 `#标签`，边打边归类，不写也行 |
| 完成状态、进度、积分 | 一律没有。记录不是任务，不需要收尾 |
| 云端账号、多端同步 | 记录与常用片段都保存在本机，无账号、无服务端 |
| 富文本、附件、封面 | 一行纯文本。要展开全靠标签和时间 |

## 它现在能做什么

**记录**

- 打开即输入态：启动直接聚焦输入框，回车提交
- 行内 `#标签`：自动识别、高亮、点击即筛选，写入时已归一化
- 输入栏 `#标签` 自动补全，支持键盘和触控选择，中文输入法选词时不抢按键。常用标签可直接点选
- 在「更多 → 常用片段」里可保存、编辑和删除片段，最多保存 30 条。点输入栏上方的片段名，把正文插入光标处或替换选中文字。草稿可继续修改，按回车再提交
- 点「上移」或「下移」手动调整常用片段的顺序，输入栏上方的快捷条按同样的顺序显示
- 编辑已有记录时，光标在 `#标签` 词元内也会出现同样的标签补全，键盘和触控都能选择，中文输入法选词时不抢按键
- 桌面小部件 2×1：点一下直达输入态，键盘自动弹起
- 通知栏快捷记录：常驻静音通知，点通知或「记一笔」按钮直达输入态（[docs/NOTIFICATION.md](docs/NOTIFICATION.md)）
- 通知栏直接回复：在通知里打一句发送就记下了，不用打开 App；App 下次启动自动补入（[docs/NOTIFICATION-REPLY.md](docs/NOTIFICATION-REPLY.md)）
- 语音输入：说一句落到输入框，人工改完再提交（[docs/VOICE.md](docs/VOICE.md)）

**回看**

- 时间线按天分组（今天 / 昨天 / 前天 / 具体日期）
- 当前时间线至少有两天的记录时，可从「跳到某天」列表选择，也可直接选日期。当天没有记录时，会跳到当前结果里最近的有记录日期并提示。前后两天距离相同，优先选较晚的一天
- 在记录的「⋯」菜单里置顶或取消置顶。时间线仍按时间排列，搜索时可选「仅看置顶」，也能叠加关键词、标签和日期筛选
- 时间线上方的「置顶」快捷区只列出当前筛选结果里的置顶记录，最新在前，超过 3 条可展开全部。原记录仍留在各自的日期分组里。点摘要可跳转到原记录并短暂高亮，也可以在快捷区直接取消置顶
- 在时间线上一键复制当日记录为 Markdown，筛选后只复制命中的记录
- 搜索正文与标签，结果里会高亮命中的关键词。点一下标签就能筛选。选择多个标签时可按「满足任意」或「满足全部」匹配
- 桌面端支持 `/` 打开搜索、`n` 聚焦记录栏和 `⌘/Ctrl-K` 打开搜索等键盘快捷键
- 在搜索栏点「无标签」，只看没有标签的记录。可同时筛选关键词、日期和「仅看置顶」。「无标签」与具体标签互斥，选中一个会取消另一个
- 在搜索栏一键把当前筛选结果复制为 Markdown
- 按时间范围快捷筛选（全部 / 今天 / 本周 / 本月），实时显示命中条数，可一键清空全部筛选
- 顶部实时统计：今天 / 本周 / 总计
- 统计面板显示连续记录天数、周对比和月度对比。本月与上月按本地自然月统计条数和有记录的天数，并显示条数增减。上月有记录时还会显示变化百分比
- 点标签分布里的标签，或点最近 30 天热力图中有记录的日期，直接查看匹配记录。跳转会清掉原有筛选。点日期旁的「×」只移除日期，改选时间范围也会取消精确日筛选

**收拾数据**

- 点条目展开：编辑 / 复制 / 复制为新记录 / 删除，删除有二次确认 + 5 秒撤销
- 在时间线进入「多选」后，可批量添加或移除一个标签
- 在「更多 → 标签管理」里重命名标签，或将它合并到已有标签。确认前可预览影响范围
- 导出 Markdown（按天分组，直接贴周报）与 JSON 备份（文件名精确到分钟）
- 周报可选本周 / 上周 / 最近 7 天 / 本月或自选日期，按标签归组，附按天时间线。支持按标签筛选、折叠预览、一键复制 Markdown 或下载文件（[docs/SUMMARY.md](docs/SUMMARY.md)）
- 在「更多 → 从 JSON 备份恢复」选择文件后，先按记录 ID 预览差异。新增和更新各展示最多 3 条样例，更新可对照本机与备份内容
  - **新增**本机没有的记录
  - **更新**同一 ID 下备份修改时间（`updatedAt`）更晚的记录，正文和置顶状态一起替换
  - **无变化**表示备份较旧或修改时间相同，保留本机版本
  - **保留本地**表示本机可见的记录未出现在有效备份中，导入后原样保留
- 预览单列坏条目、同一 ID 多出的备份行和因删除保护不会恢复的记录。点「确认导入」才会按本机最新数据合并，点「取消」或按 Escape 不改数据
- JSON 备份包含记录和常用片段。导入预览会列出片段的新增、更新和无变化数量，并提示跳过或无效的片段。旧备份没有 `snippets` 字段时，仍只导入记录，本机片段不变
- 导入实际新增或更新了记录或片段后，可在菜单的导入结果里点「撤回本次导入」。关闭菜单后，底部提示条也能撤回。两个入口共用约 12 秒的窗口，只能撤回一次
  - 只移除导入后未改动的新增记录，已覆盖且未再改动的记录恢复到导入前。之后编辑过、置顶或取消置顶的记录会保留，已删除的记录不会重新出现
  - 撤回后如果有保留的记录，点「查看保留」打开列表，查看每条记录的日期时间和正文预览。点一条会关闭列表，滚动到时间线里的原记录并短暂高亮。已删除的记录标为「已删除」，不能跳转
  - 常用片段按整组恢复。导入后只要片段列表有变化，就保留当前列表

**装得上**

- 安卓真 APK（Capacitor，minSdk 24 / targetSdk 36，release 签名 + minify）
- 浏览器可装成 PWA，断网可用（Service Worker 预缓存）

## 安装

**安卓**：从 [Releases](../../releases) 下载 APK 直装；或本地构建：

```bash
./scripts/build-apk.sh        # debug 包 + 自动装到已连接的设备
./scripts/build-release.sh    # 签名 release 包（需本地 keystore，见 docs/RELEASE.md）
```

**浏览器 / 桌面**：`pnpm build && pnpm preview`，用 Chrome 打开后「安装应用」。

## 开发

```bash
pnpm install
pnpm dev      # http://localhost:5199
pnpm test     # 865 个测试
pnpm build    # tsc -b + vite build
```

看带数据的效果：`http://localhost:5199/?demo=1`（仅在空库时灌样例，不污染已有记录）。

**技术栈**：Vite · React 19 · TypeScript（strict + `noUncheckedIndexedAccess`）· Tailwind CSS v4 · IndexedDB（`idb`）· Vitest · Capacitor 8。`package.json` 的 `dependencies` 共 7 项。

## 架构

```
src/
  domain/        纯逻辑：不 import React、不碰 DOM、不摸 window，能在 Node 里跑测试
    types.ts       Entry / DayGroup / BackupDiff
    entries.ts     新建、编辑、置顶与取消置顶
    pinnedStrip.ts 置顶记录排序、折叠与单行摘要
    dateJump.ts    当前时间线可跳转的日期、最近日期匹配
    snippets.ts    常用片段校验、增删改、手动排序、光标位置插入与备份合并
    tags.ts        #标签 解析、剥离、分词、增删
    tagSuggest.ts  #标签 自动补全与常用标签排序
    tagManage.ts   标签重命名与合并、批量增删标签、变更预览、当前筛选同步
    time.ts        本地日期、时间格式化、周起点
    grouping.ts    按天分组
    search.ts      组合筛选关键词、标签或无标签、置顶、时间范围与本地精确日
    highlight.ts   切分搜索结果中要高亮的关键词
    stats.ts       连续天数、周对比、月度对比、每日条数与标签分布
    summary.ts     周报按标签归组、按天时间线、日报 Markdown
    export.ts      导出 Markdown 记录、包含常用片段的 JSON 备份
    import.ts      校验记录与可选的片段数组，按 ID 和修改时间合并记录
    backupDiff.ts  排除受删除保护的记录，计算写入列表、差异计数与样例
    importUndo.ts  生成记录快照、计算撤回计划、比较片段列表并生成结果文案
    removal.ts     删除的「5 秒可撤销」状态机
  storage/        记录和常用片段的本机存储
    types.ts         EntryStore 接口、内存实现与批量变更
    idb.ts           在同一 IndexedDB 事务内读取记录、计算变更并写入
    snippets.ts      读写本机片段，撤回前按原样读取列表
  state/          记录与标签的乐观更新、失败回滚
    importBackup.ts  预览差异、确认时重读并合并记录和片段、签发和使用一次性撤回令牌
    useEntries.ts    记录写入、导入和撤回共用队列，完成后刷新列表
    useSnippets.ts   管理常用片段，导入和恢复后重新加载
    useImportUndo.ts 管理菜单和底部提示条共用的撤回窗口与结果
  components/     UI，深色移动优先
    DayJumpBar.tsx       选择日期跳转到当前时间线中的日期分组
    CaptureBar.tsx       输入记录、快捷插入常用片段
    SnippetManagerSheet.tsx  管理本机常用片段
    MenuSheet.tsx        选择 JSON 文件、确认导入、查看结果与撤回
    BackupImportPreview.tsx  显示记录差异与样例、片段变化及确认与取消按钮
    BackupImportResult.tsx   菜单和底部提示条共用的导入结果、撤回按钮与反馈
    KeptEntriesSheet.tsx     列出撤回后保留的记录，点一条跳转到时间线
    TagManagerSheet.tsx  预览并确认标签重命名或合并
    StatsSheet.tsx       展示统计，点标签或有记录的日期跳转搜索
    SearchBar.tsx        无标签与其他组合筛选、清除精确日、查看命中条数与复制筛选结果
    useTagSuggest.ts     输入栏与编辑框共用的标签补全和键盘操作
    EntryEditor.tsx      编辑已有记录，支持多行输入与标签补全
    PinnedStrip.tsx      时间线置顶快捷区，支持展开、跳转与取消置顶
    entryJump.ts         定位日期分组里的原记录，滚动、聚焦并短暂高亮
  App.tsx         连接统计面板与搜索栏，管理焦点，协调导入撤回与删除撤销提示条
  plugins/        Capacitor 原生桥（语音、通知栏）
```

三条硬规则（写在 [AGENTS.md](AGENTS.md) 里，改代码前先读）：

1. `domain/` 不许依赖 React 与 DOM——功能先进 domain 写纯函数和测试，再接 UI。
2. 时间分桶只用本地时区的 `dayKey()`，禁止 `toISOString().slice(0,10)`（会跨时区错一天）。
3. 改 domain 必须补测试，`pnpm test` 全绿才算完成。

### 删除撤销为什么关掉网页也不丢

点删除时不真删：把原记录带上 `deleteAfter` 写回同一个 store，条目从列表隐藏（纯函数在 `domain/removal.ts`，落地在 `state/removalEffects.ts`）。真正删除前，先把墓碑改成过期标记写回库当写前日志——所以超时、二次删除、甚至 `store.delete` 没跑完就崩溃，重开时 `reconcileRemovals` 都会补删，不会把你确认过的删除偷偷回滚。窗口按绝对 deadline 算，关多久都不重置那 5 秒。全程只有一个存储、单条 `put`/`delete` 原子，不存在两个存储各写一半的不一致窗口。

## 质量与已验证的部分

- **865 个测试**覆盖搜索关键词高亮、「无标签」组合筛选、常用片段排序、备份差异预览、导入确认和撤回，包括导入后编辑保护、查看保留的记录、重复点击与窗口到期。还覆盖时间线按日期跳转、片段管理与插入、记录置顶与快捷区跳转、标签解析与补全、标签重命名与合并、批量增删标签、时间分组、精确日与组合筛选、筛选结果复制、跨年和闰年月度对比、热力图空日禁用、统计面板文案、导出、删除撤销、周报与日报 Markdown、语音文本、通知设置和回复落库。
- **设备实测**（Android 16 模拟器，emulator-5554）：输入聚焦、标签筛选、统计、删除撤销、小部件点击进输入态、语音权限与错误链路、通知栏点击进输入态与开机恢复。截图在 [docs/screenshots](docs/screenshots)。
- **release 包单独实测**：minify 打开后 Capacitor 插件仍正常注册，通知链路可用。

**还没验证的，写在文档里而不是掩盖**：语音的**真实识别结果**（模拟器无识别服务，只验了权限、录音态、错误分类）；通知在真机上的行为、手动划掉常驻通知、拒权后从系统设置开启的完整路径；`MY_PACKAGE_REPLACED` 与系统强停后的恢复。开机恢复实测有 30～40 秒的 `BOOT_COMPLETED` 投递延迟，不保证开机瞬间出现。

## 隐私

没有账号、没有服务端、没有埋点。记录保存在本机 IndexedDB，常用片段保存在本机 localStorage。导入撤回快照只留在内存中。导出与备份由你自己触发，保存到你选的位置。卸载或清除应用数据会删除应用内的数据，已导出的文件由你保管。

## 文档

| 文档 | 内容 |
| --- | --- |
| [docs/ANDROID.md](docs/ANDROID.md) | 安卓壳、构建与装机 |
| [docs/RELEASE.md](docs/RELEASE.md) | 签名配置、一条命令出 release 包 |
| [docs/NOTIFICATION.md](docs/NOTIFICATION.md) | 通知栏快捷记录：实现、权限、实测记录 |
| [docs/NOTIFICATION-REPLY.md](docs/NOTIFICATION-REPLY.md) | 通知内直接回复：待入库队列与冷启动补库 |
| [docs/SUMMARY.md](docs/SUMMARY.md) | 周报导出：范围语义、输出格式与实测记录 |
| [docs/VOICE.md](docs/VOICE.md) | 语音输入：插件坑、错误归一、实测记录 |
| [AGENTS.md](AGENTS.md) | 仓库约定与分层纪律 |

## Roadmap

- [x] PWA：manifest + 图标 + Service Worker，断网可用
- [x] Capacitor 安卓壳，出 APK
- [x] 统计页：标签分布、连续记录天数、周对比
- [x] 删除后 5 秒内可撤销
- [x] 桌面小部件（点击即记）
- [x] 语音输入（说完落到输入框）
- [x] 通知栏快捷记录（点击即记）
- [x] 通知内直接回复写入（原生待入库队列，App 启动时补库）
- [x] 周报导出（按标签归组 + 按天时间线）
- [x] 输入栏 #标签 自动补全与常用标签快捷点选
- [x] 周报一键复制 / 折叠预览 / 按标签筛选与时间线按天快捷复制
- [x] 搜索按时间范围快捷筛选（今天 / 本周 / 本月）与命中计数
- [x] v1.5.0 记录置顶、取消置顶与「仅看置顶」筛选
- [x] v1.5.0 标签管理（重命名与合并）
- [x] v1.5.0 统计面板按标签或日期钻取搜索、月度对比
- [x] v1.6.0 筛选结果复制为 Markdown
- [x] v1.6.0 编辑记录时 #标签 自动补全
- [x] v1.6.0 时间线置顶快捷区
- [x] v1.7.0 时间线按日期跳转
- [x] v1.7.0 常用片段管理与快捷插入
- [x] v1.7.0 导入 JSON 备份前预览差异并确认
- [x] v1.8.0 搜索栏支持「无标签」筛选
- [x] v1.8.0 JSON 备份包含常用片段，导入前可预览片段变化
- [x] v1.8.0 导入后约 12 秒内可撤回，保留导入后的修改
- [x] v1.9.0 搜索结果高亮关键词
- [x] v1.9.0 常用片段支持手动上移、下移，快捷条同步排序
- [x] v1.9.0 撤回导入后可查看保留的记录，点一条跳转到时间线
- [x] v1.10.0 搜索标签支持多选，并按「满足任意」或「满足全部」匹配
- [x] v1.10.0 记录支持「复制为新记录」
- [x] v1.10.0 桌面端键盘快捷键
- [x] v1.10.0 多选后批量添加或移除标签
- [x] release 签名发布流程自动化
- [x] CI：测试 + 构建 + 出 debug APK 产物
- [ ] 真机上的语音识别实测与错误文案打磨

## 许可证

[MIT](LICENSE)
