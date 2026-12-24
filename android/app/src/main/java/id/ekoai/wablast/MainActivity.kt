package id.ekoai.wablast

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.FileUpload
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.net.URLEncoder

data class Contact(val name: String, val phone: String)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { MaterialTheme { BlastScreen() } }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BlastScreen() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var contacts by remember { mutableStateOf(listOf<Contact>()) }
    var message by remember { mutableStateOf("Halo [Nama], apa kabar?") }
    var interval by remember { mutableFloatStateOf(5f) }
    var currentIndex by remember { mutableIntStateOf(0) }
    var isPaused by remember { mutableStateOf(false) }
    var isStopped by remember { mutableStateOf(true) }
    var countdown by remember { mutableIntStateOf(0) }
    var status by remember { mutableStateOf("Impor kontak CSV untuk memulai.") }
    var sentCount by remember { mutableIntStateOf(0) }

    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) {
            runCatching {
                val text = context.contentResolver.openInputStream(uri)!!.bufferedReader().use { it.readText() }
                parseContacts(text)
            }.onSuccess {
                contacts = it
                currentIndex = 0
                sentCount = 0
                status = "${it.size} kontak berhasil dimuat."
            }.onFailure {
                status = "Gagal membaca CSV: ${it.message ?: "format tidak valid"}"
            }
        }
    }

    val current = contacts.getOrNull(currentIndex)
    val renderedMessage = current?.let {
        message.replace("[Nama]", it.name, ignoreCase = true)
    } ?: message

    fun openWhatsApp() {
        val contact = current ?: return
        val phone = contact.phone.filter { it.isDigit() }
        val encoded = URLEncoder.encode(renderedMessage, "UTF-8")
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/$phone?text=$encoded"))
        runCatching { context.startActivity(intent) }
            .onSuccess { status = "Pesan disiapkan untuk ${contact.name}. Tekan Kirim di WhatsApp." }
            .onFailure { status = "WhatsApp atau browser tidak tersedia." }
    }

    Scaffold(
        topBar = {
            TopAppBar(title = {
                Column {
                    Text("WA BLAST", fontWeight = FontWeight.Bold)
                    Text("Android • Semi-otomatis", style = MaterialTheme.typography.labelSmall)
                }
            })
        }
    ) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Card {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Daftar kontak", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text("${contacts.size} kontak • Terkirim ditandai manual: $sentCount")
                    Button(onClick = { importLauncher.launch(arrayOf("text/*", "application/csv", "application/vnd.ms-excel")) }) {
                        Icon(Icons.Default.FileUpload, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text("Impor CSV")
                    }
                }
            }
            OutlinedTextField(
                value = message,
                onValueChange = { message = it },
                label = { Text("Template pesan") },
                supportingText = { Text("Gunakan [Nama] untuk personalisasi nama penerima.") },
                modifier = Modifier.fillMaxWidth(),
                minLines = 3
            )
            Card {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Jeda antar pesan: ${interval.toInt()} detik", fontWeight = FontWeight.SemiBold)
                    Slider(value = interval, onValueChange = { interval = it }, valueRange = 5f..60f, steps = 54)
                }
            }
            Card {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Penerima berikutnya", fontWeight = FontWeight.Bold)
                    Text(current?.let { "${it.name} • ${it.phone}" } ?: "Belum ada penerima")
                    Text(status, style = MaterialTheme.typography.bodySmall)
                    if (countdown > 0) Text("Jeda: $countdown detik")
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            enabled = current != null && isStopped,
                            onClick = { isStopped = false; isPaused = false; openWhatsApp() },
                            modifier = Modifier.weight(1f)
                        ) { Icon(Icons.Default.PlayArrow, null); Text("Mulai") }
                        OutlinedButton(
                            enabled = !isStopped,
                            onClick = { isPaused = !isPaused; status = if (isPaused) "Dijeda." else "Dilanjutkan." },
                            modifier = Modifier.weight(1f)
                        ) { Icon(Icons.Default.Pause, null); Text(if (isPaused) "Lanjut" else "Jeda") }
                        OutlinedButton(
                            enabled = !isStopped,
                            onClick = { isStopped = true; isPaused = false; countdown = 0; status = "Proses dihentikan." }
                        ) { Icon(Icons.Default.Stop, null); Text("Stop") }
                    }
                    OutlinedButton(
                        enabled = !isStopped && current != null,
                        onClick = {
                            scope.launch {
                                sentCount++
                                if (currentIndex < contacts.lastIndex) {
                                    countdown = interval.toInt()
                                    while (countdown > 0 && !isStopped) {
                                        while (isPaused && !isStopped) delay(250)
                                        if (isStopped) break
                                        delay(1000)
                                        countdown--
                                    }
                                    if (!isStopped) {
                                        currentIndex++
                                        openWhatsApp()
                                    }
                                } else {
                                    isStopped = true
                                    status = "Semua kontak selesai diproses."
                                }
                            }
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("Sudah dikirim • Berikutnya") }
                }
            }
            Text("Kontak", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                itemsIndexed(contacts.take(100)) { index, contact ->
                    ListItem(
                        headlineContent = { Text(contact.name) },
                        supportingContent = { Text(contact.phone) },
                        trailingContent = { if (index < currentIndex) Text("✓") }
                    )
                    HorizontalDivider()
                }
            }
        }
    }
}

private fun parseContacts(csv: String): List<Contact> {
    val rows = csv.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
    require(rows.isNotEmpty()) { "File CSV kosong." }
    val parsed = rows.map { line -> splitCsvLine(line) }
    val header = parsed.first().map { it.trim().lowercase() }
    val hasHeader = header.any { it in setOf("nama", "name") } &&
        header.any { it in setOf("wa", "whatsapp", "nomor", "phone", "phone number") }
    val nameIndex = if (hasHeader) header.indexOfFirst { it in setOf("nama", "name") } else 0
    val phoneIndex = if (hasHeader) header.indexOfFirst { it in setOf("wa", "whatsapp", "nomor", "phone", "phone number") } else 1
    val data = if (hasHeader) parsed.drop(1) else parsed
    return data.mapNotNull { row ->
        val name = row.getOrNull(nameIndex)?.trim().orEmpty()
        val phone = row.getOrNull(phoneIndex)?.trim().orEmpty().replace(Regex("[^0-9+]"), "")
        if (phone.length < 8) null else Contact(name.ifBlank { phone }, phone)
    }.also { require(it.isNotEmpty()) { "Tidak ada nomor valid. Gunakan header Nama,WA." } }
}

private fun splitCsvLine(line: String): List<String> {
    val out = mutableListOf<String>()
    val cell = StringBuilder()
    var quoted = false
    var i = 0
    while (i < line.length) {
        val c = line[i]
        when {
            c == '"' && quoted && i + 1 < line.length && line[i + 1] == '"' -> { cell.append('"'); i++ }
            c == '"' -> quoted = !quoted
            c == ',' && !quoted -> { out.add(cell.toString()); cell.clear() }
            else -> cell.append(c)
        }
        i++
    }
    out.add(cell.toString())
    return out
}
