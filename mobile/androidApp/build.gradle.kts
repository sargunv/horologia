plugins {
  alias(libs.plugins.androidApplication)
  alias(libs.plugins.kotlinCompose)
}

val horologiaVersionName =
  System.getenv("HOROLOGIA_VERSION_NAME")?.takeIf { it.isNotBlank() } ?: "0.4.2"
val horologiaVersionCode = System.getenv("HOROLOGIA_VERSION_CODE")?.toIntOrNull() ?: 1
val keystorePath = System.getenv("HOROLOGIA_KEYSTORE")?.takeIf { it.isNotBlank() }

android {
  namespace = "dev.sargunv.horologia"
  compileSdk {
    version = release(37) { minorApiLevel = 2 }
  }

  defaultConfig {
    applicationId = "dev.sargunv.horologia"
    minSdk = 26
    targetSdk = 36
    versionCode = horologiaVersionCode
    versionName = horologiaVersionName
  }

  signingConfigs {
    if (keystorePath != null) {
      create("release") {
        storeFile = file(keystorePath)
        storePassword = System.getenv("HOROLOGIA_KEYSTORE_PASSWORD") ?: ""
        keyAlias = System.getenv("HOROLOGIA_KEY_ALIAS") ?: ""
        keyPassword = System.getenv("HOROLOGIA_KEY_PASSWORD") ?: ""
      }
    }
  }

  buildTypes {
    release {
      isMinifyEnabled = true
      isShrinkResources = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
      if (keystorePath != null) {
        signingConfig = signingConfigs.getByName("release")
      }
    }
  }

  buildFeatures {
    compose = true
    buildConfig = true
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_21
    targetCompatibility = JavaVersion.VERSION_21
  }
}

dependencies {
  implementation(project(":shared"))

  implementation(platform(libs.androidx.compose.bom))
  implementation(libs.androidx.compose.ui)
  implementation(libs.androidx.compose.ui.tooling.preview)
  implementation(libs.androidx.compose.foundation)
  implementation(libs.androidx.compose.animation)
  implementation(libs.androidx.compose.material3)
  implementation(libs.androidx.compose.material.icons.extended)
  debugImplementation(libs.androidx.compose.ui.tooling)

  implementation(libs.androidx.activity.compose)
  implementation(libs.androidx.lifecycle.runtime.compose)
  implementation(libs.androidx.lifecycle.viewmodel.compose)
  implementation(libs.androidx.navigation3.runtime)
  implementation(libs.androidx.navigation3.ui)
  implementation(libs.androidx.glance.appwidget)
  implementation(libs.androidx.glance.material3)
  implementation(libs.androidx.work.runtime.ktx)
  implementation(libs.androidx.browser)
}
