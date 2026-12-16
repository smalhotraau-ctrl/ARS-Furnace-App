// A label list that never breaks a screen: looking up a name it does not know (e.g. a new role
// or status added later) returns the fallback instead of nothing, so the page shows "Other"
// rather than crashing (owner request, Dec 2026, after an unknown role stopped Master Admin).
export function withFallback<K extends string, V>(map: Record<K, V>, fallback: V): Record<K, V> {
  return new Proxy(map, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && !(prop in target)) return fallback
      return Reflect.get(target, prop, receiver)
    },
  })
}
