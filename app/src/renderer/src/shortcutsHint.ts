import { toasts } from './components/TrashToast'
import { keysOf } from './keys'
import { t } from '../../shared/i18n'

/** Once, for someone who used the app before (main decides, settings.ts beginShortcutsHint): ⌘2 and ⌘3 lead elsewhere now. */
export async function showShortcutsHint(openShortcuts: () => void): Promise<void> {
  if (!await window.yogurt.onboarding.shortcutsHint()) return
  toasts.add({ id: 'shortcuts-changed', title: t('Keyboard shortcuts have changed: {today} is Today, {meetings} is Meetings.', { today: keysOf('today'), meetings: keysOf('meetings') }), timeout: 12_000, data: { testId: 'shortcuts-changed', actionTestId: 'shortcuts-changed-show' },
    actionProps: { children: t('Show shortcuts'), onClick: () => { toasts.close('shortcuts-changed'); openShortcuts() } } })
}
