// Turns any thrown error into a sentence a person can read — never "[object Object]".
//
// Supabase/PostgREST errors are plain objects ({ message, details, hint, code }), not `Error`
// instances, so `String(err)` on them prints "[object Object]". Always show errors through
// readableError() instead.

type Translate = (en: string, hi: string) => string

interface ErrorLike {
  message?: unknown
  details?: unknown
  hint?: unknown
  code?: unknown
}

function asErrorLike(err: unknown): ErrorLike | null {
  return err != null && typeof err === 'object' ? (err as ErrorLike) : null
}

export function readableError(err: unknown, t: Translate): string {
  const e = asErrorLike(err)
  const code = typeof e?.code === 'string' ? e.code : ''
  const message = typeof e?.message === 'string' ? e.message : typeof err === 'string' ? err : ''
  const details = typeof e?.details === 'string' ? e.details : ''

  // Duplicate: details look like "Key (code)=(WHEEL) already exists."
  if (code === '23505') {
    const match = details.match(/Key \((.+?)\)=\((.+?)\)/)
    const what = match ? `${match[1].replace(/_/g, ' ')} "${match[2]}"` : ''
    return what
      ? t(
          `This already exists: ${what}. Nothing was saved. Reject this, or use a different value.`,
          `यह पहले से मौजूद है: ${what}। कुछ सेव नहीं हुआ। इसे अस्वीकृत करें या अलग मान डालें।`,
        )
      : t(
          'This already exists. Nothing was saved.',
          'यह पहले से मौजूद है। कुछ सेव नहीं हुआ।',
        )
  }

  // Row-level security / permission refusals.
  if (code === '42501' || /row-level security|permission denied/i.test(message)) {
    return t(
      'You do not have permission to do this. Nothing was saved.',
      'आपको यह करने की अनुमति नहीं है। कुछ सेव नहीं हुआ।',
    )
  }

  // Referenced record missing / record still in use.
  if (code === '23503') {
    return t(
      'This is linked to another record that is missing or still in use. Nothing was saved.',
      'यह किसी अन्य रिकॉर्ड से जुड़ा है जो मौजूद नहीं है या उपयोग में है। कुछ सेव नहीं हुआ।',
    )
  }

  if (/failed to fetch|networkerror|network request failed/i.test(message)) {
    return t(
      'No connection to the server. Check the internet and try again.',
      'सर्वर से कनेक्शन नहीं है। इंटरनेट जांचें और फिर से कोशिश करें।',
    )
  }

  if (message) return message
  return t('Something went wrong. Please try again.', 'कुछ गलत हो गया। कृपया फिर से कोशिश करें।')
}
