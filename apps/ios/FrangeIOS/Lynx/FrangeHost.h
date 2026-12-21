//
//  FrangeHost.h
//  Native services for the shared Lynx bundle: key/value persistence, clipboard and the
//  pairing-code scanner. Registered on the LynxConfig before the page loads.
//

#import <Foundation/Foundation.h>
#import <Lynx/LynxModule.h>
#import <Lynx/LynxConfig.h>

NS_ASSUME_NONNULL_BEGIN

/// Posted on the main thread when JS asks for the scanner. RootShell presents the sheet;
/// the result (or cancellation) always returns through +finishScan:, exactly once.
extern NSNotificationName const FrangeScanRequestedNotification;

@interface FrangeHost : NSObject <LynxModule>

/// Installs the module and the XElement UI components the shared bundle uses.
+ (void)installInConfig:(LynxConfig *)config NS_SWIFT_NAME(install(in:));

/// Resolves the pending scan, if any. Cancellation is the empty string; a second call is a no-op.
+ (void)finishScan:(NSString *)text;

+ (nullable NSString *)readToken;

@end

NS_ASSUME_NONNULL_END
