package dev.sargunv.horologia.platform

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import dev.sargunv.horologia.shared.storage.CredentialStore
import dev.sargunv.horologia.shared.storage.DEFAULT_SERVER_URL
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Stores the server URL and AES-256-GCM Keystore-encrypted bearer token in SharedPreferences. */
class AndroidCredentialStore(context: Context) : CredentialStore {
  private val prefs =
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  override fun getServerUrl(): String =
    prefs.getString(KEY_SERVER_URL, null)?.takeIf { it.isNotBlank() } ?: DEFAULT_SERVER_URL

  override fun getToken(): String? {
    val encrypted = prefs.getString(KEY_TOKEN_ENC, null) ?: return null
    return runCatching { decrypt(encrypted) }.getOrNull()
  }

  override fun save(serverUrl: String, token: String) {
    val encrypted = encrypt(token)
    prefs.edit().putString(KEY_SERVER_URL, serverUrl).putString(KEY_TOKEN_ENC, encrypted).apply()
  }

  override fun clearToken() {
    prefs.edit().remove(KEY_TOKEN_ENC).apply()
  }

  private fun getOrCreateKey(): SecretKey {
    val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val existing = ks.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry
    if (existing != null) return existing.secretKey
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    val spec =
      KeyGenParameterSpec.Builder(
          KEY_ALIAS,
          KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build()
    generator.init(spec)
    return generator.generateKey()
  }

  private fun encrypt(plaintext: String): String {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
    val iv = cipher.iv
    val ciphertext = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
    val combined = ByteArray(1 + iv.size + ciphertext.size)
    combined[0] = iv.size.toByte()
    iv.copyInto(combined, destinationOffset = 1)
    ciphertext.copyInto(combined, destinationOffset = 1 + iv.size)
    return Base64.encodeToString(combined, Base64.NO_WRAP)
  }

  private fun decrypt(encoded: String): String {
    val combined = Base64.decode(encoded, Base64.NO_WRAP)
    val ivLen = combined[0].toInt() and 0xFF
    val iv = combined.copyOfRange(1, 1 + ivLen)
    val ciphertext = combined.copyOfRange(1 + ivLen, combined.size)
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
    return String(cipher.doFinal(ciphertext), Charsets.UTF_8)
  }

  private companion object {
    const val PREFS_NAME = "horologia_auth"
    const val KEY_SERVER_URL = "server_url"
    const val KEY_TOKEN_ENC = "token_enc"
    const val ANDROID_KEYSTORE = "AndroidKeyStore"
    const val KEY_ALIAS = "horologia_token_aes_key"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
  }
}
