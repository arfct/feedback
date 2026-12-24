package com.artifact.revisionkit.v2

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test

class ReportChoicesTests {
    private val notes = ReportedApp("com.example.notes", "Notes")
    private val github = ReportDestination.Relay("demo", "github")

    @Test
    fun destinationsSurviveBeingStored() {
        for (d in listOf(ReportDestination.Relay("demo"), github, ReportDestination.Share, ReportDestination.SaveToPhotos)) {
            assertEquals(d, ReportDestination.decode(d.encoded()))
        }
        for (bad in listOf(null, "", "relay:", "relay:demo/", "nope")) assertNull(ReportDestination.decode(bad))
    }

    @Test
    fun anAppSuggestsItsLastDestination() {
        val start = ReportChoices(destination = ReportDestination.Share)
        assertEquals(github, start.choosing(notes, github).destination)
        assertNull(start.choosing(notes, null).destination)
    }

    @Test
    fun aPickedDestinationSurvivesAnAppChangeAndAMatch() {
        val picked = ReportChoices().choosing(ReportDestination.SaveToPhotos).choosing(notes, github)
        assertEquals(ReportChoices(notes, ReportDestination.SaveToPhotos, picked = true), picked)
        assertEquals(picked, picked.resolved("com.example.notes", listOf("atlas")))
    }

    @Test
    fun onlyASingleMatchForTheCurrentAppIsSuggested() {
        val choices = ReportChoices(notes)
        assertEquals(ReportDestination.Relay("atlas"), choices.resolved("com.example.notes", listOf("atlas")).destination)
        assertNull(choices.resolved("com.example.notes", listOf("atlas", "demo")).destination)
        assertNull(choices.resolved("com.example.other", listOf("atlas")).destination)
    }

    @Test
    fun aDestinationTheRelayNoLongerListsIsCleared() {
        fun after(destination: ReportDestination, vararg adapters: String) =
            ReportChoices().choosing(destination).listed(listOf(ProductAccess("demo", destinations = adapters.toList()))).destination
        assertEquals(github, after(github, "github", "slack"))
        assertEquals(ReportDestination.Relay("demo"), after(github, "github"))
        assertNull(after(github, "slack", "linear"))
        assertNull(after(ReportDestination.Relay("gone"), "github"))
        assertEquals(ReportDestination.Share, after(ReportDestination.Share))
    }
}
