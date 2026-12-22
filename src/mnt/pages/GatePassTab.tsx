import { useState } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { floorWorkerPageClass } from '../../lib/pageLayout'
import { clearPassLink, linkedPassNo } from '../lib/passLogic'
import type { usePasses } from '../lib/useMnt'
import { UploadStatus } from '../components/mntUi'
import { PassesPage, type PassView } from './PassesPage'

// The Gate Entry login's "Gate pass" tab, inside the Raw Material app. The one agreed link between
// the two apps (owner decision, Dec 2026): it reads gate passes only, never materials.
export function GatePassTab({ passes }: { passes: ReturnType<typeof usePasses> }) {
  const { t } = useLanguage()
  const { data, queue, error, now, reload } = passes
  const [view, setView] = useState<PassView>(() => {
    const no = linkedPassNo()
    return no ? { kind: 'linked', no } : { kind: 'list' }
  })
  return (
    <main className={floorWorkerPageClass('rm_gate')}>
      <UploadStatus queue={queue} error={error} onRetry={() => void reload()} />
      {data ? (
        <PassesPage data={data} now={now} view={view} onView={(v) => { clearPassLink(); setView(v) }} reload={reload} accent="gate" />
      ) : !error && <p className="text-slate-300">{t('Loading…', 'लोड हो रहा है…')}</p>}
    </main>
  )
}
