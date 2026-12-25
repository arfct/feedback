plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.artifact.revision.minimal"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.artifact.revision.minimal"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        // The relay this build uses. Override it: ./gradlew -Prevision.relay=https://review.example.com
        manifestPlaceholders["revisionRelay"] = providers.gradleProperty("revision.relay").getOrElse("http://127.0.0.1:8787")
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
    implementation(project(":revision"))

    val composeBom = platform(libs.androidx.compose.bom)
    implementation(composeBom)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)
}
