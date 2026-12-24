import { useState } from 'react'
import type { UserRole } from '../types/auth'
import { ScreenErrorBoundary } from '../components/ui/ScreenErrorBoundary'
import { useLanguage } from '../context/LanguageContext'
import { floorWorkerPageClass } from '../lib/pageLayout'
import type { ActiveApp } from '../rm/lib/rmAccess'
import { MntNav, type MntScreen } from './components/MntNav'
import { UploadStatus } from './components/mntUi'
import { isOpen } from './lib/mntLogic'
import { clearPassLink, linkedPassNo, needsRole } from './lib/passLogic'
import { useMnt, usePasses } from './lib/useMnt'
import { MachinesPage } from './pages/MachinesPage'
import { MaintenanceTodayPage } from './pages/MaintenanceTodayPage'
import { MntReportsPage } from './pages/MntReportsPage'
import { OfficeTodayPage } from './pages/OfficeTodayPage'
import { PassesPage, type PassView } from './pages/PassesPage'
import { RepairsPage } from './pages/RepairsPage'
import { WarrantiesPage } from './pages/WarrantiesPage'
import { IndentsPage } from '../ind/IndentsPage'
import { useAuth } from '../context/AuthContext'
import { StockPage } from '../stock/StockPage'
import { stockTodo } from '../stock/stockLogic'
import { useStock } from '../stock/stockService'
import { dayIst } from './lib/mntLogic'

// The Maintenance app's shell (daily checks, breakdowns, gate passes, warranties). Beside the Furnace and Raw
// Material apps in the same code, but it reads and writes only the "maintenance" section.
export function MntApp({ role, onSwitchApp }: { role: UserRole; onSwitchApp?: (app: ActiveApp) => void }) {
  const { t } = useLanguage()
  const { data, queue, error, now, reload } = useMnt()
  const passes = usePasses()
  const { user } = useAuth()
  const stock = useStock(user)
  // An item picked on the Stock screen, to start its indent with.
  const [orderItem, setOrderItem] = useState<string | null>(null)
  // Opened from the code on a printed pass: go straight to that pass.
  const [linked] = useState(linkedPassNo)
  const [screen, setScreen] = useState<MntScreen>(linked ? 'passes' : 'today')
  const [passView, setPassView] = useState<PassView>(linked ? { kind: 'linked', no: linked } : { kind: 'list' })
  const [ticketKey, setTicketKey] = useState<string | null>(null)
  const [machineCode, setMachineCode] = useState<string | null>(null)
  // Tapping "Today" again returns to its list, e.g. from inside a machine's check.
  const [visit, setVisit] = useState(0)

  function go(next: MntScreen, ticket: string | null = null, machine: string | null = null) {
    setScreen(next)
    setTicketKey(ticket)
    setMachineCode(machine)
    setPassView({ kind: 'list' })
    setOrderItem(null)
    clearPassLink()
    setVisit((v) => v + 1)
    // Approvals and gate receipts change the stock too: read it afresh.
    if (next === 'stock' || next === 'indents') void stock.reload()
    window.scrollTo({ top: 0 })
  }

  function openPass(view: PassView) {
    go('passes')
    setPassView(view)
  }
  const reloadPasses = passes.reload
  const passCount = passes.data?.passes.filter((p) => needsRole(p, role)).length ?? 0

  return (
    <>
      <MntNav role={role} screen={screen} openCount={data?.tickets.filter(isOpen).length ?? 0} passCount={passCount} stockCount={stockTodo(stock.data, role, dayIst(now))} onNavigate={(s) => go(s)} onSwitchApp={onSwitchApp} />
      <main className={floorWorkerPageClass(role)}>
        <UploadStatus queue={queue} error={error ?? passes.error} onRetry={() => { void reload(); void reloadPasses() }} />
        <ScreenErrorBoundary key={`${screen}:${visit}`}>
          {screen === 'indents' ? (
            <IndentsPage role={role} accent="mnt" stock={stock.data} orderItem={orderItem} />
          ) : screen === 'stock' ? (
            <StockPage role={role} stock={stock} mnt={data} now={now} onOrder={(id) => { go('indents'); setOrderItem(id) }} />
          ) : screen === 'passes' || screen === 'warranties' ? (
            !passes.data ? (
              !passes.error && <p className="text-slate-300">{t('Loading…', 'लोड हो रहा है…')}</p>
            ) : screen === 'warranties' ? (
              <WarrantiesPage data={passes.data} now={now} reload={reloadPasses} />
            ) : (
              <PassesPage data={passes.data} tickets={data?.tickets} now={now} view={passView} onView={(v) => { clearPassLink(); setPassView(v) }} reload={reloadPasses} onOpenTicket={(k) => go('repairs', k)} />
            )
          ) : !data ? (
            !error && <p className="text-slate-300">{navigator.onLine ? t('Loading…', 'लोड हो रहा है…') : t('Connect to the internet once to load the machine list.', 'मशीन सूची के लिए एक बार इंटरनेट जोड़ें।')}</p>
          ) : screen === 'today' ? (
            role === 'maintenance' ? (
              <MaintenanceTodayPage data={data} />
            ) : (
              <OfficeTodayPage data={data} stock={stock.data} onOpenStock={() => go('stock')} passes={passes.data} onOpenPass={(key) => openPass({ kind: 'open', key })} now={now} reload={reload} onOpenTicket={(k) => go('repairs', k)} onOpenMachine={(c) => go('machines', null, c)} />
            )
          ) : screen === 'repairs' ? (
            <RepairsPage data={data} passes={passes.data} onOpenPass={(key) => openPass({ kind: 'open', key })} onSendOut={role === 'maintenance' ? (ticketKey) => openPass({ kind: 'new', ticketKey }) : undefined} now={now} openKey={ticketKey} onOpen={(k) => { setTicketKey(k); window.scrollTo({ top: 0 }) }} />
          ) : screen === 'machines' ? (
            <MachinesPage data={data} reload={async () => { await Promise.all([reload(), reloadPasses()]) }} onSendOut={role === 'maintenance' ? (machine) => openPass({ kind: 'new', ticketKey: null, machine }) : undefined} openCode={machineCode} onOpenCode={(c) => { setMachineCode(c); window.scrollTo({ top: 0 }) }} onOpenTicket={(k) => go('repairs', k)} />
          ) : (
            <MntReportsPage data={data} />
          )}
        </ScreenErrorBoundary>
      </main>
    </>
  )
}
