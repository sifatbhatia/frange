//
//  FrangeHost.m
//  The bridge pairing token is a Keychain generic password scoped to this device only —
//  never in UserDefaults. The URL, last thread and appearance are ordinary preferences.
//  Only those four keys are served to the bundle at all.
//

#import "FrangeHost.h"
#import "FrangeAttachmentPicker.h"

#import <Security/Security.h>
#import <UIKit/UIKit.h>
// The shadow node classes are declared in the UI headers themselves in XElement 4.2.0.
#import <XElement/LynxUIInput.h>
#import <XElement/LynxUITextArea.h>
#import <XElement/LynxUISVG.h>
#import <XElement/LynxUIBlurView.h>

NSNotificationName const FrangeScanRequestedNotification = @"FrangeScanRequested";

static NSString *const kTokenKey = @"interfrange.bridge.token";
static NSString *const kURLKey = @"interfrange.bridge.url";
static NSString *const kThreadKey = @"frange.lastThread";
static NSString *const kAppearanceKey = @"frange.appearance";

/// One scan at a time; the callback block is resolved exactly once and then dropped.
static LynxCallbackBlock pendingScanCallback = nil;
/// The module instance that started the pending scan, so a destroyed owner cannot be
/// stranded — and a different instance's destruction can never cancel it.
static __weak FrangeHost *scanOwner = nil;

@interface FrangeHost ()
/// One picker per module instance — never a global, so a second Lynx page can never cross them.
@property (nonatomic, strong, nullable) FrangeAttachmentPicker *attachmentPicker;
@end

@implementation FrangeHost

+ (NSString *)name {
  return @"FrangeHost";
}

+ (void)installInConfig:(LynxConfig *)config {
  [config registerModule:self];
  [config registerUI:LynxUIInput.class withName:@"input"];
  [config registerShadowNode:LynxUIInputShadowNode.class withName:@"input"];
  [config registerUI:LynxUITextArea.class withName:@"textarea"];
  [config registerShadowNode:LynxUITextAreaShadowNode.class withName:@"textarea"];
  [config registerUI:LynxUISVG.class withName:@"svg"];
  [config registerUI:LynxUIBlurView.class withName:@"blur-view"];
}

+ (NSDictionary<NSString *, NSString *> *)methodLookup {
  return @{
    @"getItem" : NSStringFromSelector(@selector(getItem:)),
    @"setItem" : NSStringFromSelector(@selector(setItem:value:)),
    @"removeItem" : NSStringFromSelector(@selector(removeItem:)),
    @"copyText" : NSStringFromSelector(@selector(copyText:)),
    @"openTerminal" : NSStringFromSelector(@selector(openTerminal:)),
    @"scanPairingCode" : NSStringFromSelector(@selector(scanPairingCode:)),
    @"pickAttachment" : NSStringFromSelector(@selector(pickAttachment:remaining:done:)),
  };
}

+ (void)finishScan:(NSString *)text {
  LynxCallbackBlock callback = pendingScanCallback;
  pendingScanCallback = nil;
  scanOwner = nil;
  if (callback) {
    callback(text ?: @"");
  }
}

#pragma mark - Keychain

+ (NSString *)keychainService {
  return [[NSBundle mainBundle] bundleIdentifier] ?: @"app.frange.ios";
}

+ (NSString *)readToken {
  NSDictionary *query = @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : [self keychainService],
    (__bridge id)kSecAttrAccount : kTokenKey,
    (__bridge id)kSecReturnData : @YES,
    (__bridge id)kSecMatchLimit : (__bridge id)kSecMatchLimitOne,
  };
  CFTypeRef result = NULL;
  if (SecItemCopyMatching((__bridge CFDictionaryRef)query, &result) == errSecSuccess) {
    NSData *data = (__bridge_transfer NSData *)result;
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  }
  return nil;
}

+ (void)writeToken:(NSString *)value {
  NSDictionary *match = @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : [self keychainService],
    (__bridge id)kSecAttrAccount : kTokenKey,
  };
  NSData *data = [value dataUsingEncoding:NSUTF8StringEncoding];
  OSStatus status = SecItemUpdate((__bridge CFDictionaryRef)match,
                                  (__bridge CFDictionaryRef)@{(__bridge id)kSecValueData : data});
  if (status == errSecItemNotFound) {
    NSMutableDictionary *item = [match mutableCopy];
    item[(__bridge id)kSecValueData] = data;
    item[(__bridge id)kSecAttrAccessible] = (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
    SecItemAdd((__bridge CFDictionaryRef)item, NULL);
  }
}

+ (void)deleteToken {
  NSDictionary *match = @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : [self keychainService],
    (__bridge id)kSecAttrAccount : kTokenKey,
  };
  SecItemDelete((__bridge CFDictionaryRef)match);
}

+ (BOOL)isAllowlisted:(NSString *)key {
  return [key isEqualToString:kTokenKey] || [key isEqualToString:kURLKey] ||
         [key isEqualToString:kThreadKey] || [key isEqualToString:kAppearanceKey];
}

#pragma mark - Module methods

- (NSString *_Nullable)getItem:(NSString *)key {
  if (![FrangeHost isAllowlisted:key]) return nil;
  if ([key isEqualToString:kTokenKey]) return [FrangeHost readToken];
  return [[NSUserDefaults standardUserDefaults] stringForKey:key];
}

- (void)setItem:(NSString *)key value:(NSString *)value {
  if (![FrangeHost isAllowlisted:key]) return;
  if ([key isEqualToString:kTokenKey]) {
    [FrangeHost writeToken:value];
    return;
  }
  [[NSUserDefaults standardUserDefaults] setObject:value forKey:key];
}

- (void)removeItem:(NSString *)key {
  if (![FrangeHost isAllowlisted:key]) return;
  if ([key isEqualToString:kTokenKey]) {
    [FrangeHost deleteToken];
    return;
  }
  [[NSUserDefaults standardUserDefaults] removeObjectForKey:key];
}

- (void)copyText:(NSString *)text {
  dispatch_async(dispatch_get_main_queue(), ^{
    [UIPasteboard generalPasteboard].string = text;
  });
}

- (void)openTerminal:(NSString *)threadID {
  if (![threadID isKindOfClass:NSString.class] || !threadID.length) return;
  dispatch_async(dispatch_get_main_queue(), ^{
    [[NSNotificationCenter defaultCenter] postNotificationName:@"FrangeTerminalRequested" object:threadID];
  });
}

- (void)scanPairingCode:(LynxCallbackBlock)callback {
  dispatch_async(dispatch_get_main_queue(), ^{
    if (pendingScanCallback) {
      // One scan at a time: a concurrent request is cancelled immediately.
      callback(@"");
      return;
    }
    pendingScanCallback = [callback copy];
    scanOwner = self;
    [[NSNotificationCenter defaultCenter] postNotificationName:FrangeScanRequestedNotification object:nil];
  });
}

- (void)pickAttachment:(NSString *)source remaining:(NSNumber *)remaining done:(LynxCallbackBlock)done {
  dispatch_async(dispatch_get_main_queue(), ^{
    if (self.attachmentPicker.isBusy) {
      done(@"{\"files\":[],\"error\":\"The attachment picker is busy.\"}");
      return;
    }
    if (remaining.integerValue < 1) {
      done(@"{\"files\":[],\"error\":\"Remove a file before adding more.\"}");
      return;
    }
    // The pairing is captured now; every upload and the final result are blocked if it changes.
    NSString *baseURL = [[NSUserDefaults standardUserDefaults] stringForKey:kURLKey];
    NSString *token = [FrangeHost readToken];
    if (!baseURL.length || !token.length) {
      done(@"{\"files\":[],\"error\":\"Connect to the bridge before attaching files.\"}");
      return;
    }
    FrangePairingProbe probe = ^NSString *{
      NSString *url = [[NSUserDefaults standardUserDefaults] stringForKey:kURLKey];
      NSString *secret = [FrangeHost readToken];
      if (!url.length || !secret.length) return nil;
      return [NSString stringWithFormat:@"%@\n%@", url, secret];
    };
    if (!self.attachmentPicker) {
      self.attachmentPicker = [[FrangeAttachmentPicker alloc] init];
    }
    [self.attachmentPicker pick:source
                      remaining:remaining.integerValue
                        baseURL:baseURL
                          token:token
                    pairingProbe:probe
                     completion:^(NSString *json) {
      done(json);
    }];
  });
}

- (void)destroy {
  // A destroyed module must never strand a pending scan — but only its own.
  dispatch_async(dispatch_get_main_queue(), ^{
    if (scanOwner == self) {
      [FrangeHost finishScan:@""];
    }
    // And its attachment flow completes as a cancellation rather than dangling.
    [self.attachmentPicker cancel];
  });
}

@end
