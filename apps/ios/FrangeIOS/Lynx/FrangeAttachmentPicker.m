//
//  FrangeAttachmentPicker.m
//  The whole attachment flow is a strictly serialized chain: pick UI on the main queue, then
//  reads and uploads one at a time. State transitions happen on the main queue only, so every
//  outcome — busy, full, error, cancel, interactive dismissal — completes exactly once.
//

#import "FrangeAttachmentPicker.h"
#import "FrangeIOS-Swift.h"

#import <AVFoundation/AVFoundation.h>
#import <PhotosUI/PhotosUI.h>
#import <UIKit/UIKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

/// Matches the bridge's own /api/uploads cap; Android bounds reads the same way.
static NSInteger const kMaxAttachmentCount = 10;
static NSInteger const kMaxAttachmentBytes = 25 * 1024 * 1024;

typedef void (^FrangeReadDone)(NSData * _Nullable data, NSString *name, NSString *mime, NSString * _Nullable error);

@interface FrangeAttachmentItem : NSObject
@property (nonatomic, strong, nullable) NSData *data;       // camera: already in memory
@property (nonatomic, strong, nullable) UIImage *image;     // camera: encoded off the UI thread
@property (nonatomic, strong, nullable) NSItemProvider *provider; // gallery: read within the load callback
@property (nonatomic, strong, nullable) NSURL *url;         // files: security-scoped copy
@property (nonatomic, copy, nullable) NSString *name;
@property (nonatomic, copy, nullable) NSString *mime;
@property (nonatomic) BOOL sendOriginal;
@end

@implementation FrangeAttachmentItem
@end

@interface FrangeAttachmentReview : UITableViewController
@property (nonatomic, copy) NSArray<FrangeAttachmentItem *> *items;
@property (nonatomic, copy) dispatch_block_t onAttach;
@property (nonatomic, copy) dispatch_block_t onCancel;
@end

@implementation FrangeAttachmentReview

- (void)viewDidLoad {
  [super viewDidLoad];
  self.title = @"Review attachments";
  self.navigationItem.leftBarButtonItem = [[UIBarButtonItem alloc]
      initWithBarButtonSystemItem:UIBarButtonSystemItemCancel target:self action:@selector(cancel)];
  self.navigationItem.rightBarButtonItem = [[UIBarButtonItem alloc]
      initWithTitle:@"Attach" style:UIBarButtonItemStyleDone target:self action:@selector(attach)];
}

- (void)attach { self.onAttach(); }
- (void)cancel { self.onCancel(); }

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
  return self.items.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
  UITableViewCell *cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleDefault reuseIdentifier:nil];
  FrangeAttachmentItem *item = self.items[indexPath.row];
  cell.selectionStyle = UITableViewCellSelectionStyleNone;
  cell.textLabel.text = item.name;
  cell.textLabel.numberOfLines = 2;
  UISegmentedControl *mode = [[UISegmentedControl alloc] initWithItems:@[@"Auto", @"Send original"]];
  mode.selectedSegmentIndex = item.sendOriginal ? 1 : 0;
  mode.accessibilityLabel = item.name;
  mode.tag = indexPath.row;
  [mode addTarget:self action:@selector(modeChanged:) forControlEvents:UIControlEventValueChanged];
  cell.accessoryView = mode;
  return cell;
}

- (void)modeChanged:(UISegmentedControl *)mode {
  self.items[mode.tag].sendOriginal = mode.selectedSegmentIndex == 1;
}

@end

@interface FrangeAttachmentPicker () <UIImagePickerControllerDelegate,
                                      UINavigationControllerDelegate,
                                      PHPickerViewControllerDelegate,
                                      UIDocumentPickerDelegate,
                                      UIAdaptivePresentationControllerDelegate,
                                      NSURLSessionTaskDelegate>
@property (nonatomic, copy, nullable) FrangeAttachmentCompletion completion;
@property (nonatomic, copy, nullable) FrangePairingProbe probe;
@property (nonatomic, copy, nullable) NSString *fingerprint;
@property (nonatomic, copy, nullable) NSString *baseURL;
@property (nonatomic, copy, nullable) NSString *token;
@property (nonatomic) NSInteger remaining;
@property (nonatomic, strong, nullable) UIViewController *presented;
@property (nonatomic, strong, nullable) NSURLSession *session;
@property (nonatomic, strong, nullable) NSMutableArray<NSDictionary *> *uploaded;
@property (nonatomic) BOOL finished;
@property (nonatomic, strong, nullable) NSUUID *operation;
@end

@implementation FrangeAttachmentPicker

- (NSURLSession *)uploadSession {
  // One session per pick, created lazily and invalidated at finish: a session retains its
  // delegate, so keeping it alive past the pick would retain the picker forever.
  if (!_session) {
    NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    // No cookies, no shared state: uploads carry only their own Authorization header.
    config.HTTPCookieStorage = nil;
    config.URLCache = nil;
    config.timeoutIntervalForRequest = 300;
    config.timeoutIntervalForResource = 300;
    _session = [NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:nil];
  }
  return _session;
}

- (BOOL)isBusy {
  return _completion != nil;
}

#pragma mark - Entry

- (void)pick:(NSString *)source
   remaining:(NSInteger)remaining
     baseURL:(NSString *)baseURL
       token:(NSString *)token
 pairingProbe:(FrangePairingProbe)probe
  completion:(FrangeAttachmentCompletion)completion {
  dispatch_async(dispatch_get_main_queue(), ^{
    if (self.completion) {
      completion([self jsonWithFiles:@[] error:@"The attachment picker is busy."]);
      return;
    }
    if (remaining < 1) {
      completion([self jsonWithFiles:@[] error:@"Remove a file before adding more."]);
      return;
    }
    self.completion = [completion copy];
    self.probe = [probe copy];
    // The fingerprint is the pairing this pick was started with — the exact arguments, not a
    // later re-read that could already reflect a re-pair.
    self.fingerprint = [@[baseURL, token] componentsJoinedByString:@"\n"];
    self.baseURL = [baseURL copy];
    self.token = [token copy];
    self.remaining = MIN(remaining, kMaxAttachmentCount);
    self.uploaded = [NSMutableArray array];
    self.finished = NO;
    self.operation = [NSUUID UUID];

    UIViewController *presenter = [self visibleController];
    if (!presenter) {
      [self finishWithError:@"Return to the chat to attach files."];
      return;
    }
    if ([source isEqualToString:@"camera"]) {
      [self presentCameraFrom:presenter];
    } else if ([source isEqualToString:@"gallery"]) {
      [self presentGalleryFrom:presenter];
    } else if ([source isEqualToString:@"files"]) {
      [self presentFilesFrom:presenter];
    } else {
      [self finishWithError:@"Unsupported attachment source."];
    }
  });
}

- (void)cancel {
  dispatch_async(dispatch_get_main_queue(), ^{
    if (!self.completion) return;
    // A cancellation kills in-flight uploads at once — finishTasksAndInvalidate would let them run.
    NSURLSession *session = self.session;
    self.session = nil;
    [session invalidateAndCancel];
    [self dismissPresented];
    // A cancellation is not an error: empty files, no message.
    [self finishWithFiles:@[] error:nil];
  });
}

#pragma mark - Presentation

- (UIViewController *)visibleController {
  UIWindowScene *scene = nil;
  for (UIScene *candidate in [UIApplication sharedApplication].connectedScenes) {
    if ([candidate isKindOfClass:[UIWindowScene class]] &&
        candidate.activationState == UISceneActivationStateForegroundActive) {
      scene = (UIWindowScene *)candidate;
      break;
    }
  }
  // The key window of the foreground scene only — never a controller across scenes, and never
  // a background scene as a fallback: no foreground scene means no presentation at all.
  UIViewController *controller = scene.keyWindow.rootViewController;
  while (controller.presentedViewController) {
    controller = controller.presentedViewController;
  }
  return controller;
}

- (void)present:(UIViewController *)controller from:(UIViewController *)presenter {
  self.presented = controller;
  controller.presentationController.delegate = self;
  [presenter presentViewController:controller animated:YES completion:nil];
}

- (void)dismissPresented {
  UIViewController *controller = self.presented;
  self.presented = nil;
  [controller dismissViewControllerAnimated:YES completion:nil];
}

- (void)presentationControllerDidDismiss:(UIPresentationController *)presentationController {
  // An interactive swipe-down is a plain cancellation — and the finish guard keeps it once-only
  // even when the picker's own delegate cancellation also fires.
  if (presentationController.presentedViewController != self.presented) return;
  self.presented = nil;
  [self finishWithFiles:@[] error:nil];
}

- (void)reviewItems:(NSArray<FrangeAttachmentItem *> *)items {
  NSUUID *operation = self.operation;
  UIViewController *picker = self.presented;
  self.presented = nil;
  dispatch_block_t showReview = ^{
    if (self.operation != operation) return;
    if (![self pairingUnchanged]) {
      [self finishWithError:@"The pairing changed while attaching; nothing more was sent."];
      return;
    }
    UIViewController *presenter = [self visibleController];
    if (!presenter) {
      [self finishWithError:@"Return to the chat to attach files."];
      return;
    }
    FrangeAttachmentReview *review = [[FrangeAttachmentReview alloc] initWithStyle:UITableViewStyleInsetGrouped];
    review.items = items;
    __weak FrangeAttachmentPicker *weakSelf = self;
    review.onAttach = ^{
      FrangeAttachmentPicker *picker = weakSelf;
      if (picker.operation != operation) return;
      [picker dismissPresented];
      [picker processItems:items index:0];
    };
    review.onCancel = ^{
      FrangeAttachmentPicker *picker = weakSelf;
      if (picker.operation == operation) [picker finishWithFiles:@[] error:nil];
    };
    UINavigationController *sheet = [[UINavigationController alloc] initWithRootViewController:review];
    [self present:sheet from:presenter];
  };
  if (picker.presentingViewController) {
    [picker dismissViewControllerAnimated:YES completion:showReview];
  } else {
    showReview();
  }
}

#pragma mark - Camera

- (void)presentCameraFrom:(UIViewController *)presenter {
  if (![UIImagePickerController isSourceTypeAvailable:UIImagePickerControllerSourceTypeCamera]) {
    [self finishWithError:@"The camera is not available on this device."];
    return;
  }
  AVAuthorizationStatus status = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];
  if (status == AVAuthorizationStatusDenied || status == AVAuthorizationStatusRestricted) {
    [self finishWithError:@"Camera access is required to take a photo."];
    return;
  }
  if (status == AVAuthorizationStatusNotDetermined) {
    NSUUID *operation = self.operation;
    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL granted) {
      dispatch_async(dispatch_get_main_queue(), ^{
        if (self.operation != operation) return;
        if (!granted) {
          [self finishWithError:@"Camera access is required to take a photo."];
          return;
        }
        [self presentCameraFrom:presenter];
      });
    }];
    return;
  }
  UIImagePickerController *picker = [[UIImagePickerController alloc] init];
  picker.sourceType = UIImagePickerControllerSourceTypeCamera;
  picker.mediaTypes = @[UTTypeImage.identifier];
  picker.delegate = self;
  [self present:picker from:presenter];
}

- (void)imagePickerController:(UIImagePickerController *)picker didFinishPickingMediaWithInfo:(NSDictionary<UIImagePickerControllerInfoKey, id> *)info {
  if (picker != self.presented || !self.completion) return;
  if (![self pairingUnchanged]) {
    [self finishWithError:@"The pairing changed while attaching; nothing more was sent."];
    return;
  }
  UIImage *image = info[UIImagePickerControllerOriginalImage];
  if (!image) {
    [self finishWithError:@"Could not read the photo."];
    return;
  }
  FrangeAttachmentItem *item = [[FrangeAttachmentItem alloc] init];
  item.image = image;
  item.name = @"photo.jpg";
  item.mime = @"image/jpeg";
  [self reviewItems:@[item]];
}

- (void)imagePickerControllerDidCancel:(UIImagePickerController *)picker {
  if (picker != self.presented) return;
  [self dismissPresented];
  [self finishWithFiles:@[] error:nil];
}

#pragma mark - Gallery

- (void)presentGalleryFrom:(UIViewController *)presenter {
  PHPickerConfiguration *config = [[PHPickerConfiguration alloc] init];
  config.selectionLimit = self.remaining;
  config.filter = [PHPickerFilter anyFilterMatchingSubfilters:@[[PHPickerFilter imagesFilter], [PHPickerFilter videosFilter]]];
  config.preferredAssetRepresentationMode = PHPickerConfigurationAssetRepresentationModeCurrent;
  PHPickerViewController *picker = [[PHPickerViewController alloc] initWithConfiguration:config];
  picker.delegate = self;
  [self present:picker from:presenter];
}

- (void)picker:(PHPickerViewController *)picker didFinishPicking:(NSArray<PHPickerResult *> *)results {
  if (picker != self.presented || !self.completion) return;
  if (results.count == 0) {
    [self finishWithFiles:@[] error:nil];
    return;
  }
  // Over-count is rejected before a single byte is read or uploaded.
  if ((NSInteger)results.count > self.remaining) {
    [self finishWithError:[NSString stringWithFormat:@"Select up to %ld more files.", (long)self.remaining]];
    return;
  }
  NSMutableArray<FrangeAttachmentItem *> *items = [NSMutableArray array];
  for (PHPickerResult *result in results) {
    FrangeAttachmentItem *item = [[FrangeAttachmentItem alloc] init];
    item.provider = result.itemProvider;
    NSString *type = [self typeIdentifierFor:item.provider];
    NSString *ext = [[UTType typeWithIdentifier:type ?: UTTypeData.identifier] preferredFilenameExtension] ?: @"bin";
    NSString *name = item.provider.suggestedName;
    if (!name.length) {
      name = [item.provider hasItemConformingToTypeIdentifier:UTTypeMovie.identifier] ? @"video" : @"image";
    }
    item.name = name.pathExtension.length ? name : [name stringByAppendingPathExtension:ext];
    [items addObject:item];
  }
  [self reviewItems:items];
}

#pragma mark - Files

- (void)presentFilesFrom:(UIViewController *)presenter {
  UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:@[UTTypeData] asCopy:YES];
  picker.allowsMultipleSelection = YES;
  picker.delegate = self;
  [self present:picker from:presenter];
}

- (void)documentPicker:(UIDocumentPickerViewController *)controller didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
  if (controller != self.presented || !self.completion) return;
  if (urls.count == 0) {
    [self finishWithFiles:@[] error:nil];
    return;
  }
  if ((NSInteger)urls.count > self.remaining) {
    [self finishWithError:[NSString stringWithFormat:@"Select up to %ld more files.", (long)self.remaining]];
    return;
  }
  NSMutableArray<FrangeAttachmentItem *> *items = [NSMutableArray array];
  for (NSURL *url in urls) {
    FrangeAttachmentItem *item = [[FrangeAttachmentItem alloc] init];
    item.url = url;
    item.name = url.lastPathComponent ?: @"file";
    [items addObject:item];
  }
  [self reviewItems:items];
}

- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller {
  if (controller != self.presented) return;
  [self dismissPresented];
  [self finishWithFiles:@[] error:nil];
}

#pragma mark - Serialized read + upload chain

/// Reads at most the cap plus one byte, so an oversized file costs a bounded buffer instead of
/// its full size — and an empty or unreadable file is rejected here rather than uploaded.
- (NSData *)readBounded:(NSURL *)url error:(NSString * _Nullable * _Nullable)error {
  NSError *openError = nil;
  NSFileHandle *handle = [NSFileHandle fileHandleForReadingFromURL:url error:&openError];
  if (!handle) {
    if (error) *error = @"Could not read a file.";
    return nil;
  }
  NSError *readError = nil;
  NSData *data = [handle readDataUpToLength:(NSUInteger)kMaxAttachmentBytes + 1 error:&readError];
  [handle closeFile];
  if (readError || !data) {
    if (error) *error = @"Could not read a file.";
    return nil;
  }
  if (data.length == 0) {
    if (error) *error = @"The file is empty.";
    return nil;
  }
  return data;
}

/// One item at a time: read fully, upload fully, then the next. Every continuation returns to the
/// main queue before touching state, so the chain can never overlap itself.
- (void)processItems:(NSArray<FrangeAttachmentItem *> *)items index:(NSInteger)index {
  if (!self.completion) return;
  if (![self pairingUnchanged]) {
    [self finishWithError:@"The pairing changed while attaching; nothing more was sent."];
    return;
  }
  if (index >= (NSInteger)items.count) {
    [self finishWithFiles:self.uploaded error:nil];
    return;
  }
  FrangeAttachmentItem *item = items[index];
  NSUUID *operation = self.operation;
  [self read:item completion:^(NSData *data, NSString *name, NSString *mime, NSString *error) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (self.operation != operation) return;
      if (error || !data) {
        [self finishWithPartialError:error ?: @"Could not read a file."];
        return;
      }
      if ((NSInteger)data.length > kMaxAttachmentBytes) {
        [self finishWithPartialError:@"A file is too large to attach."];
        return;
      }
      if (![self pairingUnchanged]) {
        [self finishWithError:@"The pairing changed while attaching; nothing more was sent."];
        return;
      }
      void (^send)(NSData *, NSString *, NSString *) = ^(NSData *bytes, NSString *filename, NSString *mimeType) {
        dispatch_async(dispatch_get_main_queue(), ^{
          if (self.operation != operation) return;
          if (![self pairingUnchanged]) {
            [self finishWithError:@"The pairing changed while attaching; nothing more was sent."];
            return;
          }
          [self upload:bytes name:filename mime:mimeType completion:^(NSString *uploadId, NSString *uploadError) {
            dispatch_async(dispatch_get_main_queue(), ^{
              if (self.operation != operation) return;
              if (uploadError || !uploadId) {
                [self finishWithPartialError:@"Could not attach a file. Check its size and the bridge connection."];
                return;
              }
              [self.uploaded addObject:@{
                @"id" : uploadId,
                @"name" : filename,
                @"mime" : mimeType,
                @"size" : @(bytes.length),
              }];
              [self processItems:items index:index + 1];
            });
          }];
        });
      };
      if (item.sendOriginal) {
        send(data, name, mime);
      } else {
        [FrangeMediaPreparation prepareData:data name:name mime:mime completion:send];
      }
    });
  }];
}

- (void)read:(FrangeAttachmentItem *)item completion:(FrangeReadDone)done {
  if (item.image) {
    // JPEG encoding is real work: off the UI thread, like every other read.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSData *encoded = UIImageJPEGRepresentation(item.image, 0.85);
      done(encoded, item.name ?: @"photo.jpg", item.mime ?: @"image/jpeg", encoded ? nil : @"Could not read the photo.");
    });
    return;
  }
  if (item.data) {
    done(item.data, item.name ?: @"photo.jpg", item.mime ?: @"image/jpeg", nil);
    return;
  }
  if (item.url) {
    // Document copies live in the app's inbox; scoped access is still entered and left inside
    // the read so a non-copied URL never escapes its grant.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSURL *url = item.url;
      BOOL scoped = [url startAccessingSecurityScopedResource];
      NSString *readError = nil;
      NSData *data = [self readBounded:url error:&readError];
      if (scoped) [url stopAccessingSecurityScopedResource];
      NSString *name = url.lastPathComponent ?: @"file";
      NSString *mime = [self mimeForName:name] ?: @"application/octet-stream";
      done(data, name, data ? mime : nil, data ? nil : (readError ?: @"Could not read a file."));
    });
    return;
  }
  if (item.provider) {
    NSItemProvider *provider = item.provider;
    NSString *type = [self typeIdentifierFor:provider];
    if (!type) {
      done(nil, @"", @"", @"Could not read a file.");
      return;
    }
    NSString *name = item.name ?: @"file";
    [provider loadFileRepresentationForTypeIdentifier:type completionHandler:^(NSURL *url, NSError *error) {
      // The temporary file is only valid inside this callback: the bytes are read here, never
      // after it returns, and the read itself stays off the UI thread.
      NSData *data = nil;
      NSString *readError = nil;
      if (!error && url) {
        data = [self readBounded:url error:&readError];
      }
      NSString *mime = [[UTType typeWithIdentifier:type] preferredMIMEType] ?: @"application/octet-stream";
      done(data, name, mime, data ? nil : (readError ?: @"Could not read a file."));
    }];
    return;
  }
  done(nil, @"", @"", @"Could not read a file.");
}

- (NSString *)typeIdentifierFor:(NSItemProvider *)provider {
  for (NSString *identifier in provider.registeredTypeIdentifiers) {
    UTType *type = [UTType typeWithIdentifier:identifier];
    if ([type conformsToType:UTTypeImage] || [type conformsToType:UTTypeMovie] || [type conformsToType:UTTypeVideo]) {
      return identifier;
    }
  }
  return provider.registeredTypeIdentifiers.firstObject;
}

- (NSString *)mimeForName:(NSString *)name {
  NSString *ext = name.pathExtension;
  if (!ext.length) return nil;
  UTType *type = [UTType typeWithFilenameExtension:ext];
  return type.preferredMIMEType;
}

#pragma mark - Upload

- (BOOL)pairingUnchanged {
  // Fail closed: without a probe there is no way to prove the pairing still matches.
  if (!self.probe || !self.fingerprint) return NO;
  NSString *current = self.probe();
  return current && [current isEqualToString:self.fingerprint];
}

- (void)upload:(NSData *)data name:(NSString *)name mime:(NSString *)mime completion:(void (^)(NSString *uploadId, NSString *error))done {
  // The pairing is captured here on the main thread: the finish path nils these properties,
  // so reading them later on a background queue would race the finish.
  NSString *baseURL = self.baseURL;
  NSString *token = self.token;
  NSUUID *operation = self.operation;
  NSURL *url = [NSURL URLWithString:[[baseURL stringByTrimmingCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@"/"]] stringByAppendingString:@"/api/uploads"]];
  if (!url || !token.length) {
    done(nil, @"bad url");
    return;
  }
  // Base64 and JSON encoding of up to 25 MB is real work: never on the caller's (main) thread.
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSDictionary *body = @{
      @"name" : name,
      @"mimeType" : mime,
      @"base64" : [data base64EncodedStringWithOptions:0],
    };
    NSError *serializeError = nil;
    NSData *payload = [NSJSONSerialization dataWithJSONObject:body options:0 error:&serializeError];
    if (!payload) {
      done(nil, @"serialize");
      return;
    }
    // Back on the main queue before touching the bridge: a finished or re-paired pick
    // never dispatches its payload, even if the encoding outlived the picker.
    dispatch_async(dispatch_get_main_queue(), ^{
      if (self.operation != operation) return;
      if (![self pairingUnchanged]) {
        [self finishWithError:@"Pairing changed."];
        return;
      }
      [self sendPayload:payload url:url token:token completion:done];
    });
  });
}

- (void)sendPayload:(NSData *)payload url:(NSURL *)url token:(NSString *)token completion:(void (^)(NSString *uploadId, NSString *error))done {
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
  request.HTTPMethod = @"POST";
  request.HTTPBody = payload;
  [request setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
  [request setValue:[@"Bearer " stringByAppendingString:token] forHTTPHeaderField:@"Authorization"];
  NSURLSessionDataTask *task = [[self uploadSession] dataTaskWithRequest:request completionHandler:^(NSData *responseData, NSURLResponse *response, NSError *error) {
    if (error || !responseData) {
      done(nil, @"network");
      return;
    }
    NSInteger status = [(NSHTTPURLResponse *)response statusCode];
    if (status < 200 || status >= 300) {
      done(nil, @"status");
      return;
    }
    NSDictionary *json = [NSJSONSerialization JSONObjectWithData:responseData options:0 error:nil];
    NSString *uploadId = [json isKindOfClass:[NSDictionary class]] ? json[@"id"] : nil;
    if (![uploadId isKindOfClass:[NSString class]] || !uploadId.length) {
      done(nil, @"missing id");
      return;
    }
    done(uploadId, nil);
  }];
  [task resume];
}

/// Redirects are never followed: the upload either lands on the bridge itself or fails.
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request completionHandler:(void (^)(NSURLRequest * _Nullable))completionHandler {
  completionHandler(nil);
}

#pragma mark - Completion

/// Internal errors stay internal: the user only ever sees the generic messages.
- (void)finishWithError:(NSString *)message {
  [self finishWithFiles:@[] error:message];
}

/// Keeps whatever already uploaded — those files are real references on the bridge.
- (void)finishWithPartialError:(NSString *)message {
  [self finishWithFiles:self.uploaded error:message];
}

- (void)finishWithFiles:(NSArray<NSDictionary *> *)files error:(NSString * _Nullable)error {
  if (self.finished) return;
  self.finished = YES;
  // Files are only ever delivered for the pairing they were uploaded to: a re-pair in flight
  // invalidates even the completed partial results.
  if (files.count > 0 && ![self pairingUnchanged]) {
    files = @[];
    error = @"The pairing changed while attaching; files were not attached.";
  }
  FrangeAttachmentCompletion completion = self.completion;
  // Every reference is dropped before the callback: the picker is reusable and nothing cycles.
  self.completion = nil;
  self.operation = nil;
  self.probe = nil;
  self.fingerprint = nil;
  self.baseURL = nil;
  self.token = nil;
  self.uploaded = nil;
  // Invalidating releases the delegate reference once any in-flight task settles; the chain is
  // serial, so at most the final completed task's callback is still unwinding.
  NSURLSession *session = self.session;
  self.session = nil;
  [session finishTasksAndInvalidate];
  [self dismissPresented];
  if (completion) {
    completion([self jsonWithFiles:files error:error]);
  }
}

- (NSString *)jsonWithFiles:(NSArray<NSDictionary *> *)files error:(NSString * _Nullable)error {
  NSMutableDictionary *result = [NSMutableDictionary dictionary];
  result[@"files"] = files ?: @[];
  if (error) result[@"error"] = error;
  NSData *data = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
  return data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : @"{\"files\":[]}";
}

@end
