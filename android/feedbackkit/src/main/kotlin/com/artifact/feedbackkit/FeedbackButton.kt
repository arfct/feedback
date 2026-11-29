package com.artifact.feedbackkit

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

/**
 * A row that opens the sheet, for a Settings or Help screen: "Send Feedback"
 * in the sheet's red. Pass your own [content] to change the label.
 */
@Composable
fun FeedbackButton(
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit = {
        Icon(FeedbackIcons.Feedback, contentDescription = null, tint = FeedbackRed)
        Spacer(Modifier.width(16.dp))
        Text("Send Feedback", color = FeedbackRed)
    },
) {
    Row(
        modifier
            .fillMaxWidth()
            .clickable(role = Role.Button) { Feedback.present() }
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) { content() }
}
