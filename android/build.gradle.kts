plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.compose) apply false
}

// The coordinates an app's composite build substitutes: com.artifact.revisionkit:revisionkit.
subprojects {
    group = "com.artifact.revisionkit"
}
