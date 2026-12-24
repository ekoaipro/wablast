package id.ekoaipro.wablast

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

data class Contact(val name: String, val phone: String)

class MainActivity : Activity() {
    private val contacts = mutableListOf<Contact>()
    private val handler = Handler(Looper.getMainLooper())
    private var index = 0
    private var running = false
    private var paused = false
    private var licenseValid = false
    private var advancePending = false
    private var advanceAt = 0L
    private var remainingDelay = 0L
    private var pendingRunnable: Runnable? = null
    private lateinit var status: TextView
    private lateinit var message: EditText
    private lateinit var delay: EditText
    private lateinit var progress: TextView
    private lateinit var deviceIdText: TextView
    private lateinit var startButton: Button
    private lateinit var pauseButton: Button
    private lateinit var resumeButton: Button
    private lateinit var stopButton: Button
    private lateinit var nextButton: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(24, 24, 24, 24) }
        val scroll = ScrollView(this)
        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(content)
        root.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        content.addView(TextView(this).apply { text = "WA BLAST ANDROID"; textSize = 24f; setPadding(0, 0, 0, 8) })
        content.addView(TextView(this).apply {
            text = "Kirim pesan satu per satu. Anda tetap menekan tombol Kirim di WhatsApp."
            textSize = 14f
        })
        content.addView(button("Import CSV (Nama,WA)") { chooseFile(REQUEST_CSV, "text/*") })
        content.addView(button("Tampilkan ID perangkat untuk lisensi") { showDeviceId() })
        content.addView(button("Aktifkan lisensi") { chooseFile(REQUEST_LICENSE, "application/json") })
        deviceIdText = TextView(this).apply { textSize = 12f; setPadding(0, 4, 0, 4) }
        content.addView(deviceIdText)
        status = TextView(this).apply { textSize = 14f; setPadding(0, 12, 0, 12) }
        content.addView(status)
        message = EditText(this).apply { hint = "Isi pesan. Gunakan {nama}"; minLines = 3; setText("Halo {nama},") }
        content.addView(message)
        delay = EditText(this).apply { hint = "Jeda antar kontak (detik)"; inputType = 2; setText("10") }
        content.addView(delay)
        progress = TextView(this).apply { setPadding(0, 12, 0, 12); textSize = 15f }
        content.addView(progress)
        startButton = button("Mulai kampanye") { startCampaign() }
        content.addView(startButton)
        nextButton = button("Buka WhatsApp untuk kontak ini") { openCurrentContact() }
        content.addView(nextButton)
        content.addView(button("Tandai terkirim & lanjut") { markSent() })
        pauseButton = button("Jeda") { pauseCampaign() }
        content.addView(pauseButton)
        resumeButton = button("Lanjutkan") { resumeCampaign() }
        content.addView(resumeButton)
        stopButton = button("Stop") { stopCampaign() }
        content.addView(stopButton)
        setContentView(root)
        updateUi()
    }

    private fun button(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        setOnClickListener { action() }
    }

    private fun showDeviceId() {
        val id = android.provider.Settings.Secure.getString(contentResolver, android.provider.Settings.Secure.ANDROID_ID).orEmpty()
        deviceIdText.text = "ID perangkat: $id\\nKirim ID ini kepada admin lisensi untuk penerbitan lisensi."
    }

    private fun chooseFile(request: Int, mime: String) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply { addCategory(Intent.CATEGORY_OPENABLE); type = mime }
        startActivityForResult(intent, request)
    }

    @Deprecated("Use Activity Result APIs in a future refactor")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != Activity.RESULT_OK) return
        val uri = data?.data ?: return
        try {
            val text = contentResolver.openInputStream(uri)?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            when (requestCode) {
                REQUEST_CSV -> {
                    val parsed = parseCsv(text)
                    contacts.clear(); contacts.addAll(parsed); index = 0
                    status.text = "Berhasil memuat ${contacts.size} kontak."
                }
                REQUEST_LICENSE -> {
                    val result = LicenseManager(this).verify(text)
                    licenseValid = result.valid
                    status.text = result.message
                }
            }
        } catch (e: Exception) { status.text = "Gagal membaca file: ${e.message}" }
        updateUi()
    }

    private fun parseCsv(csv: String): List<Contact> {
        val rows = csv.trimStart('\uFEFF').lines().filter { it.isNotBlank() }
        require(rows.isNotEmpty()) { "CSV kosong." }
        val parsed = rows.map(::parseCsvLine)
        val header = parsed.first().map { it.trim().lowercase() }
        val hasHeader = header.any { it in setOf("nama", "name", "wa", "whatsapp", "nomor", "phone", "phone number") }
        val nameCol = if (hasHeader) header.indexOfFirst { it in setOf("nama", "name") }.coerceAtLeast(0) else 0
        val phoneCol = if (hasHeader) header.indexOfFirst { it in setOf("wa", "whatsapp", "nomor", "phone", "phone number") }.let { if (it < 0) 1 else it } else 1
        return parsed.drop(if (hasHeader) 1 else 0).mapNotNull { row ->
            val name = row.getOrNull(nameCol).orEmpty().trim()
            val phone = row.getOrNull(phoneCol).orEmpty().filter(Char::isDigit)
            if (phone.length < 8) null else Contact(name.ifBlank { phone }, phone)
        }.distinctBy { it.phone }
    }

    private fun parseCsvLine(line: String): List<String> {
        val values = mutableListOf<String>()
        val cell = StringBuilder()
        var quoted = false
        var i = 0
        while (i < line.length) {
            val c = line[i]
            if (c == '"') {
                if (quoted && i + 1 < line.length && line[i + 1] == '"') { cell.append('"'); i++ }
                else quoted = !quoted
            } else if (c == ',' && !quoted) { values.add(cell.toString()); cell.setLength(0) }
            else cell.append(c)
            i++
        }
        values.add(cell.toString())
        return values
    }

    private fun startCampaign() {
        if (!licenseValid) { status.text = "Aktifkan lisensi valid terlebih dahulu."; return }
        if (contacts.isEmpty()) { status.text = "Import CSV terlebih dahulu."; return }
        if (message.text.isNullOrBlank()) { status.text = "Pesan belum diisi."; return }
        running = true; paused = false; index = 0
        updateUi()
        openCurrentContact()
    }

    private fun openCurrentContact() {
        if (!running || paused || index !in contacts.indices) return
        val contact = contacts[index]
        val body = message.text.toString().replace("{nama}", contact.name)
        val uri = Uri.parse("https://wa.me/${contact.phone}?text=${Uri.encode(body)}")
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
            status.text = "WhatsApp dibuka untuk ${contact.name}. Tekan Kirim di WhatsApp, lalu kembali."
        } catch (_: Exception) { status.text = "WhatsApp tidak dapat dibuka pada perangkat ini." }
        updateUi()
    }

    private fun markSent() {
        if (!running || paused || index !in contacts.indices) return
        index++
        if (index >= contacts.size) {
            running = false
            status.text = "Kampanye selesai. Semua kontak telah diproses."
            updateUi(); return
        }
        val seconds = delay.text.toString().toLongOrNull()?.coerceIn(1, 3600) ?: 10L
        advancePending = true
        remainingDelay = seconds * 1000
        scheduleAdvance(remainingDelay)
        status.text = "Kontak berikutnya dalam ${seconds} detik."
        updateUi()
    }

    private fun scheduleAdvance(waitMs: Long) {
        pendingRunnable?.let(handler::removeCallbacks)
        advanceAt = System.currentTimeMillis() + waitMs
        val task = Runnable {
            advancePending = false; remainingDelay = 0
            if (running && !paused) openCurrentContact()
        }
        pendingRunnable = task
        handler.postDelayed(task, waitMs)
    }

    private fun pauseCampaign() {
        if (!running || paused) return
        paused = true
        if (advancePending) {
            remainingDelay = (advanceAt - System.currentTimeMillis()).coerceAtLeast(0)
            pendingRunnable?.let(handler::removeCallbacks)
        }
        status.text = "Kampanye dijeda."
        updateUi()
    }

    private fun resumeCampaign() {
        if (!running || !paused) return
        paused = false
        status.text = "Kampanye dilanjutkan."
        if (advancePending) scheduleAdvance(remainingDelay) else openCurrentContact()
        updateUi()
    }

    private fun stopCampaign() {
        running = false; paused = false; advancePending = false
        pendingRunnable?.let(handler::removeCallbacks); pendingRunnable = null
        status.text = "Kampanye dihentikan."
        updateUi()
    }

    private fun updateUi() {
        progress.text = "Kontak: ${contacts.size} • Progres: ${if (contacts.isEmpty()) 0 else index.coerceAtMost(contacts.size)}/${contacts.size}"
        startButton.isEnabled = licenseValid && contacts.isNotEmpty() && !running
        nextButton.isEnabled = running && !paused && index in contacts.indices
        pauseButton.isEnabled = running && !paused
        resumeButton.isEnabled = running && paused
        stopButton.isEnabled = running
    }

    override fun onDestroy() {
        pendingRunnable?.let(handler::removeCallbacks)
        super.onDestroy()
    }

    companion object { private const val REQUEST_CSV = 101; private const val REQUEST_LICENSE = 102 }
}
