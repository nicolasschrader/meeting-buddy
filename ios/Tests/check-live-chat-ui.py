"""Exercise the editor snapshot and check the SwiftUI safety prompts in every language."""
import json
from pathlib import Path
import re
import subprocess

ios = Path(__file__).resolve().parents[1]
kit = ios / 'YogurtKit/Sources/YogurtKit'
ui = kit / 'LiveChatUI'
views = '\n'.join(path.read_text() for path in ui.glob('*.swift'))
catalog = json.loads((ios / 'Yogurt/Localizable.xcstrings').read_text())['strings']
languages = set(catalog['Team chat']['localizations'])
assert len(languages) == 32
keys = set(re.findall(r'chatText\("([^"]+)"', views))
keys.update(re.findall(r'let chat\w+ = "([^"]+)"', views))
keys.update(('Switch team', 'End chat for everyone?', 'The recording may stop and be saved as a meeting.'))
keys.update(('You were mentioned in a live meeting.', 'Someone else made a change. Check the latest version.'))
for key in sorted(keys):
    values = catalog[key]['localizations']
    assert set(values) == languages, key
    for language, value in values.items():
        unit = value['stringUnit']
        assert unit['state'] == 'translated' and unit['value'].strip(), (language, key)
print(f'{len(keys)} chat strings checked in {len(languages)} languages')

models = (kit / 'LiveChat/LiveChatModels.swift').read_text()
saved = (ui / 'ChatSaved.swift').read_text()
editor = saved[saved.index('struct ChatEdit:'):saved.index('struct ChatEditor:')]
patch = models[models.index('public struct LiveChatSavedEdit:'):models.index('/// A file to send')]
subprocess.run(['swift', '-'], text=True, check=True, input='''
import Foundation
struct LiveChatMessage: Equatable {}
struct Person: Equatable { let id: String }
struct Assignment: Equatable { let assignee: Person?; let dueAt: Date? }
struct LiveChatSavedItem: Equatable { var version: Int; var text: String; let task: Assignment? }
''' + patch + editor + '''
let due = Date()
var current = LiveChatSavedItem(version: 1, text: "original",
    task: Assignment(assignee: Person(id: "A"), dueAt: due))
let session = ChatEdit(item: current, task: true)
current.version = 2
current.text = "other editor"
precondition(session.item?.version == 1)
precondition(session.changes(text: "original", person: "A", due: due) == LiveChatSavedEdit())
precondition(session.changes(text: "edited", person: "A", due: due) == LiveChatSavedEdit(text: "edited"))
precondition(session.changes(text: "original", person: "B", due: due) == LiveChatSavedEdit(assigneeUserId: .some("B")))
precondition(session.changes(text: "original", person: nil, due: nil) ==
             LiveChatSavedEdit(assigneeUserId: .some(nil), dueAt: .some(nil)))
precondition(session.requiresComparison(with: current, conflict: false))
precondition(session.requiresComparison(with: session.item, conflict: true))
precondition(session.requiresComparison(with: nil, conflict: false))
let latest = LiveChatSavedItem(version: 3, text: "new text", task: Assignment(assignee: Person(id: "B"), dueAt: nil))
let resumed = ChatEdit(item: latest, task: true)
precondition(!resumed.requiresComparison(with: latest, conflict: false))
precondition(resumed.changes(text: latest.text, person: "B", due: nil) == LiveChatSavedEdit())
precondition(resumed.changes(text: "revised", person: "B", due: nil) == LiveChatSavedEdit(text: "revised"))
print("Editor retains the original version and sends only changed fields")
''')
