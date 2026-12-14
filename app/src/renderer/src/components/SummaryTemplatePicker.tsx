import { useEffect, useRef, useState } from 'react'
import { Menu } from '@base-ui/react/menu'
import { Check, ChevronDown, ListChecks, RotateCcw } from './Icons'
import { toasts } from './TrashToast'
import { t } from '../../../shared/i18n'
import type { SummaryTemplate } from '../../../shared/templates'

/**
 * The Summary tab's template pill. A choice is saved for the meeting and shapes its next summary; a summary already
 * written is never replaced without asking, so the confirmation offers Regenerate instead.
 */
export function SummaryTemplatePicker({ meetingId, hasSummary, onRewrite }: { meetingId: string; hasSummary: boolean; /** absent while a summary can't be written */ onRewrite?: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  const [templates, setTemplates] = useState<SummaryTemplate[]>([])
  const [current, setCurrent] = useState<SummaryTemplate>()
  useEffect(() => {
    let active = true
    setCurrent(undefined)
    void Promise.all([window.yogurt.templates.list(), window.yogurt.templates.forMeeting(meetingId)]).then(([list, mine]) => { if (active) { setTemplates(list); setCurrent(mine) } }, () => {})
    return () => { active = false }
  }, [meetingId])
  const pick = async (id: string | null) => {
    if (id === current?.id) return
    try {
      if (!await window.yogurt.templates.setForMeeting(meetingId, id)) throw new Error('not saved')
      const next = await window.yogurt.templates.forMeeting(meetingId)
      setCurrent(next)
      const toast = toasts.add({ timeout: 8000, data: { testId: 'note-template-saved' },
        title: hasSummary ? t('“{name}” will shape this summary the next time it is written.', { name: next.name }) : t('“{name}” will shape this meeting’s summary.', { name: next.name }),
        ...(hasSummary && onRewrite ? { actionProps: { children: t('Regenerate summary'), onClick: () => { toasts.close(toast); onRewrite() } } } : {}) })
    } catch { toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }
  }
  if (!current) return null
  return <Menu.Root modal={false}>
    <Menu.Trigger ref={button} data-testid="note-template" className="buddy-chip quiet" aria-label={t('Summary template: {name}', { name: current.name })} title={t('Summary template')}>
      <ListChecks size={13} aria-hidden="true" /><span>{current.name}</span><ChevronDown size={12} aria-hidden="true" />
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={12} className="ask-menu-positioner">
        <Menu.Popup className="menu-entry ask-actions-menu buddy-menu" data-testid="note-template-menu" aria-label={t('Summary template')} finalFocus={button}>
          <Menu.RadioGroup value={current.id} onValueChange={value => void pick(String(value))}>
            {templates.map(template => <Menu.RadioItem key={template.id} value={template.id} closeOnClick data-testid="note-template-option">
              {template.id === current.id ? <Check size={14} strokeWidth={3} aria-hidden="true" /> : <span aria-hidden="true" />}
              <span>{template.name}<small>{template.description}</small></span>
            </Menu.RadioItem>)}
          </Menu.RadioGroup>
          <Menu.Separator />
          <Menu.Item data-testid="note-template-default" onClick={() => void pick(null)}><RotateCcw size={14} aria-hidden="true" />{t('Use the workspace default')}</Menu.Item>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>
}
