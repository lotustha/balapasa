'use client'

import { useEffect, useRef } from 'react'

export default function EsewaAutoSubmit({ action, fields, amount }: { action: string; fields: Record<string, string>; amount: number }) {
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { form.current?.submit() }, [])
  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <form ref={form} method="POST" action={action} className="text-center space-y-4">
        {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <p className="text-slate-700 font-semibold">Taking you to eSewa to add Rs. {amount.toLocaleString('en-US')} to your wallet…</p>
        <button type="submit" className="px-5 py-2.5 bg-primary text-white font-bold rounded-xl">Continue to eSewa</button>
      </form>
    </main>
  )
}
