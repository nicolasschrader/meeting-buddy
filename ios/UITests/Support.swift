import XCTest

extension XCTestCase {
    /// Starts the installed app in English with the DEBUG launch arguments from `ios/README.md`.
    @MainActor func open(_ arguments: String...) -> XCUIApplication {
        let app = XCUIApplication(bundleIdentifier: "so.yogurt.ios")
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"] + arguments
        // the app remembers the sample meetings, so an earlier test's would show here
        if !arguments.contains("-sample") { app.launchArguments += ["-previewSampleMeetings", "NO"] }
        app.launch()
        return app
    }

    @MainActor func see(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: 60), "\(element) never showed", file: file, line: line)
    }

    /// Waits for the element, takes the photo if it has a name, then taps.
    @MainActor func tap(_ element: XCUIElement, photo name: String? = nil, file: StaticString = #filePath, line: UInt = #line) {
        see(element, file: file, line: line)
        if let name { photo(name) }
        element.tap()
    }

    /// Keeps the screen as `<name>.png`. A name may be used once in all tests.
    @MainActor func photo(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "photo-\(name)"
        shot.lifetime = .keepAlways
        add(shot)
    }
}
