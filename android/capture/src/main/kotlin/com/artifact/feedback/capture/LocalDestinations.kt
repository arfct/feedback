package com.artifact.feedback.capture

import android.app.Activity
import android.content.ClipData
import android.content.ComponentName
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import com.artifact.revisionkit.FeedbackImage
import com.artifact.revisionkit.LocalDelivery
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

/** The destinations that need no account and make no relay request. */
internal fun localDelivery(activity: Activity) = LocalDelivery(
    share = { images -> activity.startActivity(shareIntent(activity, images)) },
    saveToPhotos = { images -> saveToPhotos(activity, images) },
)

private const val KEEP_SHARED_MS = 24 * 60 * 60 * 1000L

/**
 * The system share sheet on copies in the cache, readable only by the app the
 * person picks. The copies outlive this activity, because that app may read
 * them later; those older than a day go at the next share.
 */
private suspend fun shareIntent(context: Context, images: List<FeedbackImage>): Intent = withContext(Dispatchers.IO) {
    val root = File(context.cacheDir, "shared")
    root.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - KEEP_SHARED_MS }?.forEach { it.deleteRecursively() }
    val name = baseName()
    val folder = File(root, "$name-${System.nanoTime()}")
    if (!folder.mkdirs()) throw IOException("could not make $folder")
    val uris = images.mapIndexed { i, image ->
        val file = File(folder, fileName(name, i, images)).apply { writeBytes(image.data) }
        FileProvider.getUriForFile(context, "${context.packageName}.shared", file)
    }
    val send = if (uris.size == 1) Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris[0])
    else Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris))
    send.type = images.map { it.mimeType }.distinct().singleOrNull() ?: "image/*"
    // The clip carries the read grant for every image, and the sheet's preview.
    send.clipData = ClipData.newUri(context.contentResolver, "Screenshot", uris[0]).apply { uris.drop(1).forEach { addItem(ClipData.Item(it)) } }
    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    Intent.createChooser(send, null)
        .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(context, ShareActivity::class.java)))
}

/**
 * Adds every image to Pictures/Feedback. From API 29, this app's minimum, an
 * app may add its own images to MediaStore without a storage permission. If one
 * fails, those already added are removed, so a retry leaves no duplicates.
 */
private suspend fun saveToPhotos(context: Context, images: List<FeedbackImage>): String = withContext(Dispatchers.IO) {
    val resolver = context.contentResolver
    val folder = "${Environment.DIRECTORY_PICTURES}/Feedback"
    val name = baseName()
    val added = mutableListOf<Uri>()
    try {
        images.forEachIndexed { i, image ->
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, fileName(name, i, images))
                put(MediaStore.Images.Media.MIME_TYPE, image.mimeType)
                put(MediaStore.Images.Media.RELATIVE_PATH, folder)
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
                ?: throw IOException("MediaStore refused the image")
            added += uri
            (resolver.openOutputStream(uri) ?: throw IOException("could not write $uri")).use { it.write(image.data) }
        }
        val done = ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }
        added.forEach { resolver.update(it, done, null, null) }
    } catch (e: Exception) {
        added.forEach { uri -> runCatching { resolver.delete(uri, null, null) } }
        throw e
    }
    folder
}

private fun baseName() = "Feedback_" + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss"))

private fun fileName(base: String, index: Int, images: List<FeedbackImage>): String {
    val number = if (images.size > 1) "-${index + 1}" else ""
    return "$base$number.${if (images[index].mimeType == "image/jpeg") "jpg" else "png"}"
}
