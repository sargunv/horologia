plugins {
  alias(libs.plugins.kotlinMultiplatform)
  alias(libs.plugins.androidKmpLibrary)
  alias(libs.plugins.kotlinSerialization)
  alias(libs.plugins.composeSwiftui)
}

kotlin {
  android {
    namespace = "dev.sargunv.horologia.shared"
    compileSdk {
      version = release(37) { minorApiLevel = 2 }
    }
    minSdk = 26
  }

  jvm()

  listOf(iosArm64(), iosSimulatorArm64()).forEach { target ->
    target.binaries.framework {
      baseName = "Shared"
      isStatic = true
    }
  }

  sourceSets {
    commonMain.dependencies {
      api(libs.androidx.compose.runtime)
      api(libs.androidx.lifecycle.viewmodel)
      api(libs.kotlinx.coroutines.core)
      api(libs.kotlinx.datetime)
      api(libs.kotlinx.serialization.json)
      implementation(libs.ktor.client.core)
      implementation(libs.ktor.client.content.negotiation)
      implementation(libs.ktor.serialization.kotlinx.json)
    }

    commonTest.dependencies {
      implementation(kotlin("test"))
      implementation(libs.kotlinx.coroutines.test)
      implementation(libs.ktor.client.mock)
    }

    androidMain.dependencies { implementation(libs.ktor.client.okhttp) }

    jvmMain.dependencies { implementation(libs.ktor.client.okhttp) }

    iosMain.dependencies {
      implementation(libs.ktor.client.darwin)
      implementation(libs.androidx.navigation3.runtime)
    }
  }
}

composeSwiftUI {
  swiftOutputDir = layout.projectDirectory.dir("../iosApp/ComposeSwiftUI")
  frameworkName = "Shared"
  integrations.add("AuthenticationServices")
}
