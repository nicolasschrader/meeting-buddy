import { LIVE_CHAT_HASH } from '../../shared/liveChat'
import { LiveProvider } from './liveChat/context'
import { TeamChatWindow } from './liveChat/Panel'
import { RendererGuard, RendererFailureTest } from './components/RendererGuard'
import { installNoteLifecycle } from './noteLifecycle'
import { installNoteEdits, installPanelTicks } from './openNoteTasks'
import { installRendererErrors } from './rendererErrors'
import { installFocusNavigation } from './focusNavigation'
import { installScrollActivity } from './scrollActivity'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './workspace.css'
import './announcements.css'
import './setup.css'
import './buddy.css'
import { App } from './App'
import { Prompt } from './windows/Prompt'
import { Widget } from './windows/Widget'
import { Dictation } from './windows/Dictation'
import { MenuPanel } from './windows/MenuPanel'
import { applyLanguage, useLanguage } from './i18n'

// The small prompt card, the recording widget, dictation's pill and the menu bar panel are the same page with #prompt, #widget, #dictation and #panel
const Which = location.hash === `#${LIVE_CHAT_HASH}` ? TeamChatWindow : location.hash === '#prompt' ? Prompt : location.hash === '#widget' ? Widget : location.hash === '#dictation' ? Dictation : location.hash === '#panel' ? MenuPanel : App
document.documentElement.classList.toggle('main-window', Which === App)
document.documentElement.classList.toggle('dictation', Which === Dictation)
document.documentElement.classList.toggle('menu-panel-window', Which === MenuPanel)
// Windows and Linux: the system's window buttons over the top right, no traffic lights (workspace.css)
if (window.yogurt.platform !== 'darwin') document.documentElement.dataset.chrome = 'overlay'
installRendererErrors()
if (Which === App) { installFocusNavigation(document); installScrollActivity(document); installNoteLifecycle(); installPanelTicks(); installNoteEdits() }
// everything re-renders in a newly picked language, in every window at once
function Page() { useLanguage(); return Which === App ? <LiveProvider><App /></LiveProvider> : <Which /> }
const render = () => createRoot(document.getElementById('root')!).render(<StrictMode><RendererGuard><RendererFailureTest><Page /></RendererFailureTest></RendererGuard></StrictMode>)
window.yogurt.settings.onLanguage(applyLanguage)
// the interface language first, so no window flashes English (or the wrong direction)
window.yogurt.settings.get().then((s) => applyLanguage(s.locale), () => {}).finally(render)
