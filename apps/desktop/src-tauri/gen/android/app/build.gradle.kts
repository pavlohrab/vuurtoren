import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

android {
    compileSdk = 36
    namespace = "app.vuurtoren"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "app.vuurtoren"
        // A test build (VUURTOREN_ANDROID_TEST=1) installs next to the app from the store: it has
        // its own id, its own data and its own name.
        val testBuild = System.getenv("VUURTOREN_ANDROID_TEST") == "1"
        if (testBuild) applicationIdSuffix = ".test"
        // A test build can be inspected from a computer (chrome://inspect over USB).
        buildConfigField("boolean", "TEST_APP", testBuild.toString())
        manifestPlaceholders["appLabel"] = if (testBuild) "Vuurtoren Test" else "@string/app_name"
        manifestPlaceholders["activityLabel"] =
            if (testBuild) "Vuurtoren Test" else "@string/main_activity_title"
        minSdk = 26
        targetSdk = 36
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    // Release builds are signed with the one Vuurtoren key when the environment names it (the
    // release workflow decodes it from the repository secrets). Without it, a release build stays
    // unsigned, as before. Every update must carry the same key, or Android refuses to install it.
    val keystorePath = System.getenv("VUURTOREN_KEYSTORE")
    signingConfigs {
        if (!keystorePath.isNullOrEmpty()) {
            create("vuurtoren") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("VUURTOREN_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("VUURTOREN_KEY_ALIAS")
                keyPassword = System.getenv("VUURTOREN_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            if (!keystorePath.isNullOrEmpty()) {
                signingConfig = signingConfigs.getByName("vuurtoren")
            }
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    // Google's document scanner (Add text -> Photo -> Scan pages), through Google Play services.
    implementation("com.google.android.gms:play-services-mlkit-document-scanner:16.0.0")
    // ML Kit Text Recognition with the Latin model bundled: scanned pages are read on the phone.
    implementation("com.google.mlkit:text-recognition:16.0.1")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
