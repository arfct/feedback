// The system capture app: share target and Quick Settings tile, on the kit's sheet.
// AGP 9 has built-in Kotlin; the kotlin-android plugin must not be applied.
plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    // A local placeholder until the identifier decision (plan, Open 3).
    namespace = "com.artifact.feedback.capture"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.artifact.feedback.capture"
        // 29: the first API with the mediaProjection foreground service type.
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        buildConfigField("String", "RELAY_URL", "\"https://feedback.artifact.com\"")
    }

    buildTypes {
        debug {
            // The stub relay on the host: android/capture/stub/stub_relay.py --port 8821.
            buildConfigField("String", "RELAY_URL", "\"http://10.0.2.2:8821\"")
        }
        release {
            isMinifyEnabled = false
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

kotlin {
    jvmToolchain(21)
}

dependencies {
    implementation(project(":revisionkit"))
    implementation(libs.kotlinx.coroutines.android)

    val composeBom = platform(libs.androidx.compose.bom)
    implementation(composeBom)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.core)
}
