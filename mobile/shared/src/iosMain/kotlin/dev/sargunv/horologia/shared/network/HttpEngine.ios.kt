package dev.sargunv.horologia.shared.network

import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.engine.darwin.Darwin

actual fun createDefaultHttpEngine(): HttpClientEngine = Darwin.create()
