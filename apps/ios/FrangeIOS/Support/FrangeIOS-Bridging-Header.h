//
//  FrangeIOS-Bridging-Header.h
//  Lynx is an Objective-C framework, so Swift needs its headers declared here once.
//  Set this file as "Objective-C Bridging Header" in the target's build settings.
//

#import <Lynx/LynxConfig.h>
#import <Lynx/LynxEnv.h>
#import <Lynx/LynxTemplateProvider.h>
#import <Lynx/LynxTemplateData.h>
#import <Lynx/LynxView.h>
#import <Lynx/LynxViewBuilder.h>

// The app's own module: storage, clipboard and the scanner bridge for the shared bundle.
#import "../Lynx/FrangeHost.h"