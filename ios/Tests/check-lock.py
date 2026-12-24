"""Run the production LockController/LockPhase with platform doubles, without an app or simulator."""
from pathlib import Path
import json
import plistlib
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

ios = Path(__file__).resolve().parents[1]
source = (ios/'Yogurt/YogurtApp.swift').read_text()
start = source.index('@MainActor @Observable\nfinal class LockController')
end = source.index('/// What the lock window shows:', start)
controller = source[start:end]
reveal = (ios/'Yogurt/Views/UnlockReveal.swift').read_text()
motion = reveal[reveal.index('enum UnlockMotion {'):]
state = reveal[reveal.index('@MainActor @Observable'):reveal.index('/// The real lock cover')]
home = (ios/'Yogurt/Views/HomeView.swift').read_text()
start = home.index('final class RecordRevealTarget: UIView')
# Only this class: the views after it need the app's theme and strings.
target = home[start:home.index('\n}\n', start)+3]
view = source[source.index('struct LockView: View'):]
assert 'if phase.showsControls {' in view and 'var phase: LockPhase = .waiting' in view
assert 'LockStyle' not in source and 'previewLockStyle' not in source
assert 'LaunchCover().opacity(UnlockMotion.opacity(elapsed: elapsed))' in reveal
assert '@Environment(\\.accessibilityReduceMotion)' in reveal
assert '#if' not in reveal and 'UserDefaults' not in reveal, 'Drip must ship in Release without a preview flag'
assert 'Color.clear.onAppear(perform: finished)' in reveal and '.accessibilityHidden(true)' in reveal
assert '.accessibilityFocused($recordFocused)' in home
assert 'RecordRevealAnchor(available: path.isEmpty && !showSettings && !showConnect && !showRecord)' in home
assert home.index('RecordRevealAnchor(available:') < home.index('.padding(.horizontal, 20)', home.index('RecordRevealAnchor(available:'))
assert 'private let lockPurple = Color("LaunchPurple")' in source
assert 'lockPurple.ignoresSafeArea()' in source
assert '.preferredColorScheme(.dark)' not in source
palette = json.loads((ios/'Yogurt/Assets.xcassets/LaunchPurple.colorset/Contents.json').read_text())
accent = json.loads((ios/'Yogurt/Assets.xcassets/AccentColor.colorset/Contents.json').read_text())
assert palette == accent, 'Launch and Record must match in both appearances and color spaces'
assert len(palette['colors']) == 2
assert palette['colors'][1]['appearances'] == [{'appearance': 'luminosity', 'value': 'dark'}]
assert all(item['color']['color-space'] == 'srgb' for item in palette['colors'])
theme = (ios/'Yogurt/Theme.swift').read_text()
colors = re.search(r'static let accent = dynamic\((0x[0-9A-F]+), (0x[0-9A-F]+)\)', theme).groups()
for item, expected in zip(palette['colors'], colors):
    rgb = item['color']['components']
    assert [int(rgb[c], 16) for c in ['red','green','blue']] == [(int(expected,16) >> shift) & 255 for shift in [16,8,0]]
assert '.accessibilityHidden(lock.showing || lock.revealing)' in source
info = plistlib.loads((ios/'Yogurt/Info.plist').read_bytes())
assert info['UILaunchStoryboardName'] == 'LaunchGradient' and 'UILaunchScreen' not in info
assert 'UILaunchStoryboardName: LaunchGradient' in (ios/'project.yml').read_text()
story = ET.parse(ios/'Yogurt/LaunchGradient.storyboard').getroot()
assert story.get('launchScreen') == 'YES'
mark = story.find('.//imageView[@id="launch-symbol"]')
assert mark.get('image') == 'LaunchMark'
width = float(re.search(r'static let width: CGFloat = ([\d.]+)',source).group(1))
assert float(mark.find('.//constraint[@id="symbol-width"]').get('constant')) == width == 48
assert abs(float(mark.find('.//constraint[@id="symbol-height"]').get('constant'))-width*325.014519338/363)<1e-6
assert story.find('.//view[@id="launch-view"]/color[@key="backgroundColor"]').get('name') == 'LaunchPurple'
assert story.find('.//imageView[@id="launch-background"]') is None, 'An opaque fixed gradient would hide the appearance color'
for ident in ('symbol-center-x','symbol-center-y'):
    assert story.find(f'.//constraint[@id="{ident}"]').get('secondItem') == 'launch-view'
for name in ('LaunchMark','LaunchGradient'):
    folder = ios/f'Yogurt/Assets.xcassets/{name}.imageset'
    asset = json.loads((folder/'Contents.json').read_text())
    assert asset['properties']['preserves-vector-representation']
    assert all((folder/image['filename']).is_file() for image in asset['images'])
print('PASS: product launch configuration, retained vector resources, 48pt mark and full-root geometry and matching light/dark palette',flush=True)
fixture = (Path(__file__).parent/'LockControllerChecks.swift').read_text()
assert fixture.count('// PRODUCTION CONTROLLER') == 1
with tempfile.TemporaryDirectory(prefix='yogurt-lock-check-') as temporary:
    root = Path(temporary)
    swift = root/'Check.swift'
    swift.write_text(fixture.replace('// PRODUCTION CONTROLLER',target+state+controller+motion))
    executable = root/'check'
    # The macro host cannot create a nested sandbox in some managed development environments.
    flags = ['-Xfrontend','-disable-sandbox'] if '--disable-macro-sandbox' in sys.argv[1:] else []
    subprocess.run(['xcrun','swiftc','-parse-as-library','-swift-version','6','-strict-concurrency=complete',*flags,
                    '-module-cache-path',str(root/'module-cache'),str(swift),'-o',str(executable)],check=True)
    subprocess.run([str(executable)],check=True)
