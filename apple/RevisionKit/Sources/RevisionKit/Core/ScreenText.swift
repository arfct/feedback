import CoreGraphics
import Vision

/// Reads the words on a screenshot, on the device.
enum ScreenText {
    /// The words, in reading order. Redactions are painted over first, so
    /// nothing under one is read.
    static func words(in image: CGImage, markup: [FeedbackMarkup]) async -> [InkGesture.ScreenWord] {
        let redactions = markup.filter { $0.tool == .redact }
        guard let image = redactions.isEmpty ? image : FeedbackImageEncoder.flatten(image, markup: redactions) else { return [] }
        var request = RecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        guard let lines = try? await request.perform(on: image) else { return [] }
        var words: [InkGesture.ScreenWord] = []
        for (number, line) in lines.enumerated() {
            guard let text = line.topCandidates(1).first else { continue }
            for word in text.string.split(separator: " ") {
                guard let box = text.boundingBox(for: word.startIndex..<word.endIndex)?.boundingBox.cgRect else { continue }
                // Vision's origin is the bottom left.
                words.append(.init(String(word), bounds: CGRect(x: box.minX, y: 1 - box.maxY, width: box.width, height: box.height), line: number))
            }
        }
        return words
    }
}
