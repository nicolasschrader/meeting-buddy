"""Check when simulator.py ends red, without building the app or starting a simulator."""
from pathlib import Path
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
from simulator import SCHEME, read, results, test_problems, window_problem, written_tests

platform = Path(read('--sdk', 'iphonesimulator', '--show-sdk-platform-path').strip()) / 'Developer'
with tempfile.TemporaryDirectory() as tmp:
    source, binary = Path(tmp) / 'Some.swift', Path(tmp) / 'tests'
    source.write_text('''
import XCTest
final class FlowTests: XCTestCase {
    override class func setUp() { super.setUp() }
    class var flag: Bool { true }
    class Page { func testLink() {} }
    let text = "class Foo", url = "https://x.test/*"
    /* class Old { func testOld() {} } */
    // func testGone() {}
    func testHome() {}
    @MainActor func testNote() async throws { await Task.yield() }
    func testHelper(_ name: String) {}
    static func testShared() {}
    #if os(iOS)
    func testPhone() {}
    #else
    func testMac() {}
    #endif
}
extension FlowTests { func testMore() throws {} }
private final class MoreTests: XCTestCase { func testHome() {} }
enum Group { final class InnerTests: XCTestCase { func testHome() {} } }
''')
    subprocess.run(['xcrun', '--sdk', 'iphonesimulator', 'swiftc', '-emit-library', '-module-name', SCHEME,
                    '-target', 'arm64-apple-ios26.0-simulator', '-F', platform / 'Library/Frameworks',
                    '-I', platform / 'usr/lib', '-L', platform / 'usr/lib', source, '-o', binary], check=True)
    written = written_tests(binary)
others = {'MoreTests/testHome()', 'Group.InnerTests/testHome()'}
assert written == {f'FlowTests/test{name}()' for name in ('Home', 'Note', 'Phone', 'More')} | others, written
# what Xcode calls these two in its report
internal = ('_TtC19MeetingBuddyUITestsP33_15C95BD8D937ECB412674CB6A55EF09F9MoreTests', '_TtCO19MeetingBuddyUITests5Group10InnerTests')
cases = [{'nodeType': 'Test Case', 'nodeIdentifier': f'{name}/testHome()', 'result': 'Passed'} for name in internal]
assert set(results({'testNodes': cases})) == others, results({'testNodes': cases})


def report(**cases):
    nodes = [{'nodeType': 'Test Case', 'nodeIdentifier': f'FlowTests/{name}()', 'result': result} for name, result in cases.items()]
    return {'testNodes': [{'nodeType': 'Test Plan', 'children': [{'nodeType': 'Test Suite', 'children': nodes}]}]}


two = {'FlowTests/testA()', 'FlowTests/testB()'}
assert test_problems(two, results(report(testA='Passed', testB='Passed'))) == []
for bad in ('Skipped', 'Failed', 'Expected Failure', 'unknown'):
    assert test_problems(two, results(report(testA='Passed', testB=bad))) == [f'FlowTests/testB(): {bad}']
assert test_problems(two, results(report(testA='Passed'))) == ['FlowTests/testB(): never ran']
assert test_problems({'FlowTests/testA()'}, results(report(testA='Passed', testB='Skipped'))) == ['FlowTests/testB(): Skipped']
assert test_problems(set(), {}) == ['there is no test']

quiet = {1: '/sbin/launchd', 2: '/Applications/Xcode.app/Contents/MacOS/Xcode', 3: '/x/SecurityAgent.bundle/Contents/MacOS/SecurityAgent',
         4: '/Library/Developer/PrivateFrameworks/CoreSimulator.framework/SimLaunchHost.arm64'}
assert window_problem(quiet, {70: 2}) is None
assert 'SecurityAgent' in window_problem(quiet, {70: 2, 71: 3})
assert window_problem(quiet, {70: 2, 71: 3}, before={71}) is None
for app in ('Simulator', 'DeviceHub'):
    assert app in window_problem({**quiet, 9: f'/Applications/Xcode.app/Contents/Applications/{app}.app/Contents/MacOS/{app}'}, {})
print('PASS: a skipped or missing test, an open simulator app and a system prompt each end red')
