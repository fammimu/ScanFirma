package it.scanfirma.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import org.woheller69.freeDroidWarn.FreeDroidWarn
import java.io.File
import java.io.OutputStream

/**
 * Contenitore nativo: carica la PWA (cartella web/, inclusa come asset) in una WebView tramite
 * https://appassets.androidplatform.net, quindi funziona offline e con IndexedDB/getUserMedia.
 * Il ponte "AndroidBridge" gestisce salvataggio in Download, condivisione e orientamento.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var web: WebView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingWebPermission: PermissionRequest? = null

    private val filePicker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val data = r.data
        val uris: Array<Uri>? = if (r.resultCode == RESULT_OK && data != null) {
            val clip = data.clipData
            when {
                clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                data.data != null -> arrayOf(data.data!!)
                else -> null
            }
        } else null
        fileCallback?.onReceiveValue(uris)
        fileCallback = null
    }

    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val req = pendingWebPermission
        pendingWebPermission = null
        if (req != null) {
            if (granted) req.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else req.deny()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val loader = WebViewAssetLoader.Builder()
            .setDomain(HOST)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        web = WebView(this).also { setContentView(it) }
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            cacheMode = WebSettings.LOAD_DEFAULT
            setSupportZoom(false)
        }
        web.addJavascriptInterface(Bridge(), "AndroidBridge")

        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                // link esterni: apri nel browser, mai dentro l'app
                if (request.url.host != HOST) {
                    try { startActivity(Intent(Intent.ACTION_VIEW, request.url)) } catch (_: Exception) {}
                    return true
                }
                return false
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                        if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA)
                            == PackageManager.PERMISSION_GRANTED
                        ) {
                            request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                        } else {
                            pendingWebPermission = request
                            cameraPermission.launch(Manifest.permission.CAMERA)
                        }
                    } else request.deny()
                }
            }

            override fun onShowFileChooser(
                view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try {
                    filePicker.launch(params.createIntent())
                    true
                } catch (e: Exception) {
                    fileCallback = null
                    false
                }
            }
        }

        // tasto indietro: prima la PWA (schermate, finestre), poi esce
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("(function(){return window.onAndroidBack ? window.onAndroidBack() : false})()") { r ->
                    if (r != "true") finish()
                }
            }
        })

        if (savedInstanceState != null) web.restoreState(savedInstanceState)
        else web.loadUrl("https://$HOST/assets/index.html")

        // avviso sulle restrizioni di Google alle app fuori dal Play Store: al primo avvio e dopo ogni aggiornamento
        FreeDroidWarn.showWarningOnUpgrade(this, BuildConfig.VERSION_CODE)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onDestroy() {
        fileCallback?.onReceiveValue(null)
        web.destroy()
        super.onDestroy()
    }

    /** Metodi chiamati dalla PWA (thread in background). */
    inner class Bridge {
        private var name = "file"
        private var mime = "application/octet-stream"
        private var out: java.io.OutputStream? = null
        private var tmp: File? = null
        private val queue = ArrayList<Uri>()

        @JavascriptInterface
        fun beginFile(fileName: String, mimeType: String) {
            closeQuietly()
            name = fileName.replace(Regex("[\\\\/:*?\"<>|]"), "-").ifBlank { "documento" }
            mime = mimeType
            val dir = File(cacheDir, "shared").apply { mkdirs() }
            tmp = File(dir, name)
            out = tmp!!.outputStream()
        }

        @JavascriptInterface
        fun appendChunk(b64: String) {
            out?.write(Base64.decode(b64, Base64.DEFAULT))
        }

        @JavascriptInterface
        fun endFile(action: String) {
            closeQuietly()
            val f = tmp ?: return
            try {
                when (action) {
                    "save" -> {
                        saveToDownloads(f)
                        f.delete()
                        toast("Salvato in Download: $name")
                    }
                    "queue" -> queue.add(FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", f))
                    "share" -> {
                        queue.add(FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", f))
                        share(ArrayList(queue))
                        queue.clear()
                    }
                }
            } catch (e: Exception) {
                toast("Operazione non riuscita")
            }
        }

        /** Versione mostrata nelle impostazioni, es. "1.0 (12) debug". */
        @JavascriptInterface
        fun appVersion(): String = try {
            val info = packageManager.getPackageInfo(packageName, 0)
            val debug = (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
            "${info.versionName} (${info.longVersionCode})" + if (debug) " debug" else ""
        } catch (e: Exception) { "?" }

        /** Apre un link nel browser (solo GitHub, per scaricare gli aggiornamenti). */
        @JavascriptInterface
        fun openUrl(url: String) {
            if (!url.startsWith("https://github.com/")) return
            runOnUiThread {
                try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                catch (_: Exception) { toast("Impossibile aprire il link") }
            }
        }

        @JavascriptInterface
        fun setLandscape(on: Boolean) {
            runOnUiThread {
                requestedOrientation = if (on) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
        }

        private fun closeQuietly() {
            try { out?.close() } catch (_: Exception) {}
            out = null
        }

        private fun saveToDownloads(src: File) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.RELATIVE_PATH, "Download/Scanfirma")
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("MediaStore")
            contentResolver.openOutputStream(uri).use { o: OutputStream? ->
                src.inputStream().use { i -> i.copyTo(o!!) }
            }
        }

        private fun share(uris: ArrayList<Uri>) {
            val intent = if (uris.size == 1) {
                Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris[0])
            } else {
                Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
            }
            intent.type = if (uris.size == 1) mime else "*/*"
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            runOnUiThread { startActivity(Intent.createChooser(intent, null)) }
        }

        private fun toast(msg: String) = runOnUiThread { Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show() }
    }

    companion object {
        private const val HOST = "appassets.androidplatform.net"
    }
}
