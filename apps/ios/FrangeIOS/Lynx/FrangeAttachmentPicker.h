//
//  FrangeAttachmentPicker.h
//  One attachment flow at a time for the shared Lynx bundle: camera, gallery or files,
//  then authenticated uploads to the bridge. Exactly one completion per pick, never a leak
//  of raw errors, and results only ever for the pairing they started with.
//

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Receives the JSON result string exactly once: {"files":[{id,name,mime,size}],error?:...}.
typedef void (^FrangeAttachmentCompletion)(NSString *json);

/// Returns the current pairing fingerprint (base URL + token); compared against the one the
/// pick started with, so a re-paired app never finishes somebody else's upload.
typedef NSString * _Nullable (^FrangePairingProbe)(void);

@interface FrangeAttachmentPicker : NSObject

/// True while a pick or its uploads are in flight — a second pick is refused as busy.
@property (nonatomic, readonly, getter=isBusy) BOOL busy;

/// Starts a pick for `source` ("camera", "gallery" or "files"). `remaining` is the number of
/// attachment slots left and is capped at 10. Everything runs on the main queue entry-wise;
/// file reads and uploads continue on serial background work.
- (void)pick:(NSString *)source
   remaining:(NSInteger)remaining
     baseURL:(NSString *)baseURL
       token:(NSString *)token
 pairingProbe:(FrangePairingProbe)probe
  completion:(FrangeAttachmentCompletion)completion;

/// Cancels any in-flight pick or upload series, completing as a user cancellation exactly once.
- (void)cancel;

@end

NS_ASSUME_NONNULL_END
