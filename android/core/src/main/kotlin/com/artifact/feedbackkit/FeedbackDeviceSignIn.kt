package com.artifact.feedbackkit

import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlin.coroutines.coroutineContext
import kotlin.math.max

/** Runs GitHub's device grant through the relay until the tester has entered the code. */
class FeedbackDeviceSignIn(
    private val relay: FeedbackRelay,
    private val sleep: suspend (seconds: Int) -> Unit = { delay(it * 1000L) },
    private val now: () -> Long = { System.nanoTime() / 1_000_000 },
) {
    /**
     * Polls at the code's interval, adding 5 seconds (or GitHub's new interval)
     * on `slow_down`, until a token arrives, the code expires or the tester
     * declines. Cancelling the coroutine stops it.
     */
    suspend fun waitForToken(code: FeedbackDeviceCode): String {
        var interval = max(1, code.interval)
        val deadline = now() + code.expiresIn * 1000L
        while (now() < deadline) {
            sleep(interval)
            coroutineContext.ensureActive()
            when (val poll = relay.pollDeviceFlow(code.deviceCode)) {
                is FeedbackDevicePoll.Token -> return poll.token
                FeedbackDevicePoll.Pending -> continue
                is FeedbackDevicePoll.SlowDown -> interval = max(interval + 5, poll.interval ?: 0)
                FeedbackDevicePoll.Expired -> throw FeedbackError.SignInFailed("The code expired. Sign in again.")
                FeedbackDevicePoll.Denied -> throw FeedbackError.SignInFailed("GitHub sign-in was cancelled.")
            }
        }
        throw FeedbackError.SignInFailed("The code expired. Sign in again.")
    }
}

/** Where the sender's GitHub token and login are kept. */
interface FeedbackTokenStore {
    fun token(): String?
    fun login(): String?
    fun save(token: String, login: String?)
    fun clear()
}

/** A store that forgets on relaunch, for tests and previews. */
class MemoryTokenStore(token: String? = null, login: String? = null) : FeedbackTokenStore {
    private var value: Pair<String, String?>? = token?.let { it to login }

    @Synchronized override fun token() = value?.first
    @Synchronized override fun login() = value?.second
    @Synchronized override fun save(token: String, login: String?) { value = token to login }
    @Synchronized override fun clear() { value = null }
}
