package com.artifact.feedback.capture

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import com.artifact.revisionkit.v2.ReportedApp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.Collator

/** The apps a report can name. The manifest's launcher `<queries>` entry is what makes them readable. */
internal object InstalledApps {
    /** The apps in the launcher, by label. */
    suspend fun launcher(context: Context): List<ReportedApp> = withContext(Dispatchers.IO) {
        val pm = context.packageManager
        val collator = Collator.getInstance()
        pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .map { it.activityInfo.packageName }
            .distinct()
            .map { describe(context, it) }
            .sortedWith { a, b -> collator.compare(a.title, b.title) }
    }

    /** The label, version and build where they can be read; the package alone otherwise. */
    fun describe(context: Context, packageName: String): ReportedApp = try {
        val pm = context.packageManager
        val info = pm.getPackageInfo(packageName, 0)
        ReportedApp(
            packageName = packageName,
            name = info.applicationInfo?.loadLabel(pm)?.toString()?.takeIf { it.isNotBlank() },
            version = info.versionName,
            build = info.longVersionCode.toString(),
        )
    } catch (_: PackageManager.NameNotFoundException) {
        ReportedApp(packageName)
    }
}
