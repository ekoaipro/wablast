plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
val licenseKey = providers.gradleProperty("licensePublicKey").orElse("").get()
android {
    namespace = "id.ekoaipro.wablast"
    compileSdk = 35
    defaultConfig {
        applicationId = "id.ekoaipro.wablast"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "LICENSE_PUBLIC_KEY", "\"" + licenseKey + "\"")
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
dependencies { implementation("org.bouncycastle:bcprov-jdk18on:1.79") }
