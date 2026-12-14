package app.frange

import android.app.Application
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
    }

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
