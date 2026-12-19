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

rootProject.name = "feedback-android"

include(":core")
include(":feedbackkit")
include(":demo")
include(":minimal-demo")
include(":capture")
