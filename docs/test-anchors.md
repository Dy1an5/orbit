# 测试锚点规范

## 目的和范围

全站交互控件使用 React Native 的 `testID` 作为唯一锚点. 锚点用于真机 UI 自动化, uiautomator 抓取和后续 E2E 测试, 不参与业务逻辑, 不改变布局, 样式或文案.

覆盖范围:

- `Pressable`, `TouchableOpacity`, `TouchableHighlight`, `TouchableWithoutFeedback`, `TouchableNativeFeedback`, `Button`, `TextInput`, `Switch`.
- 带 `onPress`/`onPressIn`/`onLongPress`/`onChangeText`/`onValueChange`/`onSubmitEditing` 等交互 prop 的 `View`/`ScrollView`.
- 带交互语义 `accessibilityRole` 的自定义 `View` (如 `adjustable`).
- 已登记锚点能力的共用组件调用: `AppButton`, `VideoListCard`, `FollowingVideoCard`, `FollowingPictureCard`, `FullscreenImageViewer`, `VideoListSortToolbar`, `SelectionBar`.
- 纯装饰节点 (布局 `View`, 分隔线, 静态图标, 背景, 动画容器) 不加锚点.

## 命名规范

格式:

```
module.function.control-type[.business-key]
```

导航页签是唯一例外:

```
module.tab.<key>
```

规则:

- `module` 只能来自下方 module 词表.
- `function` 为小写 ASCII 字母开头, 后续只能是字母或数字, 正则 `[a-z][a-z0-9]*`.
- `control-type` 只能来自下方封闭词表.
- `business-key` 可选, 允许小写字母, 数字, `_` 和 `-`, 必须以字母或数字开头, 正则 `[a-z0-9][a-z0-9_-]*`.
- 整串只允许小写 ASCII. 运行时业务 id 必须先经 `anchorKey(value)` 转小写.
- 最多四段. 超过四段说明 function 划分不对, 应合并 function 或缩短业务 key.
- 禁止用数组下标, 文案, 标题, 序号或随机值作为 business-key.
- 禁止为了迁就锚点修改 UI 文案.

导出的正则和校验函数在 `src/test/anchors.ts`:

- `ANCHOR_MODULES`, `ANCHOR_CONTROL_TYPES`
- `ANCHOR_ID_SOURCE`, `ANCHOR_ID_PATTERN`
- `NAVIGATION_TAB_ANCHOR_IDS`
- `anchorKey(value)`
- `parseAnchorId(id)`, `isAnchorId(id)`, `assertAnchorId(id)`

### module 词表

| module | 对应目录/职责 |
| --- | --- |
| `shell` | `src/main`, `src/App.tsx`, 未登录壳层 |
| `auth` | `src/auth`, 登录和 Cookie |
| `navigation` | `src/navigation`, 底部页签和导航壳 |
| `following` | `src/page/following`, 关注动态和动态详情 |
| `favorites` | `src/page/favorites`, 收藏夹和合集 |
| `watchlater` | `src/page/watchLater`, 稍后再看 (目录名 camelCase, 锚点模块统一小写) |
| `search` | `src/page/search`, 搜索 |
| `video` | `src/page/video`, 视频详情, 播放器和评论 |
| `me` | 预留: 个人页 |
| `settings` | 预留: 设置页 |

共用组件不单独设 module, 由调用页面决定 module, 例如 `FavoritesPage` 里的 `VideoListCard` 使用 `favorites.*`.

### control-type 词表

| control-type | 用途 |
| --- | --- |
| `button` | 普通按钮, 可点击操作 |
| `field` | 文本输入框 |
| `tab` | 页签, 筛选 chip, 分段选择 |
| `switch` | 开关 |
| `card` | 卡片容器上的可点击区域 |
| `item` | 列表/网格中的单项 |
| `list` | 列表容器 |
| `grid` | 网格容器 |
| `text` | 关键文本 (预留) |
| `header` | 页面头部 (预留) |
| `sheet` | 全屏查看器, 弹层, 对话框 |
| `dialog` | 对话框 (预留) |
| `empty` | 空态 (预留) |
| `scroll` | 滚动/拖动手势区域 |

当前 `text`/`header`/`empty`/`list`/`grid`/`dialog` 主要用于后续语义锚点, 守卫目前只强制交互节点和已登记组件.

### 正例

```
shell.login.button
auth.login.button.back
navigation.tab.home
navigation.tabbar.button.search
favorites.filter.tab.collections
favorites.videos.item.${anchorKey(item.bvid)}
following.card.button.expand-${anchorKey(dynamicId)}
video.parts.item.${anchorKey(part.cid)}
```

### 反例

```
search.button.back                 // 第三段 back 不是 control-type
navigation.tab.watchLater          // 大写字母
favorites.videos.item.BV1xx        // 原始 bvid 未转小写
following.filter.tab.-10           // 负号开头, 必须先加稳定字母前缀
following.list.item.${index}       // 数组下标
search.composer.field.searchInput  // 五段
search.text.搜索                    // 文案当 key
```

> `following.list.item.0` 这类静态数字字面量不在此列为反例. 静态层面无法把数组下标和合法的数字业务 id (`folder.id`, `cid`, `comment.id`) 区分开, 详见"已知缺口".

## 动态业务 key

列表项必须拼真实业务 id, 并统一经过 `anchorKey()`:

```tsx
testID={`favorites.videos.item.${anchorKey(item.bvid)}`}
```

- `bvid`, `dynamicId`, `cid`, 收藏夹 id, 合集 id, 分组 tagId, 评论 id 都可以作为业务 key.
- `anchorKey()` 只做 `String(value).toLowerCase()`, 不修改原数据.
- 守卫要求模板中的每个 `${...}` 都是 `anchorKey(<业务 id>)`; 直接写 `${item.bvid}` 会失败.
- `anchorKey()` 的实参必须是纯标识符, 属性访问 (`item.bvid`, `comment.id`) 或带稳定字母前缀的模板. 守卫会拒绝 `anchorKey(items[0])`, `anchorKey(String(index))`, `anchorKey(index + 1)`, `anchorKey(index)`, `anchorKey(pageIndex)`, `anchorKey(items.length)` 等写法.
- 特殊分组 tagId 可能是 `0`, `-10`, `-2`. `0` 本身合法; `-10` / `-2` 以负号开头不合规. 统一加稳定字母前缀: `anchorKey(\`group${group.tagId}\`)` 生成 `group0` / `group-10` / `group-2`.
- 2026-12-07 真机实测: 实际分组形态为 `all`, `group0` (tagId 0), `group-10` (tagId -10, 负号需要空前缀) 和较大正整数 tagId 的自定义分组 (`group<tagId>`); `group-2` 未出现. 代码推断的 `-2` 分组不代表真实数据一定存在. 自定义分组 id 随账号数据变化, 冒烟配置不要写死.
- 模板必须以稳定字母前缀开头. 空前缀模板 `anchorKey(\`${group.tagId}\`)` 会被守卫拒绝, 自检有对应失败用例. 运行时若 `tagId` 为空或 `undefined`, 前缀模板仍会退化成 `group` / `groupundefined`; 静态守卫无法校验运行时值, 见"已知缺口".
- 模板锚点的运行时唯一性由数据源保证; 如果同一列表可能出现重复业务 id, 需要在业务层先做去重.

## 共用组件锚点 API

| 组件 | 锚点 prop | 绑定位置 | 是否必填 |
| --- | --- | --- | --- |
| `AppButton` | `testID` | 内部 `Pressable` | 调用点必填 (守卫强制) |
| `VideoListCard` | `testID` | 内部 `Pressable` | 必填 |
| `FollowingVideoCard` | `testID` | 内部 `Pressable` | 必填 |
| `FollowingPictureCard` | `testID`, `dynamicId` | 内部卡片 `Pressable` 和图片查看器 | 必填 |
| `FullscreenImageViewer` | `testID` | 内部横向 `FlatList` | 必填 |
| `VideoListSortToolbar` | `ascendingTestID`, `descendingTestID` | 两个排序 `Pressable` | 必填 |
| `SelectionBar` | `retryTestID`, `options[].testID` | 重试按钮和选项 chip | 必填 |
| `UserAvatar` | `testID` | 根 `View` | 可选 |

约定:

- 业务页面只传完整字面量锚点 id; 动态列表项用带 `anchorKey()` 的模板.
- 共用组件内部负责把锚点绑到真实承载交互的元素上, 页面不得在组件外层再包一层带 `testID` 的 `View`.
- `testID` 不允许传给未登记锚点能力的组件 (例如 `AppText`), 也不允许绑在纯布局节点上.

## 锚点全量清单

### shell

| 页面 | 控件 | 锚点 |
| --- | --- | --- |
| `MainPage` | 登录按钮 | `shell.login.button` |

### auth

| 页面 | 控件 | 锚点 |
| --- | --- | --- |
| `LoginPage` | 返回按钮 | `auth.login.button.back` |

### navigation

| 页面 | 控件 | 锚点 |
| --- | --- | --- |
| `FloatingTabBar` | 动态页签 | `navigation.tab.home` |
| `FloatingTabBar` | 收藏页签 | `navigation.tab.favorites` |
| `FloatingTabBar` | 稍后再看页签 | `navigation.tab.watchlater` |
| `FloatingTabBar` | 搜索按钮 | `navigation.tabbar.button.search` |

### following

| 页面 | 控件 | 锚点 |
| --- | --- | --- |
| `FollowingPage` | 分组筛选全部 | `following.filter.tab.all` |
| `FollowingPage` | 默认分组筛选 | `following.filter.tab.group0` |
| `FollowingPage` | 特别关注筛选 | `following.filter.tab.group-10` |
| `FollowingPage` | 自定义分组筛选 (真机实测形态, 具体 id 随账号数据变化) | `following.filter.tab.group<tagId>` |
| `FollowingPage` | 分组重试 | `following.filter.button.retry` |
| `FollowingPage` | 首屏错误重新加载 | `following.status.button.reload` |
| `FollowingPage` | 分组成员重试 | `following.members.button.retry` |
| `FollowingPage` | 空态分页重试 | `following.empty.button.retry` |
| `FollowingPage` | 空态继续加载 | `following.empty.button.continue` |
| `FollowingPage` | 底部重试 | `following.footer.button.retry` |
| `FollowingPage` | 底部继续加载 | `following.footer.button.continue` |
| `FollowingPage` | 图文动态卡 | `following.list.item.${anchorKey(item.dynamicId)}` |
| `FollowingPage` | 视频动态卡 | `following.list.item.${anchorKey(item.bvid)}` |
| `FollowingPictureCard` | 展开/收起正文 | `following.card.button.expand-${anchorKey(dynamicId)}` |
| `FollowingPictureCard` | 图片查看器 | `following.viewer.sheet.${anchorKey(dynamicId)}` |
| `DynamicDetailPage` | 详情重试 | `following.detail.button.retry` |
| `DynamicDetailPage` | 图片查看器 | `following.detail.sheet.${anchorKey(picture.dynamicId)}` |

> 2026-12-07 真机实测: 实际出现 `following.filter.tab.all`, `following.filter.tab.group0` (tagId 0), `following.filter.tab.group-10` (tagId -10, 负号需要空前缀), 以及较大正整数 tagId 的自定义分组, 形如 `following.filter.tab.group<tagId>`; 具体 id 随账号数据变化, 不在文档中记录. 此前按代码推断写入冒烟配置的 `following.filter.tab.group-2` 在真机上不存在, 已从冒烟流程删除; 通用前缀模板仍可生成 `group-2`, 但真机当前未出现.

### favorites

| 页面 | 控件 | 锚点 |
| --- | --- | --- |
| `FavoriteFoldersPage` | 合集筛选 | `favorites.filter.tab.collections` |
| `FavoriteFoldersPage` | 收藏夹筛选项 | `favorites.filter.tab.${anchorKey(folder.id)}` |
| `FavoriteFoldersPage` | 筛选重试 | `favorites.filter.button.retry` |
| `FavoriteFoldersPage` | 收藏夹重新加载 | `favorites.folders.button.reload` |
| `FavoriteFoldersPage` | 收藏视频重新加载 | `favorites.videos.button.reload` |
| `FavoriteFoldersPage` | 收藏视频项 | `favorites.videos.item.${anchorKey(item.bvid)}` |
| `FollowedCollectionsPage` | 合集项 | `favorites.collections.item.${anchorKey(item.id)}` |
| `FollowedCollectionsPage` | 合集重新加载 | `favorites.collections.button.reload` |
| `FollowedCollectionsPage` | 合集分页重试 | `favorites.collections.button.retry` |
| `FollowedCollectionDetailPage` | 返回 | `favorites.collectiondetail.button.back` |
| `FollowedCollectionDetailPage` | 重新加载 | `favorites.collectiondetail.button.reload` |
| `FollowedCollectionDetailPage` | 分页重试 | `favorites.collectiondetail.button.retry` |
| `FollowedCollectionDetailPage` | 最早发布排序 | `favorites.sort.button.asc` |
| `FollowedCollectionDetailPage` | 最近发布排序 | `favorites.sort.button.desc` |
| `FollowedCollectionDetailPage` | 合集视频项 | `favorites.collectiondetail.item.${anchorKey(item.bvid)}` |

### watchlater

| 页面 | 控件 | 锚点 |
| --- | --- | --- |
| `WatchLaterPage` | 最早添加排序 | `watchlater.sort.button.asc` |
| `WatchLaterPage` | 最近添加排序 | `watchlater.sort.button.desc` |
| `WatchLaterPage` | 视频项 | `watchlater.list.item.${anchorKey(item.bvid)}` |
| `WatchLaterPage` | 重新加载 | `watchlater.list.button.reload` |

### search

| 页面 | 控件 | 锚点 |
| --- | --- | --- |
| `SearchPage` | 返回 | `search.header.button.back` |
| `SearchPage` | 搜索输入框 | `search.composer.field` |
| `SearchPage` | 提交搜索 | `search.composer.button.submit` |
| `SearchPage` | 首屏重试 | `search.status.button.retry` |
| `SearchPage` | 分页重试 | `search.footer.button.retry` |
| `SearchPage` | 搜索结果项 | `search.list.item.${anchorKey(item.bvid)}` |

### video

| 页面 | 控件 | 锚点 |
| --- | --- | --- |
| `VideoDetailPage` | 重新加载 | `video.detail.button.reload` |
| `VideoDetailPage` | 简介页签 | `video.detail.tab.intro` |
| `VideoDetailPage` | 评论页签 | `video.detail.tab.comments` |
| `VideoDetailPage` | 标题展开/收起 | `video.detail.button.title` |
| `VideoDetailPage` | 分P项 | `video.parts.item.${anchorKey(part.cid)}` |
| `VideoPlayer` | 进度拖动区 | `video.player.scroll.progress` |
| `VideoPlayer` | 全屏/退出全屏 | `video.player.button.fullscreen` |
| `VideoCommentsPanel` | 重新加载 | `video.comments.button.reload` |
| `VideoCommentsPanel` | 加载更多回复 | `video.comments.button.more-${anchorKey(comment.id)}` |
| `VideoCommentsPanel` | 展开/收起回复全文 | `video.comments.button.expand-${anchorKey(comment.id)}` |
| `VideoCommentsPanel` | 评论图片查看器 | `video.comments.sheet` |

统计: 42 个静态锚点, 15 个模板锚点.

## anchor-exempt 登记表

豁免必须写在交互节点同一行或紧邻上方:

```tsx
// anchor-exempt: <理由>
<Pressable ... />
```

只允许以下情况, 新增豁免必须登记到本表:

| 文件 | 节点 | 理由 | 替代覆盖 |
| --- | --- | --- | --- |
| `src/page/following/FollowingPictureCard.tsx` | 图片网格缩略图 `Pressable` | 图片 URL 没有稳定短业务键, 序号被规范禁止 | `following.viewer.sheet.${anchorKey(dynamicId)}` |
| `src/page/following/DynamicDetailPage.tsx` | 详情图片网格 `Pressable` | 同上 | `following.detail.sheet.${anchorKey(picture.dynamicId)}` |
| `src/page/video/VideoCommentsPanel.tsx` | 评论/回复图片缩略图 `Pressable` | 同上 | `video.comments.sheet` |

## 守卫脚本

命令:

```bash
corepack pnpm anchors:check
corepack pnpm anchors:selftest
```

实现: `scripts/check-anchors.mjs`, 使用已有 devDependency `typescript` 的 Compiler API 解析 TSX, 不引入新依赖.

检查内容:

1. 扫描 `src/**/*.tsx`.
2. 交互节点缺 `testID` 且没有 `// anchor-exempt: <理由>` 时报错.
3. 静态 `testID`/`tabBarButtonTestID`/`*TestID` 值必须符合命名规范, 且静态值不能重复.
4. 模板锚点前三段必须静态, 动态段必须是 `anchorKey(<业务 id>)`, business-key 不能含点.
5. `anchorKey()` 的实参按 AST 形态校验: 只允许纯标识符, 属性访问或带稳定字母前缀的模板; 拒绝元素访问 (`items[0]`), `String()`/`Number()`/`parseInt()`/`parseFloat()` 等调用, `+`/`-` 二元运算, `as` 断言, 非空断言 `!`, 方法调用 (`x.toString()`, `x.at(0)`), 以及 `index`/`idx`/`i`/`*Index`/`length` 等下标或长度名.
6. `testID` 必须绑在交互节点, 滚动列表或带 `accessibilityRole` 的节点上; 绑在纯 `View` 包装层会失败.
7. 已登记共用组件的调用点必须传对应锚点 prop; `SelectionBar` 的每个选项必须有 `testID`.
8. 锚点数组 (同时含 `label` 和 `testID` 的对象数组, 例如 `detailTabs`, 排序选项, 筛选选项) 的每个选项都必须有 `testID`; 页面里使用 `X.testID` 成员访问时必须存在这样的锚点数组.
9. 不允许把 `testID` 传给未登记锚点能力的组件.
10. `navigation.tab.*` 必须与 `NAVIGATION_TAB_ANCHOR_IDS` 完全一致; 缺少或新增未登记都会失败.

失败输出格式为 `文件:行 [错误码] 说明`, 退出码 1. 通过时输出静态锚点数, 模板锚点数和豁免数.

`src/test/anchors.ts` 里 `ANCHOR_MODULES`/`ANCHOR_CONTROL_TYPES` 与 `ANCHOR_ID_SOURCE` 是两份需要同步维护的词表. 守卫启动时会用每个 module/control-type 生成样例 id 并跑正则, 任一处漏改会直接初始化失败.

`anchors:selftest` 用内存中的临时源码字符串喂给同一套判定函数, 不向 `src/` 写探针文件. 共 25 个用例, 覆盖下标绕过, 空前缀模板, `at()`/`toString()` 方法调用, `pageIndex` 后缀, `as`/非空断言, 别名导入误报, 真实组件别名缺锚点 props, 条件 testID, wrapper 伪锚点, 锚点数组缺 testID, 两个 Touchable 宿主, 以及合法 `anchorKey(item.bvid)`/`anchorKey(comment.id)`/`anchorKey(item.at)`/静态锚点. 每个 fail 用例要求错误码集合精确一致, 每个 pass 用例同时断言记录到的静态锚点数和模板锚点数. 改动守卫判定时必须先让自检通过.

### 负向证明

开发或评审守卫时, 临时新增一个带以下内容的文件并运行 `corepack pnpm anchors:check`, 应看到四类错误并以非零退出:

```tsx
<Pressable onPress={() => undefined} />                         // anchor-missing
<Pressable onPress={() => undefined} testID='search.probe.button.repeat' />
<Pressable onPress={() => undefined} testID='search.probe.button.repeat' /> // anchor-duplicate
<View testID='search.probe.button.wrapper'>...</View>            // anchor-binding
<Pressable testID={`search.list.item.${String(0)}`} />           // anchor-template
```

另外两条守卫可以用临时删行验证:

- 删掉 `VideoDetailPage` 的 `detailTabs` 中任意一个 `testID`, 应出现 `anchor-array`.
- 删掉 `MainTabNavigator` 的任意一个 `tabBarButtonTestID`, 应出现 `navigation-tab-missing`.

`anchorKey` 下标绕过和宿主识别的永久回归用例在 `corepack pnpm anchors:selftest`, 其中 fail 用例覆盖 `anchorKey(items[0])`, `anchorKey(String(index))`, `anchorKey(index + 1)`, `anchorKey(index)`, `anchorKey(items.length)`, `anchorKey(items.at(0))`, `anchorKey(pageIndex)`, `anchorKey(item.bvid as string)`, `anchorKey(item.bvid!)`, `anchorKey(comment.id.toString())`, `anchorKey(\`${group.tagId}\`)`, 别名导入的 `VideoListSortToolbar` 缺 props, `TouchableWithoutFeedback` 缺 testID; pass 用例覆盖 `anchorKey(\`group${group.tagId}\`)`, `anchorKey(item.at)`, 以及带 testID 的 `TouchableNativeFeedback`/`TouchableWithoutFeedback`.

## 真机手测清单

项目没有 E2E 框架; 用 development build + Metro 在 Android 真机上按下面清单验收. `testID` 在 Android 上映射为 `resource-id`, 可用 uiautomator 辅助核对:

```bash
adb shell uiautomator dump /sdcard/window.xml
adb pull /sdcard/window.xml
grep -o 'resource-id="[^"]*"' window.xml | sort -u
```

| 场景 | 操作 | 期望锚点 |
| --- | --- | --- |
| 未登录壳层 | 打开应用 | `shell.login.button` 可见可点 |
| 登录页 | 进入登录, 点返回 | `auth.login.button.back` 可点并返回 |
| 底部导航 | 依次点三个页签和搜索 | `navigation.tab.home`, `navigation.tab.favorites`, `navigation.tab.watchlater`, `navigation.tabbar.button.search` |
| 关注动态 | 切换分组筛选 | `following.filter.tab.all` 和 `following.filter.tab.group<tagId>` |
| 关注动态 | 点图文卡展开正文, 点图片 | `following.list.item.<dynamicId>`, `following.card.button.expand-<dynamicId>`, `following.viewer.sheet.<dynamicId>` |
| 关注动态 | 点视频卡 | `following.list.item.<bvid>` 进入视频详情 |
| 动态详情 | 点重试和图片 | `following.detail.button.retry`, `following.detail.sheet.<dynamicId>` |
| 收藏 | 切换合集/收藏夹, 点视频 | `favorites.filter.tab.collections`, `favorites.filter.tab.<folderId>`, `favorites.videos.item.<bvid>` |
| 收藏合集列表 | 点合集卡 | `favorites.collections.item.<collectionId>` |
| 合集详情 | 返回, 切换排序, 点视频 | `favorites.collectiondetail.button.back`, `favorites.sort.button.asc`, `favorites.sort.button.desc`, `favorites.collectiondetail.item.<bvid>` |
| 稍后再看 | 切换排序, 点视频 | `watchlater.sort.button.asc`, `watchlater.sort.button.desc`, `watchlater.list.item.<bvid>` |
| 搜索 | 输入关键词并提交, 点结果 | `search.composer.field`, `search.composer.button.submit`, `search.list.item.<bvid>` |
| 搜索 | 返回 | `search.header.button.back` |
| 视频详情 | 切换简介/评论, 展开标题, 切换分P | `video.detail.tab.intro`, `video.detail.tab.comments`, `video.detail.button.title`, `video.parts.item.<cid>` |
| 播放器 | 点全屏/退出全屏, 拖动进度 | `video.player.button.fullscreen`, `video.player.scroll.progress` |
| 评论 | 展开回复, 加载更多, 点评论图片 | `video.comments.button.expand-<commentId>`, `video.comments.button.more-<commentId>`, `video.comments.sheet` |
| 错误态 | 断网或让登录失效后重进各页 | 对应 `*.button.reload` / `*.button.retry` 可见可点 |

说明:

- 错误态和分页态需要构造网络失败或空数据, 由用户在真机上按需验收.
- 图片缩略图没有独立锚点, 验收时以打开后的 `*.sheet` 锚点为准.
- 搜索结果, 收藏, 稍后再看和关注动态的业务 id 以实际接口返回为准; 手测时用 uiautomator 抓到的真实 resource-id 对照.

## 已知缺口

- `VideoView` 的单击/滑动亮度音量手势, `RefreshControl` 下拉刷新, `FlatList` 的 `onEndReached` 无限滚动不属于静态可识别的按钮式交互, 守卫不强制锚点.
- 图片缩略图因为缺少稳定短业务键, 使用 `anchor-exempt`; 只锚定打开后的查看器.
- 模板锚点的运行时唯一性依赖接口数据; 守卫只能保证格式和模板写法, 不能证明业务 id 一定唯一.
- `anchorKey()` 只做小写化. 如果两个业务 id 仅大小写不同, 生成的锚点会碰撞; 当前 B站 bvid 和各类数字 id 未观察到该情况, 若出现需要在业务层换用 hash 或加稳定前缀.
- 静态数字字面量 key (例如 `testID='following.list.item.0'`) 在静态层面无法与合法的数字业务 id (`folder.id`, `cid`, `comment.id`) 区分, 守卫不拒绝; 下标禁令只在模板/动态段和 `anchorKey()` 实参上强制.
- `anchorKey(\`group${group.tagId}\`)` 的静态前缀只保证格式. 运行时若 `group.tagId` 为空字符串或 `undefined`, 锚点会退化成 `following.filter.tab.group` / `following.filter.tab.groupundefined`, 守卫无法发现. 当前 `readFollowingTagId` 先经 `readPositiveId` 接受正整数 id (匹配 `^[1-9]\d*$` 的字符串或正的安全整数 number), 再接受 `'0'`, `'-10'`, `'-2'`; 其他值 (包括空字符串和 undefined) 返回 null, 对应分组会被 `parseFollowingGroup` 丢弃, 因此现有数据不会触发退化. 如果后续放宽 tagId 解析, 必须在业务层过滤空值或给默认前缀.
- `anchorKey()` 实参中的 `as` 断言, 非空断言 `!` 和方法调用都会被形状校验拒绝. 需要时先把值落成局部变量再传入, 但局部变量是否来自 index 静态不可知, 仍靠代码审查.
- 下标名识别只覆盖 `index`, `idx`, `i` 和 `*Index`; `position`, `n`, `page` 等自定义序号名不会命中, 需要审查把关.
- `React.createElement(...)` 静态无法可靠追踪, 不纳入扫描; 新增代码统一使用 JSX.
- spread 交互 prop (`<View {...handlers} />`) 静态不可解析, 属刻意接受的盲区; 需要锚点时请显式写 `testID`.
- 守卫是静态扫描, 不能证明每个调用点的锚点语义正确; 它证明的是"有锚点, 格式正确, 绑在交互节点上".
- 底部页签锚点通过 React Navigation 的 `tabBarButtonTestID` 转发. 守卫用 `NAVIGATION_TAB_ANCHOR_IDS` 做期望集合校验, 删除已登记页签的锚点会失败; 但新增页签时仍必须同时补 `tabBarButtonTestID` 并登记到 `NAVIGATION_TAB_ANCHOR_IDS`.
- 组件内部 `testID={testID}` 的转发只校验"绑在交互节点上". 新增可选 `testID` 的交互组件时, 必须把它登记到 `scripts/check-anchors.mjs` 的 `REQUIRED_ANCHOR_COMPONENTS`, 否则调用点漏传不会被守卫发现.
- 没有运行时渲染断言. 按 D2 约定, 用本文件的真机手测清单代替 E2E 冒烟.

## 新增或修改锚点

1. 先确定 module, function 和 control-type, 在本文档清单中登记.
2. 交互节点直接加 `testID`; 共用组件通过已登记的锚点 prop 传入.
3. 动态 key 使用 `anchorKey(<业务 id>)`, 禁止 index 和文案.
4. 运行 `corepack pnpm exec tsc --noEmit`, `corepack pnpm anchors:check` 和 `corepack pnpm anchors:selftest`.
5. 更新本文档的锚点清单; 新增豁免时同步登记豁免表.
