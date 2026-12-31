plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "it.scanfirma.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "it.scanfirma.app"
        minSdk = 29
        targetSdk = 34
        // In CI: versionName dal tag (v1.2.3), versionCode dal numero di esecuzione
        val tag = System.getenv("RELEASE_TAG") ?: System.getenv("GITHUB_REF_NAME") ?: ""
        versionCode = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1
        versionName = if (Regex("^v\\d+\\.\\d+\\.\\d+$").matches(tag)) tag.removePrefix("v") else "1.0.15"
    }

    // Firma release: variabili d'ambiente impostate dal workflow (secrets). Senza, l'APK release resta non firmato.
    val keystorePath = System.getenv("KEYSTORE_PATH")
    signingConfigs {
        // Chiave di debug FISSA (nel repository): ogni build debug ha la stessa firma, quindi Android
        // aggiorna l'app mantenendo i dati. Senza, ogni build di GitHub Actions avrebbe una firma diversa.
        getByName("debug") {
            storeFile = file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
        if (!keystorePath.isNullOrBlank()) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("KEYSTORE_PASSWORD")
                keyAlias = System.getenv("KEY_ALIAS")
                keyPassword = System.getenv("KEY_PASSWORD")
            }
        }
    }

    buildFeatures { buildConfig = true }

    // La PWA (cartella web/ alla radice) viene inclusa come asset: una sola copia dei sorgenti web
    sourceSets["main"].assets.srcDir("../web")

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    androidResources {
        // opencv.js e' gia' compresso a livello di contenuto; evita di ricomprimerlo nell'APK
        noCompress += listOf("js", "woff2")
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.11.0")
    // avviso "Keep Android Open" (Apache 2.0): https://github.com/woheller69/FreeDroidWarn
    implementation("com.github.woheller69:FreeDroidWarn:V1.14")
}
