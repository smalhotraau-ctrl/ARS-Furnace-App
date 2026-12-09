import { useEffect, useState } from 'react'
import type { Heat, TempCheckpoint, TempReading } from '../../types/heat'
import { TEMP_CHECKPOINTS } from '../../types/heat'
import { TEMP_CHECKPOINT_META } from '../../lib/heatLabels'
import { Chip, NumberPadSheet } from './NumberPadSheet'
import { useLanguage } from '../../context/LanguageContext'

const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })

export interface HeatFuel {
  lshs_litres: number | null
  png_start_reading: number | null
  png_end_reading: number | null
}

export function pngScm(heat: Pick<Heat, 'png_start_reading' | 'png_end_reading'>): number | null {
  const a = heat.png_start_reading
  const b = heat.png_end_reading
  return a != null && b != null && b >= a ? b - a : null
}

export function fuelSummary(heat: Heat, t: (en: string, hi: string) => string): string | null {
  const parts: string[] = []
  if (heat.lshs_litres != null) parts.push(`LSHS ${fmt(heat.lshs_litres)} L`)
  const scm = pngScm(heat)
  if (scm != null) parts.push(`PNG ${fmt(scm)} SCM`)
  else if (heat.png_start_reading != null) parts.push(`PNG ${t('start', 'शुरू')} ${fmt(heat.png_start_reading)}`)
  return parts.length ? parts.join(' · ') : null
}

// Charged total + small Temperature and Fuel buttons for the heat. Temperature is a minor,
// occasional entry; fuel is normally entered once when the heat finishes.
export function HeatQuickBar({
  heat,
  totalKg,
  temps,
  canEnter,
  fuelPrompt,
  onFuelPromptHandled,
  onSaveTemp,
  onSaveFuel,
}: {
  heat: Heat
  totalKg: number
  temps: TempReading[]
  canEnter: boolean
  fuelPrompt: boolean // open the fuel pad on its own (e.g. after Cleaning is finished)
  onFuelPromptHandled: () => void
  onSaveTemp: (checkpoint: TempCheckpoint, value: number) => Promise<void>
  onSaveFuel: (fuel: HeatFuel) => Promise<void>
}) {
  const { t } = useLanguage()
  const [sheet, setSheet] = useState<'temp' | 'fuel' | null>(null)
  const [entry, setEntry] = useState('')
  const [checkpoint, setCheckpoint] = useState<TempCheckpoint>('melting')
  const [fuelType, setFuelType] = useState<'lshs' | 'png'>(heat.lshs_litres != null ? 'lshs' : 'png')
  const [pngField, setPngField] = useState<'start' | 'end'>('start')
  const [png, setPng] = useState({ start: '', end: '' })
  const [saving, setSaving] = useState(false)

  const latest = [...temps].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))[0]
  const fuelText = fuelSummary(heat, t)

  function openFuel() {
    setFuelType(heat.lshs_litres != null ? 'lshs' : 'png')
    setEntry(heat.lshs_litres != null ? String(heat.lshs_litres) : '')
    const start = heat.png_start_reading != null ? String(heat.png_start_reading) : ''
    const end = heat.png_end_reading != null ? String(heat.png_end_reading) : ''
    setPng({ start, end })
    setPngField(start === '' ? 'start' : 'end')
    setSheet('fuel')
  }
  // The page asks for fuel when Cleaning is finished: open the pad once, then it is ours.
  useEffect(() => {
    if (!fuelPrompt) return
    openFuel()
    onFuelPromptHandled()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fuelPrompt])

  function closeSheet() {
    setSheet(null)
    setEntry('')
  }

  const pngStart = png.start === '' ? null : Number(png.start)
  const pngEnd = png.end === '' ? null : Number(png.end)
  const pngError = pngStart != null && pngEnd != null && pngEnd < pngStart
  const canSaveFuel =
    fuelType === 'lshs' ? Number(entry) > 0 : pngStart != null && !pngError

  async function saveTemp() {
    setSaving(true)
    try {
      await onSaveTemp(checkpoint, Number(entry))
      closeSheet()
    } finally {
      setSaving(false)
    }
  }

  async function saveFuel() {
    setSaving(true)
    try {
      await onSaveFuel(
        fuelType === 'lshs'
          ? { lshs_litres: Number(entry), png_start_reading: heat.png_start_reading ?? null, png_end_reading: heat.png_end_reading ?? null }
          : { lshs_litres: heat.lshs_litres ?? null, png_start_reading: pngStart, png_end_reading: pngEnd },
      )
      closeSheet()
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="grid grid-cols-[1.4fr_1fr_1fr] gap-2">
        <div className="rounded-2xl bg-slate-800/60 px-3 py-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('Charged', 'चार्ज')}</p>
          <p className="text-2xl font-extrabold tabular-nums text-slate-100">
            {fmt(totalKg)} <span className="text-sm text-slate-400">kg</span>
          </p>
        </div>
        <button
          type="button"
          disabled={!canEnter}
          onClick={() => {
            setEntry('')
            setSheet('temp')
          }}
          className="flex min-h-14 flex-col items-center justify-center rounded-2xl border border-slate-700 bg-slate-900/60 px-2 disabled:cursor-default"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('Temp', 'तापमान')}</span>
          <span className="text-sm font-bold text-slate-100">{latest ? `${fmt(latest.value)}°C` : canEnter ? t('+ Add', '+ जोड़ें') : '—'}</span>
        </button>
        <button
          type="button"
          disabled={!canEnter}
          onClick={openFuel}
          className="flex min-h-14 flex-col items-center justify-center rounded-2xl border border-slate-700 bg-slate-900/60 px-2 disabled:cursor-default"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('Fuel', 'ईंधन')}</span>
          <span className="text-center text-xs font-bold text-slate-100">{fuelText ?? (canEnter ? t('+ Add', '+ जोड़ें') : '—')}</span>
        </button>
      </div>

      {sheet === 'temp' && (
        <NumberPadSheet
          title={t('Temperature', 'तापमान')}
          subtitle={t('Pick the point, type the reading', 'बिंदु चुनें, रीडिंग लिखें')}
          unit="°C"
          value={entry}
          onChange={setEntry}
          onClose={closeSheet}
          onSave={() => void saveTemp()}
          saving={saving}
          saveLabel={t('Save temperature', 'तापमान सेव करें')}
        >
          <div className="flex flex-wrap gap-2">
            {TEMP_CHECKPOINTS.map((cp) => (
              <Chip key={cp} selected={checkpoint === cp} onClick={() => setCheckpoint(cp)}>
                {t(TEMP_CHECKPOINT_META[cp]?.en ?? cp, TEMP_CHECKPOINT_META[cp]?.hi ?? cp)}
              </Chip>
            ))}
          </div>
        </NumberPadSheet>
      )}

      {sheet === 'fuel' && (
        <NumberPadSheet
          title={t('Fuel used for this heat', 'इस हीट में ईंधन')}
          subtitle={t('Goes straight into the Batch Costing Sheet', 'सीधे बैच कॉस्टिंग शीट में जाता है')}
          unit={fuelType === 'lshs' ? t('litres', 'लीटर') : 'SCM'}
          value={fuelType === 'lshs' ? entry : pngField === 'start' ? png.start : png.end}
          onChange={(v) => (fuelType === 'lshs' ? setEntry(v) : setPng((p) => ({ ...p, [pngField]: v })))}
          onClose={closeSheet}
          closeLabel={t('Later', 'बाद में')}
          onSave={() => void saveFuel()}
          saving={saving}
          canSave={canSaveFuel}
          saveLabel={t('Save fuel', 'ईंधन सेव करें')}
        >
          <div className="grid grid-cols-2 gap-2">
            <Chip selected={fuelType === 'png'} onClick={() => setFuelType('png')}>
              PNG · {t('meter', 'मीटर')}
            </Chip>
            <Chip selected={fuelType === 'lshs'} onClick={() => setFuelType('lshs')}>
              LSHS · {t('litres', 'लीटर')}
            </Chip>
          </div>
          {fuelType === 'png' && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                {(['start', 'end'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setPngField(f)}
                    className={`min-h-14 rounded-xl border-2 px-3 text-left ${pngField === f ? 'border-emerald-500 bg-slate-800' : 'border-slate-700 bg-slate-900'}`}
                  >
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      {f === 'start' ? t('Meter at start', 'शुरू में मीटर') : t('Meter at end', 'अंत में मीटर')}
                    </span>
                    <span className="text-lg font-bold tabular-nums text-slate-100">{(() => {
                        const raw = f === 'start' ? png.start : png.end
                        return raw === '' ? '—' : raw.endsWith('.') ? raw : fmt(Number(raw))
                      })()}</span>
                  </button>
                ))}
              </div>
              <p className={`text-sm font-semibold ${pngError ? 'text-red-300' : 'text-slate-300'}`}>
                {pngError
                  ? t('End reading is lower than start — please check.', 'अंत रीडिंग शुरू से कम है — जांचें।')
                  : pngStart != null && pngEnd != null
                    ? `${t('PNG used', 'PNG उपयोग')}: ${fmt(pngEnd - pngStart)} SCM`
                    : t('Enter the start reading now; add the end reading when the heat finishes.', 'शुरू की रीडिंग अभी डालें; अंत की रीडिंग हीट खत्म होने पर।')}
              </p>
            </div>
          )}
        </NumberPadSheet>
      )}
    </>
  )
}
