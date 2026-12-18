import { useState } from 'react'
import { IDEATION_FRAMEWORKS, type IdeationFramework } from '../../../shared/ideation'
import { t } from '../../../shared/i18n'
import { toasts } from './TrashToast'

export function FrameworkPicker({ value, change }: { value: IdeationFramework; change: (v: IdeationFramework) => void }) {
  const labels = { brain_dump: t('Brain Dump'), scamper: t('SCAMPER'), first_principles: t('First Principles'), prompt_forge: t('Prompt Forge') }
  return <select className="wave-select" aria-label={t('Ideation framework')} value={value} onChange={e => change(e.target.value as IdeationFramework)}>
    {IDEATION_FRAMEWORKS.map(f => <option key={f.id} value={f.id}>{labels[f.id]}</option>)}
  </select>
}

export function IdeationControls({ id, active, framework, summary, disabled, save, show }: {
  id: string; active: boolean; framework?: IdeationFramework; summary?: string; disabled: boolean; save: () => Promise<boolean>; show: () => void
}) {
  const [choice, setChoice] = useState<IdeationFramework>()
  const [busy, setBusy] = useState(false)
  const selected = choice ?? framework ?? 'brain_dump'
  const run = async (action: 'kind' | 'generate' | 'copy') => {
    setBusy(true)
    try {
      if (action === 'copy') {
        await navigator.clipboard.writeText(summary!)
        toasts.add({ title: t('Prompt copied') })
        return
      }
      if (!await save()) return
      const ok = action === 'kind'
        ? await window.yogurt.ideation.setNoteKind(id, active ? 'meeting' : 'ideation', active ? null : selected)
        : await window.yogurt.ideation.generateIdeationSummary(id, selected)
      if (!ok) throw new Error()
      if (action === 'generate') show()
    } catch { toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }
    finally { setBusy(false) }
  }
  return <fieldset className="wave-controls" disabled={busy}>
    <button className="buddy-chip buddy-tint" data-hue={active ? 'violet' : 'blue'} title={active ? t('Switch to meeting') : t('Switch to ideation')} aria-pressed={active} onClick={() => void run('kind')}>{active ? t('Ideation') : t('Meeting')} ⇄</button>
    {active && <>
      <FrameworkPicker value={selected} change={setChoice} />
      <button className="workspace-button" disabled={disabled} onClick={() => void run('generate')}>{t('Generate summary')}</button>
      {framework === 'prompt_forge' && summary && <button className="workspace-button primary" onClick={() => void run('copy')}>{t('Copy as Prompt')}</button>}
    </>}
  </fieldset>
}
