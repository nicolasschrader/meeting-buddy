"""Run production payload/lifecycle/router/navigation against platform boundary doubles."""
from pathlib import Path
import argparse,json,subprocess,tempfile
parser=argparse.ArgumentParser()
parser.add_argument('--disable-macro-sandbox',action='store_true')
args=parser.parse_args()
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='recording-activity-') as tmp:
 out=Path(tmp)
 state=out/'RecordingState.swift'
 state.write_text((root/'YogurtKit/Sources/YogurtKit/Recording/RecordingState.swift').read_text().split('/// What the Summary pane')[0])
 shared=root/'RecordingShared'
 recordings=(root/'Yogurt/Recording/Recordings.swift').read_text()
 def cut(start,end):
  assert recordings.count(start)==1 and recordings.count(end)==1,(start,end)
  return recordings.split(start)[1].split(end)[0].join([start,''])
 hold=out/'ChatHoldCheck.swift'
 hold.write_text((root/'Tests/ChatHoldCheck.swift').read_text()
  .replace('// PRODUCTION CONTROLLER',cut('    func pause() {\n','    /// Saves it as a meeting and starts its notes.'))
  .replace('// PRODUCTION CHAT RECORDER',cut('    private func active(_ id: String)','    func stopRecording(')))
 for name,files in [
  ('activity',[state,shared/'RecordingActivityState.swift',shared/'RecordingActivityLifecycle.swift',root/'Yogurt/Recording/RecordingCommands.swift',root/'Tests/RecordingActivityCheck.swift']),
  ('navigation',[shared/'RecordingLink.swift',root/'Yogurt/Recording/RecordingNavigation.swift',root/'Tests/RecordingNavigationCheck.swift']),
  ('chat-hold',[state,shared/'RecordingActivityState.swift',root/'Yogurt/Recording/RecordingCommands.swift',hold])]:
  binary=out/name
  flags=['-Xfrontend','-disable-sandbox'] if args.disable_macro_sandbox else []
  subprocess.run(['xcrun','swiftc','-swift-version','6','-strict-concurrency=complete',*flags,'-module-cache-path',str(out/'cache'),*map(str,files),'-o',str(binary)],check=True)
  subprocess.run([str(binary)],check=True)
strings=json.loads((root/'Yogurt/Localizable.xcstrings').read_text())['strings']
for key in ['Stop recording','Pause or resume recording','Open Meeting Buddy','Open Meeting Buddy to start recording.','Allow Live Activities for Meeting Buddy in Settings.','Show transcript on the Lock Screen']:
 assert set(strings[key]['localizations'])==set(strings['Recording']['localizations']),key
 assert len(strings[key]['localizations'])==32
 assert all(v['stringUnit']['value'] for v in strings[key]['localizations'].values())
print('PASS: six new Live Activity strings cover all 32 locales')
