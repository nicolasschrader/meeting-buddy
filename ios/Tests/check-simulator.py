"""Check when simulator.py ends red, without building anything or starting a simulator."""
from pathlib import Path
import sys
import tempfile

sys.dont_write_bytecode = True
from simulator import results, test_problems, window_problem, written_tests

with tempfile.TemporaryDirectory() as tmp:
    source = Path(tmp) / 'Some.swift'
    source.write_text('''
@MainActor final class FlowTests: XCTestCase {
    func testHome() {}
    @MainActor func testNote() async throws {}
    // func testOld() {}
    func testHelper(_ name: String) {}
    func open() {}
}
final class MoreTests: XCTestCase { 
    func testHome() {}
}
''')
    written = written_tests([source])
assert written == {'FlowTests/testHome()', 'FlowTests/testNote()', 'MoreTests/testHome()'}, written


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
