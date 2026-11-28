//
//  HybridNitroModalComponent+Children.mm
//  NitroModal
//
//  Nitro's generated Fabric component view mounts React children as its own
//  subviews. A modal needs them inside the presented view controller instead,
//  so this category routes child (un)mounting to the Swift host view, and
//  attaches a Fabric touch handler to the view that hosts them (it lives
//  outside the React root view, so the root's touch handler never sees it).
//
//  This mirrors what React Native's own RCTModalHostViewComponentView does.
//  Unlike `Modal`'s, the children stay laid out inside the host, wherever it
//  sits in the screen, so the touch handler reports touches there too (see
//  `NitroModalTouchHandler`).
//

#import <UIKit/UIKit.h>
#import <UIKit/UIGestureRecognizerSubclass.h>
#import <React/RCTSurfaceTouchHandler.h>
#import <React/RCTViewComponentView.h>

@class NitroModalTouchHandler;
static CGPoint NitroModalReactOrigin(UIView *reactParent);

/// Reports touches in the coordinates React measures the modal's children in.
///
/// React lays the children out inside the host, wherever the host sits in its
/// root view, and `measure()` reports them there. `Pressable` measures itself
/// on press-in and cancels the press when a move leaves that area. Reported
/// relative to the presented content instead, a touch would be compared with
/// an area as far off as the host is from its root's corner (below a header,
/// inside a scroll view...), and a tap with the slightest finger movement
/// would never fire `onPress`. Hit-testing is unaffected: `viewOriginOffset`
/// only moves the page coordinates sent to JS.
@interface NitroModalTouchHandler : RCTSurfaceTouchHandler
/// The modal's host: the children's parent in the React tree.
@property (nonatomic, weak) UIView *reactParent;
@end

@implementation NitroModalTouchHandler

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  // Like `Pressable`'s area, measured when the gesture starts.
  if (self.state == UIGestureRecognizerStatePossible) {
    self.viewOriginOffset = NitroModalReactOrigin(self.reactParent);
  }
  [super touchesBegan:touches withEvent:event];
}

@end

/// The host's position in the root view that reports the host's own touches,
/// in that root's page coordinates: where React has the host's children.
static CGPoint NitroModalReactOrigin(UIView *reactParent)
{
  for (UIView *view = reactParent.superview; view != nil; view = view.superview) {
    for (UIGestureRecognizer *recognizer in view.gestureRecognizers) {
      // An inline sheet's handler is disabled: its root view reports its touches.
      if (!recognizer.enabled || ![recognizer isKindOfClass:[RCTSurfaceTouchHandler class]]) {
        continue;
      }
      CGPoint origin = [reactParent convertPoint:CGPointZero toView:view];
      // Opened from another modal's content, whose touches are moved as well.
      CGPoint rootOrigin = [recognizer isKindOfClass:[NitroModalTouchHandler class]]
          ? NitroModalReactOrigin(((NitroModalTouchHandler *)recognizer).reactParent)
          : ((RCTSurfaceTouchHandler *)recognizer).viewOriginOffset;
      return CGPointMake(origin.x + rootOrigin.x, origin.y + rootOrigin.y);
    }
  }
  return CGPointZero;
}

/// Implemented in Swift by `NitroModalHostView`. The pod does not emit an
/// ObjC header for its Swift code, so the methods are reached by selector.
@protocol NitroModalChildHost <NSObject>
- (void)nitroModalMountChild:(UIView *)child atIndex:(NSInteger)index;
- (void)nitroModalUnmountChild:(UIView *)child;
@property (nonatomic, readonly) UIView *nitroModalTouchRoot;
@end

/// Defined by nitrogen in HybridNitroModalComponent.mm.
@interface HybridNitroModalComponent : RCTViewComponentView
@end

@implementation HybridNitroModalComponent (NitroModalChildren)

- (nullable id<NitroModalChildHost>)nitroModal_childHost
{
  UIView *host = self.contentView;
  if ([host respondsToSelector:@selector(nitroModalMountChild:atIndex:)] &&
      [host respondsToSelector:@selector(nitroModalUnmountChild:)] &&
      [host respondsToSelector:@selector(nitroModalTouchRoot)]) {
    return (id<NitroModalChildHost>)host;
  }
  return nil;
}

- (void)mountChildComponentView:(UIView<RCTComponentViewProtocol> *)childComponentView index:(NSInteger)index
{
  id<NitroModalChildHost> host = [self nitroModal_childHost];
  if (host == nil) {
    [super mountChildComponentView:childComponentView index:index];
    return;
  }

  UIView *touchRoot = host.nitroModalTouchRoot;
  BOOL hasTouchHandler = NO;
  for (UIGestureRecognizer *recognizer in touchRoot.gestureRecognizers) {
    if ([recognizer isKindOfClass:[RCTSurfaceTouchHandler class]]) {
      hasTouchHandler = YES;
      break;
    }
  }
  if (!hasTouchHandler) {
    // The view retains the recognizer; it goes away together with the host.
    NitroModalTouchHandler *touchHandler = [NitroModalTouchHandler new];
    touchHandler.reactParent = self;
    [touchHandler attachToView:touchRoot];
  }

  [host nitroModalMountChild:childComponentView atIndex:index];
}

- (void)unmountChildComponentView:(UIView<RCTComponentViewProtocol> *)childComponentView index:(NSInteger)index
{
  id<NitroModalChildHost> host = [self nitroModal_childHost];
  if (host == nil) {
    [super unmountChildComponentView:childComponentView index:index];
    return;
  }
  [host nitroModalUnmountChild:childComponentView];
}

@end
