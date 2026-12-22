import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { saveCheck } from '../lib/mntService'
import { readDraft, writeDraft } from '../lib/mntStore'
import type { Machine, MntData } from '../lib/mntTypes'
import { Alert, Button, Choice, formatDay, inputClass } from '../components/mntUi'

interface Draft {
  day: string
  answers: Record<string, 'ok' | 'problem'>
  notes: Record<string, string>
  reason: string
}

// One machine's daily check: OK or Problem for every point, or "not running today" in one tap.
export function CheckForm({ machine, day, late, data, onDone }: { machine: Machine; day: string; late: boolean; data: MntData; onDone: (saved: boolean) => void }) {
  const { user } = useAuth()
  const { t, language } = useLanguage()
  const draftName = `${machine.code}:${day}`
  // The list as it was when this check was opened: a list change must not move rows under the thumb.
  const [points] = useState(() => data.points.filter((p) => p.type === machine.type))
  const [draft, setDraft] = useState<Draft>(() => {
    const kept = readDraft<Draft>(draftName)
    return kept?.day === day ? kept : { day, answers: {}, notes: {}, reason: '' }
  })
  const [confirmIdle, setConfirmIdle] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!saving) writeDraft(draftName, draft)
  }, [draft, draftName, saving])

  if (!user) return null
  const answered = points.filter((p) => draft.answers[p.id]).length
  const problems = points.filter((p) => draft.answers[p.id] === 'problem')
  const missingNote = problems.some((p) => !(draft.notes[p.id] ?? '').trim())
  const missingReason = late && !draft.reason.trim()
  const ready = answered === points.length && !missingNote && !missingReason

  function submit(notRunning: boolean) {
    if (!user || saving) return
    setSaving(true)
    try {
      saveCheck(user, {
        machine: machine.code,
        date: day,
        notRunning,
        lateReason: late ? draft.reason.trim() : null,
        answers: notRunning ? [] : points.map((p) => ({ pointId: p.id, problem: draft.answers[p.id] === 'problem', note: draft.notes[p.id] ?? '' })),
      })
      writeDraft(draftName, null)
      onDone(true)
    } catch (err) {
      setSaving(false)
      setError(readableError(err, t))
    }
  }

  return (
    <div className="space-y-4">
      <button type="button" onClick={() => onDone(false)} className="min-h-11 font-semibold text-slate-200">‹ {t('Back', 'वापस')}</button>
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">{t(machine.name, machine.nameHi)}</h1>
          <p className="text-sm text-slate-400">{machine.code} · {formatDay(day, language)}</p>
        </div>
        <p className="whitespace-nowrap text-sm text-slate-300">{t(`${answered} of ${points.length} done`, `${points.length} में से ${answered}`)}</p>
      </div>

      {late && (
        <label className="block space-y-1">
          <span className="font-semibold text-slate-200">{t('This check is late. Why?', 'यह जाँच देर से है। क्यों?')}</span>
          <input value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} className={inputClass} />
        </label>
      )}

      {confirmIdle ? (
        <div className="space-y-3 rounded-2xl border border-slate-500 p-4">
          <p className="font-semibold text-slate-100">{late ? t('Was this machine off all day?', 'क्या यह मशीन पूरे दिन बंद थी?') : t('Is this machine off all day today?', 'क्या यह मशीन आज पूरे दिन बंद है?')}</p>
          <div className="flex gap-2">
            <Button kind="plain" onClick={() => setConfirmIdle(false)} className="flex-1">{t('No, go back', 'नहीं')}</Button>
            <Button kind="plain" disabled={saving || missingReason} onClick={() => submit(true)} className="flex-1">{t('Yes, off all day', 'हाँ, पूरे दिन बंद')}</Button>
          </div>
        </div>
      ) : (
        <Button kind="plain" onClick={() => setConfirmIdle(true)} className="w-full">{late ? t('Machine was not running', 'मशीन बंद थी') : t('Machine not running today', 'मशीन आज बंद है')}</Button>
      )}

      <ul className="space-y-3">
        {points.map((p) => {
          const state = draft.answers[p.id]
          const choose = (v: 'ok' | 'problem') => setDraft({ ...draft, answers: { ...draft.answers, [p.id]: v } })
          return (
            <li key={p.id} className="space-y-2 rounded-2xl border border-slate-700 bg-slate-800/60 p-3">
              <p className="font-semibold text-slate-100">{t(p.en, p.hi)}</p>
              <p className="text-sm text-slate-400">{t(p.hi, p.en)}</p>
              <div className="flex gap-2">
                <Choice on={state === 'ok'} tone="ok" onClick={() => choose('ok')}>{t('OK', 'ठीक')}</Choice>
                <Choice on={state === 'problem'} tone="bad" onClick={() => choose('problem')}>{t('Problem', 'खराबी')}</Choice>
              </div>
              {state === 'problem' && (
                <>
                  <input
                    aria-label={t('What is wrong?', 'क्या खराबी है?')}
                    placeholder={t('What is wrong?', 'क्या खराबी है?')}
                    value={draft.notes[p.id] ?? ''}
                    onChange={(e) => setDraft({ ...draft, notes: { ...draft.notes, [p.id]: e.target.value } })}
                    className={inputClass}
                  />
                  {p.safety && <Alert tone="red"><b>{t('Safety point: do not use this machine.', 'सुरक्षा बिंदु: यह मशीन इस्तेमाल न करें।')}</b></Alert>}
                </>
              )}
            </li>
          )
        })}
      </ul>

      {error && <Alert tone="red">{error}</Alert>}
      <Button disabled={!ready || saving} onClick={() => submit(false)} className="w-full">
        {answered < points.length
          ? t(`Answer all ${points.length} points`, `सभी ${points.length} बिंदु भरें`)
          : missingNote
            ? t('Write what is wrong', 'खराबी लिखें')
            : missingReason
              ? t('Write why it is late', 'देरी का कारण लिखें')
              : problems.length > 0
                ? t('Save and open ticket', 'सेव करें, टिकट खोलें')
                : t('Save check', 'जाँच सेव करें')}
      </Button>
    </div>
  )
}
