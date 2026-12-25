package com.artifact.feedback.capture

import android.app.StatusBarManager
import android.content.ComponentName
import android.content.Intent
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope

/** Home: who is signed in, and the two ways to capture. */
class MainActivity : ComponentActivity() {
    private lateinit var signIn: SignInModel

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        signIn = SignInModel(captureApp, lifecycleScope) {}
        setContent { MaterialTheme { Home() } }
    }

    @Composable
    private fun Home() {
        Column(
            Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .windowInsetsPadding(WindowInsets.safeDrawing)
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(getString(R.string.app_name), fontSize = 28.sp, fontWeight = FontWeight.SemiBold)
            Text("Send feedback on any screen to a product you work on.", fontSize = 17.sp)
            val login = signIn.login
            if (login != null) {
                Text("Signed in as @$login", fontWeight = FontWeight.Medium)
                TextButton(onClick = { signIn.signOut() }) { Text("Sign out") }
            } else {
                SignInPanel(signIn, ::open)
            }
            HorizontalDivider()
            Text("Share screenshots", fontSize = 17.sp, fontWeight = FontWeight.Medium)
            Text(
                "Take a screenshot, tap Share, and choose Send feedback. From a gallery, select up to five images and share them the same way.",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text("Capture from Quick Settings", fontSize = 17.sp, fontWeight = FontWeight.Medium)
            Text(
                "Add the Feedback tile to Quick Settings. Tapping it asks to capture the screen, takes one frame, and opens it here.",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (Build.VERSION.SDK_INT >= 33) {
                OutlinedButton(onClick = ::addTile) { Text("Add the tile") }
            }
            Button(onClick = { startActivity(Intent(this@MainActivity, ProjectionActivity::class.java)) }, modifier = Modifier.fillMaxWidth()) {
                Text("Capture the screen now")
            }
            Text("Relay: ${captureApp.relayUrl}", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }

    private fun addTile() {
        if (Build.VERSION.SDK_INT < 33) return
        getSystemService(StatusBarManager::class.java).requestAddTileService(
            ComponentName(this, CaptureTileService::class.java),
            getString(R.string.tile_label),
            Icon.createWithResource(this, R.drawable.ic_tile),
            mainExecutor,
        ) { result -> Log.i(TAG, "add tile result=$result") }
    }

    private fun open(url: String) {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }
}
