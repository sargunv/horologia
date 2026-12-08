@file:OptIn(ExperimentalForeignApi::class, BetaInteropApi::class)

package dev.sargunv.horologia.ios

import dev.sargunv.horologia.shared.storage.APP_GROUP_ID
import dev.sargunv.horologia.shared.storage.AppPreferences
import dev.sargunv.horologia.shared.storage.CredentialStore
import dev.sargunv.horologia.shared.storage.DEFAULT_SERVER_URL
import dev.sargunv.horologia.shared.storage.PlatformInfo
import dev.sargunv.horologia.shared.storage.WidgetBridge
import kotlinx.cinterop.BetaInteropApi
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.alloc
import kotlinx.cinterop.memScoped
import kotlinx.cinterop.ptr
import kotlinx.cinterop.value
import platform.CoreFoundation.CFDictionaryAddValue
import platform.CoreFoundation.CFDictionaryCreateMutable
import platform.CoreFoundation.CFRelease
import platform.CoreFoundation.CFTypeRefVar
import platform.CoreFoundation.kCFBooleanTrue
import platform.Foundation.CFBridgingRelease
import platform.Foundation.CFBridgingRetain
import platform.Foundation.NSBundle
import platform.Foundation.NSData
import platform.Foundation.NSString
import platform.Foundation.NSUTF8StringEncoding
import platform.Foundation.NSUserDefaults
import platform.Foundation.create
import platform.Foundation.dataUsingEncoding
import platform.Security.SecItemAdd
import platform.Security.SecItemCopyMatching
import platform.Security.SecItemDelete
import platform.Security.errSecSuccess
import platform.Security.kSecAttrAccessGroup
import platform.Security.kSecAttrAccessible
import platform.Security.kSecAttrAccessibleAfterFirstUnlock
import platform.Security.kSecAttrAccount
import platform.Security.kSecAttrService
import platform.Security.kSecClass
import platform.Security.kSecClassGenericPassword
import platform.Security.kSecMatchLimit
import platform.Security.kSecMatchLimitOne
import platform.Security.kSecReturnData
import platform.Security.kSecValueData
import platform.UIKit.UIDevice

private const val KEY_SERVER_URL = "horologia.serverUrl"
private const val KEYCHAIN_SERVICE = "dev.sargunv.horologia.auth"
private const val KEYCHAIN_ACCOUNT = "bearerToken"
private const val KEY_STEWARD_ENABLED = "horologia.stewardEnabled"

/** Device-local UI preferences backed by standard NSUserDefaults. */
class IosAppPreferences : AppPreferences {
  private val defaults = NSUserDefaults.standardUserDefaults

  override fun isStewardEnabled(): Boolean =
    defaults.objectForKey(KEY_STEWARD_ENABLED) == null || defaults.boolForKey(KEY_STEWARD_ENABLED)

  override fun setStewardEnabled(enabled: Boolean) {
    defaults.setBool(enabled, forKey = KEY_STEWARD_ENABLED)
  }
}

/**
 * Keeps credentials where the widget extension can read them too: the server URL in the App Group's
 * defaults, and the token in a keychain item whose access group is the App Group (an App Group
 * doubles as a keychain access group, so no keychain-sharing entitlement is needed).
 */
class IosCredentialStore : CredentialStore {
  private val defaults = NSUserDefaults(suiteName = APP_GROUP_ID)

  override fun getServerUrl(): String =
    defaults.stringForKey(KEY_SERVER_URL)?.takeIf { it.isNotBlank() } ?: DEFAULT_SERVER_URL

  override fun getToken(): String? = readKeychainString()

  override fun save(serverUrl: String, token: String) {
    defaults.setObject(serverUrl, forKey = KEY_SERVER_URL)
    writeKeychainString(token)
  }

  override fun clearToken() {
    deleteKeychainString()
  }

  private fun readKeychainString(): String? = memScoped {
    val query = CFDictionaryCreateMutable(null, 6, null, null) ?: return null
    val serviceRef = CFBridgingRetain(KEYCHAIN_SERVICE)
    val accountRef = CFBridgingRetain(KEYCHAIN_ACCOUNT)
    val groupRef = CFBridgingRetain(APP_GROUP_ID)
    try {
      CFDictionaryAddValue(query, kSecClass, kSecClassGenericPassword)
      CFDictionaryAddValue(query, kSecAttrService, serviceRef)
      CFDictionaryAddValue(query, kSecAttrAccount, accountRef)
      CFDictionaryAddValue(query, kSecAttrAccessGroup, groupRef)
      CFDictionaryAddValue(query, kSecReturnData, kCFBooleanTrue)
      CFDictionaryAddValue(query, kSecMatchLimit, kSecMatchLimitOne)

      val result = alloc<CFTypeRefVar>()
      val status = SecItemCopyMatching(query, result.ptr)
      if (status != errSecSuccess) return null
      val data = CFBridgingRelease(result.value) as? NSData ?: return null
      NSString.create(data = data, encoding = NSUTF8StringEncoding)?.toString()
    } finally {
      CFRelease(query)
      serviceRef?.let { CFRelease(it) }
      accountRef?.let { CFRelease(it) }
      groupRef?.let { CFRelease(it) }
    }
  }

  private fun writeKeychainString(value: String) {
    deleteKeychainString()
    val nsString = NSString.create(string = value)
    val data = nsString.dataUsingEncoding(NSUTF8StringEncoding) ?: return
    val query = CFDictionaryCreateMutable(null, 6, null, null) ?: return
    val serviceRef = CFBridgingRetain(KEYCHAIN_SERVICE)
    val accountRef = CFBridgingRetain(KEYCHAIN_ACCOUNT)
    val groupRef = CFBridgingRetain(APP_GROUP_ID)
    val dataRef = CFBridgingRetain(data)
    try {
      CFDictionaryAddValue(query, kSecClass, kSecClassGenericPassword)
      CFDictionaryAddValue(query, kSecAttrService, serviceRef)
      CFDictionaryAddValue(query, kSecAttrAccount, accountRef)
      CFDictionaryAddValue(query, kSecAttrAccessGroup, groupRef)
      CFDictionaryAddValue(query, kSecValueData, dataRef)
      CFDictionaryAddValue(query, kSecAttrAccessible, kSecAttrAccessibleAfterFirstUnlock)
      SecItemAdd(query, null)
    } finally {
      CFRelease(query)
      serviceRef?.let { CFRelease(it) }
      accountRef?.let { CFRelease(it) }
      groupRef?.let { CFRelease(it) }
      dataRef?.let { CFRelease(it) }
    }
  }

  private fun deleteKeychainString() {
    val query = CFDictionaryCreateMutable(null, 4, null, null) ?: return
    val serviceRef = CFBridgingRetain(KEYCHAIN_SERVICE)
    val accountRef = CFBridgingRetain(KEYCHAIN_ACCOUNT)
    val groupRef = CFBridgingRetain(APP_GROUP_ID)
    try {
      CFDictionaryAddValue(query, kSecClass, kSecClassGenericPassword)
      CFDictionaryAddValue(query, kSecAttrService, serviceRef)
      CFDictionaryAddValue(query, kSecAttrAccount, accountRef)
      CFDictionaryAddValue(query, kSecAttrAccessGroup, groupRef)
      SecItemDelete(query)
    } finally {
      CFRelease(query)
      serviceRef?.let { CFRelease(it) }
      accountRef?.let { CFRelease(it) }
      groupRef?.let { CFRelease(it) }
    }
  }
}

class IosWidgetBridge(private val onReloadRequested: () -> Unit) : WidgetBridge {
  override fun requestRefresh() = onReloadRequested()
}

fun iosPlatformInfo(): PlatformInfo {
  val version =
    NSBundle.mainBundle.infoDictionary?.get("CFBundleShortVersionString") as? String ?: "0.6.0"
  val device = UIDevice.currentDevice.name.ifBlank { "iPhone" }
  return PlatformInfo(osName = "ios", appVersion = version, deviceLabel = "Mobile · $device")
}
