"""Build the iPhone app, run its UI tests and keep their screenshots, light and dark, without any window.

Uses a simulator of its own and deletes it afterwards. Ends red when a test fails, is skipped or never ran, and when
a simulator window or a system prompt is or comes up.
"""
import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import plistlib
import re
import signal
import subprocess
import sys
import time

ios = Path(__file__).resolve().parents[1]
work = ios.parent / 'output/ios-simulator'
SCHEME = 'MeetingBuddyUITests'
# DeviceHub is what Xcode 27 has in place of Simulator. While one is open, it shows every simulator that starts.
SIMULATOR_APPS = {'Simulator', 'DeviceHub', 'DevicesTrampoline'}
# who draws the password, permission and "wants to control" questions of macOS
PROMPTS = {'SecurityAgent', 'coreautha', 'UserNotificationCenter', 'CoreServicesUIAgent', 'universalAccessAuthWarn'}
# id and owner of every window a person can see; macOS keeps invisible ones of a few points around
WINDOWS = '''ObjC.import('CoreGraphics')
const list = ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0))
ObjC.deepUnwrap(list).filter(w => w.kCGWindowAlpha > 0 && w.kCGWindowBounds.Width > 50)
    .map(w => `${w.kCGWindowNumber} ${w.kCGWindowOwnerPID}`).join('\\n')'''


windows_before = set()


class Red(Exception):
    """The run failed; the text says why."""


def window_problem(processes, windows, before=()):
    """Why this is not a run without a window, or None. `processes`: pid → program path, `windows`: window on screen → pid.
    A question that was on screen `before` the run is not about it."""
    names = {pid: Path(path).name for pid, path in processes.items()}
    if apps := SIMULATOR_APPS & set(names.values()):
        return f'{", ".join(sorted(apps))} is open and would show the simulator in a window. Quit it and run again.'
    if prompts := PROMPTS & {names.get(pid) for window, pid in windows.items() if window not in before}:
        return f'macOS asked something in a window ({", ".join(sorted(prompts))}) during the run. Answer it and run again.'
    return None


def look(*command):
    """The output of a command that looks at this Mac. Not knowing is red too."""
    try:
        return subprocess.run(command, check=True, capture_output=True, text=True, timeout=300).stdout
    except subprocess.SubprocessError as error:
        raise Red(f'cannot tell whether a window is open: {error}') from error


def visible_windows():
    lines = look('osascript', '-l', 'JavaScript', '-e', WINDOWS).splitlines()
    return {int(window): int(pid) for window, pid in map(str.split, lines)}


def check_windows():
    processes = dict(line.split(None, 1) for line in look('ps', '-axo', 'pid=,comm=').splitlines())
    if problem := window_problem({int(pid): path for pid, path in processes.items()}, visible_windows(), windows_before):
        raise Red(problem)


def run(jobs, minutes=60):
    """Runs the commands side by side, `log file → command`, and stops them all as soon as a window comes up.
    Returns the exit code for each log file."""
    check_windows()
    running = {}
    try:
        for log, command in jobs.items():
            with log.open('w') as file:
                running[log] = subprocess.Popen([*map(str, command)], stdout=file, stderr=subprocess.STDOUT)
        end = time.monotonic() + minutes * 60
        while late := [str(log) for log, process in running.items() if process.poll() is None]:
            if time.monotonic() > end:
                raise Red(f'no end after {minutes} minutes: {", ".join(late)}')
            time.sleep(1)
            check_windows()
        check_windows()
    finally:
        for process in running.values():
            if process.poll() is None:
                process.terminate()
                process.wait()
    return {log: process.returncode for log, process in running.items()}


def read(*command):
    """The output of a short xcrun command."""
    done = subprocess.run(['xcrun', *map(str, command)], capture_output=True, text=True, timeout=600)
    if done.returncode:
        raise Red(f'{" ".join(map(str, command))}: {done.stderr.strip()}')
    return done.stdout


def readable(names):
    """Swift's internal names as written in the source: `_TtCO…5Group10InnerTests` is `Group.InnerTests`. Others stay."""
    return subprocess.run(['xcrun', 'swift-demangle', '-simplified'], input=names, check=True, capture_output=True, text=True).stdout.strip()


def written_tests(binary):
    """Every test in a built test bundle as Xcode names it, `FlowTests/testHome()`. Read from the methods XCTest looks
    for, not from the source: only the compiler knows what is a comment, a helper or left out by `#if`."""
    symbols = readable(read('nm', '-j', binary))
    return {f'{suite}/{test}()' for suite, test in re.findall(r'^@objc ([\w.]+)\.(test\w*)\(\)$', symbols, re.M)}


def results(report):
    """Test → result, from `xcresulttool get test-results tests`."""
    found = {}
    def walk(node):
        if node['nodeType'] == 'Test Case':
            # a private or nested test class comes with its internal name
            found[readable(node['nodeIdentifier'])] = node.get('result', 'unknown')
        for child in node.get('children', []):
            walk(child)
    for node in report['testNodes']:
        walk(node)
    return found


def test_problems(written, ran):
    """One line per test that did not plainly pass."""
    if not written:
        return ['there is no test']
    return [f'{test}: {ran.get(test, "never ran")}' for test in sorted(written | set(ran)) if ran.get(test) != 'Passed']


def test_project(folder, sources):
    """A throwaway Xcode project around the test files. The app's own project has no UI tests, and agents don't change it."""
    settings = {
        'CODE_SIGNING_ALLOWED': 'NO', 'GENERATE_INFOPLIST_FILE': 'YES', 'IPHONEOS_DEPLOYMENT_TARGET': '26.0',
        'PRODUCT_BUNDLE_IDENTIFIER': 'so.yogurt.ios.uitests', 'PRODUCT_NAME': SCHEME, 'SDKROOT': 'iphoneos',
        'SUPPORTED_PLATFORMS': 'iphonesimulator', 'SWIFT_VERSION': '6.0', 'TARGETED_DEVICE_FAMILY': '1',
    }
    files = {f'FILE{n}': source for n, source in enumerate(sources)}
    objects = {
        'PROJECT': {'isa': 'PBXProject', 'buildConfigurationList': 'CONFIGS', 'mainGroup': 'GROUP', 'targets': ['TARGET'],
                    'compatibilityVersion': 'Xcode 14.0', 'developmentRegion': 'en', 'knownRegions': ['en']},
        'GROUP': {'isa': 'PBXGroup', 'children': [*files, 'PRODUCT'], 'sourceTree': '<group>'},
        'PRODUCT': {'isa': 'PBXFileReference', 'explicitFileType': 'wrapper.cfbundle', 'path': f'{SCHEME}.xctest',
                    'sourceTree': 'BUILT_PRODUCTS_DIR'},
        'TARGET': {'isa': 'PBXNativeTarget', 'name': SCHEME, 'productName': SCHEME, 'productReference': 'PRODUCT',
                   'productType': 'com.apple.product-type.bundle.ui-testing', 'buildConfigurationList': 'CONFIGS',
                   'buildPhases': ['SOURCES'], 'buildRules': [], 'dependencies': []},
        'SOURCES': {'isa': 'PBXSourcesBuildPhase', 'files': [f'BUILD{id}' for id in files]},
        'CONFIGS': {'isa': 'XCConfigurationList', 'buildConfigurations': ['DEBUG'], 'defaultConfigurationName': 'Debug'},
        'DEBUG': {'isa': 'XCBuildConfiguration', 'name': 'Debug', 'buildSettings': settings},
    }
    for id, source in files.items():
        objects[id] = {'isa': 'PBXFileReference', 'lastKnownFileType': 'sourcecode.swift', 'path': str(source),
                       'name': source.name, 'sourceTree': '<absolute>'}
        objects[f'BUILD{id}'] = {'isa': 'PBXBuildFile', 'fileRef': id}
    project = folder / f'{SCHEME}.xcodeproj'
    schemes = project / 'xcshareddata/xcschemes'
    schemes.mkdir(parents=True, exist_ok=True)
    (project / 'project.pbxproj').write_bytes(plistlib.dumps(
        {'archiveVersion': '1', 'objectVersion': '56', 'classes': {}, 'objects': objects, 'rootObject': 'PROJECT'}))
    (schemes / f'{SCHEME}.xcscheme').write_text(f'''<?xml version="1.0" encoding="UTF-8"?>
<Scheme version="1.7"><TestAction buildConfiguration="Debug"><Testables><TestableReference skipped="NO">
<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="TARGET" BuildableName="{SCHEME}.xctest"
 BlueprintName="{SCHEME}" ReferencedContainer="container:{SCHEME}.xcodeproj"/>
</TestableReference></Testables></TestAction></Scheme>
''')
    return project


def save_photos(bundle, folder):
    """The photos of a test run as `<name>.png`. Returns their names."""
    raw = folder / 'attachments'
    read('xcresulttool', 'export', 'attachments', '--path', bundle, '--output-path', raw)
    names = []
    for test in json.loads((raw / 'manifest.json').read_text()):
        for item in test['attachments']:
            # Xcode adds `_<number>_<UUID>` to the name given in the test
            if match := re.fullmatch(r'photo-(.+)_\d+_[0-9A-F-]{36}\.png', item['suggestedHumanReadableName']):
                if match[1] in names:
                    raise Red(f'two photos are called {match[1]}')
                names.append(match[1])
                (raw / item['exportedFileName']).rename(folder / f'{match[1]}.png')
    if not names:
        raise Red('the tests took no photo')
    return names


def newest_runtime(device):
    """The newest installed iOS that has this iPhone."""
    runtimes = [r for r in json.loads(read('simctl', 'list', '-j', 'runtimes'))['runtimes']
                if r['isAvailable'] and r['platform'] == 'iOS' and device in (d['name'] for d in r['supportedDeviceTypes'])]
    if not runtimes:
        raise Red(f'no installed iOS simulator has an {device}')
    return max(runtimes, key=lambda r: [int(n) for n in r['version'].split('.')])


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--out', type=Path, help='new or empty folder for screenshots and logs (default: output/ios-simulator/<time>)')
    parser.add_argument('--tests', type=Path, default=ios / 'UITests', help='folder with the UI tests (default: ios/UITests)')
    parser.add_argument('--device', default='iPhone 17 Pro')
    args = parser.parse_args()
    out = (args.out or work / datetime.now().strftime('%Y-%m-%d-%H%M%S')).resolve()
    sources = sorted(args.tests.resolve().glob('**/*.swift'))
    if not sources:
        raise Red(f'no Swift file in {args.tests}')
    out.mkdir(parents=True, exist_ok=True)
    if any(out.iterdir()):
        raise Red(f'{out} is not empty')
    windows_before.update(visible_windows())
    check_windows()
    runtime = newest_runtime(args.device)
    udid = read('simctl', 'create', f'meeting-buddy-tests-{os.getpid()}', args.device, runtime['identifier']).strip()
    try:
        print(f'{args.device}, {runtime["name"]}. Building…', flush=True)
        # two folders: a build throws out what another project left in its own
        derived, derived_tests = work / 'DerivedData', work / 'DerivedData-tests'
        place = ['-destination', f'platform=iOS Simulator,id={udid}', '-derivedDataPath']
        tests = ['-project', test_project(out, sources), '-scheme', SCHEME, *place, derived_tests]
        done = run({
            out / 'build-app.txt': ['xcodebuild', 'build', '-project', ios / 'Yogurt.xcodeproj', '-scheme', 'Yogurt',
                                    '-configuration', 'Debug', *place, derived, 'CODE_SIGNING_ALLOWED=NO'],
            out / 'build-tests.txt': ['xcodebuild', 'build-for-testing', *tests],
            # only CoreSimulator: nothing here opens the app with the window
            out / 'boot.txt': ['xcrun', 'simctl', 'bootstatus', udid, '-b'],
        })
        if failed := [f'ended with {code}: {log}' for log, code in done.items() if code]:
            raise Red('\n'.join(failed))
        # bootstatus ends with 0 then too
        if 'Data Migration Failed' in (out / 'boot.txt').read_text():
            raise Red(f'the simulator did not start properly, run again: {out / "boot.txt"}')
        products = 'Build/Products/Debug-iphonesimulator'
        app = derived / products / 'Yogurt.app'
        written = written_tests(derived_tests / products / f'{SCHEME}-Runner.app/PlugIns/{SCHEME}.xctest/{SCHEME}')
        read('simctl', 'status_bar', udid, 'override', '--time', '9:41', '--batteryState', 'charged', '--batteryLevel', '100')
        problems = []
        for appearance in ('light', 'dark'):
            folder = out / appearance
            folder.mkdir()
            read('simctl', 'ui', udid, 'appearance', appearance)
            if (now := read('simctl', 'ui', udid, 'appearance').strip()) != appearance:
                raise Red(f'the simulator stays {now} instead of {appearance}')
            # a fresh install, so dark doesn't start with what light left behind
            read('simctl', 'uninstall', udid, 'so.yogurt.ios')
            read('simctl', 'install', udid, app)
            bundle = folder / 'tests.xcresult'
            log = folder / 'tests.txt'
            code = run({log: ['xcodebuild', 'test-without-building', *tests, '-parallel-testing-enabled', 'NO',
                              '-resultBundlePath', bundle]})[log]
            if not bundle.exists():
                raise Red(f'the tests did not start: {log}')
            ran = results(json.loads(read('xcresulttool', 'get', 'test-results', 'tests', '--path', bundle)))
            found = test_problems(written, ran)
            if code and not found:
                found = [f'xcodebuild ended with {code}: {log}']
            problems += [f'{appearance}: {problem}' for problem in found]
            if not found:
                print(f'{appearance}: {len(ran)} tests passed, photos: {", ".join(save_photos(bundle, folder))}', flush=True)
        if problems:
            raise Red('\n'.join(problems))
    finally:
        # shutdown fails when it never started; delete is what counts
        subprocess.run(['xcrun', 'simctl', 'shutdown', udid], capture_output=True)
        subprocess.run(['xcrun', 'simctl', 'delete', udid], check=True)
    print(f'PASS: {out}')


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, lambda *_: sys.exit('stopped'))
    try:
        main()
    except Red as red:
        sys.exit(f'FAIL: {red}')
