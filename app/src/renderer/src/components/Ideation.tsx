import { Menu } from '@base-ui/react/menu'
import { Check, ChevronDown } from './Icons'
import { useState } from 'react'
import { IDEATION_FRAMEWORKS, type IdeationFramework } from '../../../shared/ideation'
import { t } from '../../../shared/i18n'
import { toasts } from './TrashToast'

export function FrameworkPicker({ value, change }: { value: IdeationFramework; change: (v: IdeationFramework) => void }) {
  const labels = { brain_dump: t('Brain Dump'), scamper: t('SCAMPER'), first_principles: t('First Principles'), prompt_forge: t('Prompt Forge') }
  const descriptions = {
    brain_dump: t('Turns rambling thoughts into TL;DR, key ideas & next step'),
    scamper: t('Explores ways to remix, simplify or invert an idea'),
    first_principles: t('Breaks assumptions down to core truths & rebuilds'),
    prompt_forge: t('Turns your thoughts into a copy-ready AI prompt'),
  }
  return <Menu.Root modal={false}>
    <Menu.Trigger className="workspace-button framework-trigger" aria-label={t('Ideation framework') + ': ' + labels[value]}>
      {labels[value]}<ChevronDown size={14} />
    </Menu.Trigger>
    <Menu.Portal><Menu.Positioner className="framework-position" align="start" sideOffset={6} collisionPadding={12}>
      <Menu.Popup className="menu-entry framework-menu" aria-label={t('Ideation framework')}>
        {IDEATION_FRAMEWORKS.map(({ id }) => <Menu.Item key={id} label={labels[id]} onClick={() => change(id)}>
          <span>{labels[id]}{id === value && <Check size={15} />}</span>
          <small>{descriptions[id]}</small>
        </Menu.Item>)}
      </Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root>
}

export function IdeationControls({ id, framework, summary, disabled, save, show }: {
  id: string; framework?: IdeationFramework; summary?: string; disabled: boolean; save: () => Promise<boolean>; show: () => void
}) {
  const [choice, setChoice] = useState<IdeationFramework>()
  const [busy, setBusy] = useState(false)
  const selected = choice ?? framework ?? 'brain_dump'
  const run = async (action: 'generate' | 'copy') => {
    setBusy(true)
    try {
      if (action === 'copy') {
        await navigator.clipboard.writeText(summary!)
        toasts.add({ title: t('Prompt copied') })
        return
      }
      if (!await save()) return
      const ok = await window.yogurt.ideation.generateIdeationSummary(id, selected)
      if (!ok) throw new Error()
      if (action === 'generate') show()
    } catch { toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }
    finally { setBusy(false) }
  }
  return <fieldset className="wave-controls" disabled={busy}>
      <FrameworkPicker value={selected} change={setChoice} />
      <button className="workspace-button primary" disabled={disabled} onClick={() => void run('generate')}>{t('Generate summary')}</button>
      {framework === 'prompt_forge' && summary && <button className="workspace-button" onClick={() => void run('copy')}>{t('Copy as Prompt')}</button>}
  </fieldset>
}
