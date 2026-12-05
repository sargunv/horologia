package dev.sargunv.horologia.shared.network

import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.engine.okhttp.OkHttp

actual fun createDefaultHttpEngine(): HttpClientEngine = OkHttp.create()
