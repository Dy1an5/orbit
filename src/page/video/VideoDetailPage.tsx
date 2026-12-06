import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
    NativeScrollEvent,
    NativeSyntheticEvent,
    TextLayoutEvent,
} from 'react-native';
import {
    ActivityIndicator,
    Pressable,
    ScrollView,
    StyleSheet,
    useWindowDimensions,
    View,
} from 'react-native';
import Animated, {
    type SharedValue,
    useAnimatedScrollHandler,
    useAnimatedStyle,
    useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getLoginCookie } from '@/auth/authCookie';
import AppButton from '@/components/AppButton';
import AppText from '@/components/AppText';
import UserAvatar from '@/components/UserAvatar';
import { colors } from '@/theme/colors';
import { radius } from '@/theme/radius';
import { spacing } from '@/theme/spacing';
import {
    fetchVideoDetail,
    fetchVideoPlayback,
    type VideoPart,
    type VideoPlayback,
    VideoPlaybackError,
} from '@/page/video/fetchVideoPlayback';
import VideoCommentsPanel from '@/page/video/VideoCommentsPanel';
import type { CollapsiblePageScrollHandle } from '@/page/video/collapsibleVideoScroll';
import VideoPlayer, {
    type FullscreenOrientation,
} from '@/page/video/VideoPlayer';
import type { VideoPlaybackTarget } from '@/page/video/videoPlaybackTarget';
import { anchorKey } from '@/test/anchors';
import { createGetErrorMessage } from '@/tool/errorMessage';
import { isRequestCancelled } from '@/tool/requestCancellation';

type Props = {
    target: VideoPlaybackTarget;
};

const COLLAPSED_TITLE_LINE_COUNT = 2;
const DEFAULT_VIDEO_ASPECT_RATIO = 16 / 9;
const VERTICAL_PLAYER_MAX_HEIGHT_RATIO = 0.65;
const DETAIL_TAB_HEIGHT = 48;
const DETAIL_PAGE_COUNT = 2;

function useCollapsibleScrollHandler(
    pageIndex: number,
    pageOffset: SharedValue<number>,
    activePageIndex: SharedValue<number>,
    headerScrollOffset: SharedValue<number>,
    collapseDistance: SharedValue<number>,
    isPlayerFullscreen: SharedValue<boolean>,
) {
    return useAnimatedScrollHandler((event) => {
        const offset = Math.max(0, event.contentOffset.y);
        pageOffset.value = offset;

        if (
            activePageIndex.value === pageIndex
            && !isPlayerFullscreen.value
        ) {
            headerScrollOffset.value = Math.min(
                offset,
                collapseDistance.value,
            );
        }
    });
}

const getErrorMessage = createGetErrorMessage(
    [VideoPlaybackError],
    '获取播放地址失败,请稍后重试',
);

function formatDuration(durationSeconds: number): string {
    if (durationSeconds <= 0) {
        return '';
    }

    const hours = Math.floor(durationSeconds / 3600);
    const minutes = Math.floor((durationSeconds % 3600) / 60);
    const seconds = durationSeconds % 60;

    if (hours > 0) {
        return [hours, minutes, seconds]
            .map((value, index) => index === 0 ? String(value) : String(value).padStart(2, '0'))
            .join(':');
    }

    return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatCommentCount(count: number): string {
    if (count < 10000) {
        return String(count);
    }

    const value = count / 10000;
    return `${value >= 100 ? Math.floor(value) : value.toFixed(1).replace(/\.0$/, '')}万`;
}

type PlayerStage = {
    height: number;
    collapsedHeight: number;
};

function getPlayerStage(
    windowWidth: number,
    windowHeight: number,
    part: VideoPart | null,
): PlayerStage {
    const width = part?.width;
    const height = part?.height;
    const landscapeHeight = windowWidth / DEFAULT_VIDEO_ASPECT_RATIO;

    if (width === undefined || height === undefined || width >= height) {
        return {
            height: landscapeHeight,
            collapsedHeight: landscapeHeight,
        };
    }

    return {
        height: Math.min(
            windowWidth * height / width,
            windowHeight * VERTICAL_PLAYER_MAX_HEIGHT_RATIO,
        ),
        collapsedHeight: landscapeHeight,
    };
}

function getFullscreenOrientation(
    part: VideoPart | null,
): FullscreenOrientation {
    const width = part?.width;
    const height = part?.height;

    if (width === undefined || height === undefined || width <= 0 || height <= 0) {
        return 'default';
    }

    return width < height ? 'portrait' : 'landscape';
}

export default function VideoDetailPage({ target }: Props) {
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();
    const safeAreaInsets = useSafeAreaInsets();
    const [videoAid, setVideoAid] = useState<string | null>(null);
    const [parts, setParts] = useState<VideoPart[]>([]);
    // cid 只在它所属的 bvid 里才有意义. 单独存一个 cid 时, 切换视频的那一次渲染
    // 会拿旧的 cid 配新的 bvid 去请求播放地址.
    const [selection, setSelection] = useState<{
        bvid: string;
        cid: string;
    } | null>(null);
    const selectedCid = selection?.bvid === target.bvid ? selection.cid : null;
    const [playback, setPlayback] = useState<VideoPlayback | null>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);
    const [isTitleExpanded, setIsTitleExpanded] = useState(false);
    const [isTitleOverflowing, setIsTitleOverflowing] = useState(false);
    const [isPlayerFullscreen, setIsPlayerFullscreen] = useState(false);
    const [detailPageIndex, setDetailPageIndex] = useState(0);
    const [commentCount, setCommentCount] = useState<number | null>(null);
    const [settledPlayerHeight, setSettledPlayerHeight] = useState<number | null>(
        null,
    );
    const videoCommentSubject = useMemo(() => videoAid === null
        ? null
        : { oid: videoAid, type: 1 }, [videoAid]);
    const detailPagerRef = useRef<ScrollView>(null);
    const introScrollRef = useRef<ScrollView>(null);
    const commentsScrollRef = useRef<CollapsiblePageScrollHandle>(null);
    const headerScrollOffset = useSharedValue(0);
    const introPageOffset = useSharedValue(0);
    const commentsPageOffset = useSharedValue(0);
    const activePageIndex = useSharedValue(detailPageIndex);
    const fullscreenValue = useSharedValue(isPlayerFullscreen);
    const collapseDistanceValue = useSharedValue(0);
    const introScrollHandler = useCollapsibleScrollHandler(
        0,
        introPageOffset,
        activePageIndex,
        headerScrollOffset,
        collapseDistanceValue,
        fullscreenValue,
    );
    const commentsScrollHandler = useCollapsibleScrollHandler(
        1,
        commentsPageOffset,
        activePageIndex,
        headerScrollOffset,
        collapseDistanceValue,
        fullscreenValue,
    );

    useEffect(() => {
        setIsTitleExpanded(false);
        setIsTitleOverflowing(false);
    }, [target.title]);

    useEffect(() => {
        detailPagerRef.current?.scrollTo({
            x: windowWidth * detailPageIndex,
            animated: false,
        });
    }, [windowWidth]);

    useEffect(() => {
        const controller = new AbortController();

        const loadVideoDetail = async () => {
            setVideoAid(null);
            setParts([]);
            setSelection(null);
            setPlayback(null);
            setErrorMessage(null);

            try {
                const cookie = await getLoginCookie();

                if (!cookie) {
                    throw new VideoPlaybackError('登录信息不存在,请重新登录');
                }

                const nextVideoDetail = await fetchVideoDetail(
                    target.bvid,
                    cookie,
                    controller.signal,
                );
                const nextParts = nextVideoDetail.parts;
                const initialPart = target.initialCid === undefined
                    ? undefined
                    : nextParts.find((part) => part.cid === target.initialCid);

                setVideoAid(nextVideoDetail.aid);
                setParts(nextParts);
                setSelection({
                    bvid: target.bvid,
                    cid: initialPart?.cid ?? nextParts[0].cid,
                });
            } catch (error) {
                if (!isRequestCancelled(error, controller.signal)) {
                    setErrorMessage(getErrorMessage(error));
                }
            }
        };

        void loadVideoDetail();

        return () => {
            controller.abort();
        };
    }, [reloadKey, target.bvid, target.initialCid]);

    useEffect(() => {
        if (selectedCid === null) {
            return;
        }

        const controller = new AbortController();

        const loadPlayback = async () => {
            setPlayback(null);
            setErrorMessage(null);

            try {
                const cookie = await getLoginCookie();

                if (!cookie) {
                    throw new VideoPlaybackError('登录信息不存在,请重新登录');
                }

                const nextPlayback = await fetchVideoPlayback(
                    target.bvid,
                    selectedCid,
                    cookie,
                    controller.signal,
                );
                setPlayback(nextPlayback);
            } catch (error) {
                if (!isRequestCancelled(error, controller.signal)) {
                    setErrorMessage(getErrorMessage(error));
                }
            }
        };

        void loadPlayback();

        return () => {
            controller.abort();
        };
    }, [selectedCid, target.bvid]);

    const selectedPartIndex = parts.findIndex((part) => part.cid === selectedCid);
    const selectedPart = selectedPartIndex >= 0 ? parts[selectedPartIndex] : null;
    const playerStage = getPlayerStage(windowWidth, windowHeight, selectedPart);
    const playerHeight = playerStage.height;
    const collapsedPlayerHeight = playerStage.collapsedHeight;
    const collapseDistance = playerHeight - collapsedPlayerHeight;
    const headerSpacerHeight = playerHeight + DETAIL_TAB_HEIGHT;
    const minimumContentHeight = windowHeight + collapseDistance;
    const fullscreenOrientation = getFullscreenOrientation(selectedPart);
    const detailTabs = [
        { label: '简介', testID: 'video.detail.tab.intro' },
        {
            label: commentCount === null ? '评论' : `评论 ${formatCommentCount(commentCount)}`,
            testID: 'video.detail.tab.comments',
        },
    ];

    useEffect(() => {
        activePageIndex.value = detailPageIndex;
    }, [activePageIndex, detailPageIndex]);

    useEffect(() => {
        fullscreenValue.value = isPlayerFullscreen;
    }, [fullscreenValue, isPlayerFullscreen]);

    useEffect(() => {
        collapseDistanceValue.value = collapseDistance;
        headerScrollOffset.value = Math.min(
            headerScrollOffset.value,
            collapseDistance,
        );
    }, [collapseDistance, collapseDistanceValue, headerScrollOffset]);

    useEffect(() => {
        if (!isPlayerFullscreen) {
            setSettledPlayerHeight(
                playerHeight - Math.min(
                    headerScrollOffset.value,
                    collapseDistance,
                ),
            );
        }
    }, [
        collapseDistance,
        headerScrollOffset,
        isPlayerFullscreen,
        playerHeight,
    ]);

    // 高度始终由这个动画样式给出. 全屏时如果把它从 style 数组里移除,
    // Reanimated 写在原生视图上的高度不会回退, 退出再进入会停在竖屏高度.
    const playerAnimatedStyle = useAnimatedStyle(() => {
        if (fullscreenValue.value) {
            return { height: windowHeight };
        }

        return {
            height: playerHeight - Math.min(
                headerScrollOffset.value,
                collapseDistance,
            ),
        };
    }, [collapseDistance, playerHeight, windowHeight]);

    const detailTabsAnimatedStyle = useAnimatedStyle(() => ({
        top: playerHeight - Math.min(
            headerScrollOffset.value,
            collapseDistance,
        ),
    }), [collapseDistance, playerHeight]);

    const pageOffsets = [
        introPageOffset,
        commentsPageOffset,
    ];

    const scrollPageToOffset = useCallback((
        pageIndex: number,
        offset: number,
        animated = false,
    ) => {
        const pageOffset = pageIndex === 0
            ? introPageOffset
            : commentsPageOffset;

        pageOffset.value = offset;

        if (pageIndex === 0) {
            introScrollRef.current?.scrollTo({ y: offset, animated });
        } else {
            commentsScrollRef.current?.scrollToOffset(offset, animated);
        }
    }, [commentsPageOffset, introPageOffset]);

    useEffect(() => {
        introPageOffset.value = 0;
        commentsPageOffset.value = 0;
        headerScrollOffset.value = 0;
        setSettledPlayerHeight(playerHeight);

        for (let pageIndex = 0; pageIndex < DETAIL_PAGE_COUNT; pageIndex += 1) {
            scrollPageToOffset(pageIndex, 0);
        }
    }, [
        commentsPageOffset,
        headerScrollOffset,
        introPageOffset,
        scrollPageToOffset,
        selectedCid,
        target.bvid,
    ]);

    const handlePageScrollEnd = useCallback((
        pageIndex: number,
        event: NativeSyntheticEvent<NativeScrollEvent>,
    ) => {
        if (detailPageIndex !== pageIndex || isPlayerFullscreen) {
            return;
        }

        const offset = Math.max(0, event.nativeEvent.contentOffset.y);
        setSettledPlayerHeight(
            playerHeight - Math.min(offset, collapseDistance),
        );
    }, [collapseDistance, detailPageIndex, isPlayerFullscreen, playerHeight]);

    const handleIntroScrollEnd = useCallback((
        event: NativeSyntheticEvent<NativeScrollEvent>,
    ) => {
        handlePageScrollEnd(0, event);
    }, [handlePageScrollEnd]);

    const handleCommentsScrollEnd = useCallback((
        event: NativeSyntheticEvent<NativeScrollEvent>,
    ) => {
        handlePageScrollEnd(1, event);
    }, [handlePageScrollEnd]);

    const handleTitleTextLayout = (event: TextLayoutEvent) => {
        const nextIsOverflowing =
            event.nativeEvent.lines.length > COLLAPSED_TITLE_LINE_COUNT;

        setIsTitleOverflowing((currentIsOverflowing) =>
            currentIsOverflowing === nextIsOverflowing
                ? currentIsOverflowing
                : nextIsOverflowing,
        );
    };

    const scrollToDetailPage = (pageIndex: number) => {
        const currentOffset = pageOffsets[detailPageIndex]?.value ?? 0;
        const currentCollapseOffset = Math.min(currentOffset, collapseDistance);
        const targetOffset = currentCollapseOffset < collapseDistance
            ? currentCollapseOffset
            : Math.max(
                pageOffsets[pageIndex]?.value ?? 0,
                collapseDistance,
            );

        activePageIndex.value = pageIndex;
        scrollPageToOffset(pageIndex, targetOffset);
        headerScrollOffset.value = Math.min(targetOffset, collapseDistance);
        setSettledPlayerHeight(
            playerHeight - Math.min(targetOffset, collapseDistance),
        );
        detailPagerRef.current?.scrollTo({
            x: windowWidth * pageIndex,
            animated: true,
        });
        setDetailPageIndex(pageIndex);
    };

    return (
        <View style={styles.page}>
            <Animated.View
                style={[
                    styles.playerContainer,
                    playerAnimatedStyle,
                    isPlayerFullscreen && styles.playerContainerFullscreen,
                ]}
            >
                {playback ? (
                    <VideoPlayer
                        embeddedHeight={settledPlayerHeight ?? playerHeight}
                        playback={playback}
                        title={target.title}
                        fullscreenOrientation={fullscreenOrientation}
                        isFullscreen={isPlayerFullscreen}
                        onFullscreenChange={setIsPlayerFullscreen}
                        onPlaybackError={() => {
                            setIsPlayerFullscreen(false);
                            setPlayback(null);
                            setErrorMessage('视频流播放失败,请重新加载');
                        }}
                    />
                ) : errorMessage ? (
                    <View style={styles.playerStatus}>
                        <AppText color={colors.alertText} style={styles.errorText} variant='bodySmall'>
                            {errorMessage}
                        </AppText>
                        <AppButton
                            onPress={() => setReloadKey((value) => value + 1)}
                            style={styles.actionButton}
                            testID='video.detail.button.reload'
                            title='重新加载'
                        />
                    </View>
                ) : (
                    <View style={styles.playerStatus}>
                        <ActivityIndicator color={colors.accentForeground} size='large' />
                        <AppText style={styles.loadingText} variant='bodySmall'>
                            正在获取播放地址...
                        </AppText>
                    </View>
                )}
            </Animated.View>

            <Animated.View
                style={[
                    styles.detailTabs,
                    detailTabsAnimatedStyle,
                ]}
            >
                {detailTabs.map((tab, pageIndex) => {
                    const isSelected = detailPageIndex === pageIndex;

                    return (
                        <Pressable
                            key={tab.testID}
                            accessibilityRole='tab'
                            accessibilityState={{ selected: isSelected }}
                            onPress={() => scrollToDetailPage(pageIndex)}
                            style={styles.detailTab}
                            testID={tab.testID}
                        >
                            <AppText
                                color={isSelected ? colors.accentForeground : colors.mutedText}
                                variant='titleSmall'
                            >
                                {tab.label}
                            </AppText>
                            {isSelected ? <View style={styles.detailTabIndicator} /> : null}
                        </Pressable>
                    );
                })}
            </Animated.View>

            <ScrollView
                ref={detailPagerRef}
                horizontal
                pagingEnabled
                scrollEnabled={false}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.detailPagerContent}
                style={styles.detailPager}
            >
                <View style={[styles.detailPage, { width: windowWidth }]}>
                    <Animated.ScrollView
                        ref={introScrollRef}
                        contentContainerStyle={[
                            styles.detailsContent,
                            {
                                minHeight: minimumContentHeight,
                                paddingTop: headerSpacerHeight,
                                paddingBottom: safeAreaInsets.bottom + spacing.xl,
                            },
                        ]}
                        onMomentumScrollEnd={handleIntroScrollEnd}
                        onScroll={introScrollHandler}
                        onScrollEndDrag={handleIntroScrollEnd}
                        scrollEventThrottle={16}
                        style={styles.detailsScroll}
                    >
                        <View style={styles.infoSection}>
                    <View style={styles.titleContainer}>
                        <AppText
                            ellipsizeMode='tail'
                            numberOfLines={
                                isTitleExpanded
                                    ? undefined
                                    : COLLAPSED_TITLE_LINE_COUNT
                            }
                            variant='title'
                        >
                            {target.title}
                        </AppText>

                        <AppText
                            accessibilityElementsHidden
                            importantForAccessibility='no-hide-descendants'
                            onTextLayout={handleTitleTextLayout}
                            pointerEvents='none'
                            style={styles.titleMeasurement}
                            variant='title'
                        >
                            {target.title}
                        </AppText>

                        {isTitleOverflowing ? (
                            <Pressable
                                accessibilityLabel={isTitleExpanded ? '收起视频标题' : '展开视频标题'}
                                accessibilityRole='button'
                                hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
                                onPress={() => {
                                    setIsTitleExpanded((value) => !value);
                                }}
                                style={({ pressed }) => [
                                    styles.titleToggle,
                                    pressed && styles.titleTogglePressed,
                                ]}
                                testID='video.detail.button.title'
                            >
                                <AppText color={colors.accentForeground} variant='label'>
                                    {isTitleExpanded ? '收起' : '展开'}
                                </AppText>
                            </Pressable>
                        ) : null}
                    </View>

                    {target.authorName ? (
                        <View style={styles.authorRow}>
                            <UserAvatar
                                name={target.authorName}
                                size={38}
                                style={styles.authorAvatar}
                                uri={target.authorAvatarUrl}
                            />
                            <AppText
                                color={colors.secondaryText}
                                numberOfLines={1}
                                style={styles.authorName}
                                variant='titleSmall'
                            >
                                {target.authorName}
                            </AppText>
                        </View>
                    ) : null}

                        </View>

                        {parts.length > 1 ? (
                            <View style={styles.partsSection}>
                        <View style={styles.partsHeader}>
                            <AppText variant='heading'>视频选集</AppText>
                            <AppText
                                color={colors.mutedText}
                                numberOfLines={1}
                                style={styles.partsSummary}
                                variant='caption'
                            >
                                {selectedPart
                                    ? `正在播放:P${selectedPart.page} ${selectedPart.title}`
                                    : `共${parts.length}P`}
                            </AppText>
                        </View>

                        <ScrollView
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            contentContainerStyle={styles.partsList}
                        >
                            {parts.map((part) => {
                                const isSelected = part.cid === selectedCid;
                                const duration = formatDuration(part.durationSeconds);

                                return (
                                    <Pressable
                                        key={part.cid}
                                        accessibilityRole='button'
                                        accessibilityState={{ selected: isSelected }}
                                        accessibilityLabel={`P${part.page} ${part.title}`}
                                        onPress={() => {
                                            if (!isSelected) {
                                                setSelection({
                                                    bvid: target.bvid,
                                                    cid: part.cid,
                                                });
                                            }
                                        }}
                                        style={({ pressed }) => [
                                            styles.partButton,
                                            isSelected && styles.partButtonSelected,
                                            pressed && styles.partButtonPressed,
                                        ]}
                                        testID={`video.parts.item.${anchorKey(part.cid)}`}
                                    >
                                        <AppText
                                            color={
                                                isSelected
                                                    ? colors.accentForeground
                                                    : colors.primaryText
                                            }
                                            numberOfLines={1}
                                            variant='titleSmall'
                                        >
                                            P{part.page} {part.title}
                                        </AppText>
                                        {duration ? (
                                            <AppText
                                                color={
                                                    isSelected
                                                        ? colors.accentForeground
                                                        : colors.mutedText
                                                }
                                                style={styles.partDuration}
                                                variant='caption'
                                            >
                                                {duration}
                                            </AppText>
                                        ) : null}
                                    </Pressable>
                                );
                            })}
                        </ScrollView>
                            </View>
                        ) : null}
                    </Animated.ScrollView>
                </View>

                <View style={[styles.detailPage, { width: windowWidth }]}>
                    <VideoCommentsPanel
                        ref={commentsScrollRef}
                        active={detailPageIndex === 1}
                        headerSpacerHeight={headerSpacerHeight}
                        minimumContentHeight={minimumContentHeight}
                        onScroll={commentsScrollHandler}
                        onScrollEnd={handleCommentsScrollEnd}
                        onTotalCountChange={setCommentCount}
                        subject={videoCommentSubject}
                    />
                </View>
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    page: {
        flex: 1,
        backgroundColor: colors.pageBackground,
    },
    detailTabs: {
        position: 'absolute',
        right: 0,
        left: 0,
        zIndex: 3,
        elevation: 3,
        height: DETAIL_TAB_HEIGHT,
        flexDirection: 'row',
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.surfaceBorder,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.surfaceBorder,
        backgroundColor: colors.pageBackground,
    },
    detailTab: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    detailTabIndicator: {
        position: 'absolute',
        bottom: 0,
        width: 28,
        height: 3,
        borderRadius: radius.full,
        backgroundColor: colors.accentForeground,
    },
    detailPager: {
        flex: 1,
        backgroundColor: colors.pageBackground,
    },
    detailPagerContent: {
        alignItems: 'stretch',
    },
    detailPage: {
        flex: 1,
        backgroundColor: colors.pageBackground,
    },
    detailsScroll: {
        flex: 1,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.surfaceBorder,
        backgroundColor: colors.pageBackground,
    },
    detailsContent: {
        paddingBottom: spacing.xl,
    },
    playerContainer: {
        position: 'absolute',
        top: 0,
        right: 0,
        left: 0,
        zIndex: 2,
        elevation: 2,
        width: '100%',
        overflow: 'hidden',
        backgroundColor: colors.pageBackground,
    },
    playerContainerFullscreen: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 10,
        elevation: 10,
    },
    playerStatus: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: spacing.lg,
    },
    loadingText: {
        marginTop: spacing.sm,
    },
    errorText: {
        textAlign: 'center',
    },
    actionButton: {
        marginTop: spacing.md,
    },
    infoSection: {
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.lg,
        paddingBottom: spacing.md,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.surfaceBorder,
    },
    titleContainer: {
        position: 'relative',
    },
    titleMeasurement: {
        position: 'absolute',
        top: 0,
        right: 0,
        left: 0,
        opacity: 0,
    },
    titleToggle: {
        alignSelf: 'flex-end',
        marginTop: spacing.xs,
        paddingHorizontal: spacing.xs,
        paddingVertical: spacing.xs,
    },
    titleTogglePressed: {
        opacity: 0.68,
    },

    authorRow: {
        marginTop: spacing.md,
        flexDirection: 'row',
        alignItems: 'center',
    },
    authorAvatar: {
        marginRight: spacing.sm,
    },
    authorName: {
        flex: 1,
    },
    partsSection: {
        paddingTop: spacing.lg,
        paddingBottom: spacing.lg,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.surfaceBorder,
    },
    partsHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        marginHorizontal: spacing.lg,
        marginBottom: spacing.md,
    },
    partsSummary: {
        flex: 1,
        marginLeft: spacing.md,
        textAlign: 'right',
    },
    partsList: {
        paddingHorizontal: spacing.lg,
    },
    partButton: {
        width: 156,
        minHeight: 64,
        justifyContent: 'center',
        marginRight: spacing.sm,
        paddingHorizontal: spacing.md,
        paddingVertical: spacing.sm,
        borderWidth: 1,
        borderColor: colors.surfaceBorder,
        borderRadius: radius.sm,
        backgroundColor: colors.surfaceBackground,
    },
    partButtonSelected: {
        borderColor: colors.accentForeground,
        backgroundColor: colors.accentBackground,
    },
    partButtonPressed: {
        opacity: 0.76,
    },
    partDuration: {
        marginTop: spacing.xs,
    },
});
