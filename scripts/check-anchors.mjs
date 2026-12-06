#!/usr/bin/env node
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const srcRoot = join(projectRoot, 'src');
const anchorsPath = join(srcRoot, 'test', 'anchors.ts');

const HOST_NAMES = new Set([
    'Pressable',
    'TouchableOpacity',
    'TouchableHighlight',
    'Button',
    'TextInput',
    'Switch',
    'ScrollView',
    'FlatList',
    'SectionList',
    'VirtualizedList',
    'View',
    'Text',
    'Modal',
]);

const INTERACTIVE_HOSTS = new Set([
    'Pressable',
    'TouchableOpacity',
    'TouchableHighlight',
    'Button',
    'TextInput',
    'Switch',
]);

const CONTAINER_HOSTS = new Set([
    'ScrollView',
    'FlatList',
    'SectionList',
    'VirtualizedList',
]);

const INTERACTIVE_PROPS = new Set([
    'onPress',
    'onPressIn',
    'onPressOut',
    'onLongPress',
    'onChangeText',
    'onValueChange',
    'onSubmitEditing',
    'onAccessibilityAction',
    'onResponderGrant',
    'onResponderMove',
    'onResponderRelease',
    'onStartShouldSetResponder',
    'onMoveShouldSetResponder',
]);

const INTERACTIVE_ROLES = new Set([
    'adjustable',
    'button',
    'checkbox',
    'combobox',
    'imagebutton',
    'link',
    'menu',
    'menubar',
    'menuitem',
    'radio',
    'radiogroup',
    'search',
    'spinbutton',
    'switch',
    'tab',
    'tablist',
    'togglebutton',
]);

const REQUIRED_ANCHOR_COMPONENTS = new Map([
    ['AppButton', ['testID']],
    ['FollowingPictureCard', ['testID']],
    ['FollowingVideoCard', ['testID']],
    ['FullscreenImageViewer', ['testID']],
    ['SelectionBar', ['retryTestID']],
    ['VideoListCard', ['testID']],
    ['VideoListSortToolbar', ['ascendingTestID', 'descendingTestID']],
]);

const OPTIONAL_ANCHOR_COMPONENTS = new Set(['UserAvatar']);

const ANCHOR_COMPONENT_NAMES = new Set([
    ...REQUIRED_ANCHOR_COMPONENTS.keys(),
    ...OPTIONAL_ANCHOR_COMPONENTS,
]);

const INDEX_LIKE_PATTERNS = [
    /^(index|idx|i)$/i,
    /Index$/,
    /\.index$/i,
    /\.length$/,
    /\.at\(/,
];

function failSetup(message) {
    console.error(`锚点检查初始化失败: ${message}`);
    process.exit(1);
}

function readText(filePath) {
    return readFileSync(filePath, 'utf8');
}

function parseFile(filePath, scriptKind) {
    return ts.createSourceFile(
        filePath,
        readText(filePath),
        ts.ScriptTarget.Latest,
        true,
        scriptKind,
    );
}

function findVariableInitializer(sourceFile, name) {
    let initializer = null;

    sourceFile.forEachChild((node) => {
        if (!ts.isVariableStatement(node)) {
            return;
        }

        for (const declaration of node.declarationList.declarations) {
            if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
                initializer = declaration.initializer ?? null;
            }
        }
    });

    return initializer;
}

function unwrapExpression(node) {
    let current = node;

    while (ts.isAsExpression(current) || ts.isParenthesizedExpression(current)) {
        current = current.expression;
    }

    return current;
}

function readStringExpression(node) {
    const expression = unwrapExpression(node);

    if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
        return expression.text;
    }

    if (
        ts.isBinaryExpression(expression)
        && expression.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
        const left = readStringExpression(expression.left);
        const right = readStringExpression(expression.right);

        return left === null || right === null ? null : left + right;
    }

    return null;
}

function readStringConst(sourceFile, name) {
    const initializer = findVariableInitializer(sourceFile, name);

    if (!initializer) {
        failSetup(`src/test/anchors.ts 缺少 ${name}`);
    }

    const value = readStringExpression(initializer);

    if (value === null) {
        failSetup(`${name} 必须是字符串字面量`);
    }

    return value;
}

function readStringArrayConst(sourceFile, name) {
    const initializer = findVariableInitializer(sourceFile, name);

    if (!initializer) {
        failSetup(`src/test/anchors.ts 缺少 ${name}`);
    }

    const expression = unwrapExpression(initializer);

    if (!ts.isArrayLiteralExpression(expression)) {
        failSetup(`${name} 必须是字符串数组字面量`);
    }

    const values = expression.elements.map((element) => {
        const value = readStringExpression(element);

        if (value === null) {
            failSetup(`${name} 只能包含字符串字面量`);
        }

        return value;
    });

    if (values.length === 0) {
        failSetup(`${name} 不能为空`);
    }

    return values;
}

function readAnchorsContract() {
    if (!ts.sys.fileExists(anchorsPath)) {
        failSetup('找不到 src/test/anchors.ts');
    }

    const sourceFile = parseFile(anchorsPath, ts.ScriptKind.TS);
    const modules = readStringArrayConst(sourceFile, 'ANCHOR_MODULES');
    const controlTypes = readStringArrayConst(sourceFile, 'ANCHOR_CONTROL_TYPES');
    const navigationTabIds = readStringArrayConst(
        sourceFile,
        'NAVIGATION_TAB_ANCHOR_IDS',
    );
    const navigationTabIdsInitializer = findVariableInitializer(
        sourceFile,
        'NAVIGATION_TAB_ANCHOR_IDS',
    );
    const navigationTabIdsLine = navigationTabIdsInitializer
        ? sourceFile.getLineAndCharacterOfPosition(
            navigationTabIdsInitializer.getStart(sourceFile),
        ).line + 1
        : 1;
    const anchorIdSource = readStringConst(sourceFile, 'ANCHOR_ID_SOURCE');
    const functionSource = readStringConst(sourceFile, 'ANCHOR_FUNCTION_SOURCE');
    const businessKeySource = readStringConst(
        sourceFile,
        'ANCHOR_BUSINESS_KEY_SOURCE',
    );
    const anchorIdPattern = new RegExp(anchorIdSource);

    for (const moduleName of modules) {
        if (!anchorIdPattern.test(`${moduleName}.sample.button`)) {
            failSetup(`ANCHOR_ID_SOURCE 未覆盖 module ${moduleName}`);
        }
    }

    for (const controlType of controlTypes) {
        if (!anchorIdPattern.test(`video.sample.${controlType}`)) {
            failSetup(`ANCHOR_ID_SOURCE 未覆盖 control-type ${controlType}`);
        }
    }

    for (const tabId of navigationTabIds) {
        if (!/^navigation\.tab\.[a-z0-9_-]+$/.test(tabId)) {
            failSetup(`导航页签锚点不合法: ${tabId}`);
        }

        if (anchorIdPattern.test(tabId)) {
            failSetup(`导航页签锚点不应同时匹配通用规则: ${tabId}`);
        }
    }

    const templatePrefixPattern = new RegExp(
        `^(${modules.join('|')})\\.(${functionSource})\\.(${controlTypes.join('|')})\\.(.*)$`,
    );

    return {
        modules,
        controlTypes,
        navigationTabIds,
        navigationTabIdsLine,
        anchorIdPattern,
        templatePrefixPattern,
        templateTailPattern: /^[a-z0-9_-]*$/,
        templateBusinessPrefixPattern: new RegExp(`^${businessKeySource}$`),
    };
}

const contract = readAnchorsContract();
const errors = [];
const staticAnchors = [];
const templateAnchors = [];
const exemptions = [];
let scannedFileCount = 0;

function listTsxFiles(directory) {
    const files = [];

    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const entryPath = join(directory, entry.name);

        if (entry.isDirectory()) {
            files.push(...listTsxFiles(entryPath));
        } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
            files.push(entryPath);
        }
    }

    return files;
}

function walk(node, callback) {
    callback(node);
    ts.forEachChild(node, (child) => walk(child, callback));
}

function getLine(sourceFile, node) {
    const position = node.getStart(sourceFile);
    const { line } = sourceFile.getLineAndCharacterOfPosition(position);

    return line + 1;
}

function getPropertyNameText(name) {
    if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
        return name.text;
    }

    return null;
}

function objectHasProperty(objectLiteral, name) {
    return objectLiteral.properties.some((property) => {
        if (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) {
            return getPropertyNameText(property.name) === name;
        }

        return false;
    });
}

function getObjectLiteralFromArrayElement(element) {
    if (ts.isObjectLiteralExpression(element)) {
        return element;
    }

    if (!ts.isSpreadElement(element) || !ts.isCallExpression(element.expression)) {
        return null;
    }

    const callback = element.expression.arguments[0];

    if (
        !callback
        || (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))
    ) {
        return null;
    }

    let body = callback.body;

    while (ts.isParenthesizedExpression(body)) {
        body = body.expression;
    }

    return ts.isObjectLiteralExpression(body) ? body : null;
}

function findAnchorArrays(sourceFile) {
    const anchorArrays = [];

    walk(sourceFile, (node) => {
        if (!ts.isArrayLiteralExpression(node)) {
            return;
        }

        const objectLiterals = node.elements
            .map((element) => getObjectLiteralFromArrayElement(element))
            .filter((objectLiteral) => objectLiteral !== null);

        if (objectLiterals.length === 0) {
            return;
        }

        const hasAnchor = objectLiterals.some((objectLiteral) => (
            objectHasProperty(objectLiteral, 'testID')
        ));
        const hasLabel = objectLiterals.some((objectLiteral) => (
            objectHasProperty(objectLiteral, 'label')
        ));

        if (hasAnchor && hasLabel) {
            anchorArrays.push(objectLiterals);
        }
    });

    return anchorArrays;
}

function isAnchorPropName(name) {
    return name === 'testID' || /TestID$/.test(name);
}

function getJsxAttribute(openingElement, name) {
    return openingElement.attributes.properties.find((property) => (
        ts.isJsxAttribute(property) && property.name.getText() === name
    )) ?? null;
}

function getJsxAttributeExpression(attribute) {
    if (!attribute.initializer) {
        return null;
    }

    if (ts.isStringLiteral(attribute.initializer)) {
        return attribute.initializer;
    }

    if (ts.isJsxExpression(attribute.initializer)) {
        return attribute.initializer.expression ?? null;
    }

    return null;
}

function getJsxStringAttribute(openingElement, name) {
    const attribute = getJsxAttribute(openingElement, name);

    if (!attribute || !attribute.initializer) {
        return null;
    }

    if (ts.isStringLiteral(attribute.initializer)) {
        return attribute.initializer.text;
    }

    if (
        ts.isJsxExpression(attribute.initializer)
        && attribute.initializer.expression
        && ts.isStringLiteral(attribute.initializer.expression)
    ) {
        return attribute.initializer.expression.text;
    }

    return null;
}

function hasJsxAttributeMatching(openingElement, predicate) {
    return openingElement.attributes.properties.some((property) => (
        ts.isJsxAttribute(property) && predicate(property.name.getText())
    ));
}

function collectImports(sourceFile) {
    const hostImports = new Map();
    const componentImports = new Map();

    for (const statement of sourceFile.statements) {
        if (!ts.isImportDeclaration(statement) || !statement.importClause) {
            continue;
        }

        const specifier = statement.moduleSpecifier;

        if (!ts.isStringLiteral(specifier)) {
            continue;
        }

        const moduleSpecifier = specifier.text;
        const importClause = statement.importClause;
        const defaultImportName = importClause.name?.text ?? null;

        if (defaultImportName) {
            const componentName = moduleSpecifier.split('/').pop();

            if (componentName && ANCHOR_COMPONENT_NAMES.has(componentName)) {
                componentImports.set(defaultImportName, componentName);
            }
        }

        if (!importClause.namedBindings || !ts.isNamedImports(importClause.namedBindings)) {
            continue;
        }

        for (const element of importClause.namedBindings.elements) {
            const importedName = (element.propertyName ?? element.name).text;
            const localName = element.name.text;

            if (moduleSpecifier === 'react-native') {
                if (HOST_NAMES.has(importedName)) {
                    hostImports.set(localName, importedName);
                }

                continue;
            }

            const componentName = moduleSpecifier.split('/').pop();

            if (componentName && ANCHOR_COMPONENT_NAMES.has(componentName)) {
                componentImports.set(localName, componentName);
            }
        }
    }

    return { hostImports, componentImports };
}

function collectBoundAnchorNames(sourceFile) {
    const names = new Set();

    walk(sourceFile, (node) => {
        if (!ts.isBindingElement(node) || !ts.isIdentifier(node.name)) {
            return;
        }

        if (isAnchorPropName(node.name.text)) {
            names.add(node.name.text);
        }

        if (node.propertyName && ts.isIdentifier(node.propertyName)) {
            if (isAnchorPropName(node.propertyName.text)) {
                names.add(node.name.text);
            }
        }
    });

    return names;
}

function containsFunctionExpression(node) {
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
        return true;
    }

    let found = false;

    node.forEachChild((child) => {
        if (!found && containsFunctionExpression(child)) {
            found = true;
        }
    });

    return found;
}

function collectLocalComponentNames(sourceFile) {
    const names = new Set();

    walk(sourceFile, (node) => {
        if (ts.isFunctionDeclaration(node) && node.name) {
            names.add(node.name.text);
        }

        if (
            ts.isVariableDeclaration(node)
            && ts.isIdentifier(node.name)
            && node.initializer
            && containsFunctionExpression(node.initializer)
        ) {
            names.add(node.name.text);
        }
    });

    return names;
}

function hasInteractiveProp(openingElement) {
    return hasJsxAttributeMatching(
        openingElement,
        (name) => INTERACTIVE_PROPS.has(name),
    );
}

function isInteractiveElement(openingElement, hostName) {
    if (INTERACTIVE_HOSTS.has(hostName)) {
        return true;
    }

    if (hasInteractiveProp(openingElement)) {
        return true;
    }

    const role = getJsxStringAttribute(openingElement, 'accessibilityRole');

    return role !== null && INTERACTIVE_ROLES.has(role);
}

function isAnchorableHost(openingElement, hostName) {
    if (CONTAINER_HOSTS.has(hostName)) {
        return true;
    }

    if (isInteractiveElement(openingElement, hostName)) {
        return true;
    }

    return getJsxStringAttribute(openingElement, 'accessibilityRole') !== null;
}

function readExemptionReason(line) {
    const match = /\/\/\s*anchor-exempt:\s*(.*)$/.exec(line);

    return match?.[1]?.trim() || null;
}

function hasExemption(sourceFile, lines, node) {
    const lineIndex = sourceFile.getLineAndCharacterOfPosition(
        node.getStart(sourceFile),
    ).line;
    const sameLineReason = readExemptionReason(lines[lineIndex] ?? '');

    if (sameLineReason) {
        return sameLineReason;
    }

    const previousLine = lines[lineIndex - 1] ?? '';

    if (/^\s*\/\//.test(previousLine)) {
        return readExemptionReason(previousLine);
    }

    return null;
}

function hasIndexLikeExpression(expression) {
    const text = expression.getText().trim();

    return INDEX_LIKE_PATTERNS.some((pattern) => pattern.test(text));
}

function isAnchorKeyCall(expression) {
    if (!ts.isCallExpression(expression)) {
        return false;
    }

    if (!ts.isIdentifier(expression.expression) || expression.expression.text !== 'anchorKey') {
        return false;
    }

    if (expression.arguments.length !== 1) {
        return false;
    }

    return !hasIndexLikeExpression(expression.arguments[0]);
}

function reportError(filePath, sourceFile, node, code, message) {
    errors.push({
        file: filePath,
        line: getLine(sourceFile, node),
        code,
        message,
    });
}

function scanSourceFile(absolutePath) {
    const filePath = relative(projectRoot, absolutePath).split(sep).join('/');
    const text = readText(absolutePath);
    const sourceFile = ts.createSourceFile(
        absolutePath,
        text,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
    );
    const lines = text.split(/\r?\n/);
    const { hostImports, componentImports } = collectImports(sourceFile);
    const boundAnchorNames = collectBoundAnchorNames(sourceFile);
    const localComponents = collectLocalComponentNames(sourceFile);
    const anchorArrays = findAnchorArrays(sourceFile);

    function recordStaticAnchor(id, node) {
        staticAnchors.push({
            id,
            file: filePath,
            line: getLine(sourceFile, node),
        });
    }

    function validateStaticAnchor(id, node, contextName) {
        if (
            contract.anchorIdPattern.test(id)
            || contract.navigationTabIds.includes(id)
        ) {
            recordStaticAnchor(id, node);
            return;
        }

        reportError(
            filePath,
            sourceFile,
            node,
            'anchor-format',
            `${contextName} 不符合命名规范: ${id}`,
        );
    }

    function validateTemplateAnchor(expression, node, contextName) {
        const headText = expression.head.text;
        const prefixMatch = contract.templatePrefixPattern.exec(headText);

        if (!prefixMatch) {
            reportError(
                filePath,
                sourceFile,
                node,
                'anchor-template',
                `${contextName} 模板的前三段必须是完整的静态 module.function.control-type`,
            );
            return;
        }

        const businessPrefix = prefixMatch[4];

        if (businessPrefix.includes('.')) {
            reportError(
                filePath,
                sourceFile,
                node,
                'anchor-template',
                `${contextName} 模板的 business-key 不能包含点`,
            );
            return;
        }

        if (
            businessPrefix.length > 0
            && !contract.templateBusinessPrefixPattern.test(businessPrefix)
        ) {
            reportError(
                filePath,
                sourceFile,
                node,
                'anchor-template',
                `${contextName} 模板的 business-key 前缀不合法: ${businessPrefix}`,
            );
            return;
        }

        for (const span of expression.templateSpans) {
            if (!contract.templateTailPattern.test(span.literal.text)) {
                reportError(
                    filePath,
                    sourceFile,
                    node,
                    'anchor-template',
                    `${contextName} 模板的静态尾段只能包含小写字母/数字/_/-, 不能包含点`,
                );
                return;
            }

            if (!isAnchorKeyCall(span.expression)) {
                reportError(
                    filePath,
                    sourceFile,
                    node,
                    'anchor-template',
                    `${contextName} 的动态业务 key 必须写成 anchorKey(<业务 id>), 禁止数组 index 或原始大小写值`,
                );
                return;
            }
        }

        templateAnchors.push({
            file: filePath,
            line: getLine(sourceFile, node),
        });
    }

    function validateAnchorExpression(expression, node, contextName) {
        if (!expression) {
            reportError(
                filePath,
                sourceFile,
                node,
                'anchor-expression',
                `${contextName} 缺少值`,
            );
            return;
        }

        if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
            validateStaticAnchor(expression.text, node, contextName);
            return;
        }

        if (ts.isTemplateExpression(expression)) {
            validateTemplateAnchor(expression, node, contextName);
            return;
        }

        if (
            ts.isIdentifier(expression)
            && isAnchorPropName(expression.text)
            && boundAnchorNames.has(expression.text)
        ) {
            return;
        }

        if (
            ts.isPropertyAccessExpression(expression)
            && isAnchorPropName(expression.name.text)
        ) {
            const isSharedComponent = filePath.startsWith('src/components/');

            if (
                expression.name.text === 'testID'
                && !isSharedComponent
                && anchorArrays.length === 0
            ) {
                reportError(
                    filePath,
                    sourceFile,
                    node,
                    'anchor-expression',
                    `${contextName} 使用成员访问时必须存在带 testID 的锚点数组`,
                );
            }

            return;
        }

        reportError(
            filePath,
            sourceFile,
            node,
            'anchor-expression',
            `${contextName} 必须是静态字面量、带 anchorKey() 的模板, 或组件内部的 testID 转发`,
        );
    }

    function resolveTag(tagName) {
        if (ts.isIdentifier(tagName)) {
            const localName = tagName.text;
            const hostName = hostImports.get(localName);

            if (hostName) {
                return { kind: 'host', name: hostName };
            }

            const componentName = componentImports.get(localName);

            if (componentName) {
                return { kind: 'component', name: componentName };
            }

            if (localComponents.has(localName)) {
                return { kind: 'local', name: localName };
            }

            return { kind: 'unknown', name: localName };
        }

        if (
            ts.isPropertyAccessExpression(tagName)
            && ts.isIdentifier(tagName.expression)
            && tagName.expression.text === 'Animated'
        ) {
            return { kind: 'host', name: `Animated.${tagName.name.text}` };
        }

        return { kind: 'unknown', name: tagName.getText(sourceFile) };
    }

    function hostBaseName(name) {
        return name.startsWith('Animated.') ? name.slice('Animated.'.length) : name;
    }

    function collectObjectLiterals(node, result) {
        if (!node) {
            return;
        }

        if (ts.isObjectLiteralExpression(node)) {
            result.push(node);
        }

        node.forEachChild((child) => collectObjectLiterals(child, result));
    }

    walk(sourceFile, (node) => {
        if (ts.isPropertyAssignment(node)) {
            const name = getPropertyNameText(node.name);

            if (name && isAnchorPropName(name)) {
                validateAnchorExpression(node.initializer, node, name);
            }

            return;
        }

        if (ts.isShorthandPropertyAssignment(node)) {
            const name = node.name.text;

            if (isAnchorPropName(name) && !boundAnchorNames.has(name)) {
                reportError(
                    filePath,
                    sourceFile,
                    node,
                    'anchor-expression',
                    `${name} 使用了未绑定的简写变量`,
                );
            }

            return;
        }

        if (!ts.isJsxElement(node) && !ts.isJsxSelfClosingElement(node)) {
            return;
        }

        const openingElement = ts.isJsxElement(node)
            ? node.openingElement
            : node;
        const resolvedTag = resolveTag(openingElement.tagName);
        const anchorAttributes = openingElement.attributes.properties.filter((property) => (
            ts.isJsxAttribute(property) && isAnchorPropName(property.name.getText())
        ));

        for (const attribute of anchorAttributes) {
            validateAnchorExpression(
                getJsxAttributeExpression(attribute),
                attribute,
                attribute.name.getText(),
            );
        }

        const testIDAttribute = getJsxAttribute(openingElement, 'testID');
        const hasTestID = testIDAttribute !== null;

        if (resolvedTag.kind === 'host') {
            const baseName = hostBaseName(resolvedTag.name);

            if (hasTestID && !isAnchorableHost(openingElement, baseName)) {
                reportError(
                    filePath,
                    sourceFile,
                    openingElement,
                    'anchor-binding',
                    'testID 绑在非交互节点上, 请绑到承载 onPress/onChangeText/accessibilityRole 的元素',
                );
            }

            if (!hasTestID && isInteractiveElement(openingElement, baseName)) {
                const exemption = hasExemption(sourceFile, lines, openingElement);

                if (exemption) {
                    exemptions.push({
                        file: filePath,
                        line: getLine(sourceFile, openingElement),
                        reason: typeof exemption === 'string' ? exemption : '',
                    });
                } else {
                    reportError(
                        filePath,
                        sourceFile,
                        openingElement,
                        'anchor-missing',
                        `${resolvedTag.name} 是交互节点, 缺少 testID 或 // anchor-exempt: <理由>`,
                    );
                }
            }

            return;
        }

        if (resolvedTag.kind === 'component') {
            const requiredProps = REQUIRED_ANCHOR_COMPONENTS.get(resolvedTag.name) ?? [];

            for (const requiredProp of requiredProps) {
                if (!getJsxAttribute(openingElement, requiredProp)) {
                    reportError(
                        filePath,
                        sourceFile,
                        openingElement,
                        'anchor-missing',
                        `${resolvedTag.name} 必须接收 ${requiredProp}`,
                    );
                }
            }

            if (hasTestID && !ANCHOR_COMPONENT_NAMES.has(resolvedTag.name)) {
                reportError(
                    filePath,
                    sourceFile,
                    testIDAttribute,
                    'anchor-binding',
                    `testID 传给了未登记锚点能力的组件 ${resolvedTag.name}`,
                );
            }

            if (resolvedTag.name === 'SelectionBar') {
                const optionsAttribute = getJsxAttribute(openingElement, 'options');
                const optionsExpression = optionsAttribute
                    ? getJsxAttributeExpression(optionsAttribute)
                    : null;
                const objectLiterals = [];

                collectObjectLiterals(optionsExpression, objectLiterals);

                for (const objectLiteral of objectLiterals) {
                    if (
                        objectHasProperty(objectLiteral, 'value')
                        && objectHasProperty(objectLiteral, 'label')
                        && !objectHasProperty(objectLiteral, 'testID')
                    ) {
                        reportError(
                            filePath,
                            sourceFile,
                            objectLiteral,
                            'anchor-missing',
                            'SelectionBar 选项缺少 testID',
                        );
                    }
                }
            }

            return;
        }

        // 本地组件和未知组件: 自己透传 onPress 的组件也必须有锚点能力.
        if (
            !hasTestID
            && hasInteractiveProp(openingElement)
            && resolvedTag.kind !== 'local'
        ) {
            reportError(
                filePath,
                sourceFile,
                openingElement,
                'anchor-missing',
                `组件 ${resolvedTag.name} 承载交互但没有 testID`,
            );
        }

        if (hasTestID && resolvedTag.kind === 'unknown') {
            reportError(
                filePath,
                sourceFile,
                testIDAttribute,
                'anchor-binding',
                `无法确认组件 ${resolvedTag.name} 会把 testID 绑到交互节点`,
            );
        }
    });

    for (const objectLiterals of anchorArrays) {
        for (const objectLiteral of objectLiterals) {
            if (!objectHasProperty(objectLiteral, 'testID')) {
                reportError(
                    filePath,
                    sourceFile,
                    objectLiteral,
                    'anchor-array',
                    '锚点数组的每个选项都必须有 testID',
                );
            }
        }
    }
}

function reportDuplicateStaticAnchors() {
    const anchorsById = new Map();

    for (const anchor of staticAnchors) {
        const entries = anchorsById.get(anchor.id) ?? [];
        entries.push(anchor);
        anchorsById.set(anchor.id, entries);
    }

    for (const [id, entries] of anchorsById) {
        if (entries.length < 2) {
            continue;
        }

        for (const entry of entries) {
            const otherLocations = entries
                .filter((other) => other !== entry)
                .map((other) => `${other.file}:${other.line}`)
                .join(', ');

            errors.push({
                file: entry.file,
                line: entry.line,
                code: 'anchor-duplicate',
                message: `静态锚点重复: ${id} (另见 ${otherLocations})`,
            });
        }
    }
}

function reportNavigationTabAnchors() {
    const actualAnchors = new Map();

    for (const anchor of staticAnchors) {
        if (anchor.id.startsWith('navigation.tab.')) {
            actualAnchors.set(anchor.id, anchor);
        }
    }

    for (const expectedId of contract.navigationTabIds) {
        if (!actualAnchors.has(expectedId)) {
            errors.push({
                file: 'src/test/anchors.ts',
                line: contract.navigationTabIdsLine,
                code: 'navigation-tab-missing',
                message: `缺少导航页签锚点: ${expectedId}`,
            });
        }
    }

    for (const [id, anchor] of actualAnchors) {
        if (!contract.navigationTabIds.includes(id)) {
            errors.push({
                file: anchor.file,
                line: anchor.line,
                code: 'navigation-tab-unknown',
                message: `未登记的导航页签锚点: ${id}`,
            });
        }
    }
}

const tsxFiles = listTsxFiles(srcRoot).sort();

for (const filePath of tsxFiles) {
    scannedFileCount += 1;
    scanSourceFile(filePath);
}

reportDuplicateStaticAnchors();
reportNavigationTabAnchors();

errors.sort((first, second) => (
    first.file.localeCompare(second.file) || first.line - second.line
));

for (const exemption of exemptions) {
    console.log(`anchor-exempt ${exemption.file}:${exemption.line} ${exemption.reason}`);
}

if (errors.length > 0) {
    for (const error of errors) {
        console.error(`${error.file}:${error.line} [${error.code}] ${error.message}`);
    }

    console.error(
        `锚点检查失败: 扫描 ${scannedFileCount} 个 TSX 文件, `
        + `${staticAnchors.length} 个静态锚点, ${templateAnchors.length} 个模板锚点, `
        + `${exemptions.length} 处豁免, ${errors.length} 个错误.`,
    );
    process.exit(1);
}

console.log(
    `锚点检查通过: 扫描 ${scannedFileCount} 个 TSX 文件, `
    + `${staticAnchors.length} 个静态锚点, ${templateAnchors.length} 个模板锚点, `
    + `${exemptions.length} 处豁免.`,
);
