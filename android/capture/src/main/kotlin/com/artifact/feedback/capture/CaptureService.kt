package com.artifact.feedback.capture

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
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
import android.os.IBinder
import android.os.Looper
import android.util.Log
import java.io.File

/**
 * A foreground service of type `mediaProjection` that takes one frame and
 * stops: a `VirtualDisplay` into an `ImageReader`, the first frame after the
 * consent dialog has gone, then the projection and the service end.
 */
class CaptureService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var done = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, 0) ?: 0
        val data = intent?.let { resultData(it) }
        // The service must be in the foreground, with its type, before the projection is created.
        startForeground(NOTIFICATION_ID, notification(getString(R.string.capturing), null), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        if (data == null) {
            finish(null)
            return START_NOT_STICKY
        }
        try {
            capture(resultCode, data)
        } catch (e: Exception) {
            Log.e(TAG, "capture failed to start", e)
            finish(null)
        }
        return START_NOT_STICKY
    }

    private fun capture(resultCode: Int, data: Intent) {
        val manager = getSystemService(MediaProjectionManager::class.java)
        val projection = manager.getMediaProjection(resultCode, data) ?: return finish(null)
        this.projection = projection
        // Android 14 requires a callback before the virtual display is created.
        projection.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                if (!done) finish(null)
            }
        }, handler)
        val (width, height) = screenSize()
        val dpi = resources.displayMetrics.densityDpi
        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        this.reader = reader
        display = projection.createVirtualDisplay(
            "feedback-capture", width, height, dpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.surface, null, handler,
        )
        Log.i(TAG, "projection started ${width}x$height dpi=$dpi")
        // Let the consent dialog and the shade finish leaving the screen.
        handler.postDelayed({ grab(attempt = 0) }, SETTLE_MS)
    }

    /** The full display in pixels, bars included. */
    private fun screenSize(): Pair<Int, Int> {
        if (Build.VERSION.SDK_INT >= 30) {
            val bounds = getSystemService(android.view.WindowManager::class.java).maximumWindowMetrics.bounds
            return bounds.width() to bounds.height()
        }
        val metrics = android.util.DisplayMetrics()
        @Suppress("DEPRECATION")
        getSystemService(android.view.WindowManager::class.java).defaultDisplay.getRealMetrics(metrics)
        return metrics.widthPixels to metrics.heightPixels
    }

    private fun grab(attempt: Int) {
        if (done) return
        val reader = reader ?: return finish(null)
        val image = reader.acquireLatestImage()
        if (image == null) {
            if (attempt < 20) handler.postDelayed({ grab(attempt + 1) }, 100) else finish(null)
            return
        }
        val file = try {
            val plane = image.planes[0]
            val padding = plane.rowStride - plane.pixelStride * image.width
            val wide = Bitmap.createBitmap(image.width + padding / plane.pixelStride, image.height, Bitmap.Config.ARGB_8888)
            wide.copyPixelsFromBuffer(plane.buffer)
            val bitmap = if (padding == 0) wide else Bitmap.createBitmap(wide, 0, 0, image.width, image.height)
            save(bitmap)
        } catch (e: Exception) {
            Log.e(TAG, "frame could not be read", e)
            null
        } finally {
            image.close()
        }
        Log.i(TAG, "frame captured file=${file?.name ?: "-"}")
        finish(file)
    }

    private fun save(bitmap: Bitmap): File {
        val dir = File(cacheDir, "captures").apply { mkdirs() }
        // One report at a time: older captures are not needed.
        dir.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 60 * 60 * 1000 }?.forEach { it.delete() }
        val file = File(dir, "frame-${System.currentTimeMillis()}.png")
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        return file
    }

    private fun finish(file: File?) {
        if (done) return
        done = true
        runCatching { display?.release() }
        runCatching { reader?.close() }
        runCatching { projection?.stop() }
        display = null
        reader = null
        projection = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        if (!CaptureBus.deliver(file) && file != null) {
            // The person chose another app in the dialog and it is in front: offer the capture as a notification.
            val pending = PendingIntent.getActivity(this, 1, ProjectionActivity.openIntent(this, file), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID + 1, notification(getString(R.string.captured), pending))
            Log.i(TAG, "no activity waiting; posted a notification")
        }
        stopSelf()
    }

    private fun notification(text: String, tap: PendingIntent?): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.channel_capture), NotificationManager.IMPORTANCE_LOW))
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_tile)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setAutoCancel(true)
            .apply { tap?.let { setContentIntent(it) } }
            .build()
    }

    @Suppress("DEPRECATION")
    private fun resultData(intent: Intent): Intent? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java) else intent.getParcelableExtra(EXTRA_RESULT_DATA)

    override fun onDestroy() {
        if (!done) finish(null)
        super.onDestroy()
    }

    companion object {
        private const val EXTRA_RESULT_CODE = "resultCode"
        private const val EXTRA_RESULT_DATA = "resultData"
        private const val CHANNEL = "capture"
        private const val NOTIFICATION_ID = 7
        private const val SETTLE_MS = 600L

        fun start(context: Context, resultCode: Int, data: Intent) {
            context.startForegroundService(
                Intent(context, CaptureService::class.java).putExtra(EXTRA_RESULT_CODE, resultCode).putExtra(EXTRA_RESULT_DATA, data),
            )
        }
    }
}
