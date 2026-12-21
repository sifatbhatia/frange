package app.frange

import android.content.Context
import com.lynx.tasm.provider.AbsTemplateProvider
import java.io.ByteArrayOutputStream
import java.io.IOException

class LynxBundleTemplateProvider(context: Context) : AbsTemplateProvider() {
    private val appContext = context.applicationContext

    override fun loadTemplate(uri: String, callback: Callback) {
        Thread {
            try {
                appContext.assets.open(uri).use { input ->
                    ByteArrayOutputStream().use { output ->
                        val buffer = ByteArray(8 * 1024)
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            output.write(buffer, 0, count)
                        }
                        callback.onSuccess(output.toByteArray())
                    }
                }
            } catch (error: IOException) {
                callback.onFailed(error.message ?: "Unable to read $uri")
            }
        }.start()
    }
}
