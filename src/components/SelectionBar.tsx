import {
    ActivityIndicator,
    Pressable,
    ScrollView,
    StyleSheet,
    View,
} from 'react-native';

import AppText from '@/components/AppText';
import { colors } from '@/theme/colors';
import { radius } from '@/theme/radius';
import { spacing } from '@/theme/spacing';

type SelectionValue = string | number | null;

export type SelectionOption<Value extends SelectionValue = SelectionValue> = {
    value: Value;
    label: string;
    accessibilityLabel: string;
    testID: string;
};

type Props<Value extends SelectionValue> = {
    options: SelectionOption<Value>[];
    selectedValue: Value;
    isLoading: boolean;
    errorMessage: string | null;
    onSelect: (value: Value) => void;
    onRetry: () => void;
    retryTestID: string;
};

export default function SelectionBar<Value extends SelectionValue>({
    options,
    selectedValue,
    isLoading,
    errorMessage,
    onSelect,
    onRetry,
    retryTestID,
}: Props<Value>) {
    return (
        <View style={styles.container}>
            <ScrollView
                contentContainerStyle={styles.options}
                horizontal
                showsHorizontalScrollIndicator={false}
            >
                {options.map((option) => {
                    const isSelected = option.value === selectedValue;

                    return (
                        <Pressable
                            accessibilityLabel={option.accessibilityLabel}
                            accessibilityRole='button'
                            accessibilityState={{ selected: isSelected }}
                            key={`${typeof option.value}:${String(option.value)}`}
                            onPress={() => onSelect(option.value)}
                            style={({ pressed }) => [
                                styles.option,
                                isSelected && styles.selectedOption,
                                pressed && styles.pressedOption,
                            ]}
                            testID={option.testID}
                        >
                            <AppText
                                color={isSelected ? colors.accentForeground : colors.secondaryText}
                                numberOfLines={1}
                                style={styles.optionText}
                                variant='label'
                            >
                                {option.label}
                            </AppText>
                        </Pressable>
                    );
                })}

                {isLoading ? (
                    <ActivityIndicator
                        color={colors.accentForeground}
                        size='small'
                        style={styles.loadingIndicator}
                    />
                ) : null}
            </ScrollView>

            {errorMessage ? (
                <View style={styles.errorContainer}>
                    <AppText
                        color={colors.mutedText}
                        numberOfLines={2}
                        style={styles.errorText}
                        variant='caption'
                    >
                        {errorMessage}
                    </AppText>
                    <Pressable onPress={onRetry} style={styles.retryButton} testID={retryTestID}>
                        <AppText color={colors.accentForeground} variant='label'>
                            重试
                        </AppText>
                    </Pressable>
                </View>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        backgroundColor: colors.pageBackground,
        borderBottomColor: colors.surfaceBorder,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    options: {
        alignItems: 'center',
        paddingHorizontal: spacing.md,
        paddingVertical: spacing.sm,
    },
    option: {
        minHeight: 34,
        maxWidth: 180,
        marginRight: spacing.sm,
        paddingHorizontal: spacing.md,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: colors.surfaceBorder,
        borderRadius: radius.full,
        backgroundColor: colors.surfaceBackground,
    },
    selectedOption: {
        borderColor: colors.accentForeground,
        backgroundColor: colors.accentBackground,
    },
    pressedOption: {
        opacity: 0.75,
    },
    optionText: {
        flexShrink: 1,
    },
    loadingIndicator: {
        marginHorizontal: spacing.sm,
    },
    errorContainer: {
        paddingHorizontal: spacing.md,
        paddingBottom: spacing.sm,
        flexDirection: 'row',
        alignItems: 'center',
    },
    errorText: {
        flex: 1,
    },
    retryButton: {
        marginLeft: spacing.sm,
        paddingHorizontal: spacing.sm,
        paddingVertical: spacing.xs,
    },
});
