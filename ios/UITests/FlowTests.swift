import XCTest

/// The ways through the app a person takes, with the made-up sample meetings. `ios/Tests/simulator.py` runs every test
/// in this folder twice, light and dark, without a window.
@MainActor final class FlowTests: XCTestCase {
    override func setUp() async throws { continueAfterFailure = false }

    func testSetupEndsOnHome() {
        let app = open("-onboarded", "NO", "-onboardingStep", "welcome")
        tap(app.buttons["intro-next"], photo: "setup-welcome")
        for _ in ["microphone", "speech", "computer"] { tap(app.buttons["step-later"]) }
        tap(app.buttons["onboarding-done"], photo: "setup-ready")
        see(app.buttons["Record"])
    }

    func testMeetingOpensFromHome() {
        let app = open("-onboarded", "YES", "-sample", "YES")
        let meeting = app.buttons.containing(NSPredicate(format: "label CONTAINS 'Weekly product sync'")).firstMatch
        tap(meeting, photo: "home")
        see(app.staticTexts["Decisions"])
        photo("meeting-summary")
        tap(app.buttons["tab-transcript"])
        see(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'start with the beta'")).firstMatch)
        photo("meeting-transcript")
    }
}
