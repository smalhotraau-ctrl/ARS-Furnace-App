import { useLanguage } from '../../context/LanguageContext'
import { dailyTotals, type DailyReport } from '../../lib/dailyReportService'

// The daily report as one sheet of paper: always light, so it reads the same on screen in either
// theme and when printed or saved as PDF.

const kg = (n: number) => `${Math.round(n).toLocaleString('en-IN')} kg`
const inr = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`
const pct = (n: number | null) => (n == null ? '—' : `${n.toFixed(1)}%`)

const STATUS: Record<string, [string, string, string]> = {
  reported: ['Reported, not started', 'दर्ज, काम शुरू नहीं', 'text-[#b42318]'],
  started: ['Being fixed', 'ठीक हो रहा है', 'text-[#b54708]'],
  fixed: ['Fixed, waiting for check', 'ठीक, जाँच बाकी', 'text-[#b54708]'],
  verified: ['Fixed & checked', 'ठीक व जाँचा गया', 'text-[#067647]'],
}

function Box({ label, value, note, tone = 'plain' }: { label: string; value: string; note?: string; tone?: 'plain' | 'good' | 'bad' }) {
  const bg = tone === 'bad' ? 'bg-[#fef3f2] border-[#fecdca]' : 'bg-white border-[#eaecf0]'
  const valueColour = tone === 'bad' ? 'text-[#b42318]' : 'text-[#101828]'
  return (
    <div className={`rounded-xl border p-4 ${bg}`}>
      <div className="text-xs font-medium text-[#475467]">{label}</div>
      <div className={`mt-1 whitespace-nowrap text-2xl font-bold ${valueColour}`}>{value}</div>
      {note && <div className={`text-xs ${tone === 'good' ? 'font-semibold text-[#067647]' : tone === 'bad' ? 'text-[#912018]' : 'text-[#475467]'}`}>{note}</div>}
    </div>
  )
}

function Line({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'warn' | 'bad' }) {
  const c = tone === 'good' ? 'text-[#067647]' : tone === 'warn' ? 'text-[#b54708]' : tone === 'bad' ? 'text-[#b42318]' : 'text-[#101828]'
  return (
    <div className="flex justify-between gap-3 border-b border-[#eaecf0] py-2 text-sm last:border-0">
      <span className="text-[#344054]">{label}</span>
      <span className={`text-right font-semibold ${c}`}>{value}</span>
    </div>
  )
}

export function DailyReportSheet({ report }: { report: DailyReport }) {
  const { t, language } = useLanguage()
  const tot = dailyTotals(report)
  const loc = language === 'hi' ? 'hi-IN' : 'en-IN'
  const dayName = new Date(`${report.day}T12:00:00+05:30`).toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
  const made = new Date(report.madeAt).toLocaleString(loc, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
  const n = report.heats.length
  const lossHeats = report.heats.filter((h) => h.margin != null && h.margin < 0).length
  const matTotal = report.materials.reduce((a, m) => a + m.kg, 0)

  return (
    <div className="space-y-5 bg-[#f3f5f7] p-5 text-[#101828] sm:p-7">
      <div>
        <div className="text-xs font-semibold uppercase tracking-widest text-[#0f766e]">{t('ARS Operations · Daily report', 'एआरएस ऑपरेशंस · दैनिक रिपोर्ट')}</div>
        <h2 className="mt-1 text-3xl font-bold">{dayName}</h2>
        <p className="text-sm text-[#475467]">
          {t('12:00 am to 12:00 am', 'रात 12 से अगली रात 12 तक')} ·{' '}
          {report.live
            ? t(`Live — figures so far, as of ${made}`, `लाइव — अब तक के आँकड़े, ${made} तक`)
            : t(`Saved ${made} · this report no longer changes`, `${made} को सहेजी गई · अब यह रिपोर्ट नहीं बदलेगी`)}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Box label={t('Heats completed', 'पूरी हुई हीट')} value={String(n)} note={t(`${report.heatsStarted} new heats started`, `${report.heatsStarted} नई हीट शुरू`)} />
        <Box label={t('Metal charged', 'चार्ज किया माल')} value={kg(tot.charged)} note={t(`${report.materials.length} materials`, `${report.materials.length} प्रकार का माल`)} />
        <Box
          label={t('Ingot output', 'इनगट आउटपुट')}
          value={kg(tot.ingot)}
          note={tot.weighedHeats < n ? t(`${tot.weighedHeats} of ${n} heats weighed · yield ${pct(tot.yieldPct)}`, `${n} में से ${tot.weighedHeats} हीट तौली · यील्ड ${pct(tot.yieldPct)}`) : t(`Yield ${pct(tot.yieldPct)}`, `यील्ड ${pct(tot.yieldPct)}`)}
          tone="good"
        />
        <Box label={t('Dross', 'ड्रॉस')} value={kg(tot.dross)} note={t(`${pct(tot.drossPct)} of charge`, `चार्ज का ${pct(tot.drossPct)}`)} />
        {tot.margin == null ? (
          <Box label={t('Margin on the day', 'दिन का मार्जिन')} value="—" note={t('No completed costing sheets yet', 'अभी कोई पूरी कॉस्टिंग शीट नहीं')} />
        ) : (
          <Box
            label={t('Margin on the day', 'दिन का मार्जिन')}
            value={inr(tot.margin)}
            note={t(`${tot.costedHeats} of ${n} heats costed · avg cost ₹${tot.avgCost?.toFixed(2)}/kg`, `${n} में से ${tot.costedHeats} हीट · औसत लागत ₹${tot.avgCost?.toFixed(2)}/kg`)}
            tone={tot.margin < 0 ? 'bad' : 'good'}
          />
        )}
      </div>

      <section className="rounded-xl border border-[#eaecf0] bg-white p-4">
        <h3 className="mb-2 text-lg font-bold">{t('Heats completed (Cleaning finished in the day)', 'पूरी हुई हीट (दिन में क्लीनिंग खत्म)')}</h3>
        {n === 0 ? (
          <p className="text-sm text-[#475467]">{t('No heat finished Cleaning on this day.', 'इस दिन किसी हीट की क्लीनिंग पूरी नहीं हुई।')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-[#d0d5dd] text-left text-xs uppercase tracking-wide text-[#475467]">
                  <th className="px-2 py-2">{t('Heat', 'हीट')}</th>
                  <th className="px-2 py-2">{t('Furnace', 'फर्नेस')}</th>
                  <th className="px-2 py-2">{t('Started / finished by', 'शुरू / खत्म किसने')}</th>
                  <th className="px-2 py-2 text-right">{t('Cycle', 'साइकिल')}</th>
                  <th className="px-2 py-2 text-right">{t('Charged', 'चार्ज')}</th>
                  <th className="px-2 py-2 text-right">{t('Ingot', 'इनगट')}</th>
                  <th className="px-2 py-2 text-right">{t('Yield', 'यील्ड')}</th>
                  <th className="px-2 py-2 text-right">{t('Cost ₹/kg', 'लागत ₹/kg')}</th>
                  <th className="px-2 py-2 text-right">{t('Margin', 'मार्जिन')}</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {report.heats.map((h) => (
                  <tr key={h.heatNo} className="border-b border-[#eaecf0]">
                    <td className="whitespace-nowrap px-2 py-2 font-semibold">{h.heatNo}</td>
                    <td className="px-2 py-2">{h.furnace}</td>
                    <td className="px-2 py-2 capitalize">{h.startedBy ?? '—'}{h.finishedBy && h.finishedBy !== h.startedBy ? ` → ${h.finishedBy}` : ''}</td>
                    <td className="px-2 py-2 text-right">{h.cycleHours != null ? `${h.cycleHours} h` : '—'}</td>
                    <td className="px-2 py-2 text-right">{Math.round(h.chargedKg).toLocaleString('en-IN')}</td>
                    <td className="px-2 py-2 text-right">{h.ingotKg != null ? h.ingotKg.toLocaleString('en-IN') : <span className="text-[#b54708]">{t('Not weighed', 'नहीं तौला')}</span>}</td>
                    <td className="px-2 py-2 text-right">{h.ingotKg != null && h.chargedKg > 0 ? pct((h.ingotKg / h.chargedKg) * 100) : '—'}</td>
                    <td className="px-2 py-2 text-right">{h.costPerKg != null ? h.costPerKg.toFixed(2) : '—'}</td>
                    <td className={`px-2 py-2 text-right font-semibold ${h.margin == null ? '' : h.margin < 0 ? 'text-[#b42318]' : 'text-[#067647]'}`}>{h.margin != null ? inr(h.margin) : '—'}</td>
                  </tr>
                ))}
                <tr className="font-bold">
                  <td className="px-2 py-2">{t('Total', 'कुल')}</td>
                  <td />
                  <td />
                  <td className="px-2 py-2 text-right font-normal">{tot.avgCycle != null ? t(`avg ${tot.avgCycle.toFixed(1)} h`, `औसत ${tot.avgCycle.toFixed(1)} घं`) : ''}</td>
                  <td className="px-2 py-2 text-right">{Math.round(tot.charged).toLocaleString('en-IN')}</td>
                  <td className="px-2 py-2 text-right">{Math.round(tot.ingot).toLocaleString('en-IN')}</td>
                  <td className="px-2 py-2 text-right">{pct(tot.yieldPct)}</td>
                  <td className="px-2 py-2 text-right">{tot.avgCost != null ? tot.avgCost.toFixed(2) : '—'}</td>
                  <td className={`px-2 py-2 text-right ${tot.margin != null && tot.margin < 0 ? 'text-[#b42318]' : 'text-[#067647]'}`}>{tot.margin != null ? inr(tot.margin) : '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-[#eaecf0] bg-white p-4">
          <h3 className="mb-2 text-lg font-bold">{t('Material consumed', 'खपत हुआ माल')}</h3>
          {report.materials.length === 0 && <p className="text-sm text-[#475467]">{t('None', 'कुछ नहीं')}</p>}
          <div className="space-y-2.5">
            {report.materials.map((m) => {
              const share = matTotal > 0 ? (m.kg / matTotal) * 100 : 0
              return (
                <div key={m.name} className="text-sm">
                  <div className="flex justify-between gap-3"><span>{m.name}</span><span className="font-semibold tabular-nums">{kg(m.kg)} · {share.toFixed(1)}%</span></div>
                  <div className="mt-1 h-2 rounded bg-[#eaecf0]"><div className="h-2 rounded bg-[#0f766e]" style={{ width: `${share}%` }} /></div>
                </div>
              )
            })}
          </div>
        </section>

        <section className="rounded-xl border border-[#eaecf0] bg-white p-4">
          <h3 className="mb-2 text-lg font-bold">{t('Raw material', 'कच्चा माल')}</h3>
          <Line label={t('Trucks in at the gate', 'गेट पर आए ट्रक')} value={`${report.trucks.count} · ${kg(report.trucks.kg)}`} />
          <Line label={t('Inward QC lots finished', 'इनवर्ड क्यूसी लॉट पूरे')} value={`${report.iqcLots.count} · ${kg(report.iqcLots.kg)}`} />
          <Line label={t('Bills checked by Commercial', 'कमर्शियल द्वारा जाँचे बिल')} value={`${report.billsChecked.count} · ${inr(report.billsChecked.value)}`} />
          <Line label={t('Indents raised', 'इंडेंट बने')} value={String(report.indents)} />
          <Line label={t('Dispatches', 'डिस्पैच')} value={`${report.dispatches.count} · ${kg(report.dispatches.kg)}`} />
        </section>

        <section className="rounded-xl border border-[#eaecf0] bg-white p-4">
          <h3 className="mb-2 text-lg font-bold">{t('Maintenance', 'मेंटेनेंस')}</h3>
          {report.breakdowns.length === 0 && <p className="py-2 text-sm text-[#475467]">{t('No breakdowns reported.', 'कोई खराबी दर्ज नहीं।')}</p>}
          {report.breakdowns.map((b, i) => {
            const s = STATUS[b.status] ?? [b.status, b.status, 'text-[#101828]']
            return (
              <div key={i} className="flex justify-between gap-3 border-b border-[#eaecf0] py-2 text-sm">
                <span><b>{b.machine}</b> — {b.problem}</span>
                <span className={`shrink-0 font-semibold ${s[2]}`}>{t(s[0], s[1])}</span>
              </div>
            )
          })}
          <p className="pt-2 text-sm text-[#475467]">{t(`${report.machineChecks} machine checks filled · ${report.gatePasses} gate passes made`, `${report.machineChecks} मशीन जाँच भरी · ${report.gatePasses} गेट पास बने`)}</p>
        </section>

        <section className="rounded-xl border border-[#eaecf0] bg-white p-4">
          <h3 className="mb-2 text-lg font-bold">{t('Process discipline', 'प्रक्रिया अनुशासन')}</h3>
          <Line label={t('Casting batches weighed', 'कास्टिंग बैच तौले')} value={t(`${tot.castWeighed} of ${n} heats`, `${n} में से ${tot.castWeighed} हीट`)} tone={n && tot.castWeighed === n ? 'good' : n ? 'bad' : undefined} />
          <Line label={t('Fuel entered', 'फ्यूल भरा')} value={t(`${tot.fuelHeats} of ${n} heats${tot.fuelLitres ? ` (${Math.round(tot.fuelLitres).toLocaleString('en-IN')} L LSHS)` : ''}`, `${n} में से ${tot.fuelHeats} हीट${tot.fuelLitres ? ` (${Math.round(tot.fuelLitres).toLocaleString('en-IN')} L LSHS)` : ''}`)} tone={n && tot.fuelHeats === n ? 'good' : n ? 'warn' : undefined} />
          <Line label={t('Operator count entered', 'ऑपरेटर संख्या भरी')} value={t(`${tot.operatorsEntered} of ${n}`, `${n} में से ${tot.operatorsEntered}`)} tone={n && tot.operatorsEntered === n ? 'good' : n ? 'warn' : undefined} />
          <Line label={t('Temperatures · Spectro reports', 'तापमान · स्पेक्ट्रो रिपोर्ट')} value={`${tot.temps} · ${tot.spectro}`} />
        </section>
      </div>

      <section className="rounded-xl bg-[#101828] p-4 text-white">
        <h3 className="mb-3 text-lg font-bold">{report.live ? t('Needs attention now', 'अभी ध्यान दें') : t('Was open when this report was saved', 'रिपोर्ट सहेजते समय बाकी काम')}</h3>
        <div className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">
          {lossHeats > 0 && (
            <div className="rounded-lg bg-[#1d2939] p-3"><div className="text-xl font-bold text-[#fda29b]">{t(`${lossHeats} of ${n} heats at a loss`, `${n} में से ${lossHeats} हीट घाटे में`)}</div><div className="text-[#d0d5dd]">{t('Cost above the sale price', 'लागत बिक्री भाव से ज़्यादा')}</div></div>
          )}
          <div className="rounded-lg bg-[#1d2939] p-3"><div className="text-xl font-bold">{report.open.weightsPending}</div><div className="text-[#d0d5dd]">{t('heats waiting for weights', 'हीट वज़न की प्रतीक्षा में')}</div></div>
          <div className="rounded-lg bg-[#1d2939] p-3"><div className="text-xl font-bold">{report.open.costingToAck}</div><div className="text-[#d0d5dd]">{t('costing sheets waiting for your acknowledgement', 'कॉस्टिंग शीट आपकी स्वीकृति की प्रतीक्षा में')}</div></div>
          <div className="rounded-lg bg-[#1d2939] p-3"><div className="text-xl font-bold">{report.open.trucksWaitingIqc}</div><div className="text-[#d0d5dd]">{t('trucks waiting for Inward QC', 'ट्रक इनवर्ड क्यूसी की प्रतीक्षा में')}</div></div>
          {report.open.verifyPending > 0 && (
            <div className="rounded-lg bg-[#1d2939] p-3"><div className="text-xl font-bold">{report.open.verifyPending}</div><div className="text-[#d0d5dd]">{t('heats waiting for Verify & Close', 'हीट वेरिफ़ाई व समापन की प्रतीक्षा में')}</div></div>
          )}
        </div>
      </section>
    </div>
  )
}
