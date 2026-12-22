import type { ListRequest, MntData } from './mntTypes'

type Translate = (en: string, hi: string) => string

/** A proposed list change in plain words. */
export function describeRequest(r: ListRequest, data: MntData, t: Translate): { title: string; detail: string } {
  const s = (k: string) => (r.payload[k] == null ? '' : String(r.payload[k]))
  const type = data.types.find((x) => x.code === (s('type_code') || s('point_type')))
  const typeName = type ? t(type.name, type.nameHi) : ''
  const machine = data.machines.find((m) => m.code === s('code'))
  const machineName = machine ? t(machine.name, machine.nameHi) : s('code')
  const safety = r.payload.safety === true ? ` (${t('safety point', 'सुरक्षा बिंदु')})` : ''
  const words = t(s('label_en'), s('label_hi') || s('label_en'))
  const old = t(s('old_en'), s('old_hi'))
  switch (r.action) {
    case 'add_machine':
      return { title: t('Add a machine', 'मशीन जोड़ें'), detail: [s('name'), s('code'), typeName].filter(Boolean).join(' · ') }
    case 'machine_off':
      return { title: t('Stop daily checks and breakdowns for a machine', 'मशीन सूची से हटाएँ'), detail: machineName }
    case 'machine_on':
      return { title: t('Bring a machine back', 'मशीन वापस लाएँ'), detail: machineName }
    case 'add_point':
      return { title: `${typeName}: ${t('add a daily check', 'रोज़ की जाँच जोड़ें')}`, detail: words + safety }
    case 'edit_point':
      return { title: `${typeName}: ${t('change a daily check', 'रोज़ की जाँच बदलें')}`, detail: `${old} → ${words}${safety}` }
    case 'remove_point':
      return { title: `${typeName}: ${t('remove a daily check', 'रोज़ की जाँच हटाएँ')}`, detail: old }
  }
}
