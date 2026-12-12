@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.frange.ui

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.text.input.VisualTransformation
import app.frange.mobile.R
import app.frange.store.PairingModel

@androidx.camera.core.ExperimentalGetImage
@Composable
fun PairingView(model: PairingModel) {
    var scanning by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf<String?>(null) }

    val cameraPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) scanning = true
        else status = "Allow camera access in Settings, or use a pairing link."
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(Theme.canvas)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(26.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            Modifier.widthIn(max = 490.dp).fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Emblem()
                Text("Interfrange", style = Theme.body.copy(fontFamily = Theme.mono, fontSize = 22.sp, color = Theme.textBright))
            }
            Text("Connect to the Interfrange bridge running on your PC.", style = Theme.body.copy(color = Theme.textDim))
            Hairline()

            Text("Bridge address", style = Theme.monoLabel)
            PairingField(value = model.host, onValueChange = { model.host = it }, placeholder = "100.x.x.x:8787")
            Text("Bridge token", style = Theme.monoLabel)
            PairingField(
                value = model.token,
                onValueChange = { model.token = it },
                placeholder = "Token",
                masked = true,
                onDone = { model.connect() },
            )

            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                InterfrangeAction(onClick = { model.connect() }, enabled = !model.busy) {
                    Text("Connect", style = Theme.body.copy(color = Theme.accent))
                }
                if (model.busy) LoadingLabel("Connecting…")
            }

            model.error?.let { Text(it, style = Theme.body.copy(fontSize = 15.sp, color = Theme.error)) }
            status?.let { Text(it, style = Theme.body.copy(fontSize = 15.sp, color = Theme.textDim)) }
            Hairline()

            Text("Pairing link", style = Theme.monoLabel)
            PairingField(
                value = model.link,
                onValueChange = { model.link = it },
                placeholder = "hermescompanion://pair?…",
                onDone = { model.applyLink(model.link) },
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                InterfrangeAction(onClick = { model.applyLink(model.link) }, enabled = model.link.isNotEmpty() && !model.busy) {
                    Text("Use pairing link", style = Theme.body)
                }
                Box(Modifier.weight(1f))
                InterfrangeAction(onClick = { cameraPermission.launch(Manifest.permission.CAMERA) }, enabled = !model.busy) {
                    Text("Scan QR", style = Theme.body)
                }
            }
        }
    }

    if (scanning) {
        ModalBottomSheet(
            onDismissRequest = { scanning = false },
            containerColor = Theme.canvas,
        ) {
            Column(Modifier.padding(bottom = 24.dp)) {
                Row(Modifier.padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Scan pairing code", style = Theme.body.copy(color = Theme.textBright))
                    Box(Modifier.weight(1f))
                    InterfrangeIconAction(
                        icon = R.drawable.ic_close,
                        label = "Cancel",
                        onClick = { scanning = false },
                        tint = Theme.textDim,
                    )
                }
                QRScanner { code ->
                    scanning = false
                    model.applyLink(code)
                }
            }
        }
    }
}

@Composable
private fun PairingField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    masked: Boolean = false,
    onDone: (() -> Unit)? = null,
) {
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = Modifier
            .fillMaxWidth()
            .background(Theme.bg)
            .drawBehind {
                val stroke = 1.dp.toPx()
                drawRect(Theme.border, style = Stroke(stroke))
            }
            .padding(horizontal = 10.dp, vertical = 8.dp),
        textStyle = Theme.body.copy(fontSize = 15.sp),
        cursorBrush = SolidColor(Theme.accent),
        singleLine = true,
        visualTransformation = if (masked) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
        keyboardActions = androidx.compose.foundation.text.KeyboardActions(
            onDone = { onDone?.invoke() },
        ),
        decorationBox = { inner ->
            Box {
                if (value.isEmpty()) Text(placeholder, style = Theme.body.copy(fontSize = 15.sp, color = Theme.textFaint))
                inner()
            }
        },
    )
}

