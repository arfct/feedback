import Foundation
import Testing
@testable import Revision

@Suite struct ConfigTests {
    @Test func readsTheAppsInfo() {
        let config = RevisionConfig(info: ["RevisionRelay": " https://review.example.com ", "RevisionProduct": "web"])
        #expect(config.relay == URL(string: "https://review.example.com"))
        #expect(config.product == "web")
    }

    @Test func hasNoDefaultRelay() {
        #expect(RevisionConfig(info: [:]) == RevisionConfig(info: ["RevisionRelay": "", "RevisionProduct": ""]))
        #expect(RevisionConfig(info: [:]).relay == nil)
        #expect(RevisionConfig(info: [:]).product == nil)
    }

    @Test(arguments: ["review.example.com", "ftp://review.example.com", "https://", "$(REVISION_RELAY)"])
    func refusesWhatIsntAWebAddress(_ text: String) {
        #expect(RevisionConfig(info: ["RevisionRelay": text]).relay == nil)
    }
}
