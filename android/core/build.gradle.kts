plugins {
    alias(libs.plugins.kotlin.jvm)
}

// Pure Kotlin/JVM: the relay client, the draft rules, layout and the relay's
// validation rules. No Android, so all of it runs under plain JUnit against
// the same fixtures as the Worker's and the iOS package's tests.
kotlin {
    jvmToolchain(21)
}

dependencies {
    api(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.serialization.json)
    testImplementation(libs.junit.jupiter)
    testImplementation(libs.kotlinx.coroutines.test)
    testRuntimeOnly(libs.junit.platform.launcher)
}

tasks.withType<Test> {
    useJUnitPlatform()
    // The repo's golden vectors, read in place so the platforms can't drift.
    systemProperty("feedback.fixtures", rootDir.parentFile.resolve("fixtures").absolutePath)
    testLogging {
        events("failed")
        showStandardStreams = false
    }
}
