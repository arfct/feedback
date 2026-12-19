package com.artifact.feedback.capture

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.artifact.feedbackkit.v2.ProductAccess
import com.artifact.feedbackkit.v2.ProductOrder

/** The products the signed-in person can read, the ones used last first. */
@Composable
fun ProductList(products: List<ProductAccess>, recent: List<String>, onPick: (ProductAccess) -> Unit) {
    val sorted = ProductOrder.sort(products, recent)
    val last = recent.firstOrNull()
    Surface(shape = RoundedCornerShape(12.dp), color = MaterialTheme.colorScheme.surfaceVariant, modifier = Modifier.fillMaxWidth()) {
        Column {
            sorted.forEachIndexed { i, p ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button, onClickLabel = "Report on ${p.name}") { onPick(p) }
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(p.name, fontSize = 17.sp, fontWeight = FontWeight.Medium)
                        p.repo?.let { Text(it, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                    if (p.name == last) {
                        Spacer(Modifier.width(8.dp))
                        Text("Last used", fontSize = 13.sp, color = MaterialTheme.colorScheme.primary)
                    }
                }
                if (i < sorted.size - 1) HorizontalDivider(Modifier.padding(start = 16.dp))
            }
        }
    }
}
