package com.artifact.feedback

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.artifact.feedbackkit.Feedback

class MainActivity : ComponentActivity() {
    private var tab by mutableStateOf(DemoTab.Today)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        Feedback.route = { "/${tab.route}" }
        DebugHooks.run(this, intent) { tab = it }
        setContent {
            DemoTheme {
                DemoApp(tab) { tab = it }
            }
        }
    }
}
