import { Btn } from '@/components/market/ui'

// "Sell on <store>": one sentence and the way to apply. Only while vendor listings are live
// (the spec's question 3 default); the page leaves it out otherwise.

export default function SellBand({ siteName }: { siteName: string }) {
  return (
    <section className="mk-wrap mk-home-sec mk-home-last" aria-labelledby="mk-sell-h">
      <div className="mk-sell">
        <div>
          <h2 id="mk-sell-h">Sell on {siteName}</h2>
          <p>Open your own shop here and take orders from shoppers across the store.</p>
        </div>
        <Btn href="/sell" prefetch={false} className="mk-sell-btn">Apply to sell</Btn>
      </div>
    </section>
  )
}
