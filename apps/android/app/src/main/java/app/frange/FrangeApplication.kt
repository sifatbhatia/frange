package app.frange

import android.app.Activity
import android.app.Application
import android.os.Bundle
import app.frange.kit.RunNotifier
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.core.ImagePipelineConfig
import com.facebook.imagepipeline.memory.PoolConfig
import com.facebook.imagepipeline.memory.PoolFactory
import com.lynx.service.http.LynxHttpService
import com.lynx.service.image.LynxImageService
import com.lynx.service.log.LynxLogService
import com.lynx.tasm.LynxEnv
import com.lynx.tasm.service.LynxServiceCenter

class FrangeApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        val poolFactory = PoolFactory(PoolConfig.newBuilder().build())
        val imageConfig = ImagePipelineConfig.newBuilder(applicationContext)
            .setPoolFactory(poolFactory)
            .build()
        Fresco.initialize(applicationContext, imageConfig)

        LynxServiceCenter.inst().registerService(LynxImageService.getInstance())
        LynxServiceCenter.inst().registerService(LynxLogService)
        LynxServiceCenter.inst().registerService(LynxHttpService)
        allowLongLivedStreams()
        LynxEnv.inst().init(this, null, LynxBundleTemplateProvider(this), null)
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            // Started (not resumed) survives the configuration-change overlap: the incoming
            // instance starts before the outgoing one stops.
            override fun onActivityStarted(activity: Activity) {
                startedActivities++
                RunNotifier.appInForeground = startedActivities > 0
            }

            override fun onActivityStopped(activity: Activity) {
                startedActivities = (startedActivities - 1).coerceAtLeast(0)
                RunNotifier.appInForeground = startedActivities > 0
            }

            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        })
    }

    private var startedActivities = 0

    /**
     * Lynx's HTTP service builds a default OkHttpClient, whose 10 s read timeout kills an agent
     * run's event stream whenever the model thinks for longer than that between events. The
     * service exposes no configuration, so its client is swapped for one without a read timeout.
     * If a future Lynx renames the field this does nothing and streams fall back to the default.
     */
    private fun allowLongLivedStreams() {
        try {
            val field = LynxHttpService::class.java.getDeclaredField("client")
            field.isAccessible = true
            val current = field.get(null) as okhttp3.OkHttpClient
            field.set(null, current.newBuilder().readTimeout(0, java.util.concurrent.TimeUnit.MILLISECONDS).build())
        } catch (_: Throwable) {
        }
    }
}
