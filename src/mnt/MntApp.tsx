import { useState } from 'react'
import type { UserRole } from '../types/auth'
import { ScreenErrorBoundary } from '../components/ui/ScreenErrorBoundary'
import { useLanguage } from '../context/LanguageContext'
import { floorWorkerPageClass } from '../lib/pageLayout'
import type { ActiveApp } from '../rm/lib/rmAccess'
import { MntNav, type MntScreen } from './components/MntNav'
import { UploadStatus } from './components/mntUi'
import { isOpen } from './lib/mntLogic'
import { useMnt } from './lib/useMnt'
import { MachinesPage } from './pages/MachinesPage'
import { MaintenanceTodayPage } from './pages/MaintenanceTodayPage'
import { MntReportsPage } from './pages/MntReportsPage'
import { OfficeTodayPage } from './pages/OfficeTodayPage'
import { RepairsPage } from './pages/RepairsPage'

// The Maintenance app's shell (Round 1: daily checks and breakdowns). Beside the Furnace and Raw
// Material apps in the same code, but it reads and writes only the "maintenance" section.
export function MntApp({ role, onSwitchApp }: { role: UserRole; onSwitchApp?: (app: ActiveApp) => void }) {
  const { t } = useLanguage()
  const { data, queue, error, now, reload } = useMnt()
  const [screen, setScreen] = useState<MntScreen>('today')
  const [ticketKey, setTicketKey] = useState<string | null>(null)
  const [machineCode, setMachineCode] = useState<string | null>(null)
  // Tapping "Today" again returns to its list, e.g. from inside a machine's check.
  const [visit, setVisit] = useState(0)

  function go(next: MntScreen, ticket: string | null = null, machine: string | null = null) {
    setScreen(next)
    setTicketKey(ticket)
    setMachineCode(machine)
    setVisit((v) => v + 1)
    window.scrollTo({ top: 0 })
  }

  return (
    <>
      <MntNav role={role} screen={screen} openCount={data?.tickets.filter(isOpen).length ?? 0} onNavigate={(s) => go(s)} onSwitchApp={onSwitchApp} />
      <main className={floorWorkerPageClass(role)}>
        <UploadStatus queue={queue} error={error} onRetry={() => void reload()} />
        <ScreenErrorBoundary key={`${screen}:${visit}`}>
          {!data ? (
            !error && <p className="text-slate-300">{navigator.onLine ? t('Loading…', 'लोड हो रहा है…') : t('Connect to the internet once to load the machine list.', 'मशीन सूची के लिए एक बार इंटरनेट जोड़ें।')}</p>
          ) : screen === 'today' ? (
            role === 'maintenance' ? (
              <MaintenanceTodayPage data={data} />
            ) : (
              <OfficeTodayPage data={data} now={now} reload={reload} onOpenTicket={(k) => go('repairs', k)} onOpenMachine={(c) => go('machines', null, c)} />
            )
          ) : screen === 'repairs' ? (
            <RepairsPage data={data} now={now} openKey={ticketKey} onOpen={(k) => { setTicketKey(k); window.scrollTo({ top: 0 }) }} />
          ) : screen === 'machines' ? (
            <MachinesPage data={data} reload={reload} openCode={machineCode} onOpenCode={(c) => { setMachineCode(c); window.scrollTo({ top: 0 }) }} onOpenTicket={(k) => go('repairs', k)} />
          ) : (
            <MntReportsPage data={data} />
          )}
        </ScreenErrorBoundary>
      </main>
    </>
  )
}
