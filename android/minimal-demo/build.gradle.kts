plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.artifact.feedback.minimal"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.artifact.feedback.minimal"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    // Debug builds carry the repo's fixtures/ as assets, read in place, for the inbox sent hook.
    sourceSets.getByName("debug").assets.directories.add(rootDir.parentFile.resolve("fixtures").absolutePath)

    buildFeatures {
        compose = true
    }
}

kotlin {
    jvmToolchain(21)
}

dependencies {
    implementation(project(":feedbackkit"))

    val composeBom = platform(libs.androidx.compose.bom)
    implementation(composeBom)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)
}
