"""Pause mid-sentence: run the production live transcriber on this Mac's own speech recognizer, without an iPhone.

--baseline runs the committed transcriber instead, whose Pause only stopped the microphone; it should fail.
"""
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ios = Path(__file__).resolve().parents[1]
baseline = '--baseline' in sys.argv[1:]


def production(path):
    if baseline:
        return subprocess.check_output(['git', 'show', f'HEAD:ios/{path}'], cwd=ios.parent, text=True)
    return (ios / path).read_text()


transcriber = production('Yogurt/Recording/LiveTranscriber.swift')
transcript = production('YogurtKit/Sources/YogurtKit/Recording/LiveTranscript.swift')
bubbles = production('YogurtKit/Sources/YogurtKit/Recording/RoomBubble.swift')
for source, imports in [(transcriber, 'import YogurtKit\n'), (transcript, 'import Foundation\n'), (bubbles, 'import Foundation\n')]:
    assert source.count(imports) == 1
transcriber = transcriber.replace('import YogurtKit\n', '')
if baseline:
    # the committed Pause only stopped the microphone: nothing told the transcriber
    transcriber += '\nextension TranscriberRelay { func pause() {} }\n'
else:
    # every Pause (yours, the Live Activity's, a call's, the team chat's) tells the transcriber right after the microphone stops
    controller = (ios / 'Yogurt/Recording/Recordings.swift').read_text()
    assert len(re.findall(r'recorder\.pause\([^)]*\)\n\s*relay\.pause\(\)', controller)) == 3
    assert len(re.findall(r'recorder\.pause\(', controller)) == 3

fixture = (ios / 'Tests/PauseTranscriptChecks.swift').read_text()
assert fixture.count('// PRODUCTION TRANSCRIPT') == 1
with tempfile.TemporaryDirectory(prefix='yogurt-pause-check-') as temporary:
    root = Path(temporary)
    # fictional sentences, spoken by the Mac
    for name, words in [('before', 'Okay, so the plan for Thursday is to ship the new onboarding screens, and then review '
                                    'the pricing page with the design team'),
                        ('after', 'After the break we can look at the support queue and the billing emails')]:
        subprocess.run(['say', '-v', 'Samantha', '-o', str(root / f'{name}.wav'), '--file-format=WAVE',
                        '--data-format=LEF32@48000', words], check=True)
    swift = root / 'Check.swift'
    swift.write_text(fixture.replace('// PRODUCTION TRANSCRIPT', '\n'.join([transcriber, transcript, bubbles])))
    executable = root / 'check'
    flags = ['-Xfrontend', '-disable-sandbox'] if '--disable-macro-sandbox' in sys.argv[1:] else []
    subprocess.run(['xcrun', 'swiftc', '-parse-as-library', '-swift-version', '6', '-strict-concurrency=complete', *flags,
                    '-module-cache-path', str(root / 'module-cache'), str(swift), '-o', str(executable)], check=True)
    sys.exit(subprocess.run([str(executable), str(root)]).returncode)
