// Which programs hold a Core Audio connection, and whose child each is. Only reads a list: records nothing, needs no permission.
// audio-processes APP_PID → [{"pid","parent","name","playing","leftOut"}]; leftOut: the rule of yogurtProcesses() in yogurt-audio
import CoreAudio
import Darwin
import Foundation
func get<T>(_ o: AudioObjectID, _ s: AudioObjectPropertySelector, _ zero: T) -> T {
  var a = AudioObjectPropertyAddress(mSelector: s, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
  var v = zero, n = UInt32(MemoryLayout<T>.size)
  _ = withUnsafeMutablePointer(to: &v) { AudioObjectGetPropertyData(o, &a, 0, nil, &n, $0) }
  return v
}
let app = pid_t(CommandLine.arguments[1])!
var a = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyProcessObjectList, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
var size: UInt32 = 0
AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &a, 0, nil, &size)
var ids = [AudioObjectID](repeating: 0, count: Int(size) / 4)
AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &a, 0, nil, &size, &ids)
var list: [[String: Any]] = []
for o in ids {
  let pid = get(o, kAudioProcessPropertyPID, pid_t(0))
  var info = kinfo_proc(), n = MemoryLayout<kinfo_proc>.size, mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
  sysctl(&mib, 4, &info, &n, nil, 0)
  var path = [CChar](repeating: 0, count: 4096); proc_pidpath(pid, &path, 4096)
  list.append(["pid": pid, "parent": info.kp_eproc.e_ppid, "name": (String(cString: path) as NSString).lastPathComponent,
               "playing": get(o, kAudioProcessPropertyIsRunningOutput, UInt32(0)) != 0, "leftOut": pid == app || info.kp_eproc.e_ppid == app])
}
print(String(data: try! JSONSerialization.data(withJSONObject: list), encoding: .utf8)!)
