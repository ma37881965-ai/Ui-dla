package com.dls.assistant.capture

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.util.Base64
import android.util.DisplayMetrics
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import com.dls.assistant.bridge.BridgeClient
import com.dls.assistant.bridge.BridgeSettingsStore
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import java.util.concurrent.ThreadLocalRandom
import java.util.concurrent.atomic.AtomicBoolean

class ScreenCaptureService : Service() {

    companion object {
        const val ACTION_START = "com.dls.assistant.action.START_CAPTURE"
        const val ACTION_STOP = "com.dls.assistant.action.STOP_CAPTURE"
        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_RESULT_DATA = "extra_result_data"
        private const val CHANNEL_ID = "dls_mediaprojection_channel"
        private const val NOTIFICATION_ID = 4102

        val isRunning = AtomicBoolean(false)
    }

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var captureThread: HandlerThread? = null
    private var captureHandler: Handler? = null
    private val uploadExecutor = Executors.newSingleThreadExecutor()
    private val isUploading = AtomicBoolean(false)
    private var lastFrameSentMs = 0L
    private var nextJitteredIntervalMs = 0L
    private var lastSentDHashHex: String? = null
    private var captureWidth = 768
    private var captureHeight = 432
    private var displayWidth = 2400
    private var displayHeight = 1080
    private var screenDensity = DisplayMetrics.DENSITY_HIGH

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelfCleanly()
            return START_NOT_STICKY
        }

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        val resultData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent?.getParcelableExtra(EXTRA_RESULT_DATA)
        }

        if (resultCode != Activity.RESULT_OK || resultData == null) {
            stopSelfCleanly()
            return START_NOT_STICKY
        }

        startForegroundNotification()
        initDisplayMetrics()
        startMediaProjection(resultCode, resultData)
        return START_STICKY
    }

    private fun startForegroundNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            "DLS Screen Capture Bridge",
            NotificationManager.IMPORTANCE_LOW
        )
        nm.createNotificationChannel(channel)

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("DLS Bridge Active")
            .setContentText("Streaming MediaProjection frames to tactical vision engine")
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setOngoing(true)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun initDisplayMetrics() {
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(metrics)
        displayWidth = metrics.widthPixels.coerceAtLeast(720)
        displayHeight = metrics.heightPixels.coerceAtLeast(720)
        screenDensity = metrics.densityDpi

        val maxDim = 768f
        val scale = minOf(1f, maxDim / maxOf(displayWidth, displayHeight).toFloat())
        captureWidth = (displayWidth * scale).toInt().coerceAtLeast(320)
        captureHeight = (displayHeight * scale).toInt().coerceAtLeast(180)
    }

    private fun computeDHashHex(bitmap: Bitmap): String {
        val cols = 9
        val rows = 8
        val lumas = FloatArray(cols * rows)
        val w = bitmap.width.coerceAtLeast(1)
        val h = bitmap.height.coerceAtLeast(1)
        for (r in 0 until rows) {
            val sy = (((r + 0.5f) / rows) * h).toInt().coerceIn(0, h - 1)
            for (c in 0 until cols) {
                val sx = (((c + 0.5f) / cols) * w).toInt().coerceIn(0, w - 1)
                val px = bitmap.getPixel(sx, sy)
                val red = (px shr 16) and 0xFF
                val green = (px shr 8) and 0xFF
                val blue = px and 0xFF
                lumas[r * cols + c] = 0.299f * red + 0.587f * green + 0.114f * blue
            }
        }
        val sb = StringBuilder(16)
        var nibble = 0
        var bitPos = 0
        for (r in 0 until rows) {
            for (c in 0 until cols - 1) {
                if (lumas[r * cols + c] > lumas[r * cols + c + 1]) {
                    nibble = nibble or (1 shl (3 - bitPos))
                }
                bitPos++
                if (bitPos == 4) {
                    sb.append(Integer.toHexString(nibble))
                    nibble = 0
                    bitPos = 0
                }
            }
        }
        return sb.toString()
    }

    private fun hammingDistance(a: String?, b: String): Int {
        if (a == null || a.length != b.length) return 64
        var dist = 0
        for (i in a.indices) {
            val xor = a[i].digitToInt(16) xor b[i].digitToInt(16)
            dist += (xor and 1) + ((xor shr 1) and 1) + ((xor shr 2) and 1) + ((xor shr 3) and 1)
        }
        return dist
    }

    private fun startMediaProjection(resultCode: Int, resultData: Intent) {
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        mediaProjection = mpm.getMediaProjection(resultCode, resultData)

        mediaProjection?.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                stopSelfCleanly()
            }
        }, null)

        captureThread = HandlerThread("DlsScreenCapture").apply { start() }
        captureHandler = Handler(captureThread!!.looper)

        imageReader = ImageReader.newInstance(
            captureWidth,
            captureHeight,
            PixelFormat.RGBA_8888,
            2
        ).apply {
            setOnImageAvailableListener({ reader ->
                val image = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
                try {
                    val now = System.currentTimeMillis()
                    val baseIntervalMs = BridgeSettingsStore.getCaptureIntervalMs(this@ScreenCaptureService)
                    val targetIntervalMs = if (nextJitteredIntervalMs > 0L) nextJitteredIntervalMs else baseIntervalMs
                    if (now - lastFrameSentMs < targetIntervalMs || !isUploading.compareAndSet(false, true)) {
                        return@setOnImageAvailableListener
                    }

                    val plane = image.planes[0]
                    val buffer = plane.buffer
                    val pixelStride = plane.pixelStride
                    val rowStride = plane.rowStride
                    val rowPadding = rowStride - pixelStride * captureWidth

                    val rawBitmap = Bitmap.createBitmap(
                        captureWidth + rowPadding / pixelStride,
                        captureHeight,
                        Bitmap.Config.ARGB_8888
                    )
                    rawBitmap.copyPixelsFromBuffer(buffer)
                    val croppedBitmap = Bitmap.createBitmap(rawBitmap, 0, 0, captureWidth, captureHeight)
                    if (rawBitmap != croppedBitmap) {
                        rawBitmap.recycle()
                    }

                    val currentDHash = computeDHashHex(croppedBitmap)
                    val deltaBits = hammingDistance(lastSentDHashHex, currentDHash)
                    if (deltaBits <= 3 && (now - lastFrameSentMs) < 6000L) {
                        croppedBitmap.recycle()
                        isUploading.set(false)
                        return@setOnImageAvailableListener
                    }

                    lastFrameSentMs = now
                    val jitterFactor = ThreadLocalRandom.current().nextDouble(0.86, 1.14)
                    nextJitteredIntervalMs = (baseIntervalMs * jitterFactor).toLong().coerceAtLeast(700L)
                    lastSentDHashHex = currentDHash
                    val w = displayWidth
                    val h = displayHeight

                    uploadExecutor.execute {
                        try {
                            val baos = ByteArrayOutputStream()
                            croppedBitmap.compress(Bitmap.CompressFormat.JPEG, 68, baos)
                            val base64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)

                            val baseUrl = BridgeSettingsStore.getBaseUrl(this@ScreenCaptureService)
                            val token = BridgeSettingsStore.getToken(this@ScreenCaptureService)
                            BridgeClient.postFrame(baseUrl, token, base64, w, h, currentDHash)
                        } finally {
                            croppedBitmap.recycle()
                            isUploading.set(false)
                        }
                    }
                } finally {
                    image.close()
                }
            }, captureHandler)
        }

        virtualDisplay = mediaProjection?.createVirtualDisplay(
            "DlsBridgeVirtualDisplay",
            captureWidth,
            captureHeight,
            screenDensity,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            imageReader?.surface,
            null,
            captureHandler
        )

        isRunning.set(true)
    }

    private fun stopSelfCleanly() {
        isRunning.set(false)
        try {
            virtualDisplay?.release()
            imageReader?.close()
            mediaProjection?.stop()
            captureThread?.quitSafely()
        } catch (_: Exception) {
        }
        virtualDisplay = null
        imageReader = null
        mediaProjection = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        isRunning.set(false)
        uploadExecutor.shutdownNow()
        super.onDestroy()
    }
}
