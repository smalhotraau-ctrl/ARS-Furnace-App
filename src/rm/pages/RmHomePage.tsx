import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { readableError } from '../../lib/errorMessage'
import { floorWorkerPageClass } from '../../lib/pageLayout'
import {
  fetchBillingTypes,
  fetchMaterialTypes,
  fetchParties,
  type BillingType,
  type MaterialType,
  type Party,
} from '../lib/rmMastersService'

interface Lists {
  billingTypes: BillingType[]
  materialTypes: MaterialType[]
  parties: Party[]
}

// PostgREST answers PGRST106 when the "material" schema has not been added to the exposed
// schemas yet (a one-time Supabase dashboard setting after migration 39).
function isSchemaNotExposed(err: unknown): boolean {
  return typeof err === 'object' && err != null && (err as { code?: unknown }).code === 'PGRST106'
}

// Phase 0 home: shows the agreed starting lists, read from the database, so the owner can check
// them. Entry screens arrive in later phases (see 04a_RawMaterial_DevPlan.md).
export function RmHomePage() {
  const { user } = useAuth()
  const { t } = useLanguage()
  const [lists, setLists] = useState<Lists | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchBillingTypes(), fetchMaterialTypes(), fetchParties()])
      .then(([billingTypes, materialTypes, parties]) => {
        if (!cancelled) setLists({ billingTypes, materialTypes, parties })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(
          isSchemaNotExposed(err)
            ? t(
                'The Raw Material database section is not switched on yet. It will work once the setup step is done.',
                'कच्चा माल डेटाबेस अभी चालू नहीं है। सेटअप पूरा होने पर यह काम करेगा।',
              )
            : readableError(err, t),
        )
      })
    return () => {
      cancelled = true
    }
  }, [t])

  if (!user) return null

  return (
    <main className={floorWorkerPageClass(user.role)}>
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-100">{t('Raw Material', 'कच्चा माल')}</h1>
        <p className="text-sm text-slate-400">
          {t(
            'This app is being built in stages. It is separate from the Furnace app: nothing here changes Furnace data.',
            'यह ऐप चरणों में बन रहा है। यह फर्नेस ऐप से अलग है: यहाँ से फर्नेस का कोई डेटा नहीं बदलता।',
          )}
        </p>
      </header>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-500/50 bg-rose-950/40 p-4 text-sm text-rose-200">
          {error}
        </p>
      )}

      {!lists && !error && <p className="text-sm text-slate-400">{t('Loading…', 'लोड हो रहा है…')}</p>}

      {lists && (
        <div className="grid gap-6 lg:grid-cols-2">
          {lists.billingTypes.map((bt) => (
            <MaterialGroup
              key={bt.code}
              title={t(bt.name, bt.nameHi)}
              items={lists.materialTypes.filter((m) => m.billingTypeCode === bt.code)}
              showUsable={bt.code !== 'CONSUMABLES'}
            />
          ))}
          <MaterialGroup
            title={t('By-products (sold or disposed)', 'उप-उत्पाद (बिक्री या निपटान)')}
            items={lists.materialTypes.filter((m) => m.category === 'by_product')}
            showUsable={false}
          />
          <section className="rounded-2xl border border-slate-700 bg-slate-800 p-4">
            <h2 className="text-base font-semibold text-slate-100">
              {t('Parties (Material from)', 'पार्टी (माल किससे)')}
            </h2>
            {lists.parties.length === 0 ? (
              <p className="mt-2 text-sm text-slate-400">
                {t(
                  'No parties added yet. The real list is entered before go-live.',
                  'अभी कोई पार्टी नहीं जोड़ी गई। असली सूची शुरू होने से पहले डाली जाएगी।',
                )}
              </p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm text-slate-200">
                {lists.parties.map((p) => (
                  <li key={p.id}>
                    {p.name}
                    {!p.active && <span className="text-slate-400"> · {t('switched off', 'बंद')}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </main>
  )
}

function MaterialGroup({ title, items, showUsable }: { title: string; items: MaterialType[]; showUsable: boolean }) {
  const { t } = useLanguage()
  return (
    <section className="rounded-2xl border border-slate-700 bg-slate-800 p-4">
      <h2 className="text-base font-semibold text-slate-100">
        {title} <span className="text-sm font-normal text-slate-400">· {items.length}</span>
      </h2>
      <ul className="mt-2 divide-y divide-slate-700">
        {items.map((m) => (
          <li key={m.id} className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm">
            <span className={m.active ? 'text-slate-100' : 'text-slate-400 line-through'}>{m.name}</span>
            <span className="text-xs text-slate-400">
              {!m.active
                ? t('Switched off', 'बंद')
                : showUsable
                  ? m.countsAsUsable
                    ? t('Counts as usable', 'उपयोगी में गिना')
                    : t('Not counted as usable', 'उपयोगी में नहीं गिना')
                  : ''}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
