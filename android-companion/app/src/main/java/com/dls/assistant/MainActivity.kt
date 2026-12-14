package com.dls.assistant

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import com.dls.assistant.bridge.BridgeSettingsStore
import com.dls.assistant.capture.ScreenCaptureService
import com.dls.assistant.input.DlsAccessibilityService

class MainActivity : AppCompatActivity() {

    private lateinit var urlInput: EditText
    private lateinit var tokenInput: EditText
    private lateinit var intervalInput: EditText
    private lateinit var statusText: TextView

    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val serviceIntent = Intent(this, ScreenCaptureService::class.java).apply {
                action = ScreenCaptureService.ACTION_START
                putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, result.data)
            }
            startForegroundService(serviceIntent)
            refreshStatus("MediaProjection screen capture started.")
        } else {
            refreshStatus("Screen capture permission declined.")
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val pad = (20 * resources.displayMetrics.density).toInt()
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
        }

        val title = TextView(this).apply {
            text = "DLS Bridge Companion (MediaProjection + Accessibility)"
            textSize = 18f
        }
        statusText = TextView(this).apply {
            textSize = 13f
            setPadding(0, 12, 0, 24)
        }

        urlInput = EditText(this).apply {
            hint = "Bridge Server URL (e.g. https://...run.app or http://192.168.x.x:3000)"
            setText(BridgeSettingsStore.getBaseUrl(this@MainActivity))
        }
        tokenInput = EditText(this).apply {
            hint = "Pairing Bearer Token from Web Dashboard"
            setText(BridgeSettingsStore.getToken(this@MainActivity))
        }
        intervalInput = EditText(this).apply {
            hint = "Capture Interval ms (default 2000)"
            setText(BridgeSettingsStore.getCaptureIntervalMs(this@MainActivity).toString())
        }

        val saveBtn = Button(this).apply {
            text = "Save Bridge Credentials"
            setOnClickListener {
                saveInputs()
                refreshStatus("Bridge credentials saved.")
            }
        }

        val accessibilityBtn = Button(this).apply {
            text = "Open Android Accessibility Settings"
            setOnClickListener {
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
        }

        val startCaptureBtn = Button(this).apply {
            text = "Start MediaProjection Screen Capture"
            setOnClickListener {
                saveInputs()
                val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                projectionLauncher.launch(mpm.createScreenCaptureIntent())
            }
        }

        val stopCaptureBtn = Button(this).apply {
            text = "Stop Screen Capture"
            setOnClickListener {
                val stopIntent = Intent(this@MainActivity, ScreenCaptureService::class.java).apply {
                    action = ScreenCaptureService.ACTION_STOP
                }
                startService(stopIntent)
                refreshStatus("Screen capture stopped.")
            }
        }

        container.addView(title)
        container.addView(statusText)
        container.addView(urlInput)
        container.addView(tokenInput)
        container.addView(intervalInput)
        container.addView(saveBtn)
        container.addView(accessibilityBtn)
        container.addView(startCaptureBtn)
        container.addView(stopCaptureBtn)

        setContentView(ScrollView(this).apply { addView(container) })
        refreshStatus(null)
    }

    override fun onResume() {
        super.onResume()
        refreshStatus(null)
    }

    private fun saveInputs() {
        val interval = intervalInput.text.toString().toLongOrNull() ?: 2000L
        BridgeSettingsStore.save(
            this,
            urlInput.text.toString(),
            tokenInput.text.toString(),
            interval
        )
    }

    private fun refreshStatus(note: String?) {
        val a11y = if (DlsAccessibilityService.isServiceActive.get()) "Connected" else "Disabled"
        val capture = if (ScreenCaptureService.isRunning.get()) "Streaming" else "Idle"
        statusText.text = buildString {
            append("MediaProjection: ").append(capture)
            append(" | AccessibilityService: ").append(a11y)
            if (!note.isNullOrBlank()) {
                append("\n").append(note)
            }
        }
    }
}
