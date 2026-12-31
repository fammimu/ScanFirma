pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google(); mavenCentral()
        // JitPack solo per FreeDroidWarn
        maven("https://jitpack.io") { content { includeGroup("com.github.woheller69") } }
    }
}
rootProject.name = "Scanfirma"
include(":app")
