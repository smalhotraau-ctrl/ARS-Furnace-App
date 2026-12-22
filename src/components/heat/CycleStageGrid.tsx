import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CycleLogEntry, CycleStage } from '../../types/heat'
import { CYCLE_STAGES } from '../../types/heat'
import { CYCLE_STAGE_META } from '../../lib/heatLabels'
import {
  formatTargetMinutes,
  stageElapsedExceedsTarget,
} from '../../lib/cycleTimeService'
import type { CycleStageTimeStandardRow } from '../../types/cycleTime'
import { BilingualText } from '../ui/BilingualText'
import { useLanguage } from '../../context/LanguageContext'

interface CycleStageGridProps {
  entries: CycleLogEntry[]
  stageTimeStandards?: CycleStageTimeStandardRow[]
  disabled?: boolean
  // View-only roles (QA, Plant Head, Owner): no Start/Finish buttons at all, just the times.
  readOnly?: boolean
  onStart: (stage: CycleStage) => Promise<void>
  onFinish: (entry: CycleLogEntry) => Promise<void>
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const pad = (n: number) => n.toString().padStart(2, '0')
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
}

function formatTimeRange(startTs: string, finishTs: string | null): string {
  const start = new Date(startTs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (!finishTs) return `${start} – …`
  const finish = new Date(finishTs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return `${start} – ${finish}`
}

function pickStageEntry(stageEntries: CycleLogEntry[]): CycleLogEntry | undefined {
  if (stageEntries.length === 0) return undefined

  const finished = stageEntries.filter((e) => e.finish_ts)
  const open = stageEntries.filter((e) => !e.finish_ts)
  const activeOpen = open.filter(
    (o) => !finished.some((f) => entriesLinked(f, o)),
  )

  if (activeOpen.length > 0) return activeOpen[activeOpen.length - 1]
  if (finished.length > 0) return finished[finished.length - 1]
  return stageEntries[stageEntries.length - 1]
}

function entriesLinked(a: CycleLogEntry, b: CycleLogEntry): boolean {
  return (
    a.id === b.id ||
    a._localId === b.id ||
    b._localId === a.id ||
    (a._localId != null && a._localId === b._localId)
  )
}

// "🎯 45 min" target shown on every stage card that has a designated target. Big and bold so
// the operator feels the clock, but always smaller than the timer itself. Never affects
// Start/Finish.
function TargetLabel({ minutes, over }: { minutes: number; over: boolean }) {
  const { t } = useLanguage()
  return (
    <div className={`leading-tight ${over ? 'text-red-300' : 'text-sky-300'}`}>
      <p className="text-xs font-bold uppercase tracking-wide">🎯 {t('Target', 'लक्ष्य')}</p>
      <p className="whitespace-nowrap text-lg font-extrabold">{formatTargetMinutes(minutes)}</p>
    </div>
  )
}

// While running: a bar that fills toward the target and a big "12 min left" / "7 min over".
// Green with time to spare, amber in the last 20%, red (pulsing) once over.
function RunningTargetMeter({ elapsedMs, targetMinutes }: { elapsedMs: number; targetMinutes: number }) {
  const { t } = useLanguage()
  const targetMs = targetMinutes * 60_000
  const ratio = elapsedMs / targetMs
  const over = elapsedMs > targetMs
  const minutesLeft = Math.ceil((targetMs - elapsedMs) / 60_000)
  const minutesOver = Math.ceil((elapsedMs - targetMs) / 60_000)
  const barColor = over ? 'bg-red-500 animate-pulse' : ratio >= 0.8 ? 'bg-amber-500' : 'bg-emerald-500'

  return (
    <div className="mt-2">
      <TargetLabel minutes={targetMinutes} over={over} />
      <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-700">
        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.min(ratio, 1) * 100}%` }} />
      </div>
      <p
        className={`mt-1 text-base font-extrabold leading-tight ${
          over ? 'text-red-300' : ratio >= 0.8 ? 'text-amber-200' : 'text-emerald-200'
        }`}
      >
        {over
          ? `▲ ${minutesOver} ${t('min over', 'मिनट ज़्यादा')}`
          : `⏳ ${minutesLeft} ${t('min left', 'मिनट बाकी')}`}
      </p>
    </div>
  )
}

// After finish: big target plus a clear result — green "✓ On time" or red "▲ 7 min over".
function FinishedTargetResult({ durationMs, targetMinutes }: { durationMs: number; targetMinutes: number }) {
  const { t } = useLanguage()
  const over = durationMs > targetMinutes * 60_000
  const minutesOver = Math.ceil((durationMs - targetMinutes * 60_000) / 60_000)
  return (
    <div className="mt-2">
      <TargetLabel minutes={targetMinutes} over={over} />
      <p
        className={`mt-1 inline-block rounded-lg px-2 py-0.5 text-sm font-extrabold ${
          over ? 'bg-red-500 text-white' : 'bg-emerald-500 text-on-accent'
        }`}
      >
        {over ? `▲ ${minutesOver} ${t('min over', 'मिनट ज़्यादा')}` : `✓ ${t('On time', 'समय पर')}`}
      </p>
    </div>
  )
}

function StageStatusBadge({ isDone, isRunning }: { isDone: boolean; isRunning: boolean }) {
  if (isDone) {
    return (
      <span
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-[9px] font-bold leading-none text-on-accent"
        aria-hidden
      >
        ✓
      </span>
    )
  }
  if (isRunning) {
    return (
      <span
        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400"
        aria-hidden
      />
    )
  }
  return (
    <span
      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-teal-500/60 bg-teal-900/40"
      aria-hidden
    />
  )
}

export function CycleStageGrid({
  entries,
  stageTimeStandards = [],
  disabled = false,
  readOnly = false,
  onStart,
  onFinish,
}: CycleStageGridProps) {
  const { t } = useLanguage()
  const [now, setNow] = useState(() => Date.now())
  // One tap per action: a second tap while the first is saving would record the stage twice.
  const [busyStage, setBusyStage] = useState<CycleStage | null>(null)
  async function once(stage: CycleStage, action: () => Promise<void>) {
    if (busyStage) return
    setBusyStage(stage)
    try {
      await action()
    } finally {
      setBusyStage(null)
    }
  }

  // Catch-up taps: a stage finished under a minute after it started was almost always tapped
  // later, in a batch. Ask once; never block (the Supervisor can still finish it).
  const [quickFinish, setQuickFinish] = useState<CycleLogEntry | null>(null)
  function tapFinish(entry: CycleLogEntry) {
    if (Date.now() - new Date(entry.start_ts).getTime() < QUICK_FINISH_MS) {
      setQuickFinish(entry)
      return
    }
    void once(entry.stage, () => onFinish(entry))
  }

  const targetByStage = useMemo(
    () => new Map(stageTimeStandards.map((row) => [row.stage, row.target_minutes])),
    [stageTimeStandards],
  )

  const hasOpenEntry = CYCLE_STAGES.some((stage) => {
    const latest = pickStageEntry(entries.filter((e) => e.stage === stage))
    return Boolean(latest && !latest.finish_ts)
  })

  useEffect(() => {
    if (!hasOpenEntry) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [hasOpenEntry])

  return (
    <section className="space-y-4">
      <BilingualText
        as="h2"
        en="Cycle Log"
        hi="साइकिल लॉग"
        className="text-xl font-bold text-slate-100"
      />
      <p className="text-sm text-slate-400">
        {t(
          'Tap to record time automatically · No edits ever',
          'समय स्वचालित दर्ज · कभी संपादित नहीं',
        )}
      </p>

      <div className="grid grid-cols-3 gap-3 sm:grid-cols-3">
        {CYCLE_STAGES.map((stage) => {
          const meta = CYCLE_STAGE_META[stage]
          const stageEntries = entries.filter((e) => e.stage === stage)
          const latest = pickStageEntry(stageEntries)
          const isRunning = Boolean(latest && !latest.finish_ts)
          const isDone = Boolean(latest?.finish_ts)
          const recordedDurationMs =
            isDone && latest?.finish_ts
              ? new Date(latest.finish_ts).getTime() - new Date(latest.start_ts).getTime()
              : null
          const targetMinutes = targetByStage.get(stage) ?? null
          const overTarget =
            isRunning && latest
              ? stageElapsedExceedsTarget(latest.start_ts, now, targetMinutes)
              : false

          const cardTone = isDone
            ? 'border-emerald-500/40 bg-emerald-950/30'
            : isRunning
              ? overTarget
                ? 'border-red-500/50 bg-red-950/25'
                : 'border-amber-500/50 bg-amber-950/20'
              : 'border-teal-600/40 bg-teal-950/20'

          return (
            <div
              key={stage}
              className={`flex flex-col rounded-2xl border p-3 ${cardTone}`}
            >
              <div className="flex w-full items-center gap-2">
                <span className="text-xl leading-none" aria-hidden>{meta.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs font-bold leading-tight text-slate-100">{t(meta.en, meta.hi)}</p>
                    <StageStatusBadge isDone={isDone} isRunning={isRunning} />
                  </div>
                </div>
              </div>

              {isDone && latest && recordedDurationMs != null ? (
                <div className="mt-3 w-full">
                  <p className="text-2xl font-bold tabular-nums leading-tight text-emerald-200">
                    {formatDuration(recordedDurationMs)}
                  </p>
                  {targetMinutes != null && (
                    <FinishedTargetResult durationMs={recordedDurationMs} targetMinutes={targetMinutes} />
                  )}
                  <p className="mt-1 text-sm font-medium text-slate-300">
                    {formatTimeRange(latest.start_ts, latest.finish_ts)}
                  </p>
                </div>
              ) : isRunning && latest ? (
                <div className="mt-3 w-full">
                  <p
                    className={`text-2xl font-bold tabular-nums leading-tight ${
                      overTarget ? 'text-red-300' : 'text-amber-200'
                    }`}
                    aria-live="polite"
                  >
                    {formatDuration(now - new Date(latest.start_ts).getTime())}
                  </p>
                  {targetMinutes != null && (
                    <RunningTargetMeter
                      elapsedMs={now - new Date(latest.start_ts).getTime()}
                      targetMinutes={targetMinutes}
                    />
                  )}
                  <p className={`mt-1 text-sm font-medium ${overTarget ? 'text-red-200' : 'text-slate-300'}`}>
                    {t('Running', 'चल रहा')}: {formatTimeRange(latest.start_ts, null)}
                  </p>
                  {!readOnly && <button
                    type="button"
                    disabled={disabled || busyStage != null}
                    onClick={() => tapFinish(latest)}
                    className="mt-3 min-h-11 w-full rounded-xl bg-amber-500 text-sm font-semibold text-on-accent disabled:opacity-50"
                  >
                    {t('Finish', 'समाप्त')}
                  </button>}
                </div>
              ) : (
                <>
                  {targetMinutes != null && (
                    <div className="mt-2">
                      <TargetLabel minutes={targetMinutes} over={false} />
                    </div>
                  )}
                  {readOnly ? (
                    <p className="mt-2 text-xs text-slate-400">{t('Not started', 'शुरू नहीं')}</p>
                  ) : <button
                    type="button"
                    disabled={disabled || busyStage != null}
                    onClick={() => void once(stage, () => onStart(stage))}
                    className="mt-3 min-h-11 w-full rounded-xl bg-emerald-500 text-sm font-semibold text-on-accent disabled:opacity-50"
                  >
                    {t('Start', 'शुरू')}
                  </button>}
                </>
              )}
            </div>
          )
        })}
      </div>
      {quickFinish && (
        <QuickFinishDialog
          entry={quickFinish}
          onKeepRunning={() => setQuickFinish(null)}
          onFinishNow={() => {
            const entry = quickFinish
            setQuickFinish(null)
            void once(entry.stage, () => onFinish(entry))
          }}
        />
      )}
    </section>
  )
}

const QUICK_FINISH_MS = 60_000

function QuickFinishDialog({
  entry,
  onKeepRunning,
  onFinishNow,
}: {
  entry: CycleLogEntry
  onKeepRunning: () => void
  onFinishNow: () => void
}) {
  const { t } = useLanguage()
  const seconds = Math.max(0, Math.round((Date.now() - new Date(entry.start_ts).getTime()) / 1000))
  const meta = CYCLE_STAGE_META[entry.stage]
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-sm space-y-4 rounded-2xl border border-amber-500/60 bg-slate-900 p-5 shadow-xl">
        <p className="text-lg font-bold text-amber-200">
          ⏱️ {t('Did this stage really take under a minute?', 'क्या यह स्टेज सच में एक मिनट से कम में पूरा हुआ?')}
        </p>
        <p className="text-sm text-slate-200">
          {t(
            `${meta.en} started ${seconds} seconds ago. Tap Start and Finish at the real moment the stage starts and ends, not later all together.`,
            `${meta.hi} ${seconds} सेकंड पहले शुरू हुआ। स्टेज जब सच में शुरू और ख़त्म हो, तभी Start और Finish दबाएँ, बाद में एक साथ नहीं।`,
          )}
        </p>
        <button
          type="button"
          onClick={onKeepRunning}
          className="min-h-12 w-full rounded-xl bg-emerald-500 text-base font-bold text-on-accent"
        >
          {t('Not finished yet', 'अभी पूरा नहीं हुआ')}
        </button>
        <button
          type="button"
          onClick={onFinishNow}
          className="min-h-11 w-full rounded-xl border border-amber-500/60 text-sm font-semibold text-amber-200"
        >
          {t('Yes, it has finished', 'हाँ, पूरा हो गया')}
        </button>
      </div>
    </div>,
    document.body,
  )
}
