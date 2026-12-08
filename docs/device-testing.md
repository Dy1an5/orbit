# 锚点级真机冒烟

## 目的

把 `testID -> Android resource-id -> 屏幕坐标` 这条链路做成一条可执行命令, 让 agent 和人能直接用锚点操作和断言, 不再靠截图识别控件位置.

- 锚点从 `scripts/device-smoke.json` 的步骤表读取, 坐标从 `uiautomator dump` 的 `bounds` 实时计算, 不硬编码.
- 等待使用轮询 + 超时, 不用固定 `sleep` 掩盖竞态.
- 截图只用于"界面对不对"的视觉判断, 不参与控件定位.

执行器是 `scripts/device-check.mjs`, 零依赖, 只需要 Node 和 `adb`.

## 前提

1. 手机已安装包含当前所需原生模块的 orbit development build, 并已解锁停留在前台.
2. 手机通过 USB 连接, `adb devices` 恰好一台状态为 `device` 的设备.
3. 在项目根目录启动 Metro:

    ```bash
    corepack pnpm dev
    ```

4. 转发端口并用 dev client 深链拉起 orbit (见下节):

    ```bash
    corepack pnpm device:launch
    ```

5. 保持登录状态. 运行流程 B 时请停留在底部页签可见的根页面 (冷启动后的动态页即可); 嵌套页面不显示底部页签.

### dev build 的启动前提

`am start -n com.dylan.orbit/.MainActivity` 在 dev build 下只会打开 expo-dev-client 的 `DevLauncherActivity`(开发服务器列表页), 不会自动连接 Metro. 要连接必须用 dev client 深链:

```bash
adb shell am start -a android.intent.action.VIEW -d "exp+orbit://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081" com.dylan.orbit
```

`corepack pnpm device:launch` 已封装 `adb reverse tcp:8081 tcp:8081` 和上面的深链, 可重复执行; 它会在 orbit 回到前台后提示运行 `device:smoke`.

首次加载可能较慢, 用锚点确认页面已就绪 (2026-12-08 本轮真机实测 4919ms):

```bash
node scripts/device-check.mjs waitFor navigation.tab.home --timeout 120000
```

前置自检会检查 `adb` 是否存在, 以及 `adb devices` 是否恰好一台 `device`; 不满足时给出中文提示并以非零码退出.

## 安全前置

- 冒烟前把手机置于勿扰模式, 关闭或收起通知横幅, 保持解锁和屏幕常亮, 不要与他人共用这台手机.
- 执行器在**每一步** (含断言, `waitFor`, `dump`) 开始时, 以及每次 `tap` / `input` / `swipe` 前, 都会读取前台包名 (`mCurrentFocus` 和 `topResumedActivity`). 只要不是 `com.dylan.orbit`, 立即中止整个 run, 非零退出并保存截图; 不会自动重试, 也不会等待通知消失.
- 前台校验失败**不会**降级为 optional 跳过. 跳过只允许用于"锚点确实不在当前 orbit 界面"这一种语义, 不代表手机环境正常.
- 中止后由人确认手机回到 orbit 再重新运行. 执行器不会替人决定是否继续.
- 动机: 2026-12-07 真机冒烟时, 一次筛选条点击命中了外部应用弹层, 前台被其他应用占据. 因此加入前台包名硬闸, 把"点到别人应用"变成显式中止.

> 前台校验只能看到当前焦点窗口和顶部 Activity. 不占焦点的通知横幅仍可能拦截点击, 勿扰模式仍然是必要的.

## 快速开始

```bash
corepack pnpm device:launch           # 转发 8081 并用深链拉起 orbit (Metro 需已启动)
corepack pnpm device:smoke            # 依次运行全部流程
corepack pnpm device:smoke -- tabs    # 只跑流程 A
corepack pnpm device:list             # 打印当前界面所有 resource-id
```

执行成功时退出码为 0; 任一步骤失败时退出码非 0, 并自动保存失败 dump 和截图.

## 命令参考

所有命令都按锚点操作, 不接收坐标.

| 命令 | 作用 |
| --- | --- |
| `node scripts/device-check.mjs run [流程名...] [--config <path>]` | 运行步骤表, 可按流程名过滤 |
| `node scripts/device-check.mjs launch` | `adb reverse` 8081 并用 dev client 深链拉起 orbit, 可重复执行 |
| `node scripts/device-check.mjs list` | 打印当前界面全部 `resource-id`, 人工排查用 |
| `node scripts/device-check.mjs dump [--step <name>]` | 保存当前 XML 到 `artifacts/<run-id>/<name>-dump.xml` |
| `node scripts/device-check.mjs tap <id>` | 按锚点点击 |
| `node scripts/device-check.mjs input <id> <text...>` | 点击输入框聚焦后输入文本 |
| `node scripts/device-check.mjs swipe <up\|down\|left\|right>` | 从屏幕中心滑动 |
| `node scripts/device-check.mjs swipe <id> <up\|down\|left\|right> [--distance <px>] [--duration <ms>]` | 从锚点中心滑动 |
| `node scripts/device-check.mjs waitFor <id> [--timeout <ms>]` | 轮询等待锚点出现, 默认 8000ms |
| `node scripts/device-check.mjs waitGone <id> [--timeout <ms>]` | 轮询等待锚点消失 |
| `node scripts/device-check.mjs assertExists <id>` | 断言锚点存在 |
| `node scripts/device-check.mjs assertNotExists <id>` | 断言锚点不存在 |
| `node scripts/device-check.mjs assertSelected <id>` | 断言匹配节点中恰有一个 `selected="true"` |
| `node scripts/device-check.mjs assertText <id> <text...>` | 断言节点 `text` 包含期望文本 |
| `node scripts/device-check.mjs assertEnabled <id>` | 断言节点 `enabled="true"` |
| `node scripts/device-check.mjs self-test` | 前台包名校验, bounds 判定, 参数解析, 流程选择, 启动深链与步骤环境的内存自检, 不访问设备 |

`id` 以 `*` 结尾表示前缀匹配, 例如 `following.list.item.*` 可以匹配运行时生成的 `following.list.item.bv1xxxx`. `tap` 和 `input` 需要唯一节点, 不支持前缀匹配.

`swipe` 不传 `--distance` 时: 从屏幕中心滑动取屏幕短边的 35%, 从锚点滑动取节点高度或宽度的 60% (最少 200px). 需要精确滚动时显式传 `--distance`; 也可以传 `--duration` 控制速度. `swipe <id>` 若匹配多个节点, 从第一个匹配节点起滑; 需要唯一节点时请使用完整 id. 命令成功只证明滑动事件已发出 (输出会带起止坐标), 不证明列表内容实际滚动或滚动位置.

`input` 通过 `adb shell input text` 输入, 只可靠支持 ASCII; 空格会自动转成 `%s`. 中文输入需要额外输入法方案, 当前不支持. 执行器会先点击锚点, 轮询 `focused="true"` 后再输入, 避免键盘动画期间丢字. 如果可输入节点自身不暴露 `focused` (例如焦点被包装层持有), `input` 会明确失败; 当前冒烟流程没有使用 `input`. 部分设备在键盘弹出后会把 `mCurrentFocus` 指向输入法包名, 第二次前台校验会中止. 2026-12-08 已在真机验证 ASCII `hello` 输入成功, 且 `assertText` 确认文本落入; 中文和长文本仍未验证.

## 步骤表怎么写

流程定义在 `scripts/device-smoke.json`:

```json
{
    "flows": [
        {
            "name": "tabs",
            "title": "流程 A: 页签切换",
            "steps": [
                {
                    "action": "waitFor",
                    "id": "navigation.tab.home",
                    "timeoutMs": 15000,
                    "note": "确认开发构建已启动"
                },
                {
                    "action": "tap",
                    "id": "navigation.tab.favorites",
                    "note": "切到收藏页签"
                },
                {
                    "action": "assertSelected",
                    "id": "navigation.tab.favorites",
                    "note": "收藏页签应为选中态"
                }
            ]
        }
    ]
}
```

步骤字段:

| 字段 | 适用动作 | 说明 |
| --- | --- | --- |
| `action` | 全部 | `tap`, `waitFor`, `waitGone`, `assertExists`, `assertNotExists`, `assertSelected`, `assertText`, `assertEnabled`, `input`, `swipe`, `dump` |
| `id` | 除 `dump` 和纯方向 `swipe` 外必填 | 锚点 id, 可用 `*` 前缀匹配 (tap/input 除外) |
| `text` | `input`, `assertText` | 输入内容或期望包含的文本 |
| `direction` | `swipe` | `up`, `down`, `left`, `right` |
| `distance` / `duration` | `swipe` | 可选, 滑动距离和时长 |
| `timeoutMs` | `waitFor`, `waitGone`, optional 步骤的预检查 | 可选, 等待超时; 非 optional 默认 8000ms. 非 optional 的 `tap`/`assert*`/`input`/`swipe`/`dump` 不使用该字段 |
| `optional` | 除 `dump` 外 | 目标锚点不在当前 orbit 界面时跳过并记录, 不代表手机环境正常. `tap`/`input`/`assert*` 会先轮询至 `timeoutMs` (默认 2500ms); optional `swipe` 只做一次快照; optional `assertNotExists` 忽略该字段 |
| `note` | 全部 | 可选, 运行前打印的说明 |
| `name` | `dump` | 可选, 产物文件名前缀, 默认 `dump` |

行为约定:

- `tap` 只点击, 不等待页面稳定; 点击后应紧跟 `waitFor` 或断言, 由轮询处理异步加载.
- 前台硬闸覆盖每一步 (含断言, `waitFor`, `dump`); 任何步骤遇到非目标前台都会中止整个 run, 不会降级为 optional 跳过.
- `optional` 仅表示该锚点不在当前 orbit 界面, 不代表手机环境正常. 存在 skipped 时 exit 0 仍会打印提醒, skipped 不能作为环境正常的证据.
- 列表项断言 (例如 `waitFor following.list.item.*`) 只证明当前视口存在匹配项, 不证明列表已按新分组或排序刷新; 切换分组后旧列表可能仍在, 该断言可能立即通过.
- `group0` / `group-10` 保持 optional; 分组接口失败时表现为 optional 跳过, 分组接口正确性不在冒烟覆盖范围.
- 同一流程里某个 `optional` 锚点确认不存在后, 后续指向同一 id 的 precheck 类动作和 optional swipe 会直接跳过, 不重复等待; optional `waitFor` / `waitGone` 仍按各自超时等待.
- 失败时立即停止当前流程并退出, 不继续执行剩余步骤.
- 流程里出现的锚点必须先在 `docs/test-anchors.md` 登记并通过 `corepack pnpm anchors:check`.

### 加一条新流程

1. 确认要操作的控件已经在 `docs/test-anchors.md` 和 `src/` 中登记; 缺锚点时先按锚点规范补, 不要为测试写死坐标或文案选择器.
2. 用 `corepack pnpm device:list` 和 `node scripts/device-check.mjs dump` 核对真机 dump 里的实际 id.
3. 在 `scripts/device-smoke.json` 的 `flows` 数组追加流程, 点击后紧跟 `waitFor`.
4. 先用 `node scripts/device-check.mjs run <流程名>` 单独跑通, 再纳入默认集合.
5. 涉及分组, 收藏夹等账号相关数据时, 用 `optional` 处理可能不存在的项, 并在最终报告里说明跳过了什么.

## 失败产物

每次运行使用一个时间戳 `run-id`, 产物在:

```
artifacts/<run-id>/
├── <flow>-<步骤号>-<action>-fail-dump.xml
├── <flow>-<步骤号>-<action>-fail.png
└── <flow>-<步骤号>-<dump-name>-dump.xml   # 步骤表里的 dump 动作
```

失败时控制台会打印:

- 流程名, 步骤号, 动作和锚点;
- 断言期望与实际节点的 `selected` / `enabled` / `text` / `bounds`;
- 当前 dump 中最接近的 `resource-id` (编辑距离排序), 用于发现拼写错误或锚点未生效;
- 失败截图和 XML 的路径.

`artifacts/` 已在 `.gitignore` 中. `artifacts/` 可能包含第三方应用画面与个人信息, 排查后必须删除, 永不提交, 永不外发, 永不复述内容.

## 能力边界

以下能力是刻意不覆盖的, 不要误以为冒烟已经验证:

- **`expo-video` 播放画面**: 视频渲染在 `SurfaceView`, 不在 Android 无障碍树中. 可以按锚点点击播放器按钮, 但不能从 dump 断言画面内容, 播放进度或解码状态.
- **WebView 登录页内部元素**: WebView 内容默认不出现在 `uiautomator dump` 中. 只能断言 WebView 外层的壳层锚点, 不能操作网页内部输入框和按钮.
- **`FlatList` 虚拟化屏外项**: 未进入视口的列表项不会出现在 dump 里. 必须先 `swipe` 让目标进入视口再断言, 断言结果只代表当前视口.
- **Reanimated 动画中间态**: dump 是某一帧的快照, 不能断言动画过程, 只能断言动画结束后的稳定状态.
- **滚动位置**: 没有稳定的锚点 API 可以断言 offset. `swipe` 成功只证明事件已发出 (输出带起止坐标), 不证明列表内容实际滚动或滚动位置; 只能通过当前可见项间接判断, 不保证精确位置.
- **"界面对不对"**: 锚点断言只证明控件存在, 状态或文本符合预期, 不验证控件是否真的可点击, 不判断布局, 配色, 视觉层级和文案是否正确. 这些永远需要人或视觉模型看截图.
- **选中态**: `assertSelected` 依赖组件设置 `accessibilityState={{ selected }}`. 没有设置选中语义的控件无法断言, 只能断言存在或文本.
- **输入**: 只可靠支持 ASCII; 中文和复杂字符不保证. ASCII 输入已在真机验证, 中文和长文本仍未验证.
- **瞬时状态**: `uiautomator dump` 有数百毫秒开销, 转瞬即逝的 toast, 加载态或动画可能抓不到.
- **非前台界面**: 只覆盖当前前台可见界面和已挂载的页面, 不覆盖后台, 其他应用或系统弹窗.
- **不占焦点的通知横幅**: 前台包名校验只能看到焦点窗口和顶部 Activity, 不占焦点的通知横幅仍可能拦截点击; 冒烟前应开启勿扰.
- **步骤执行期间的环境变化**: 前台硬闸在每一步开始时执行. 步骤执行期间被外部应用抢占, 可能表现为等待超时或 optional 跳过; 怀疑环境异常时看 dump 或重跑.
- **数据归属**: 列表项断言只证明当前视口存在可见项, 不证明列表已按新分组或排序刷新. 切换分组后旧列表可能仍在, `waitFor following.list.item.*` 可能立即通过. 业务正确性仍由用户真机验收.
- **分组接口正确性**: group0 / group-10 保持 optional. 分组接口失败时表现为 optional 跳过, 不在冒烟覆盖范围, 不能作为分组功能正常的证据.

## 为什么不进 CI

GitHub Actions 没有真机, 项目也不使用模拟器. 冒烟依赖已安装的 development build, Metro, USB 调试和真实登录会话, 放进 CI 只会因为没有设备而永久红. 它是本地开发者和 agent 在真机前的验证工具, 由用户在真机上做最终功能验收.

## 常见问题

| 现象 | 处理 |
| --- | --- |
| `没有检测到已连接的 Android 设备` | 检查 USB, USB 调试和 `adb devices` 状态 |
| `设备 ... 当前状态是 unauthorized` | 在手机上允许 USB 调试授权 |
| `am start` 后停在开发服务器列表页 | dev build 不会自动连 Metro; 用 `corepack pnpm device:launch` 或深链重新拉起 |
| 搜索页按一次返回仍在原页 | 第一次 BACK 只收起软键盘, 页面仍在搜索页; 需要第二次 BACK. 复位后 `waitFor` 超时 (exit 1) 属于该返回层级的预期行为, 不是执行器缺陷 |
| 锚点等待超时 | 先 `device:list` 看真实 id; 再看失败 dump 里是否页面还没加载完; 必要时调大 `timeoutMs` |
| `uiautomator dump 失败` | 确认手机已解锁, 屏幕点亮, 没有其他 uiautomator 进程 |
| 点击没反应 | `tap` 只按坐标发送事件, 不校验 `clickable`; 先用 `assertEnabled` 排查, 再人工确认锚点是否绑在真实交互节点上 |
| `前台被外部应用占用: <包名>, 已中止以防误触` | 人工确认手机回到 orbit 后重新运行; 执行器不会自动重试 |
| 页签 `assertSelected` 失败 | 该控件可能没有设置 `accessibilityState.selected`, 属于业务代码缺口, 记入报告而不是改测试 |
