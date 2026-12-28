plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.kotlin.compose)
  alias(libs.plugins.kotlin.serialization)
}

android {
  namespace = "app.frange.mobile"
  // AndroidX Core 1.19 and Lifecycle 2.11 require API 37 compilation.
  // targetSdk stays separate so runtime behavior changes remain an explicit migration.
  compileSdk = 37

  defaultConfig {
    applicationId = "app.frange.mobile"
    minSdk = 28
    targetSdk = 36
    versionCode = 10131
    versionName = "1.1.31"
    testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
  }

  buildTypes {
    release {
      isMinifyEnabled = false
    }
    debug {
      isMinifyEnabled = false
      // On this branch the debug build is the Lynx-UI app, installed beside the user's
      // real Interfrange app instead of replacing it.
      applicationIdSuffix = ".lynx"
    }
    // Release-like build for scrolling performance measurement: same Lynx package and
    // debug key as the day-to-day build, without debugger overhead. Production unaffected.
    create("benchmark") {
      initWith(getByName("release"))
      applicationIdSuffix = ".lynx"
      signingConfig = signingConfigs.getByName("debug")
      matchingFallbacks += listOf("release")
    }
  }

  buildFeatures {
    compose = true
  }

  lint {
    abortOnError = false
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}

val lynxBundle = File(rootProject.projectDir, "../lynx/dist/main.lynx.bundle")
val lynxAsset = layout.projectDirectory.file("src/main/assets/main.lynx")
val copyLynxBundle by tasks.registering {
  inputs.files(lynxBundle)
  outputs.file(lynxAsset)
  doLast {
    check(lynxBundle.isFile && lynxBundle.length() > 0) {
      "Missing Lynx UI. Run npm ci and npm run build in apps/lynx before packaging Android."
    }
    val outputFile = lynxAsset.asFile
    outputFile.parentFile.mkdirs()
    lynxBundle.copyTo(outputFile, overwrite = true)
    logger.lifecycle("Copied Lynx UI bundle from ${lynxBundle.absolutePath}")
  }
}

tasks.named("preBuild").configure { dependsOn(copyLynxBundle) }

dependencies {
  implementation(platform(libs.androidx.compose.bom))
  implementation(libs.androidx.compose.ui)
  implementation("dev.chrisbanes.haze:haze:2.1.0")
  implementation("dev.chrisbanes.haze:haze-blur:2.1.0")
  implementation(libs.androidx.compose.material3)
  implementation(libs.androidx.compose.ui.tooling.preview)
  implementation(libs.androidx.activity.compose)
  implementation(libs.androidx.core.ktx)
  implementation(libs.androidx.lifecycle.runtime.ktx)
  implementation(libs.androidx.lifecycle.viewmodel.ktx)
  implementation(libs.androidx.lifecycle.viewmodel.compose)
  implementation(libs.androidx.webkit)
  implementation(libs.androidx.camera.core)
  implementation(libs.androidx.camera.camera2)
  implementation(libs.androidx.camera.lifecycle)
  implementation(libs.androidx.camera.view)
  implementation(libs.barcode.scanning)
  implementation(libs.okhttp)
  implementation(libs.kotlinx.serialization.json)
  implementation(libs.kotlinx.coroutines.android)
  implementation("androidx.media3:media3-transformer:1.11.1")
  implementation("androidx.media3:media3-effect:1.11.1")

  // Lynx 4.2 Android host. PrimJS has its own independently versioned release.
  implementation("org.lynxsdk.lynx:lynx:4.2.0")
  implementation("org.lynxsdk.lynx:lynx-jssdk:4.2.0")
  implementation("org.lynxsdk.lynx:lynx-trace:4.2.0")
  implementation("org.lynxsdk.lynx:primjs:4.2.1")
  implementation("org.lynxsdk.lynx:lynx-service-image:4.2.0")
  implementation("org.lynxsdk.lynx:lynx-service-log:4.2.0")
  implementation("org.lynxsdk.lynx:lynx-service-http:4.2.0")
  // XElement registry + the extended elements the Lynx bundle uses (input, svg).
  // Without these the native host logs "No BehaviorController defined for class input/svg"
  // and the elements render nothing.
  implementation("org.lynxsdk.lynx:xelement:4.2.0") {
    exclude(group = "org.lynxsdk.lynx")
  }
  implementation("org.lynxsdk.lynx:xelement-input:4.2.0")
  implementation("org.lynxsdk.lynx:xelement-svg:4.2.0")
  implementation("org.lynxsdk.lynx:xelement-blur-view:4.2.0")
  implementation("com.facebook.fresco:fresco:2.3.0")
  implementation("com.facebook.fresco:animated-gif:2.3.0")
  implementation("com.facebook.fresco:animated-webp:2.3.0")
  implementation("com.facebook.fresco:webpsupport:2.3.0")
  implementation("com.facebook.fresco:animated-base:2.3.0")

  debugImplementation(libs.androidx.compose.ui.tooling)

  testImplementation(libs.junit)
  testImplementation(libs.kotlinx.coroutines.test)
}

// The shared transcript fixtures (tests-shared/) live outside the module: editing them must re-run the tests.
tasks.withType<Test> {
    inputs.dir(File(rootProject.projectDir, "../../tests-shared"))
}
