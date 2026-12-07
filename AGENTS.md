# 项目开发指南

## 项目定位

- 使用 Expo,React Native 和 TypeScript 开发 Android B站客户端,iOS 暂不作为当前目标.
- 项目以学习和渐进实现为主,先完成可运行的小功能,理解数据和调用关系后再重构.
- 原项目参考: `/home/dylan/Projects/bilidynamic1`.
- 结构和实现参考: `/home/dylan/Projects/PiliPlus`.
- 品牌方向是 orbit 和轨道卫星图标.应用名,包名,slug 和数据库文件名以配置文件为准,改包名或数据库文件前先说明数据影响.

## Agent 工作流

- 使用中文交流.文件名,命令,接口字段和代码标识符保留原文.
- 默认由 agent 直接阅读和修改代码.用户负责目标,取舍和真机验收.
- 开始任务前用一两句话说明目标,涉及文件,输入输出,数据流和验证方式.不需要等待确认,除非触发下面的确认项.
- 一次只做一个可验证的小步.大任务拆成顺序步骤,每一步结束后汇报结果.
- 修改前先读相关文件,保留无关改动,不覆盖用户已有内容.
- 遇到错误先解释原因,完成当前小修复,再继续下一步.
- 不把计划中的功能写成已完成状态.以代码,类型检查和真机结果为准.
- 完成时汇报:改了什么,为什么,验证了什么,没验证什么,下一步是什么.
- 不擅自 commit 或 push.用户明确要求时才做.
- 需要用户确认的操作:安装依赖,生成或重建原生工程,修改包名或签名,删除数据或迁移数据库,发布或上传,跨模块大重构.
- 真机上的原生能力,播放,登录和网络接口真实行为由用户验收.agent 提供具体命令和验收标准,不以"应该可以"代替结果.
- 日常修改默认通过已安装的 development build + Metro + Fast Refresh 验证,不打包独立运行的 APK.具体流程和重新构建条件见下文.

## 保持简单

- 工程化以调用链清晰和职责明确为目标,不以文件数量和抽象层数为目标.
- 一个简单功能优先保留一条可直接追踪的主流程.避免只转发参数的函数和没有实际边界的包装层.
- 仅在逻辑已经复用,需要独立测试,存在平台边界或职责明显独立时拆分文件.
- 不因未来可能复用而提前抽象.第一次实现可以放在功能目录内,出现第二个真实使用场景后再提取公共代码.
- 页面负责展示,交互和页面状态.请求,解析或可独立验证的业务逻辑可以放在页面之外.
- 外部 API JSON 在请求模块边界完成校验和转换,页面只使用语义明确的本地类型.
- 不提前引入 LangChain 等复杂框架.确定性流程使用普通 TypeScript 函数组合;真正出现自主多步工具调用后再评估 Agent 框架.
- 重构和功能改动分开.功能任务中只做必要的结构调整,大范围重命名或目录迁移单独做.

## 代码和目录

- 使用四个空格缩进,单引号和分号.
- 中文内容使用英文标点.
- 文件按功能就近放置,避免为了形式分层而在多个目录间跳转.
- 已确认需要被多个页面或功能复用的新组件放入 `src/components`;页面特有逻辑留在对应功能目录.
- 新增或修改组件样式时优先使用 `src/theme` 中已有的 `colors`,`spacing`,`radius`,`typography` 和 `motion`,避免重复定义颜色,间距,字号和圆角. 文字统一走 `src/components/AppText`.
- 修改前读取现有文件并保留已有内容,不覆盖无关改动.
- 新增文件前先搜索是否已有同类实现.优先修改现有文件,只有在职责确实独立时才新建文件.
- 不随意改动 `src/index.ts` 和 `src/App.tsx` 的入口结构.需要调整时先说明影响范围.
- 代码注释只解释不明显的"为什么",不复述代码已经写清楚的事情.

## 依赖和命令

- 安装依赖前说明用途,运行环境,是否包含原生代码,是否需要重新构建及可选替代方案,得到确认后再装.
- Node 依赖只安装在当前项目,禁止全局安装.
- 使用仓库指定的 pnpm,命令统一通过 Corepack 执行.
- 添加依赖时提供带指定版本的 `corepack pnpm add` 命令.
- 实现后至少运行 `corepack pnpm exec tsc --noEmit`,再根据风险补充其他检查.
- 需要原生构建时统一用 `corepack pnpm android:build`,默认生成 development build 的 debug APK.安装用 `corepack pnpm android:build :app:installDebug`.仅在用户要求独立运行 APK,发布验证或需要 release 性能测量时构建 release.不使用 EAS 云端打包,也不用模拟器.调试只用 adb 实机.
- 构建入口 `scripts/build-android.sh` 使用 Linux systemd user scope 限制整棵构建进程树,内存硬上限 6GiB,CPU 亲和性限制为 1 个逻辑 CPU,Gradle worker 为 1,仅编译 arm64-v8a.不要绕过入口执行不限并发的 Gradle 构建.
- 日常配置同步优先用非 clean 的 prebuild.只有需要完整重建且已检查本地原生改动时才用 `--clean`,避免无谓地触发全量原生编译.
- `android/` 是 prebuild 生成的目录,已在 `.gitignore` 中.改插件,应用名,包名或图标后,通过 `expo prebuild --platform android` 同步.不要手改生成出来的 Kotlin 包路径和 mipmap.
- `prebuild --clean` 会删掉 `android/local.properties`.本机 SDK 在 `/home/dylan/Android/Sdk`;构建报 SDK location not found 时,重建该文件或设置 `ANDROID_HOME`.
- 改包名等于新应用,SecureStore 登录和 SQLite 数据不会跟过去.开发阶段也要先说明这个影响.

## 日常开发和重新构建条件

- 前提是手机已安装包含当前所需原生模块的 orbit development build.日常直接复用这个应用,不反复生成或安装 APK.
- 用 `adb devices` 确认真机连接,在项目根目录运行 `corepack pnpm dev` 启动 Metro,然后在手机打开 orbit 并连接该开发服务.
- USB 调试时,如果设备无法连接 Metro,执行 `adb reverse tcp:8081 tcp:8081`,再连接电脑上的开发服务.端口不是 8081 时使用 Metro 实际端口.
- 修改并保存 `.ts` / `.tsx` 后通过 Fast Refresh 查看结果.必要时手动 Reload;修改 Metro 配置或纯 JS 依赖后可以重启 Metro,不因此直接重新打包.
- 页面,样式,导航,请求和接口解析,业务逻辑,提示词以及由 JS 引用的图片等资源,默认使用 Metro + 真机 + 必要的 logcat 验证.播放或登录的 JS 逻辑修改也遵循这个流程,不因功能名称涉及原生能力就自动构建.
- 只有首次安装 development build,新增或升级包含原生代码的依赖,修改 Kotlin/Java,权限,原生插件配置,应用名,包名,桌面图标或原生启动页等 APK 内固定内容时,才同步原生工程并重新构建安装.这些改动不能通过 Fast Refresh 更新.
- 不为普通 JS/TS 修改执行 prebuild,Gradle 构建或生成独立运行的 release APK.真机未连接时完成类型检查和可执行的逻辑检查,明确说明运行验证未完成,不要用打包代替真机验证.

## API 和运行验证

- 使用 B站 API 前先阅读原项目和参考项目中的对应实现.
- 网络响应先视为 `unknown`,检查 HTTP 状态和业务 `code` 后再解析.
- 页面发起的异步请求需要处理加载,失败,取消和组件卸载后的状态更新.
- 修改接口解析,原生能力或播放逻辑后,由用户在 Android 开发构建中验证真实行为.
- Agent 核心逻辑可先在 Node 控制台验证,接入 React Native 后仍必须在 Android 中验证.
- 复用 `src/tool/bilibiliRequest.ts` 和 `src/tool/bilibiliApi.ts` 的请求,错误和取消模式,不在页面里重复拼请求.
- 遇到风控或接口错误时先记录安全的状态码和业务错误码,不盲目增加 Cookie 或无限重试.

## 标识和数据

- UGC 视频稿件使用 `bvid` 标识,具体分P和字幕使用 `bvid + cid` 标识,单P视频也保留 `cid`.
- `aid` 只作为可选别名,不作为本地主键.
- 外部数字 ID 在领域类型和数据库中优先保存为字符串,避免 JavaScript 数字精度问题.
- API key 只保存到 Expo SecureStore 或在测试会话中临时保存在内存,不写入普通文件.
- 业务数据可保存到 SQLite,数据库结构变化需要显式迁移.
- 修改数据库文件名,表结构或主键前先说明旧数据如何处理.没有迁移方案时不要直接改名.
- 外部数据在进入页面状态前完成校验和类型转换,页面不直接消费原始 JSON.

## 安全

- 不提交,保存到普通文件,截图或公开输出完整 Cookie,`SESSDATA`,`bili_jct`,API key,签名密钥和发布 Token.
- GET 请求只携带接口需要的最少 Cookie 字段,写操作才读取和发送 CSRF.
- Cookie 不解码,不重新编码,不进入日志.
- 调试日志不得输出 Authorization header 或密钥.包含完整字幕或接口请求体的临时日志不得作为正式日志保留.
- 遇到风控或接口错误时先记录安全的状态码和业务错误码,不盲目增加 Cookie 或无限重试.
- 不把密钥,Token 或用户数据写进提交信息,测试快照或错误上报.

## 验证和完成标准

- 代码能通过 `corepack pnpm exec tsc --noEmit`, `corepack pnpm anchors:check` 和 `corepack pnpm anchors:selftest`.
- 改动的路径实际跑过:纯 JS 看 Metro 和 logcat,原生或播放看真机.没有跑过的检查要明确说出来.
- 改交互控件后可运行 `corepack pnpm device:smoke` 做锚点级真机冒烟(前提:已装 development build,Metro 运行中,手机连接开发服务).它只验证锚点定位和交互状态,不替代截图视觉验收,不替代用户在真机上的功能验收;能力边界见 `docs/device-testing.md`.
- 新增或修改的接口解析至少有真实响应或可复现的样例验证.
- 涉及登录,播放,原生能力或数据库迁移的改动,由用户在 Android 真机上确认.
- 项目目前没有不依赖真机的应用级自动化测试.不要为了形式引入测试框架;锚点级真机冒烟用 `corepack pnpm device:smoke`,其余回归验证优先用 Metro,logcat 或可复现脚本.
- 汇报中区分"已验证"和"未验证",不把编译通过当成功能可用.
- 改动完成后再更新受影响的 README,AGENTS 或注释.

## 测试锚点

完整规范见 `docs/test-anchors.md`, 锚点常量和校验器在 `src/test/anchors.ts`, 守卫脚本是 `scripts/check-anchors.mjs`.

- 新增或修改任何可交互控件 (`Pressable`, `Touchable*`, `Button`, `TextInput`, `Switch`, 带交互 prop 的 `View`/`ScrollView`, 带交互语义 `accessibilityRole` 的节点) 必须加 `testID`.
- 锚点格式为 `module.function.control-type[.business-key]`, 导航页签例外为 `navigation.tab.<key>`. module 和 control-type 只能使用 `src/test/anchors.ts` 中的词表.
- 列表项业务 key 必须使用真实业务 id 并经 `anchorKey(...)` 转小写, 禁止用数组下标, 序号, 文案, 标题或随机值作为选择器.
- 共用组件通过已登记的锚点 prop 传完整字面量 id, 由组件内部绑到真实交互节点. 禁止在组件外层包一层带 `testID` 的 `View`, 禁止把 `testID` 传给非交互子元素或未登记锚点能力的组件.
- 静态锚点全局唯一; 模板锚点的业务 id 由数据源保证唯一.
- 无法加锚点的交互节点必须写 `// anchor-exempt: <理由>` 并登记到 `docs/test-anchors.md` 的豁免表.
- 禁止为了迁就锚点修改 UI 文案, 布局, 样式或交互行为.
- 新增 module 或 control-type 时, 先更新 `src/test/anchors.ts` 和规范文档, 再使用.
- 提交前必须运行 `corepack pnpm anchors:check` 和 `corepack pnpm anchors:selftest`; 新增或修改锚点后还要更新 `docs/test-anchors.md` 的锚点清单.

## 项目模块

- `src/main`: 应用入口和根组件.
- `src/auth`: WebView 登录,登录 Cookie 判断和 SecureStore 存储.
- `src/navigation`: 登录后的 Bottom Tab 和各功能页面导航.
- `src/page/following`: 关注动态,关注分组,视频动态和图文动态.
- `src/page/favorites`: 收藏夹和收藏视频列表.
- `src/page/watchLater`: 稍后再看列表和排序.
- `src/page/search`: 视频搜索请求, 解析和底部输入框结果页.
- `src/page/video`: 视频详情,分P选择和视频播放.
- `src/components`: 已被页面使用的通用组件和功能组件.
- `src/tool`: WBI 签名,请求和错误处理等独立工具.
- `src/theme`: 颜色,间距,圆角,语义字号和动效等主题常量.

当前已具备登录,关注动态,收藏,稍后再看,视频搜索和视频播放的最小链路.后续方向包括基于收藏和动态的推荐及其他客户端功能.
