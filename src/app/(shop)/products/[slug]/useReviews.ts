'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { ClientReview } from './types'

export type ReviewSort = 'recent' | 'helpful' | 'highest' | 'lowest'
export type ReviewFilter = 0 | 1 | 2 | 3 | 4 | 5

/**
 * The reviews block's state and its requests, shared by the Classic block (ProductReviews) and
 * the Marketplace card (MarketReviews): the same filter and sort, the same calls to /api/reviews,
 * the same own-review edit and delete. Only the markup differs. The write path calls
 * router.refresh() so the server re-renders the (cached) rating; nothing is lifted to the page.
 */
export function useReviews(productId: string, reviews: ClientReview[]) {
  const router = useRouter()

  // ── Reviews filter + sort ────────────────────────────────────────────────
  const [helpful, setHelpful] = useState<Set<string>>(new Set())
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>(0)
  const [reviewSort, setReviewSort] = useState<ReviewSort>('recent')
  const [reviewsExpanded, setReviewsExpanded] = useState(false)
  const filteredReviews = useMemo(() => {
    const filtered = reviewFilter === 0 ? reviews : reviews.filter(r => r.rating === reviewFilter)
    const sorted = [...filtered]
    if (reviewSort === 'recent') sorted.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
    else if (reviewSort === 'highest') sorted.sort((a, b) => b.rating - a.rating)
    else if (reviewSort === 'lowest') sorted.sort((a, b) => a.rating - b.rating)
    else if (reviewSort === 'helpful') sorted.sort((a, b) => (helpful.has(b.id) ? 1 : 0) - (helpful.has(a.id) ? 1 : 0))
    return sorted
  }, [reviews, reviewFilter, reviewSort, helpful])

  function toggleHelpful(id: string) {
    const s = new Set(helpful)
    if (s.has(id)) s.delete(id); else s.add(id)
    setHelpful(s)
  }

  // ── Write a review ──────────────────────────────────────────────────────
  const [showReviewForm,  setShowReviewForm]  = useState(false)
  const [showReviewModal, setShowReviewModal] = useState(false)
  const [myRating,      setMyRating]      = useState(0)
  const [myReview,      setMyReview]      = useState('')
  const [reviewSaving,  setReviewSaving]  = useState(false)
  // `edited` and `error` (the server's own words) let each form word the outcome its own way.
  const [reviewMsg,     setReviewMsg]     = useState<{ text: string; ok: boolean; edited: boolean; error?: string } | null>(null)
  // Ownership of reviews is resolved client-side (the page is ISR-cached, so we
  // can't read the cookie server-side without making it dynamic). GET /api/reviews
  // returns a `mine` flag per review; we keep the ids of the user's own reviews.
  const [myReviewIds,   setMyReviewIds]   = useState<Set<string>>(new Set())
  const [editingReviewId, setEditingReviewId] = useState<string | null>(null)
  useEffect(() => {
    if (!productId) return
    fetch(`/api/reviews?productId=${productId}`)
      .then(r => r.ok ? r.json() : null)
      .then((d: { reviews?: Array<{ id: string; mine: boolean }> } | null) => {
        if (d?.reviews) setMyReviewIds(new Set(d.reviews.filter(x => x.mine).map(x => x.id)))
      })
      .catch(() => {})
  }, [productId])

  async function submitReview() {
    if (myRating === 0) return
    setReviewSaving(true); setReviewMsg(null)
    const edited = !!editingReviewId
    const res = editingReviewId
      ? await fetch(`/api/reviews/${editingReviewId}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rating: myRating, comment: myReview }),
        })
      : await fetch('/api/reviews', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ productId, rating: myRating, comment: myReview }),
        })
    const data = await res.json()
    if (res.ok) {
      setReviewMsg({ text: editingReviewId ? 'Review updated!' : 'Review submitted! Thank you.', ok: true, edited })
      setMyRating(0); setMyReview(''); setShowReviewForm(false); setEditingReviewId(null)
      router.refresh()
    } else {
      setReviewMsg({ text: data.error ?? 'Failed to submit review', ok: false, edited, error: typeof data.error === 'string' ? data.error : undefined })
    }
    setReviewSaving(false)
  }

  function startEditReview(r: ClientReview) {
    setEditingReviewId(r.id)
    setMyRating(r.rating)
    setMyReview(r.comment ?? '')
    setReviewMsg(null)
    setShowReviewForm(true)
  }

  async function deleteReview(id: string) {
    if (!confirm('Delete your review? This cannot be undone.')) return
    const res = await fetch(`/api/reviews/${id}`, { method: 'DELETE' })
    if (res.ok) {
      setMyReviewIds(prev => { const s = new Set(prev); s.delete(id); return s })
      if (editingReviewId === id) { setEditingReviewId(null); setShowReviewForm(false); setMyRating(0); setMyReview('') }
      router.refresh()
    }
  }

  return {
    helpful, setHelpful, toggleHelpful, reviewFilter, setReviewFilter, reviewSort, setReviewSort,
    reviewsExpanded, setReviewsExpanded, filteredReviews,
    showReviewForm, setShowReviewForm, showReviewModal, setShowReviewModal,
    myRating, setMyRating, myReview, setMyReview, reviewSaving, reviewMsg,
    myReviewIds, editingReviewId, setEditingReviewId,
    submitReview, startEditReview, deleteReview,
  }
}
