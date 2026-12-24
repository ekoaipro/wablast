package id.ekoaipro.wablast

import android.content.Context
import android.provider.Settings
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.json.JSONObject
import java.util.Base64

data class LicenseStatus(val valid: Boolean, val message: String)

class LicenseManager(private val context: Context) {
    fun verify(document: String): LicenseStatus = try {
        val publicKeyText = BuildConfig.LICENSE_PUBLIC_KEY
        require(publicKeyText.isNotBlank()) { "Kunci publik lisensi belum dikonfigurasi." }
        val envelope = JSONObject(document)
        val payloadBytes = Base64.getUrlDecoder().decode(envelope.getString("payload"))
        val signature = Base64.getUrlDecoder().decode(envelope.getString("signature"))
        val publicKey = Base64.getDecoder().decode(publicKeyText)
        require(publicKey.size == 32) { "Public key Ed25519 harus 32 byte." }
        val verifier = Ed25519Signer()
        verifier.init(false, Ed25519PublicKeyParameters(publicKey, 0))
        verifier.update(payloadBytes, 0, payloadBytes.size)
        require(verifier.verifySignature(signature)) { "Tanda tangan lisensi tidak valid." }
        val payload = JSONObject(String(payloadBytes, Charsets.UTF_8))
        require(payload.optString("productId") == "WA-BLAST-ANDROID") { "Lisensi bukan untuk WA BLAST Android." }
        val deviceId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID).orEmpty()
        require(payload.optString("deviceId") == deviceId) { "Lisensi terikat pada perangkat lain." }
        val expiry = payload.optString("expiresAt")
        require(expiry.isBlank() || expiry >= java.time.LocalDate.now().toString()) { "Lisensi sudah kedaluwarsa." }
        LicenseStatus(true, "Lisensi aktif untuk perangkat ini.")
    } catch (e: Exception) {
        LicenseStatus(false, e.message ?: "Lisensi tidak dapat diverifikasi.")
    }
}
