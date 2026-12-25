#if os(iOS)
import AVFoundation
import Speech
import UIKit

/// Listens while the tester draws, and gives back words with the time each was
/// said. Apple's `SpeechAnalyzer` runs on the device: the audio is neither
/// kept nor sent.
@MainActor @Observable
final class FeedbackListener {
    enum State: Equatable { case off, starting, listening, problem(String) }

    private(set) var state: State = .off
    /// Words heard but still changing.
    private(set) var unsettled = ""

    /// Final words, on the clock of `UITouch.timestamp`.
    @ObservationIgnored var onWords: ([SpokenWord]) -> Void = { _ in }

    @ObservationIgnored private var run: Task<Void, Never>?
    @ObservationIgnored private var engine: AVAudioEngine?
    @ObservationIgnored private var analyzer: SpeechAnalyzer?
    @ObservationIgnored private var input: AsyncStream<AnalyzerInput>.Continuation?
    @ObservationIgnored private var background: NSObjectProtocol?
    @ObservationIgnored private var appAudio: (category: AVAudioSession.Category, mode: AVAudioSession.Mode, options: AVAudioSession.CategoryOptions)?

    /// iOS ends an app that opens the microphone without this key, so without it there is no microphone button.
    static var isOffered: Bool { Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription") != nil }
    static var isAllowed: Bool { AVAudioApplication.shared.recordPermission == .granted }

    var isOn: Bool { state == .starting || state == .listening }

    func start() {
        guard Self.isOffered, !isOn else { return }
        state = .starting
        background = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.cancel() }
        }
        run = Task { await listen() }
    }

    /// Closes the microphone and waits, up to two seconds, for the last words.
    func finish() async {
        guard state == .listening, let analyzer, let run else { return cancel() }
        closeMicrophone()
        let deadline = Task {
            try await Task.sleep(for: .seconds(2))
            run.cancel()
            await analyzer.cancelAndFinishNow()
        }
        try? await analyzer.finalizeAndFinishThroughEndOfInput()
        await run.value
        deadline.cancel()
        reset(.off)
    }

    /// Closes the microphone and drops words not yet final.
    func cancel() {
        guard run != nil else { return }
        run?.cancel()
        if let analyzer { Task { await analyzer.cancelAndFinishNow() } }
        reset(.off)
    }

    private func reset(_ next: State) {
        closeMicrophone()
        run = nil
        analyzer = nil
        unsettled = ""
        state = next
        if let background { NotificationCenter.default.removeObserver(background) }
        background = nil
    }

    private func closeMicrophone() {
        input?.finish()
        input = nil
        if let engine {
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
        }
        engine = nil
        if let appAudio {
            let session = AVAudioSession.sharedInstance()
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            try? session.setCategory(appAudio.category, mode: appAudio.mode, options: appAudio.options)
        }
        appAudio = nil
    }

    private func fail(_ message: String, _ reason: String) {
        guard !Task.isCancelled else { return }
        log.error("listening failed: \(reason, privacy: .public)")
        reset(.problem(message))
    }

    private func listen() async {
        guard await AVAudioApplication.requestRecordPermission() else {
            return fail("The microphone is off for this app in Settings.", "microphone permission")
        }
        do {
            // DictationTranscriber is the older on-device model, for devices without SpeechTranscriber.
            let module: any SpeechModule
            var speech: SpeechTranscriber?, dictation: DictationTranscriber?
            if SpeechTranscriber.isAvailable, let locale = await SpeechTranscriber.supportedLocale(equivalentTo: .current) {
                let made = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [.audioTimeRange])
                (module, speech) = (made, made)
            } else if let locale = await DictationTranscriber.supportedLocale(equivalentTo: .current) {
                let made = DictationTranscriber(locale: locale, contentHints: [], transcriptionOptions: [.punctuation], reportingOptions: [.volatileResults, .frequentFinalization], attributeOptions: [.audioTimeRange])
                (module, dictation) = (made, made)
            } else {
                return fail("This device can't recognize speech in your language.", "no transcriber for \(Locale.current.identifier)")
            }
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
                log.info("downloading the speech model")
                try await request.downloadAndInstall()
            }
            let analyzer = SpeechAnalyzer(modules: [module], options: .init(priority: .userInitiated, modelRetention: .lingering))
            guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]) else {
                return fail("Speech recognition didn't start.", "no audio format")
            }
            try await analyzer.prepareToAnalyze(in: format)
            guard !Task.isCancelled else { return }

            let session = AVAudioSession.sharedInstance()
            appAudio = (session.category, session.mode, session.categoryOptions)
            try session.setCategory(.playAndRecord, mode: .measurement, options: [.duckOthers, .defaultToSpeaker, .allowBluetoothHFP])
            try session.setActive(true)
            let engine = AVAudioEngine()
            self.engine = engine
            let natural = engine.inputNode.outputFormat(forBus: 0)
            guard natural.sampleRate > 0, let converter = AVAudioConverter(from: natural, to: format) else {
                return fail("Speech recognition didn't start.", "no microphone input")
            }
            let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()
            let (starts, started) = AsyncStream<TimeInterval>.makeStream(bufferingPolicy: .bufferingOldest(1))
            input = continuation
            engine.inputNode.installTap(onBus: 0, bufferSize: 4096, format: natural, block: Self.tap(converter, format, continuation, started))
            engine.prepare()
            try engine.start()
            self.analyzer = analyzer
            try await analyzer.start(inputSequence: stream)
            // The analyzer counts from the first buffer; touches count from boot.
            var first: TimeInterval?
            for await time in starts {
                first = time
                break
            }
            guard let origin = first, !Task.isCancelled else { return }
            state = .listening
            log.info("listening module=\(speech != nil ? "speech" : "dictation", privacy: .public)")
            if let speech {
                for try await result in speech.results { take(result.text, final: result.isFinal, range: result.range, origin: origin) }
            } else if let dictation {
                for try await result in dictation.results { take(result.text, final: result.isFinal, range: result.range, origin: origin) }
            }
        } catch is CancellationError {
        } catch {
            fail("Speech recognition stopped.", error.localizedDescription)
        }
    }

    private func take(_ text: AttributedString, final: Bool, range: CMTimeRange, origin: TimeInterval) {
        guard final else {
            unsettled = String(text.characters)
            return
        }
        unsettled = ""
        let words = text.runs.map { run in
            let time = run.audioTimeRange ?? range
            return SpokenWord(String(text[run.range].characters), start: origin + time.start.seconds, end: origin + time.end.seconds)
        }
        log.info("heard \(words.count, privacy: .public) words")
        onWords(words)
    }

    /// Runs on the audio thread, so it is made outside the main actor.
    nonisolated private static func tap(_ converter: AVAudioConverter, _ format: AVAudioFormat, _ input: AsyncStream<AnalyzerInput>.Continuation, _ started: AsyncStream<TimeInterval>.Continuation) -> AVAudioNodeTapBlock {
        { buffer, time in
            started.yield(time.isHostTimeValid ? AVAudioTime.seconds(forHostTime: time.hostTime) : ProcessInfo.processInfo.systemUptime)
            let capacity = AVAudioFrameCount((Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate).rounded(.up))
            guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: max(1, capacity)) else { return }
            var given = false
            converter.convert(to: out, error: nil) { _, status in
                status.pointee = given ? .noDataNow : .haveData
                defer { given = true }
                return given ? nil : buffer
            }
            if out.frameLength > 0 { input.yield(AnalyzerInput(buffer: out)) }
        }
    }
}
#endif
