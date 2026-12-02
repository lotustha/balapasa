import CreditSummary from '@/components/vendor/CreditSummary'

// The Credit page: owners of a seller (a suspended seller's owner too). The board is the client
// part; GET /api/vendor/credit decides what it may read.
export default function CreditPage() {
  return <CreditSummary />
}
