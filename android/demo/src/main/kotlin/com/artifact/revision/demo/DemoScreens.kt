package com.artifact.revision.demo

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Face
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.ThumbUp
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.artifact.revision.FeedbackButton

enum class DemoTab(val route: String, val title: String, val icon: ImageVector) {
    Today("today", "Today", Icons.Filled.DateRange),
    Trips("trips", "Trips", Icons.Filled.Place),
    Settings("settings", "Settings", Icons.Filled.Settings),
}

private val Grouped @Composable get() = if (isSystemInDarkTheme()) Color.Black else Color(0xFFF2F2F7)
private val Card @Composable get() = if (isSystemInDarkTheme()) Color(0xFF1C1C1E) else Color.White
private val Secondary @Composable get() = MaterialTheme.colorScheme.onSurfaceVariant

@Composable
fun DemoTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme(), content = content)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DemoApp(tab: DemoTab, select: (DemoTab) -> Unit) {
    Scaffold(
        containerColor = Grouped,
        topBar = {
            LargeTopAppBar(
                title = { Text(tab.title, fontWeight = FontWeight.Bold) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Grouped),
            )
        },
        bottomBar = {
            NavigationBar {
                DemoTab.entries.forEach { t ->
                    NavigationBarItem(
                        selected = t == tab,
                        onClick = { select(t) },
                        icon = { Icon(t.icon, contentDescription = null) },
                        label = { Text(t.title) },
                    )
                }
            }
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            when (tab) {
                DemoTab.Today -> TodayScreen()
                DemoTab.Trips -> TripsScreen()
                DemoTab.Settings -> SettingsScreen()
            }
        }
    }
}

@Composable
private fun Section(title: String? = null, footer: String? = null, content: @Composable () -> Unit) {
    Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
        title?.let { Text(it.uppercase(), fontSize = 13.sp, color = Secondary, modifier = Modifier.padding(start = 16.dp, bottom = 6.dp)) }
        Column(Modifier.fillMaxWidth().background(Card, RoundedCornerShape(12.dp))) { content() }
        footer?.let { Text(it, fontSize = 13.sp, color = Secondary, modifier = Modifier.padding(start = 16.dp, top = 6.dp, end = 16.dp)) }
    }
}

@Composable
private fun Tile(icon: ImageVector, color: Color, size: Int = 34) {
    Box(Modifier.size(size.dp).background(color, RoundedCornerShape((size / 4).dp)), contentAlignment = Alignment.Center) {
        Icon(icon, contentDescription = null, tint = Color.White, modifier = Modifier.size((size * 0.55).dp))
    }
}

@Composable
private fun SunCloud() {
    Canvas(Modifier.size(44.dp)) {
        val s = size.width
        drawCircle(Color(0xFFFFCC00), radius = s * 0.24f, center = Offset(s * 0.62f, s * 0.36f))
        val cloud = Color(0xFFB8C4D6)
        drawCircle(cloud, radius = s * 0.2f, center = Offset(s * 0.38f, s * 0.6f))
        drawCircle(cloud, radius = s * 0.16f, center = Offset(s * 0.62f, s * 0.66f))
        drawCircle(cloud, radius = s * 0.13f, center = Offset(s * 0.2f, s * 0.7f))
        drawRect(cloud, topLeft = Offset(s * 0.2f, s * 0.66f), size = androidx.compose.ui.geometry.Size(s * 0.42f, s * 0.17f))
    }
}

private data class Item(val time: String, val title: String, val place: String, val icon: ImageVector, val color: Color)

private val items = listOf(
    Item("8:30", "Coffee with Ada", "Blue Bottle, Hayes Valley", Icons.Filled.Favorite, Color(0xFFA2845E)),
    Item("10:00", "Design review", "Studio, 3rd floor", Icons.Filled.Star, Color(0xFFAF52DE)),
    Item("12:30", "Lunch", "Souvla", Icons.Filled.ShoppingCart, Color(0xFFFF9500)),
    Item("15:00", "Ship build 212", "Play Console", Icons.Filled.Build, Color(0xFF007AFF)),
    Item("18:45", "Climbing", "Mission Cliffs", Icons.Filled.ThumbUp, Color(0xFF34C759)),
)

@Composable
fun TodayScreen() {
    LazyColumn(contentPadding = PaddingValues(bottom = 16.dp)) {
        item {
            Section {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    SunCloud()
                    Spacer(Modifier.width(14.dp))
                    Column {
                        Text("64° and clearing", fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                        Text("San Francisco · High 68° Low 54°", fontSize = 15.sp, color = Secondary)
                    }
                }
            }
        }
        item {
            Section("Schedule") {
                items.forEachIndexed { i, item ->
                    Row(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Tile(item.icon, item.color)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(item.title, fontSize = 17.sp, fontWeight = FontWeight.Medium)
                            Text(item.place, fontSize = 15.sp, color = Secondary)
                        }
                        Text(item.time, fontSize = 15.sp, color = Secondary)
                    }
                    if (i < items.size - 1) HorizontalDivider(Modifier.padding(start = 62.dp))
                }
            }
        }
    }
}

@Composable
fun TripsScreen() {
    val trips = listOf(
        listOf("Lisbon", "Mar 4 – 11", "Flights and hotel booked") to (Icons.Filled.Place to Color(0xFF30B0C7)),
        listOf("Kyoto", "May 18 – 29", "Ryokan on hold") to (Icons.Filled.Favorite to Color(0xFFFF2D55)),
        listOf("Reykjavík", "Sep 2 – 8", "Looking at cars") to (Icons.Filled.Face to Color(0xFF5856D6)),
    )
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        items(trips) { (text, look) ->
            Row(Modifier.fillMaxWidth().background(Card, RoundedCornerShape(18.dp)).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                Tile(look.first, look.second, size = 64)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(text[0], fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                    Text(text[1], fontSize = 15.sp)
                    Text(text[2], fontSize = 13.sp, color = Secondary)
                }
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = Secondary.copy(alpha = 0.5f))
            }
        }
    }
}

@Composable
private fun LabeledRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp)) {
        Text(label, fontSize = 17.sp, modifier = Modifier.weight(1f))
        Text(value, fontSize = 17.sp, color = Secondary)
    }
}

@Composable
fun SettingsScreen() {
    var metric by remember { mutableStateOf(false) }
    LazyColumn(contentPadding = PaddingValues(bottom = 16.dp)) {
        item {
            Section("Account") {
                LabeledRow("Name", "Ada Lovelace")
                HorizontalDivider(Modifier.padding(start = 16.dp))
                LabeledRow("Plan", "Free")
            }
        }
        item {
            Section("Preferences") {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Metric units", fontSize = 17.sp, modifier = Modifier.weight(1f))
                    Switch(checked = metric, onCheckedChange = { metric = it })
                }
            }
        }
        item {
            Section(footer = "Or take a screenshot anywhere in the app.") {
                FeedbackButton()
            }
        }
        item {
            Section { LabeledRow("Version", BuildConfig.VERSION_NAME) }
        }
    }
}
