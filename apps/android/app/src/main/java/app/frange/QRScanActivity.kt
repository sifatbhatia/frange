package app.frange

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import app.frange.ui.QRScanner

/**
 * Hosts the existing QRScanner composable for the Lynx FrangeHost module. Delivers the
 * first decoded payload (or null when the user backs out or denies the camera) through
 * FrangeHostModule.finishScan.
 */
class QRScanActivity : ComponentActivity() {
    private var delivered = false

    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) showScanner() else deliver(null)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            showScanner()
        } else {
            cameraPermission.launch(Manifest.permission.CAMERA)
        }
    }

    @androidx.annotation.OptIn(androidx.camera.core.ExperimentalGetImage::class)
    private fun showScanner() {
        setContent {
            Column(Modifier.fillMaxSize().background(Color(0xFF121110))) {
                Text(
                    "Scan the private or OpenTunnel code on your PC",
                    color = Color(0xFF9A978D),
                    modifier = Modifier.padding(20.dp),
                )
                QRScanner(found = { text -> deliver(text) })
            }
        }
    }

    private fun deliver(text: String?) {
        if (delivered) return
        delivered = true
        FrangeHostModule.finishScan(text)
        finish()
    }

    override fun onDestroy() {
        super.onDestroy()
        if (!delivered) deliver(null)
    }
}
