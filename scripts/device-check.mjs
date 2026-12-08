#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const defaultConfigPath = join(projectRoot, 'scripts', 'device-smoke.json');
const artifactsRoot = join(projectRoot, 'artifacts');
const deviceDumpPath = '/sdcard/ui.xml';
const defaultTimeoutMs = 8000;
const optionalTimeoutMs = 2500;
const pollIntervalMs = 300;
const dumpRetryDelayMs = 300;
const focusTimeoutMs = 2000;
const focusPollIntervalMs = 200;
const screenshotMaxBuffer = 64 * 1024 * 1024;
const targetPackage = 'com.dylan.orbit';
const metroPort = 8081;

const runId = createRunId();
const runDir = join(artifactsRoot, runId);

const swipeDirections = new Set(['up', 'down', 'left', 'right']);
const anchorActions = new Set([
    'tap',
    'waitFor',
    'waitGone',
    'assertExists',
    'assertNotExists',
    'assertSelected',
    'assertText',
    'assertEnabled',
    'input',
    'swipe',
    'dump',
]);

let preflightPassed = false;
let screenSize = null;

class CheckError extends Error {
    constructor(message, details = [], context = {}) {
        super(message);
        this.name = 'CheckError';
        this.details = details;
        this.context = context;
        this.reported = false;
        this.kind = 'check';
    }
}

function createRunId() {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, '0');

    return [
        `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`,
        `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${String(
            now.getMilliseconds(),
        ).padStart(3, '0')}`,
    ].join('-');
}

function sleep(ms) {
    return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function relativePath(path) {
    const result = relative(projectRoot, path);

    return result.startsWith('..') ? path : result;
}

// dev build 直接启动 MainActivity 只会停在 DevLauncher 列表页, 必须用这个 scheme 才能把 Metro 地址交给 dev client.
function createDevClientUrl(port = metroPort) {
    return `exp+orbit://expo-development-client/?url=${encodeURIComponent(
        `http://localhost:${port}`,
    )}`;
}

function adb(args) {
    try {
        return execFileSync('adb', args, {
            encoding: 'utf8',
            maxBuffer: 32 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
    } catch (error) {
        if (error && error.code === 'ENOENT') {
            throw new CheckError('找不到 adb 命令', [
                '请安装 Android Platform Tools, 并把 adb 加入 PATH.',
            ]);
        }

        const stderr = typeof error?.stderr === 'string' ? error.stderr.trim() : '';
        const stdout = typeof error?.stdout === 'string' ? error.stdout.trim() : '';
        const detail = stderr || stdout || error?.message || String(error);

        throw new CheckError(`adb ${args.join(' ')} 执行失败`, [detail]);
    }
}

function parseDevices(output) {
    return String(output)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) =>
            line.match(
                /^(\S+)\s+(device|offline|unauthorized|recovery|sideload|bootloader|no permissions)\b/,
            ),
        )
        .filter(Boolean)
        .map((match) => ({ serial: match[1], state: match[2] }));
}

function ensureDevice() {
    if (preflightPassed) {
        return;
    }

    adb(['version']);

    let output;

    try {
        output = adb(['devices']);
    } catch (error) {
        throw new CheckError('无法执行 adb devices', [error.message]);
    }

    const devices = parseDevices(output);

    if (devices.length === 0) {
        throw new CheckError('没有检测到已连接的 Android 设备', [
            '请用 USB 连接手机, 打开 USB 调试, 并在手机上允许调试授权.',
            '执行 adb devices 确认设备状态为 device.',
        ]);
    }

    if (devices.length > 1) {
        throw new CheckError(`检测到 ${devices.length} 台设备, 无法确定目标`, [
            `设备列表: ${devices.map((device) => `${device.serial}(${device.state})`).join(', ')}`,
            '锚点冒烟需要独占一台真机, 请先断开其他设备.',
        ]);
    }

    const [device] = devices;

    if (device.state !== 'device') {
        const hints = {
            unauthorized: '请在手机上点击允许 USB 调试授权, 然后重新运行.',
            offline: '设备处于 offline 状态, 请重新插拔 USB 或重启 adb server 后重试.',
            'no permissions':
                'adb 没有访问该设备的权限, 请检查 udev 规则, 或把当前用户加入 plugdev 组后重新登录.',
        };

        throw new CheckError(`设备 ${device.serial} 当前状态是 ${device.state}, 不可用`, [
            hints[device.state] ?? '请确认设备已解锁并允许调试.',
        ]);
    }

    preflightPassed = true;
}

function parseFocusPackage(line) {
    if (typeof line !== 'string' || line.trim().length === 0) {
        return null;
    }

    const focusedToken = /u\d+\s+(\S+)/.exec(line);

    if (focusedToken && focusedToken[1].includes('/')) {
        return focusedToken[1].split('/')[0];
    }

    const windowToken = /Window\{([^\s}]+)/.exec(line);

    if (windowToken) {
        return windowToken[1].split(':')[0];
    }

    return null;
}

function parseTopResumedPackage(output) {
    const line = String(output)
        .split(/\r?\n/)
        .find((item) => item.includes('topResumedActivity='));

    if (!line) {
        return null;
    }

    const match = /topResumedActivity=ActivityRecord\{\S+\s+(?:u\d+\s+)?([^\s/]+)\//.exec(line);

    return match ? match[1] : null;
}

function evaluateForegroundGate({ focusLine, activityOutput, target = targetPackage }) {
    const focusPackage = parseFocusPackage(focusLine);
    const resumedPackage = parseTopResumedPackage(activityOutput);
    const offenders = [];

    if (focusPackage !== target) {
        offenders.push(
            `mCurrentFocus: ${lineOrNone(focusLine)} (解析包名: ${focusPackage ?? '未知'})`,
        );
    }

    if (resumedPackage !== target) {
        offenders.push(`topResumedActivity 解析包名: ${resumedPackage ?? '未知'}`);
    }

    return {
        ok: offenders.length === 0,
        focusPackage,
        resumedPackage,
        offenders,
    };
}

function lineOrNone(line) {
    const trimmed = typeof line === 'string' ? line.trim() : '';

    return trimmed.length > 0 ? trimmed : '未找到';
}

function readForegroundState() {
    ensureDevice();

    const windowOutput = adb(['shell', 'dumpsys', 'window']);
    const focusLine = String(windowOutput)
        .split(/\r?\n/)
        .find((line) => line.includes('mCurrentFocus='));
    const activityOutput = adb(['shell', 'dumpsys', 'activity', 'activities']);

    return { focusLine, activityOutput };
}

function createForegroundAbortError(gate, actionLabel) {
    return new CheckError(
        `前台被外部应用占用: ${gate.focusPackage ?? gate.resumedPackage ?? '未知'}, 已中止以防误触`,
        [
            ...gate.offenders,
            `目标包名: ${targetPackage}`,
            `操作 ${actionLabel} 已取消; 请人工确认手机回到 orbit 后再重新运行.`,
        ],
    );
}

function resolveStepOutcome({ focusLine, activityOutput, step, anchorPresent }) {
    const gate = evaluateForegroundGate({ focusLine, activityOutput });

    if (!gate.ok) {
        return {
            outcome: 'abort',
            error: createForegroundAbortError(gate, `步骤 ${describeStep(step)}`),
        };
    }

    if (step.optional === true && anchorPresent === false) {
        return { outcome: 'skip', reason: '锚点不在当前 orbit 界面' };
    }

    return { outcome: 'continue' };
}

function ensureStepForeground(step) {
    const { focusLine, activityOutput } = readForegroundState();
    const result = resolveStepOutcome({
        focusLine,
        activityOutput,
        step,
        anchorPresent: null,
    });

    if (result.outcome === 'abort') {
        throw result.error;
    }
}

function ensureForegroundTarget(action) {
    const { focusLine, activityOutput } = readForegroundState();
    const result = evaluateForegroundGate({ focusLine, activityOutput });

    if (!result.ok) {
        throw createForegroundAbortError(result, action);
    }
}

async function waitForForegroundTarget(action, timeoutMs = defaultTimeoutMs) {
    const deadline = Date.now() + timeoutMs;

    for (;;) {
        const { focusLine, activityOutput } = readForegroundState();
        const result = evaluateForegroundGate({ focusLine, activityOutput });

        if (result.ok) {
            return result;
        }

        if (Date.now() >= deadline) {
            throw createForegroundAbortError(result, action);
        }

        // am start 是异步的, 等系统完成切换后再用同一套前台包名校验, 避免把启动瞬间的 launcher 误判为被占用.
        await sleep(pollIntervalMs);
    }
}

function runSelfTest() {
    const cases = [
        {
            name: 'orbit 前台',
            focusLine:
                '  mCurrentFocus=Window{c7c9d14 u0 com.dylan.orbit/com.dylan.orbit.MainActivity type=1 }',
            activityOutput:
                '  topResumedActivity=ActivityRecord{240089806 u0 com.dylan.orbit/.MainActivity t7949 d0}',
            expected: {
                ok: true,
                focusPackage: 'com.dylan.orbit',
                resumedPackage: 'com.dylan.orbit',
            },
        },
        {
            name: '外部应用前台',
            focusLine:
                '  mCurrentFocus=Window{fd9a1b6 u0 com.ss.android.ugc.aweme/com.ss.android.ugc.aweme.im.business.chat.root.ChatRoomActivity type=1 }',
            activityOutput:
                '  topResumedActivity=ActivityRecord{155276138 u0 com.ss.android.ugc.aweme/.im.business.chat.root.ChatRoomActivity t7953 d0}',
            expected: {
                ok: false,
                focusPackage: 'com.ss.android.ugc.aweme',
                resumedPackage: 'com.ss.android.ugc.aweme',
            },
        },
        {
            name: '通知栏覆盖 systemui',
            focusLine: '  mCurrentFocus=Window{com.android.systemui:568eca5 u0 NotificationShade type=2040 }',
            activityOutput:
                '  topResumedActivity=ActivityRecord{240089806 u0 com.dylan.orbit/.MainActivity t7949 d0}',
            expected: {
                ok: false,
                focusPackage: 'com.android.systemui',
                resumedPackage: 'com.dylan.orbit',
            },
        },
        {
            name: '顶部 Activity 是外部应用',
            focusLine:
                '  mCurrentFocus=Window{c7c9d14 u0 com.dylan.orbit/com.dylan.orbit.MainActivity type=1 }',
            activityOutput:
                '  topResumedActivity=ActivityRecord{155276138 u0 com.ss.android.ugc.aweme/.MainActivity t7953 d0}',
            expected: {
                ok: false,
                focusPackage: 'com.dylan.orbit',
                resumedPackage: 'com.ss.android.ugc.aweme',
            },
        },
        {
            name: '无法解析时 fail closed',
            focusLine: '',
            activityOutput: '',
            expected: {
                ok: false,
                focusPackage: null,
                resumedPackage: null,
            },
        },
    ];

    let failures = 0;

    for (const testCase of cases) {
        const result = evaluateForegroundGate(testCase);
        const passed =
            result.ok === testCase.expected.ok &&
            result.focusPackage === testCase.expected.focusPackage &&
            result.resumedPackage === testCase.expected.resumedPackage;

        if (passed) {
            console.log(`PASS ${testCase.name}`);
            continue;
        }

        failures += 1;
        console.error(`FAIL ${testCase.name}`);
        console.error(`  期望: ${JSON.stringify(testCase.expected)}`);
        console.error(
            `  实际: ${JSON.stringify({
                ok: result.ok,
                focusPackage: result.focusPackage,
                resumedPackage: result.resumedPackage,
            })}`,
        );
    }

    const boundsCases = [
        {
            name: 'bounds 合法',
            bounds: { x1: 0, y1: 0, x2: 100, y2: 100, centerX: 50, centerY: 50 },
            screen: { width: 1080, height: 2400 },
            expectedOk: true,
        },
        {
            name: '零面积 bounds 拒绝',
            bounds: { x1: 10, y1: 10, x2: 10, y2: 100, centerX: 10, centerY: 55 },
            screen: { width: 1080, height: 2400 },
            expectedOk: false,
        },
        {
            name: '反向 bounds 拒绝',
            bounds: { x1: 100, y1: 100, x2: 10, y2: 10, centerX: 55, centerY: 55 },
            screen: { width: 1080, height: 2400 },
            expectedOk: false,
        },
        {
            name: '中心点在屏幕外拒绝',
            bounds: { x1: -200, y1: 0, x2: -100, y2: 100, centerX: -150, centerY: 50 },
            screen: { width: 1080, height: 2400 },
            expectedOk: false,
        },
    ];

    for (const testCase of boundsCases) {
        const result = evaluateBounds(testCase.bounds, testCase.screen);

        if (result.ok === testCase.expectedOk) {
            console.log(`PASS ${testCase.name}`);
            continue;
        }

        failures += 1;
        console.error(`FAIL ${testCase.name}`);
        console.error(
            `  期望 ok=${testCase.expectedOk}, 实际 ok=${result.ok} (${result.reason ?? '无'})`,
        );
    }

    const parseCases = [
        {
            name: '参数: 带 -- 分隔符',
            args: ['--', 'tabs'],
            expectedPositional: ['tabs'],
            expectedOptions: {},
        },
        {
            name: '参数: 不带 -- 分隔符',
            args: ['tabs'],
            expectedPositional: ['tabs'],
            expectedOptions: {},
        },
        {
            name: '参数: --config 与 -- 分隔符',
            args: ['--config', 'cfg.json', '--', 'tabs'],
            expectedPositional: ['tabs'],
            expectedOptions: { config: 'cfg.json' },
        },
    ];

    for (const testCase of parseCases) {
        const result = parseArgs(testCase.args);
        const passed =
            JSON.stringify(result.positional) === JSON.stringify(testCase.expectedPositional) &&
            JSON.stringify(result.options) === JSON.stringify(testCase.expectedOptions);

        if (passed) {
            console.log(`PASS ${testCase.name}`);
            continue;
        }

        failures += 1;
        console.error(`FAIL ${testCase.name}`);
        console.error(
            `  期望: positional=${JSON.stringify(testCase.expectedPositional)} options=${JSON.stringify(testCase.expectedOptions)}`,
        );
        console.error(
            `  实际: positional=${JSON.stringify(result.positional)} options=${JSON.stringify(result.options)}`,
        );
    }

    const flowFixtures = [{ name: 'tabs' }, { name: 'following-groups' }];
    const selectionCases = [
        { name: '流程选择: 带 -- 只跑 tabs', args: ['--', 'tabs'] },
        { name: '流程选择: 不带 -- 只跑 tabs', args: ['tabs'] },
    ];

    for (const testCase of selectionCases) {
        const { positional } = parseArgs(testCase.args);
        const selected = selectFlows(flowFixtures, positional).map((flow) => flow.name);

        if (JSON.stringify(selected) === JSON.stringify(['tabs'])) {
            console.log(`PASS ${testCase.name}`);
            continue;
        }

        failures += 1;
        console.error(`FAIL ${testCase.name}`);
        console.error(`  期望: ["tabs"], 实际: ${JSON.stringify(selected)}`);
    }

    const launchCases = [
        {
            name: '启动深链: 默认端口',
            actual: createDevClientUrl(),
            expected: 'exp+orbit://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081',
        },
        {
            name: '启动深链: 自定义端口',
            actual: createDevClientUrl(9100),
            expected: 'exp+orbit://expo-development-client/?url=http%3A%2F%2Flocalhost%3A9100',
        },
    ];

    for (const testCase of launchCases) {
        if (testCase.actual === testCase.expected) {
            console.log(`PASS ${testCase.name}`);
            continue;
        }

        failures += 1;
        console.error(`FAIL ${testCase.name}`);
        console.error(`  期望: ${testCase.expected}`);
        console.error(`  实际: ${testCase.actual}`);
    }

    const stepEnvironmentCases = [
        {
            name: '步骤环境: 外部应用前台 + optional assertSelected 必须中止',
            focusLine:
                '  mCurrentFocus=Window{fd9a1b6 u0 com.ss.android.ugc.aweme/com.ss.android.ugc.aweme.im.business.chat.root.ChatRoomActivity type=1 }',
            activityOutput:
                '  topResumedActivity=ActivityRecord{155276138 u0 com.ss.android.ugc.aweme/.im.business.chat.root.ChatRoomActivity t7953 d0}',
            step: {
                action: 'assertSelected',
                id: 'following.filter.tab.group-10',
                optional: true,
            },
            anchorPresent: false,
            expectedOutcome: 'abort',
        },
        {
            name: '步骤环境: orbit 前台 + optional 锚点不存在 仍跳过',
            focusLine:
                '  mCurrentFocus=Window{c7c9d14 u0 com.dylan.orbit/com.dylan.orbit.MainActivity type=1 }',
            activityOutput:
                '  topResumedActivity=ActivityRecord{240089806 u0 com.dylan.orbit/.MainActivity t7949 d0}',
            step: {
                action: 'assertSelected',
                id: 'following.filter.tab.group-2',
                optional: true,
            },
            anchorPresent: false,
            expectedOutcome: 'skip',
        },
    ];

    for (const testCase of stepEnvironmentCases) {
        const result = resolveStepOutcome(testCase);

        if (result.outcome === testCase.expectedOutcome) {
            console.log(`PASS ${testCase.name}`);
            continue;
        }

        failures += 1;
        console.error(`FAIL ${testCase.name}`);
        console.error(`  期望: ${testCase.expectedOutcome}, 实际: ${result.outcome}`);
    }

    const totalCases =
        cases.length +
        boundsCases.length +
        parseCases.length +
        selectionCases.length +
        launchCases.length +
        stepEnvironmentCases.length;

    if (failures > 0) {
        throw new CheckError(`自检失败: ${failures}/${totalCases}`);
    }

    return `自检通过: ${totalCases}/${totalCases}`;
}

async function dumpUi() {
    ensureDevice();

    let lastDetail = '';

    for (let attempt = 1; attempt <= 3; attempt += 1) {
        // 固定路径在失败时会残留上一帧, 必须先删掉再 dump, 防止旧 XML 被当成当前界面.
        try {
            adb(['shell', 'rm', '-f', deviceDumpPath]);
        } catch (error) {
            lastDetail = error instanceof Error ? error.message : String(error);
        }

        try {
            const output = String(
                adb(['shell', 'uiautomator', 'dump', '--compressed', deviceDumpPath]),
            );
            lastDetail = output.trim();

            if (!/dumped\s+to/i.test(output)) {
                lastDetail = `uiautomator dump 未报告成功: ${output.trim() || '无输出'}`;
            } else {
                const xml = adb(['shell', 'cat', deviceDumpPath]);

                if (typeof xml === 'string' && xml.includes('<hierarchy')) {
                    return xml;
                }

                lastDetail = '读取到的内容不是 uiautomator XML.';
            }
        } catch (error) {
            lastDetail = error instanceof Error ? error.message : String(error);
        }

        if (attempt < 3) {
            await sleep(dumpRetryDelayMs);
        }
    }

    throw new CheckError('uiautomator dump 失败', [
        '已重试 3 次.',
        lastDetail || '没有可用输出.',
        '请确认手机已解锁, 屏幕已点亮, 且没有其他 uiautomator 进程占用.',
    ]);
}

function decodeXmlEntities(value) {
    return String(value)
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, decimal) => String.fromCodePoint(Number(decimal)))
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}

function parseBounds(raw) {
    const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(raw ?? '');

    if (!match) {
        return null;
    }

    const [x1, y1, x2, y2] = match.slice(1).map(Number);

    return {
        x1,
        y1,
        x2,
        y2,
        centerX: Math.round((x1 + x2) / 2),
        centerY: Math.round((y1 + y2) / 2),
    };
}

function parseNodes(xml) {
    const nodes = [];
    const nodePattern = /<node\b([^>]*?)\/?>/g;
    let nodeMatch;

    while ((nodeMatch = nodePattern.exec(xml)) !== null) {
        const attributes = {};
        const attributePattern = /([A-Za-z][A-Za-z0-9_-]*)="([^"]*)"/g;
        let attributeMatch;

        while ((attributeMatch = attributePattern.exec(nodeMatch[1])) !== null) {
            attributes[attributeMatch[1]] = decodeXmlEntities(attributeMatch[2]);
        }

        const boundsRaw = attributes.bounds ?? '';

        nodes.push({
            id: attributes['resource-id'] ?? '',
            text: attributes.text ?? '',
            contentDesc: attributes['content-desc'] ?? '',
            boundsRaw,
            bounds: parseBounds(boundsRaw),
            selected: attributes.selected === 'true',
            enabled: attributes.enabled === 'true',
            focused: attributes.focused === 'true',
            clickable: attributes.clickable === 'true',
        });
    }

    return nodes;
}

async function takeSnapshot() {
    const xml = await dumpUi();
    return { xml, nodes: parseNodes(xml) };
}

function isPrefixSpec(id) {
    return typeof id === 'string' && id.endsWith('*');
}

function formatSpec(id) {
    return isPrefixSpec(id) ? `${id} (前缀匹配)` : id;
}

function matchNodes(nodes, id) {
    if (isPrefixSpec(id)) {
        const prefix = id.slice(0, -1);
        return nodes.filter((node) => node.id.startsWith(prefix));
    }

    return nodes.filter((node) => node.id === id);
}

function countResourceIds(nodes) {
    return new Set(nodes.map((node) => node.id).filter(Boolean)).size;
}

function previewIds(nodes, limit = 5) {
    const ids = [...new Set(nodes.map((node) => node.id).filter(Boolean))];
    const shown = ids.slice(0, limit).join(', ');

    return ids.length > limit ? `${shown} 等 ${ids.length} 个` : shown;
}

function requireSingleNode(id, snapshot) {
    if (isPrefixSpec(id)) {
        throw new CheckError(`该操作不支持前缀匹配: ${id}`, [
            'tap/input 需要唯一节点, 请写完整 resource-id.',
        ]);
    }

    const matches = matchNodes(snapshot.nodes, id);

    if (matches.length === 0) {
        throw new CheckError(`找不到锚点: ${id}`, ['当前界面没有匹配的 resource-id.'], snapshot);
    }

    if (matches.length > 1) {
        throw new CheckError(`锚点不唯一: ${id}`, [
            ...matches.map((node) => `- ${node.id} bounds=${node.boundsRaw}`),
        ], snapshot);
    }

    return matches[0];
}

function requireMatchNodes(id, snapshot) {
    const matches = matchNodes(snapshot.nodes, id);

    if (matches.length === 0) {
        throw new CheckError(`断言失败: 期望存在 ${formatSpec(id)}`, [
            '当前界面没有匹配的 resource-id.',
        ], snapshot);
    }

    return matches;
}

function requireBounds(node, id) {
    if (!node.bounds) {
        throw new CheckError(`节点 bounds 无法解析: ${id}`, [
            `bounds=${JSON.stringify(node.boundsRaw)}`,
        ]);
    }

    const screen = getScreenSize();
    const result = evaluateBounds(node.bounds, screen);

    if (!result.ok) {
        throw new CheckError(`${result.reason}: ${id}`, [
            `bounds=${JSON.stringify(node.boundsRaw)} center=(${node.bounds.centerX}, ${node.bounds.centerY})`,
            `screen=${screen.width}x${screen.height}`,
            result.reason === '节点 bounds 面积无效'
                ? '零面积或反向 bounds 会导致点击落在非法坐标, 已中止.'
                : '节点中心点不可点击, 已中止.',
        ]);
    }

    return node.bounds;
}

function evaluateBounds(bounds, screen) {
    if (!bounds) {
        return { ok: false, reason: '节点 bounds 无法解析' };
    }

    if (bounds.x2 <= bounds.x1 || bounds.y2 <= bounds.y1) {
        return { ok: false, reason: '节点 bounds 面积无效' };
    }

    if (
        bounds.centerX < 0 ||
        bounds.centerX >= screen.width ||
        bounds.centerY < 0 ||
        bounds.centerY >= screen.height
    ) {
        return { ok: false, reason: '节点中心点不在屏幕内' };
    }

    return { ok: true };
}

function assertExists(id, snapshot) {
    const matches = requireMatchNodes(id, snapshot);

    return `存在 ${matches.length} 个匹配节点: ${previewIds(matches)}`;
}

function assertNotExists(id, snapshot) {
    const matches = matchNodes(snapshot.nodes, id);

    if (matches.length > 0) {
        throw new CheckError(`断言失败: 期望不存在 ${formatSpec(id)}`, [
            ...matches.map(
                (node) => `- ${node.id} bounds=${node.boundsRaw} text=${JSON.stringify(node.text)}`,
            ),
        ], snapshot);
    }

    return '不存在, 符合预期';
}

function assertSelected(id, snapshot) {
    const matches = requireMatchNodes(id, snapshot);
    const selected = matches.filter((node) => node.selected);

    if (selected.length === 1) {
        return `selected=true: ${selected[0].id}`;
    }

    if (selected.length === 0) {
        throw new CheckError(`断言失败: 期望 ${formatSpec(id)} 处于选中状态`, [
            ...matches.map(
                (node) => `- ${node.id} selected=false bounds=${node.boundsRaw} text=${JSON.stringify(node.text)}`,
            ),
        ], snapshot);
    }

    throw new CheckError(`断言失败: 期望 ${formatSpec(id)} 只有一个节点 selected=true`, [
        ...selected.map((node) => `- ${node.id} bounds=${node.boundsRaw}`),
    ], snapshot);
}

function assertEnabled(id, snapshot) {
    const matches = requireMatchNodes(id, snapshot);
    const disabled = matches.filter((node) => !node.enabled);

    if (disabled.length === 0) {
        return `enabled=true: ${previewIds(matches)}`;
    }

    throw new CheckError(`断言失败: 期望 ${formatSpec(id)} 处于 enabled 状态`, [
        ...disabled.map((node) => `- ${node.id} enabled=false bounds=${node.boundsRaw}`),
    ], snapshot);
}

function assertText(id, expected, snapshot) {
    if (typeof expected !== 'string' || expected.length === 0) {
        throw new CheckError('assertText 需要非空期望文本', [
            '用法: assertText <id> <期望包含的文本>',
        ]);
    }

    const matches = requireMatchNodes(id, snapshot);

    if (matches.some((node) => node.text.includes(expected))) {
        return `text 包含 ${JSON.stringify(expected)}: ${previewIds(matches)}`;
    }

    throw new CheckError(
        `断言失败: 期望 ${formatSpec(id)} 文本包含 ${JSON.stringify(expected)}`,
        matches.map(
            (node) => `- ${node.id} text=${JSON.stringify(node.text)} content-desc=${JSON.stringify(node.contentDesc)}`,
        ),
        snapshot,
    );
}

function isTimeout(error) {
    return error instanceof CheckError && error.kind === 'timeout';
}

async function waitFor(id, { timeoutMs = defaultTimeoutMs, gone = false } = {}) {
    const startedAt = Date.now();
    let snapshot = null;

    while (true) {
        snapshot = await takeSnapshot();
        const matched = matchNodes(snapshot.nodes, id).length > 0;

        if (gone ? !matched : matched) {
            return { snapshot, elapsedMs: Date.now() - startedAt, matched };
        }

        if (Date.now() - startedAt >= timeoutMs) {
            const error = new CheckError(
                gone
                    ? `等待超时: ${formatSpec(id)} 没有消失`
                    : `等待超时: ${formatSpec(id)} 没有出现`,
                [
                    `已等待 ${Date.now() - startedAt}ms (超时 ${timeoutMs}ms).`,
                    `当前界面 resource-id 数量: ${countResourceIds(snapshot.nodes)}.`,
                ],
                snapshot,
            );
            error.kind = 'timeout';
            throw error;
        }

        await sleep(pollIntervalMs);
    }
}

function editDistance(left, right) {
    if (left === right) {
        return 0;
    }

    if (left.length === 0) {
        return right.length;
    }

    if (right.length === 0) {
        return left.length;
    }

    let previous = Array.from({ length: right.length + 1 }, (_, index) => index);

    for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
        const current = [leftIndex];

        for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
            const substitutionCost = left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1;
            current[rightIndex] = Math.min(
                previous[rightIndex] + 1,
                current[rightIndex - 1] + 1,
                previous[rightIndex - 1] + substitutionCost,
            );
        }

        previous = current;
    }

    return previous[right.length];
}

function findNearestIds(nodes, spec, limit = 8) {
    const target = isPrefixSpec(spec) ? spec.slice(0, -1) : spec;
    const ids = [...new Set(nodes.map((node) => node.id).filter(Boolean))];

    return ids
        .map((id) => ({ id, distance: editDistance(id, target) }))
        .sort((left, right) => left.distance - right.distance || left.id.localeCompare(right.id))
        .slice(0, limit)
        .map((item) => item.id);
}

function captureScreenshot(path) {
    try {
        const buffer = execFileSync('adb', ['exec-out', 'screencap', '-p'], {
            maxBuffer: screenshotMaxBuffer,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        writeFileSync(path, buffer);
        return path;
    } catch (error) {
        console.error(`  ! 截图失败: ${error instanceof Error ? error.message : String(error)}`);
        return null;
    }
}

async function saveFailureArtifacts(label, error) {
    if (!preflightPassed) {
        return [];
    }

    mkdirSync(runDir, { recursive: true });

    const artifacts = [];
    let xml = error.context?.xml ?? null;

    if (!xml) {
        try {
            xml = await dumpUi();
        } catch (dumpError) {
            console.error(
                `  ! 失败时重新 dump 也失败了: ${dumpError instanceof Error ? dumpError.message : String(dumpError)}`,
            );
        }
    }

    if (xml) {
        const dumpPath = join(runDir, `${label}-fail-dump.xml`);
        writeFileSync(dumpPath, xml);
        artifacts.push(dumpPath);
    }

    const screenshotPath = join(runDir, `${label}-fail.png`);
    const savedScreenshot = captureScreenshot(screenshotPath);

    if (savedScreenshot) {
        artifacts.push(savedScreenshot);
    }

    return artifacts;
}

function padStep(index) {
    return String(index + 1).padStart(2, '0');
}

function describeStep(step) {
    const parts = [step.action];

    if (step.id) {
        parts.push(step.id);
    }

    if (typeof step.text === 'string') {
        parts.push(JSON.stringify(step.text));
    }

    if (step.direction) {
        parts.push(step.direction);
    }

    return parts.join(' ');
}

function getScreenSize() {
    if (screenSize) {
        return screenSize;
    }

    const output = adb(['shell', 'wm', 'size']);
    const matches = [...String(output).matchAll(/(\d+)x(\d+)/g)];

    if (matches.length === 0) {
        throw new CheckError('无法读取屏幕分辨率', [String(output).trim()]);
    }

    const [, width, height] = matches[matches.length - 1];
    screenSize = { width: Number(width), height: Number(height) };

    return screenSize;
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function quoteShell(value) {
    return `'${value.replace(/'/g, `'\\''`)}'`;
}

function escapeInputText(text) {
    // Android input text 用 %s 表示空格, 其余字符交给远端 shell 的单引号包裹.
    return text.replace(/ /g, '%s');
}

async function performSwipe({ id = null, direction, distance, duration = 300 }) {
    if (!swipeDirections.has(direction)) {
        throw new CheckError(`不支持的滑动方向: ${String(direction)}`, [
            '支持: up, down, left, right.',
        ]);
    }

    const screen = getScreenSize();
    let anchorX = Math.round(screen.width / 2);
    let anchorY = Math.round(screen.height / 2);
    let maxTravel = Math.min(screen.width, screen.height);

    if (id) {
        const snapshot = await takeSnapshot();
        const matches = matchNodes(snapshot.nodes, id);

        if (matches.length === 0) {
            throw new CheckError(`找不到滑动起点: ${formatSpec(id)}`, [
                '当前界面没有匹配的 resource-id.',
            ], snapshot);
        }

        const bounds = requireBounds(matches[0], id);
        anchorX = bounds.centerX;
        anchorY = bounds.centerY;
        maxTravel =
            direction === 'up' || direction === 'down'
                ? bounds.y2 - bounds.y1
                : bounds.x2 - bounds.x1;
    }

    const requestedDistance = Number(distance);
    const travel =
        Number.isFinite(requestedDistance) && requestedDistance > 0
            ? Math.round(requestedDistance)
            : Math.max(200, Math.round(maxTravel * (id ? 0.6 : 0.35)));
    const half = Math.round(travel / 2);
    const vectors = {
        up: [0, -1],
        down: [0, 1],
        left: [-1, 0],
        right: [1, 0],
    };
    const [vectorX, vectorY] = vectors[direction];
    const startX = clamp(anchorX - vectorX * half, 0, screen.width - 1);
    const startY = clamp(anchorY - vectorY * half, 0, screen.height - 1);
    const endX = clamp(anchorX + vectorX * half, 0, screen.width - 1);
    const endY = clamp(anchorY + vectorY * half, 0, screen.height - 1);
    const requestedDuration = Number(duration);
    const swipeDuration =
        Number.isFinite(requestedDuration) && requestedDuration > 0
            ? Math.round(requestedDuration)
            : 300;

    ensureForegroundTarget(`swipe ${direction}${id ? ` from ${id}` : ''}`);
    adb(['shell', `input swipe ${startX} ${startY} ${endX} ${endY} ${swipeDuration}`]);

    return `滑动 ${direction} (${startX},${startY}) -> (${endX},${endY}), ${swipeDuration}ms${id ? `, 起点 ${id}` : ''}`;
}

async function waitForFocus(id, timeoutMs) {
    const startedAt = Date.now();
    let snapshot = await takeSnapshot();

    while (true) {
        const matches = matchNodes(snapshot.nodes, id);

        if (matches.some((node) => node.focused)) {
            return { focused: true, snapshot };
        }

        if (Date.now() - startedAt >= timeoutMs) {
            return { focused: false, snapshot };
        }

        await sleep(focusPollIntervalMs);
        snapshot = await takeSnapshot();
    }
}

async function performInput(id, text) {
    if (typeof text !== 'string' || text.length === 0) {
        throw new CheckError('输入内容为空', ['用法: input <id> <text>']);
    }

    if (/[\r\n]/.test(text)) {
        throw new CheckError('input 不支持换行', ['请一次输入单行文本.']);
    }

    const snapshot = await takeSnapshot();
    const node = requireSingleNode(id, snapshot);
    const bounds = requireBounds(node, id);

    ensureForegroundTarget(`input ${id}`);
    adb(['shell', 'input', 'tap', String(bounds.centerX), String(bounds.centerY)]);

    const focusResult = await waitForFocus(id, focusTimeoutMs);

    if (!focusResult.focused) {
        throw new CheckError(`输入框没有获得焦点: ${id}`, [
            `已点击该锚点, 但 ${focusTimeoutMs}ms 内 focused 没有变为 true.`,
            '请确认目标节点是 TextInput, 并且键盘已正常弹出.',
        ], focusResult.snapshot);
    }

    ensureForegroundTarget(`input text ${id}`);
    adb(['shell', `input text ${quoteShell(escapeInputText(text))}`]);

    return `点击 ${id}: bounds=${node.boundsRaw} -> center=(${bounds.centerX}, ${bounds.centerY}); 输入 ${JSON.stringify(text)}`;
}

function loadConfig(configPath) {
    let raw;

    try {
        raw = readFileSync(configPath, 'utf8');
    } catch (error) {
        throw new CheckError(`读取流程配置失败: ${relativePath(configPath)}`, [
            error instanceof Error ? error.message : String(error),
        ]);
    }

    let config;

    try {
        config = JSON.parse(raw);
    } catch (error) {
        throw new CheckError('流程配置不是合法 JSON', [
            error instanceof Error ? error.message : String(error),
        ]);
    }

    if (!config || !Array.isArray(config.flows) || config.flows.length === 0) {
        throw new CheckError('流程配置缺少 flows 数组', [
            `配置文件: ${relativePath(configPath)}`,
        ]);
    }

    for (const flow of config.flows) {
        if (typeof flow.name !== 'string' || !/^[a-z0-9-]+$/.test(flow.name)) {
            throw new CheckError(`流程 name 不合规: ${JSON.stringify(flow.name)}`, [
                '只允许小写字母, 数字和连字符.',
            ]);
        }

        if (!Array.isArray(flow.steps) || flow.steps.length === 0) {
            throw new CheckError(`流程 ${flow.name} 没有 steps`);
        }

        flow.steps.forEach((step, index) => validateStep(flow, step, index));
    }

    return config;
}

function validateStep(flow, step, index) {
    const where = `${flow.name} 第 ${index + 1} 步`;

    if (!step || typeof step !== 'object' || Array.isArray(step)) {
        throw new CheckError(`${where}: 步骤必须是对象`);
    }

    if (!anchorActions.has(step.action)) {
        throw new CheckError(`${where}: 不支持的动作 ${JSON.stringify(step.action)}`, [
            `支持: ${[...anchorActions].join(', ')}`,
        ]);
    }

    const needsId = step.action !== 'swipe' && step.action !== 'dump';

    if (needsId && (typeof step.id !== 'string' || step.id.length === 0)) {
        throw new CheckError(`${where}: 动作 ${step.action} 需要 id`);
    }

    if (step.id && step.action === 'tap' && isPrefixSpec(step.id)) {
        throw new CheckError(`${where}: tap 不支持前缀匹配`, [
            '请写完整 resource-id.',
        ]);
    }

    if ((step.action === 'assertText' || step.action === 'input') && typeof step.text !== 'string') {
        throw new CheckError(`${where}: 动作 ${step.action} 需要 text`);
    }

    if (step.action === 'swipe') {
        if (!swipeDirections.has(step.direction)) {
            throw new CheckError(`${where}: swipe 需要 direction`, [
                '支持: up, down, left, right.',
            ]);
        }
    }

    if (step.action === 'dump' && step.name !== undefined && !/^[a-z0-9-]+$/.test(step.name)) {
        throw new CheckError(`${where}: dump 的 name 只允许小写字母, 数字和连字符`);
    }

    if (step.timeoutMs !== undefined) {
        const timeoutMs = Number(step.timeoutMs);

        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
            throw new CheckError(`${where}: timeoutMs 必须是正数`);
        }
    }
}

async function precheckAnchorStep(step, timeoutMs, skippedIds) {
    if (step.action === 'assertNotExists') {
        return {};
    }

    if (!step.optional) {
        return {};
    }

    if (skippedIds.has(step.id)) {
        return { skip: true, reason: `此前已确认 ${step.id} 不在当前界面` };
    }

    try {
        const snapshot = (await waitFor(step.id, { timeoutMs })).snapshot;

        return { snapshot };
    } catch (error) {
        if (isTimeout(error)) {
            skippedIds.add(step.id);

            return {
                skip: true,
                reason: `等待 ${timeoutMs}ms 仍未出现, 按 optional 跳过`,
            };
        }

        throw error;
    }
}

async function executeStep(flow, step, index, skippedIds) {
    ensureStepForeground(step);

    const timeoutMs =
        step.timeoutMs !== undefined
            ? Number(step.timeoutMs)
            : step.optional
              ? optionalTimeoutMs
              : defaultTimeoutMs;

    if (step.action === 'waitFor') {
        try {
            const result = await waitFor(step.id, { timeoutMs });

            return { message: `${formatSpec(step.id)} 已出现, 用时 ${result.elapsedMs}ms` };
        } catch (error) {
            if (step.optional && isTimeout(error)) {
                skippedIds.add(step.id);

                return { skipped: true, reason: `等待 ${timeoutMs}ms 仍未出现` };
            }

            throw error;
        }
    }

    if (step.action === 'waitGone') {
        try {
            const result = await waitFor(step.id, { timeoutMs, gone: true });

            return { message: `${formatSpec(step.id)} 已消失, 用时 ${result.elapsedMs}ms` };
        } catch (error) {
            if (step.optional && isTimeout(error)) {
                return { skipped: true, reason: `等待 ${timeoutMs}ms 仍存在` };
            }

            throw error;
        }
    }

    if (step.action === 'dump') {
        const snapshot = await takeSnapshot();
        const name = step.name ?? 'dump';
        const path = join(runDir, `${flow.name}-${padStep(index)}-${name}-dump.xml`);

        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, snapshot.xml);

        return {
            message: `已保存 ${relativePath(path)} (${countResourceIds(snapshot.nodes)} 个 resource-id)`,
        };
    }

    if (step.action === 'swipe') {
        const targetId = step.id ?? null;

        if (step.optional && targetId) {
            if (skippedIds.has(targetId)) {
                return { skipped: true, reason: `此前已确认 ${targetId} 不在当前界面` };
            }

            const snapshot = await takeSnapshot();

            if (matchNodes(snapshot.nodes, targetId).length === 0) {
                skippedIds.add(targetId);

                return { skipped: true, reason: `当前界面没有 ${targetId}` };
            }
        }

        const message = await performSwipe({
            id: targetId,
            direction: step.direction,
            distance: step.distance,
            duration: step.duration,
        });

        return { message };
    }

    const precheck = await precheckAnchorStep(step, timeoutMs, skippedIds);

    if (precheck.skip) {
        return { skipped: true, reason: precheck.reason };
    }

    switch (step.action) {
        case 'tap': {
            const snapshot = precheck.snapshot ?? (await takeSnapshot());
            const node = requireSingleNode(step.id, snapshot);
            const bounds = requireBounds(node, step.id);

            ensureForegroundTarget(`tap ${step.id}`);
            adb(['shell', 'input', 'tap', String(bounds.centerX), String(bounds.centerY)]);

            return {
                message: `点击 ${step.id}: bounds=${node.boundsRaw} -> center=(${bounds.centerX}, ${bounds.centerY})`,
            };
        }
        case 'input':
            return { message: await performInput(step.id, step.text) };
        case 'assertExists': {
            const snapshot = precheck.snapshot ?? (await takeSnapshot());

            return { message: assertExists(step.id, snapshot) };
        }
        case 'assertNotExists': {
            const snapshot = await takeSnapshot();

            return { message: assertNotExists(step.id, snapshot) };
        }
        case 'assertSelected': {
            const snapshot = precheck.snapshot ?? (await takeSnapshot());

            return { message: assertSelected(step.id, snapshot) };
        }
        case 'assertText': {
            const snapshot = precheck.snapshot ?? (await takeSnapshot());

            return { message: assertText(step.id, step.text, snapshot) };
        }
        case 'assertEnabled': {
            const snapshot = precheck.snapshot ?? (await takeSnapshot());

            return { message: assertEnabled(step.id, snapshot) };
        }
        default:
            throw new CheckError(`不支持的动作: ${step.action}`);
    }
}

async function reportStepFailure(flow, step, index, error) {
    if (!(error instanceof CheckError)) {
        return;
    }

    const label = `${flow.name}-${padStep(index)}-${step.action}`;
    const nearest = error.context?.nodes ? findNearestIds(error.context.nodes, step.id ?? '') : [];

    console.error(`\n✗ 流程 ${flow.title ?? flow.name} 第 ${index + 1} 步失败: ${describeStep(step)}`);
    console.error(`  ${error.message}`);

    for (const detail of error.details ?? []) {
        console.error(`  ${detail}`);
    }

    if (nearest.length > 0) {
        console.error('  当前界面最接近的 resource-id:');
        for (const id of nearest) {
            console.error(`    ${id}`);
        }
    }

    const artifacts = await saveFailureArtifacts(label, error);

    for (const artifact of artifacts) {
        console.error(`  失败产物: ${relativePath(artifact)}`);
    }

    error.reported = true;
}

async function runFlow(flow) {
    console.log(`\n▶ ${flow.title ?? flow.name} (${flow.name})`);

    const skipped = [];
    const skippedIds = new Set();

    for (let index = 0; index < flow.steps.length; index += 1) {
        const step = flow.steps[index];

        if (step.note) {
            console.log(`  · ${step.note}`);
        }

        let result;

        try {
            result = await executeStep(flow, step, index, skippedIds);
        } catch (error) {
            const stepError =
                error instanceof CheckError
                    ? error
                    : new CheckError(
                          `未预期错误: ${error instanceof Error ? error.message : String(error)}`,
                          [
                              error instanceof Error
                                  ? (error.stack ?? error.message)
                                  : String(error),
                          ],
                      );

            await reportStepFailure(flow, step, index, stepError);
            throw stepError;
        }

        if (result.skipped) {
            skipped.push({ index, step, reason: result.reason });
            console.log(`  - 步骤 ${index + 1} ${describeStep(step)} 跳过: ${result.reason}`);
        } else {
            console.log(`  ✓ 步骤 ${index + 1} ${describeStep(step)}: ${result.message}`);
        }
    }

    return { skipped };
}

async function commandRun(positional, options) {
    const configPath = typeof options.config === 'string' ? resolve(options.config) : defaultConfigPath;
    const config = loadConfig(configPath);
    const requestedFlowNames = positional;
    const flows = selectFlows(config.flows, requestedFlowNames);

    if (flows.length === 0) {
        throw new CheckError(`没有匹配的流程: ${requestedFlowNames.join(', ')}`, [
            `可用流程: ${config.flows.map((flow) => flow.name).join(', ')}`,
        ]);
    }

    const summaries = [];

    for (const flow of flows) {
        summaries.push({ flow, ...(await runFlow(flow)) });
    }

    console.log('\n冒烟完成');

    for (const summary of summaries) {
        const skippedText =
            summary.skipped.length === 0
                ? '通过'
                : `通过, ${summary.skipped.length} 个 optional 步骤跳过`;

        console.log(`  ${summary.flow.name}: ${skippedText}`);

        for (const skipped of summary.skipped) {
            console.log(
                `    - 第 ${skipped.index + 1} 步 ${describeStep(skipped.step)}: ${skipped.reason}`,
            );
        }
    }

    if (summaries.some((summary) => summary.skipped.length > 0)) {
        console.log(
            '  提醒: skipped 只说明锚点不在当前 orbit 界面, 不代表流程失败; 若怀疑环境异常请重跑或看 dump.',
        );
    }

    return null;
}

async function commandDump(options) {
    const stepName = typeof options.step === 'string' ? options.step : 'manual';

    if (!/^[a-z0-9-]+$/.test(stepName)) {
        throw new CheckError('--step 只允许小写字母, 数字和连字符');
    }

    const snapshot = await takeSnapshot();
    const path = join(runDir, `${stepName}-dump.xml`);

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, snapshot.xml);

    return `已保存 ${relativePath(path)}, 当前 ${countResourceIds(snapshot.nodes)} 个 resource-id`;
}

async function commandList() {
    const snapshot = await takeSnapshot();
    const ids = [...new Set(snapshot.nodes.map((node) => node.id).filter(Boolean))].sort();

    if (ids.length === 0) {
        console.log('当前界面没有 resource-id.');
    } else {
        for (const id of ids) {
            console.log(id);
        }
    }

    return `共 ${ids.length} 个 resource-id`;
}

async function commandLaunch() {
    ensureDevice();

    adb(['reverse', `tcp:${metroPort}`, `tcp:${metroPort}`]);
    adb([
        'shell',
        'am',
        'start',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        createDevClientUrl(),
        targetPackage,
    ]);

    await waitForForegroundTarget('launch');

    console.log('✓ 已通过 dev client 深链拉起 orbit, Metro 端口转发已完成');
    console.log('接下来可运行 corepack pnpm device:smoke');

    return null;
}

async function commandTap(id) {
    const snapshot = await takeSnapshot();
    const node = requireSingleNode(id, snapshot);
    const bounds = requireBounds(node, id);

    ensureForegroundTarget(`tap ${id}`);
    adb(['shell', 'input', 'tap', String(bounds.centerX), String(bounds.centerY)]);

    return `点击 ${id}: bounds=${node.boundsRaw} -> center=(${bounds.centerX}, ${bounds.centerY})`;
}

async function commandWaitFor(id, options, gone) {
    const timeoutMs = parseTimeoutOption(options);
    const result = await waitFor(id, { timeoutMs, gone });

    return gone
        ? `${formatSpec(id)} 已消失, 用时 ${result.elapsedMs}ms`
        : `${formatSpec(id)} 已出现, 用时 ${result.elapsedMs}ms`;
}

async function commandAssertExists(id) {
    const snapshot = await takeSnapshot();

    return assertExists(id, snapshot);
}

async function commandAssertNotExists(id) {
    const snapshot = await takeSnapshot();

    return assertNotExists(id, snapshot);
}

async function commandAssertSelected(id) {
    const snapshot = await takeSnapshot();

    return assertSelected(id, snapshot);
}

async function commandAssertEnabled(id) {
    const snapshot = await takeSnapshot();

    return assertEnabled(id, snapshot);
}

async function commandAssertText(id, expected) {
    const snapshot = await takeSnapshot();

    return assertText(id, expected, snapshot);
}

async function commandInput(id, text) {
    return performInput(id, text);
}

async function commandSwipe(positional, options) {
    const first = positional[0];
    const second = positional[1];
    const isDirectionTarget = swipeDirections.has(first);
    const id = isDirectionTarget ? null : first;
    const direction = isDirectionTarget ? first : second;

    return performSwipe({
        id,
        direction,
        distance: options.distance,
        duration: options.duration,
    });
}

function parseTimeoutOption(options) {
    if (options.timeout === undefined) {
        return defaultTimeoutMs;
    }

    const timeoutMs = Number(options.timeout);

    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        throw new CheckError('--timeout 必须是正数');
    }

    return Math.round(timeoutMs);
}

function parseArgs(argv) {
    const positional = [];
    const options = {};

    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];

        if (argument === '--') {
            // pnpm 会把调用方的 `--` 原样转发给脚本, 这里跳过, 不能当成空名选项.
            continue;
        }

        if (argument.startsWith('--')) {
            const key = argument.slice(2);
            const next = argv[index + 1];

            if (next === undefined || next.startsWith('--')) {
                options[key] = true;
            } else {
                options[key] = next;
                index += 1;
            }
        } else {
            positional.push(argument);
        }
    }

    return { positional, options };
}

function selectFlows(flows, requested) {
    return requested.length > 0
        ? flows.filter((flow) => requested.includes(flow.name))
        : flows;
}

function requireArg(value, message) {
    if (typeof value !== 'string' || value.length === 0) {
        throw new CheckError(message);
    }

    return value;
}

async function reportCommandFailure(name, targetId, error) {
    console.error(`✗ ${name} 失败: ${error.message}`);

    for (const detail of error.details ?? []) {
        console.error(`  ${detail}`);
    }

    if (targetId && error.context?.nodes) {
        const nearest = findNearestIds(error.context.nodes, targetId);

        if (nearest.length > 0) {
            console.error('  当前界面最接近的 resource-id:');
            for (const id of nearest) {
                console.error(`    ${id}`);
            }
        }
    }

    const artifacts = await saveFailureArtifacts(`command-${name}`, error);

    for (const artifact of artifacts) {
        console.error(`  失败产物: ${relativePath(artifact)}`);
    }
}

async function runCommand(name, targetId, action) {
    try {
        const message = await action();

        if (message) {
            console.log(`✓ ${message}`);
        }
    } catch (error) {
        const commandError =
            error instanceof CheckError
                ? error
                : new CheckError(
                      `未预期错误: ${error instanceof Error ? error.message : String(error)}`,
                      [
                          error instanceof Error
                              ? (error.stack ?? error.message)
                              : String(error),
                      ],
                  );

        if (!commandError.reported) {
            await reportCommandFailure(name, targetId, commandError);
            commandError.reported = true;
        }

        throw commandError;
    }
}

function printUsage() {
    console.log(`用法: node scripts/device-check.mjs <命令> [参数]

命令:
  run [流程名...] [--config <path>]     运行 scripts/device-smoke.json 中的流程
  launch                                转发 8081 并用 dev client 深链拉起 orbit, 连接本机 Metro
  list                                  打印当前界面全部 resource-id
  dump [--step <name>]                  保存当前界面 XML 到 artifacts/<run-id>/<name>-dump.xml
  tap <id>                              按锚点点击
  input <id> <text...>                  点击输入框聚焦后输入文本 (仅可靠支持 ASCII)
  swipe <up|down|left|right>            从屏幕中心滑动
  swipe <id> <up|down|left|right>       从锚点中心滑动, 可加 --distance <px> --duration <ms>
  waitFor <id> [--timeout <ms>]         轮询等待锚点出现
  waitGone <id> [--timeout <ms>]        轮询等待锚点消失
  assertExists <id>                     断言锚点存在
  assertNotExists <id>                  断言锚点不存在
  assertSelected <id>                   断言 matched 节点中恰有一个 selected=true
  assertText <id> <text...>             断言节点 text 包含期望文本
  assertEnabled <id>                    断言节点 enabled=true
  self-test                             前台包名校验, bounds 判定, 参数解析, 流程选择, 启动深链与步骤环境的内存自检 (不访问设备)

id 以 * 结尾表示前缀匹配 (例如 following.list.item.*), tap/input 不支持前缀.
运行前请先启动 Metro, 再执行 corepack pnpm device:launch 完成端口转发并用 dev client 深链连接 orbit.
每次 tap/input/swipe 前都会校验前台包名, 不是 com.dylan.orbit 时立即中止.`);
}

function isHelpCommand(command) {
    return command === '--help' || command === '-h' || command === 'help';
}

async function main() {
    const [, , command, ...rest] = process.argv;

    if (!command || isHelpCommand(command)) {
        printUsage();
        return;
    }

    const { positional, options } = parseArgs(rest);

    switch (command) {
        case 'run':
            return runCommand('run', null, () => commandRun(positional, options));
        case 'launch':
            return runCommand('launch', null, commandLaunch);
        case 'list':
            return runCommand('list', null, commandList);
        case 'dump':
            return runCommand('dump', null, () => commandDump(options));
        case 'tap': {
            const id = requireArg(positional[0], '用法: tap <id>');
            return runCommand('tap', id, () => commandTap(id));
        }
        case 'input': {
            const id = requireArg(positional[0], '用法: input <id> <text...>');
            const text = requireArg(positional.slice(1).join(' '), '用法: input <id> <text...>');
            return runCommand('input', id, () => commandInput(id, text));
        }
        case 'swipe': {
            const targetId = positional[0] && !swipeDirections.has(positional[0]) ? positional[0] : null;
            return runCommand('swipe', targetId, () => commandSwipe(positional, options));
        }
        case 'waitFor': {
            const id = requireArg(positional[0], '用法: waitFor <id> [--timeout <ms>]');
            return runCommand('waitFor', id, () => commandWaitFor(id, options, false));
        }
        case 'waitGone': {
            const id = requireArg(positional[0], '用法: waitGone <id> [--timeout <ms>]');
            return runCommand('waitGone', id, () => commandWaitFor(id, options, true));
        }
        case 'assertExists': {
            const id = requireArg(positional[0], '用法: assertExists <id>');
            return runCommand('assertExists', id, () => commandAssertExists(id));
        }
        case 'assertNotExists': {
            const id = requireArg(positional[0], '用法: assertNotExists <id>');
            return runCommand('assertNotExists', id, () => commandAssertNotExists(id));
        }
        case 'assertSelected': {
            const id = requireArg(positional[0], '用法: assertSelected <id>');
            return runCommand('assertSelected', id, () => commandAssertSelected(id));
        }
        case 'assertText': {
            const id = requireArg(positional[0], '用法: assertText <id> <text...>');
            const text = requireArg(
                positional.slice(1).join(' '),
                '用法: assertText <id> <text...>',
            );
            return runCommand('assertText', id, () => commandAssertText(id, text));
        }
        case 'assertEnabled': {
            const id = requireArg(positional[0], '用法: assertEnabled <id>');
            return runCommand('assertEnabled', id, () => commandAssertEnabled(id));
        }
        case 'self-test':
            return runCommand('self-test', null, async () => runSelfTest());
        default:
            throw new CheckError(`未知命令: ${command}`, [
                '运行 node scripts/device-check.mjs --help 查看用法.',
            ]);
    }
}

async function entry() {
    try {
        await main();
    } catch (error) {
        if (error instanceof CheckError) {
            if (!error.reported) {
                console.error(`✗ ${error.message}`);

                for (const detail of error.details ?? []) {
                    console.error(`  ${detail}`);
                }
            }
        } else {
            console.error('✗ 未预期错误');
            console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
        }

        process.exitCode = 1;
    }
}

entry();
