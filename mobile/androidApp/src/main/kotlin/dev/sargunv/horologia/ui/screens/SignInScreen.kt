@file:OptIn(ExperimentalMaterial3ExpressiveApi::class)

package dev.sargunv.horologia.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.sargunv.horologia.platform.CustomTabsHelper
import dev.sargunv.horologia.shared.viewmodel.AppViewModel
import dev.sargunv.horologia.ui.designsystem.HorologiaLayout
import dev.sargunv.horologia.ui.designsystem.HorologiaSection
import dev.sargunv.horologia.ui.designsystem.HorologiaSpacing

@Composable
fun SignInScreen(appViewModel: AppViewModel) {
  val auth by appViewModel.auth.collectAsState()
  val context = LocalContext.current

  fun launchSignIn() {
    val pending = appViewModel.beginOidcSignIn(auth.serverUrl) ?: return
    CustomTabsHelper.openUrl(context, pending.loginUrl)
  }

  Box(
    contentAlignment = Alignment.Center,
    modifier =
      Modifier.fillMaxSize()
        .systemBarsPadding()
        .imePadding()
        .padding(horizontal = HorologiaSpacing.xxl),
  ) {
    Column(
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.Center,
      modifier = Modifier.fillMaxWidth().widthIn(max = HorologiaLayout.maxAuthCardWidth),
    ) {
      Icon(
        imageVector = Icons.Outlined.Schedule,
        contentDescription = null,
        tint = MaterialTheme.colorScheme.primary,
        modifier = Modifier.size(48.dp),
      )
      Spacer(Modifier.height(HorologiaSpacing.md))
      Text(
        text = "Horologia",
        style = MaterialTheme.typography.headlineMedium,
        color = MaterialTheme.colorScheme.onSurface,
      )
      Spacer(Modifier.height(HorologiaSpacing.xxl))

      HorologiaSection(contentPadding = PaddingValues(HorologiaSpacing.xl)) {
        OutlinedTextField(
          value = auth.serverUrl,
          onValueChange = appViewModel::updateServerUrlInput,
          label = { Text("Server URL") },
          placeholder = { Text("https://horologia.example.com") },
          singleLine = true,
          keyboardOptions =
            KeyboardOptions(
              keyboardType = KeyboardType.Uri,
              imeAction = ImeAction.Go,
            ),
          keyboardActions = KeyboardActions(onGo = { launchSignIn() }),
          modifier = Modifier.fillMaxWidth(),
        )

        auth.probedStatus?.let { status ->
          if (status.oidcEnabled) {
            Text(
              text = "Connected · ${status.oidcLabel}",
              style = MaterialTheme.typography.bodySmall,
              color = MaterialTheme.colorScheme.primary,
            )
          }
        }

        auth.errorMessage?.let { err ->
          Text(
            text = err,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
          )
        }

        Button(
          onClick = { launchSignIn() },
          enabled = !auth.signingIn && auth.serverUrl.isNotBlank(),
          modifier = Modifier.fillMaxWidth(),
        ) {
          if (auth.signingIn) {
            LoadingIndicator(modifier = Modifier.size(20.dp))
          } else {
            Text(auth.probedStatus?.oidcLabel?.let { "Sign in with $it" } ?: "Sign in")
          }
        }

        if (auth.signingIn) {
          TextButton(
            onClick = { appViewModel.cancelOidcSignIn() },
            modifier = Modifier.align(Alignment.CenterHorizontally),
          ) {
            Text("Cancel")
          }
        } else {
          TextButton(
            onClick = { appViewModel.probeServer() },
            enabled = !auth.probing && auth.serverUrl.isNotBlank(),
            modifier = Modifier.align(Alignment.CenterHorizontally),
          ) {
            Text(if (auth.probing) "Checking server…" else "Check server")
          }
        }
      }
    }
  }
}
