pluginManagement {
    repositories {
        google()
        gradlePluginPortal()
        mavenCentral()
    }
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "revision-android"

include(":core")
include(":revisionkit")
include(":demo")
include(":minimal-demo")
include(":capture")
