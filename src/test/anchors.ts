export const ANCHOR_MODULES = [
    'shell',
    'auth',
    'navigation',
    'following',
    'favorites',
    'watchlater',
    'search',
    'video',
    'me',
    'settings',
] as const;

export const ANCHOR_CONTROL_TYPES = [
    'button',
    'field',
    'tab',
    'switch',
    'card',
    'item',
    'list',
    'grid',
    'text',
    'header',
    'sheet',
    'dialog',
    'empty',
    'scroll',
] as const;

export const ANCHOR_FUNCTION_SOURCE = '[a-z][a-z0-9]*';
export const ANCHOR_BUSINESS_KEY_SOURCE = '[a-z0-9][a-z0-9_-]*';

// 导航页签是唯一不带 function 段的例外, 由 NAVIGATION_TAB_ANCHOR_IDS 单独登记.
export const ANCHOR_ID_SOURCE =
    '^(?:shell|auth|navigation|following|favorites|watchlater|search|video|me|settings)\\.(?:[a-z][a-z0-9]*)\\.(?:button|field|tab|switch|card|item|list|grid|text|header|sheet|dialog|empty|scroll)(?:\\.(?:[a-z0-9][a-z0-9_-]*))?$';

export const ANCHOR_ID_PATTERN = new RegExp(ANCHOR_ID_SOURCE);

export const NAVIGATION_TAB_ANCHOR_IDS = [
    'navigation.tab.home',
    'navigation.tab.favorites',
    'navigation.tab.watchlater',
] as const;

export type AnchorModule = (typeof ANCHOR_MODULES)[number];
export type AnchorControlType = (typeof ANCHOR_CONTROL_TYPES)[number];

export type ParsedAnchorId = {
    module: AnchorModule;
    functionName: string;
    controlType: AnchorControlType;
    businessKey?: string;
    isNavigationTab: boolean;
};

export class AnchorIdError extends Error {
    readonly value: unknown;

    constructor(value: unknown) {
        super(`锚点 id 不符合规范: ${String(value)}`);
        this.name = 'AnchorIdError';
        this.value = value;
    }
}

// 业务 key 来自 bvid/dynamicId 等运行时值, 统一转小写后再拼进锚点.
export function anchorKey(value: string | number): string {
    return String(value).toLowerCase();
}

export function parseAnchorId(id: string): ParsedAnchorId | null {
    if ((NAVIGATION_TAB_ANCHOR_IDS as readonly string[]).includes(id)) {
        return {
            module: 'navigation',
            functionName: 'tab',
            controlType: 'tab',
            businessKey: id.split('.')[2],
            isNavigationTab: true,
        };
    }

    if (!ANCHOR_ID_PATTERN.test(id)) {
        return null;
    }

    const [moduleName, functionName, controlType, businessKey] = id.split('.');

    return {
        module: moduleName as AnchorModule,
        functionName,
        controlType: controlType as AnchorControlType,
        businessKey,
        isNavigationTab: false,
    };
}

export function isAnchorId(id: unknown): id is string {
    return typeof id === 'string' && parseAnchorId(id) !== null;
}

export function assertAnchorId(id: unknown): asserts id is string {
    if (!isAnchorId(id)) {
        throw new AnchorIdError(id);
    }
}
