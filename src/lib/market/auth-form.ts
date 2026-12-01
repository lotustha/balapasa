// The Marketplace sign-in, sign-up and password cards' words. Import-free.

/** The note at the top of a card when the visitor was sent here by Follow or Save. */
export function sentHereNote(action: 'follow' | 'save', card: 'in' | 'up'): string {
  const start = card === 'in' ? 'Sign in' : 'Create an account'
  return `${start} to ${action === 'follow' ? 'follow shops' : 'save products'}`
}

/** [field id, a word that, found in the answer, ties the answer to that field]. */
export type ErrorRule = readonly [field: string, word: string]

/**
 * Where a refused request's answer is shown: on the field it names (the first rule whose word is
 * in the answer), otherwise with the form (field null). The sign-in route's 'Invalid credentials'
 * names neither field, so it is said again in words that name both and put on the password field.
 * An empty answer is no error.
 */
export function authError(message: string, rules: readonly ErrorRule[]): { field: string | null; text: string } | null {
  if (!message) return null
  if (/^invalid credentials$/i.test(message.trim())) {
    return { field: 'password', text: 'That email and password do not match an account. Check both and try again.' }
  }
  const lower = message.toLowerCase()
  const hit = rules.find(([, word]) => lower.includes(word.toLowerCase()))
  return { field: hit ? hit[0] : null, text: message }
}
