package dev.sargunv.horologia.shared.network

import io.ktor.client.engine.HttpClientEngine

expect fun createDefaultHttpEngine(): HttpClientEngine
