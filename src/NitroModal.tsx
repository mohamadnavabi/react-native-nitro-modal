import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
} from 'react';
import {
  processColor,
  StyleSheet,
  useWindowDimensions,
  View,
  type ColorValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type {
  DismissReason,
  KeyboardBehavior,
  ModalContentArea,
  ModalMode,
  NamedSheetDetent,
  NitroModal as NitroModalHybridView,
  PopupAnimation,
  SheetDetent,
} from './NitroModal.nitro';
import { callback, NitroModalView } from './NitroModalView';

/**
 * Where a `bottomSheet` lives.
 * - `modal`: presented over the whole app, with a backdrop.
 * - `inline`: inside the component's own frame (`style`), as part of your
 *   screen. No backdrop, the views behind it stay interactive, and the user
 *   can't dismiss it.
 */
export type ModalPresentation = 'modal' | 'inline';

export interface NitroModalRef {
  /** Opens the modal. Only for uncontrolled usage (no `isOpen` prop). */
  present(): void;
  /** Closes the modal. `onDismiss` then fires with `'programmatic'`. */
  dismiss(): void;
  /** Animates a `bottomSheet` to `detents[index]`. */
  snapToDetent(index: number): void;
}

export interface NitroModalProps {
  /**
   * Controls visibility. Leave undefined to drive the modal through `ref`
   * instead. When the user dismisses it natively (swipe, backdrop, back
   * button), `onDismiss` fires and you should set this back to `false`.
   */
  isOpen?: boolean;
  /** @default 'bottomSheet' */
  mode?: ModalMode;
  /**
   * `inline` keeps a `bottomSheet` inside this component's frame, like a
   * persistent sheet that is part of the screen. Popups are always modal.
   * @default 'modal'
   */
  presentation?: ModalPresentation;
  /**
   * Inline only: the frame the sheet lives in, laid out like any view.
   * The sheet rests against its bottom edge and its largest detent reaches its
   * top edge. @default StyleSheet.absoluteFill
   */
  style?: StyleProp<ViewStyle>;
  /**
   * Sheet heights, smallest first: named sizes, or the content height in
   * dp/pt above the bottom safe area. Android uses at most three.
   * @default ['fitContent']
   */
  detents?: SheetDetent[];
  /** @default 0 */
  initialDetentIndex?: number;
  /** @default 'black' */
  backdropColor?: ColorValue;
  /** @default 0.4 */
  backdropOpacity?: number;
  /** Blur radius (dp/pt/px) behind the modal. Android 12+; approximated on iOS. @default 0 */
  backdropBlur?: number;
  /** @default true */
  dismissOnBackdropPress?: boolean;
  /** Swipe down to dismiss a `bottomSheet`. @default true */
  dismissOnSwipe?: boolean;
  /** Android back button/gesture (Escape on web) dismisses the modal. @default true */
  dismissOnBackButton?: boolean;
  /** @default false */
  showGrabber?: boolean;
  /** Corner radius of the sheet/card. Defaults to the platform style. */
  cornerRadius?: number;
  /**
   * Width (dp/pt/px) of a border around the sheet/card, drawn above the
   * content and following its corners. @default 0
   */
  borderWidth?: number;
  /** Color of the border. @default 'transparent' */
  borderColor?: ColorValue;
  /** Sheet/card background. Defaults to the system surface color. */
  backgroundColor?: ColorValue;
  /** @default 'pan' */
  keyboardBehavior?: KeyboardBehavior;
  /** @default 'scale' */
  popupAnimation?: PopupAnimation;
  /** Style of the view that wraps `children` inside the modal. */
  contentContainerStyle?: StyleProp<ViewStyle>;
  onPresent?: () => void;
  onDismiss?: (reason: DismissReason) => void;
  onDetentChange?: (index: number) => void;
  onBackdropPress?: () => void;
  onBackButtonPress?: () => void;
  /**
   * Pull-to-refresh: the user dragged the sheet down past its lowest detent
   * and let go. Only for sheets that can't be swiped away (inline, or
   * `dismissOnSwipe={false}`), and only from a gesture that starts with the
   * sheet resting on its lowest detent.
   */
  onPullToRefresh?: () => void;
  /**
   * Whether a refresh is in progress, like `RefreshControl`'s `refreshing`.
   * While true, the sheet stays pulled down below its lowest detent with an
   * activity indicator above it. Set it to `true` in `onPullToRefresh` and
   * back to `false` when done. Leave undefined to show no indicator.
   */
  refreshing?: boolean;
  /** Color of the refresh indicator. Defaults to the platform style. */
  refreshIndicatorColor?: ColorValue;
  children?: ReactNode;
  testID?: string;
  ref?: Ref<NitroModalRef>;
}

const DEFAULT_DETENTS: SheetDetent[] = ['fitContent'];
const BLACK = 0xff000000;

function parseDetent(value: string): SheetDetent {
  const points = Number(value);
  return value !== '' && Number.isFinite(points)
    ? points
    : (value as NamedSheetDetent);
}

function toNativeColor(color: ColorValue | undefined): number | undefined {
  if (color == null) return undefined;
  const processed = processColor(color);
  // PlatformColor / DynamicColorIOS objects are not supported.
  return typeof processed === 'number' ? processed : undefined;
}

interface ContentLayout {
  area: ModalContentArea | null;
  // Inline (iOS/Android): where the sheet's top rests in the host. The content
  // is laid out there so `measure()`, which presses rely on, matches the
  // screen; native cancels the offset out on screen.
  restingTop: number;
}

function createContentLayoutStore() {
  let layout: ContentLayout = { area: null, restingTop: 0 };
  const listeners = new Set<() => void>();
  const set = (next: ContentLayout) => {
    layout = next;
    listeners.forEach((listener) => listener());
  };
  return {
    get: () => layout,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setArea: (area: ModalContentArea) => {
      const current = layout.area;
      if (current?.width === area.width && current.height === area.height) {
        return;
      }
      set({ ...layout, area });
    },
    setRestingTop: (restingTop: number) => {
      if (layout.restingTop === restingTop) return;
      set({ ...layout, restingTop });
    },
  };
}

interface ModalContentProps {
  layout: ReturnType<typeof createContentLayoutStore>;
  mode: ModalMode;
  isInline: boolean;
  fitsContent: boolean;
  style: StyleProp<ViewStyle>;
  testID: string | undefined;
  children: ReactNode;
}

function ModalContent({
  layout,
  mode,
  isInline,
  fitsContent,
  style,
  testID,
  children,
}: ModalContentProps) {
  const { area, restingTop } = useSyncExternalStore(
    layout.subscribe,
    layout.get,
    layout.get
  );
  // Native reports the exact area; this only covers the first frame.
  const windowSize = useWindowDimensions();
  const contentArea = area ?? {
    width: mode === 'popup' ? windowSize.width - 32 : windowSize.width,
    height:
      mode === 'popup' ? windowSize.height - 160 : windowSize.height * 0.85,
  };
  const containerStyle: ViewStyle =
    mode === 'popup'
      ? { maxWidth: contentArea.width, maxHeight: contentArea.height }
      : fitsContent
        ? { width: contentArea.width, maxHeight: contentArea.height }
        : { width: contentArea.width, height: contentArea.height };

  return (
    <View
      collapsable={false}
      testID={testID}
      style={[
        styles.container,
        containerStyle,
        style,
        isInline && restingTop > 0 ? { top: restingTop } : null,
      ]}
    >
      {children}
    </View>
  );
}

export function NitroModal({
  isOpen,
  mode = 'bottomSheet',
  presentation = 'modal',
  style,
  detents = DEFAULT_DETENTS,
  initialDetentIndex = 0,
  backdropColor = 'black',
  backdropOpacity = 0.4,
  backdropBlur = 0,
  dismissOnBackdropPress = true,
  dismissOnSwipe = true,
  dismissOnBackButton = true,
  showGrabber = false,
  cornerRadius,
  borderWidth = 0,
  borderColor,
  backgroundColor,
  keyboardBehavior = 'pan',
  popupAnimation = 'scale',
  contentContainerStyle,
  onPresent,
  onDismiss,
  onDetentChange,
  onBackdropPress,
  onBackButtonPress,
  onPullToRefresh,
  refreshing,
  refreshIndicatorColor,
  children,
  testID,
  ref,
}: NitroModalProps) {
  const isControlled = isOpen !== undefined;
  const isInline = presentation === 'inline' && mode === 'bottomSheet';
  const [internalOpen, setInternalOpen] = useState(false);
  const open = isControlled ? isOpen : internalOpen;

  // Children mount when the modal opens and stay mounted until native reports
  // that it is fully gone, so the exit animation still shows them.
  const [sessionActive, setSessionActive] = useState(open);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) setSessionActive(true);
  }
  const renderContent = open || sessionActive;

  const [layout] = useState(createContentLayoutStore);
  // Native starts refreshing as soon as a pull is released. Reporting `true`
  // for the render that follows, then `refreshing` again, stops it if the
  // handler didn't start a refresh (unchanged props never reach native).
  const isRefreshControlled = refreshing !== undefined;
  const [pullPending, setPullPending] = useState(false);
  useEffect(() => {
    if (pullPending) setPullPending(false);
  }, [pullPending]);
  const hybridRef = useRef<NitroModalHybridView | null>(null);
  const isMountedRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      queueMicrotask(() => {
        if (!isMountedRef.current) hybridRef.current = null;
      });
    };
  }, []);

  const latest = useRef({
    isControlled,
    isRefreshControlled,
    onPresent,
    onDismiss,
    onDetentChange,
    onBackdropPress,
    onBackButtonPress,
    onPullToRefresh,
  });
  useLayoutEffect(() => {
    latest.current = {
      isControlled,
      isRefreshControlled,
      onPresent,
      onDismiss,
      onDetentChange,
      onBackdropPress,
      onBackButtonPress,
      onPullToRefresh,
    };
  });

  const nativeCallbacks = useMemo(
    () => ({
      hybridRef: callback((instance: NitroModalHybridView) => {
        hybridRef.current = instance;
      }),
      onPresent: callback(() => {
        setSessionActive(true);
        latest.current.onPresent?.();
      }),
      onDismiss: callback((reason: DismissReason) => {
        setSessionActive(false);
        if (!latest.current.isControlled) setInternalOpen(false);
        latest.current.onDismiss?.(reason);
      }),
      onDetentChange: callback((index: number) => {
        latest.current.onDetentChange?.(index);
      }),
      onBackdropPress: callback(() => {
        latest.current.onBackdropPress?.();
      }),
      onBackButtonPress: callback(() => {
        latest.current.onBackButtonPress?.();
      }),
      onPullToRefresh: callback(() => {
        if (latest.current.isRefreshControlled) setPullPending(true);
        latest.current.onPullToRefresh?.();
      }),
      onRestingTopChange: callback(layout.setRestingTop),
      onContentAreaChange: callback(layout.setArea),
    }),
    [layout]
  );

  useImperativeHandle(
    ref,
    () => ({
      present: () => {
        if (latest.current.isControlled) {
          console.warn(
            'NitroModal: present() is ignored while `isOpen` is controlled.'
          );
          return;
        }
        setInternalOpen(true);
      },
      dismiss: () => {
        if (latest.current.isControlled) {
          hybridRef.current?.dismiss();
        } else {
          setInternalOpen(false);
        }
      },
      snapToDetent: (index: number) => {
        hybridRef.current?.snapToDetent(index);
      },
    }),
    []
  );

  // Arrays are diffed by identity, so keep one instance per distinct value.
  const detentsKey = detents.join(',');
  const nativeDetents = useMemo(
    () => [...new Set(detentsKey.split(','))].map(parseDetent),
    [detentsKey]
  );

  return (
    <NitroModalView
      style={isInline ? [StyleSheet.absoluteFill, style] : styles.host}
      pointerEvents={isInline ? 'box-none' : undefined}
      isOpen={open}
      mode={mode}
      isInline={isInline}
      detents={nativeDetents}
      initialDetentIndex={initialDetentIndex}
      backdropColor={toNativeColor(backdropColor) ?? BLACK}
      backdropOpacity={backdropOpacity}
      backdropBlurRadius={backdropBlur}
      dismissOnBackdropPress={dismissOnBackdropPress}
      dismissOnSwipe={dismissOnSwipe}
      dismissOnBackButton={dismissOnBackButton}
      grabberVisible={showGrabber}
      cornerRadius={cornerRadius ?? -1}
      borderWidth={borderWidth}
      borderColor={toNativeColor(borderColor)}
      contentBackgroundColor={toNativeColor(backgroundColor)}
      keyboardBehavior={keyboardBehavior}
      popupAnimation={popupAnimation}
      pullToRefreshEnabled={onPullToRefresh != null}
      refreshing={isRefreshControlled ? refreshing || pullPending : undefined}
      refreshIndicatorColor={toNativeColor(refreshIndicatorColor)}
      {...nativeCallbacks}
    >
      {renderContent ? (
        <ModalContent
          layout={layout}
          mode={mode}
          isInline={isInline}
          fitsContent={nativeDetents.includes('fitContent')}
          style={contentContainerStyle}
          testID={testID}
        >
          {children}
        </ModalContent>
      ) : null}
    </NitroModalView>
  );
}

const styles = StyleSheet.create({
  // Zero-size placeholder in the React tree; the content renders natively in
  // the modal's own window / view controller.
  host: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  },
  // Pinned at the origin: native hosts it at the top of the sheet / the
  // card, and uses its measured size for `fitContent` and the card size.
  container: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
});
