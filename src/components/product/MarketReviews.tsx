'use client'

import Image from 'next/image'
import { Check, Loader2, Pencil, Star, ThumbsUp, Trash2 } from 'lucide-react'
import { Btn } from '@/components/market/ui'
import { useReviews, type ReviewFilter, type ReviewSort } from '@/app/(shop)/products/[slug]/useReviews'
import type { ClientReview } from '@/app/(shop)/products/[slug]/types'
import { barsCaption, moreReviewsLabel, reviewSummary, starBreakdown, starChipLabel } from '@/lib/market/product-sections'

// The reviews card's body in the Marketplace arrangement: the average and the star bars, the
// star filter chips, the list with "Show n more reviews", and "Write a review". The state and
// the requests are useReviews, the same as the Classic block (ProductReviews), so who may write,
// edit or delete a review is decided exactly as before, by /api/reviews. Loaded with next/dynamic
// when the card nears the screen; the card itself, with its heading and id, is always in the page.

const SHOWN = 4
const CHIPS: ReviewFilter[] = [0, 5, 4, 3, 2, 1]

function Stars({ value, size = 16 }: { value: number; size?: number }) {
  return (
    <span className="mk-pd-stars" aria-hidden="true">
      {[1, 2, 3, 4, 5].map(n => <Star key={n} size={size} className={n <= Math.round(value) ? 'mk-pd-star-on' : undefined} />)}
    </span>
  )
}

function day(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
}

export default function MarketReviews({ productId, rating, reviewCount, reviews }: {
  productId: string
  rating: number
  reviewCount: number
  reviews: ClientReview[]
}) {
  const r = useReviews(productId, reviews)
  const ratings = reviews.map(x => x.rating)
  const { count, average } = reviewSummary(rating, reviewCount, ratings)
  const bars = starBreakdown(ratings)
  // The bars, the chips and the list come from the listed reviews only (the latest 30 at most);
  // the caption says so when the stored count is higher, so the numbers on the card agree.
  const caption = barsCaption(count, ratings.length)
  const shown = r.reviewsExpanded ? r.filteredReviews : r.filteredReviews.slice(0, SHOWN)
  const more = r.reviewsExpanded ? null : moreReviewsLabel(r.filteredReviews.length, SHOWN)

  function openForm() {
    r.setEditingReviewId(null)
    r.setMyRating(0)
    r.setMyReview('')
    r.setShowReviewForm(true)
  }

  const form = r.showReviewForm && (
    <div className="mk-rv-form">
      <p className="mk-pd-muted">You can review a product once your order for it has been delivered.</p>
      <div className="mk-rv-pick" role="radiogroup" aria-label="Your rating">
        {[1, 2, 3, 4, 5].map(i => (
          <button key={i} type="button" role="radio" aria-checked={i === r.myRating} aria-label={`${i} ${i > 1 ? 'stars' : 'star'}`}
            className="mk-ibtn" onClick={() => r.setMyRating(i)}>
            <Star size={24} aria-hidden="true" className={i <= r.myRating ? 'mk-rv-pick-on' : undefined} />
          </button>
        ))}
      </div>
      <label className="mk-field">
        <span className="mk-label">Your review</span>
        <textarea className="mk-input" rows={3} value={r.myReview} onChange={e => r.setMyReview(e.target.value)}
          placeholder="What did you like, and what not?" />
      </label>
      <div className="mk-rv-formact">
        <Btn variant="quiet" onClick={() => { r.setShowReviewForm(false); r.setEditingReviewId(null) }}>Cancel</Btn>
        <Btn variant="primary" onClick={r.submitReview} disabled={r.reviewSaving || r.myRating === 0} busy={r.reviewSaving}
          icon={r.reviewSaving ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" /> : undefined}>
          {r.editingReviewId ? 'Save review' : 'Send review'}
        </Btn>
      </div>
    </div>
  )

  const message = r.reviewMsg && (
    <p role="status" className={r.reviewMsg.ok ? 'mk-rv-msg' : 'mk-rv-msg mk-rv-msg-bad'}>
      {r.reviewMsg.ok
        ? (r.reviewMsg.edited ? 'Your review is updated.' : 'Thank you, your review is saved.')
        : (r.reviewMsg.error ?? 'The review could not be sent. Try again.')}
    </p>
  )

  if (count === 0) {
    return (
      <div className="mk-rv">
        <div className="mk-rv-none">
          <Stars value={0} size={20} />
          <p><b>No reviews yet</b><span className="mk-pd-muted">Be the first to review this product.</span></p>
          {!r.showReviewForm && <Btn variant="secondary" className="mk-rv-write" onClick={openForm}>Write a review</Btn>}
        </div>
        {message}
        {form}
      </div>
    )
  }

  return (
    <div className="mk-rv">
      <div className="mk-rv-sum">
        <div className="mk-rv-avg">
          <b>{average.toFixed(1)}</b>
          <Stars value={average} size={18} />
          <span className="mk-pd-muted">Based on {count} {count === 1 ? 'review' : 'reviews'}</span>
        </div>
        <div className="mk-rv-dist">
          {caption && <p className="mk-pd-muted mk-rv-from">{caption}</p>}
          {bars.length > 0 && (
            <ul className="mk-rv-bars" aria-label="Reviews by stars">
              {bars.map(b => (
                <li key={b.stars}>
                  <span>{starChipLabel(b.stars)}</span>
                  <span className="mk-bar" aria-hidden="true"><i style={{ width: `${b.pct}%` }} /></span>
                  <span className="mk-rv-pct">{b.pct}%{b.count > 0 && <span className="mk-rv-cnt"> ({b.count})</span>}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {reviews.length > 0 && (
        <>
        <div className="mk-rv-tools">
          <div className="mk-rv-chips" role="group" aria-label="Show reviews with">
            {CHIPS.map(n => (
              <button key={n} type="button" aria-pressed={r.reviewFilter === n} className="mk-chip mk-chip-ctl mk-rv-chip"
                onClick={() => { r.setReviewFilter(n); r.setReviewsExpanded(false) }}>
                {r.reviewFilter === n && <Check size={14} strokeWidth={3} aria-hidden="true" />}
                {starChipLabel(n)}
              </button>
            ))}
          </div>
          <label className="mk-rv-sort">
            <span className="mk-pd-muted">Sort by</span>
            <select className="mk-input" value={r.reviewSort} onChange={e => r.setReviewSort(e.target.value as ReviewSort)}>
              <option value="recent">Most recent</option>
              <option value="helpful">Most helpful</option>
              <option value="highest">Highest rating</option>
              <option value="lowest">Lowest rating</option>
            </select>
          </label>
        </div>

        {shown.length === 0 ? (
          <p className="mk-rv-empty">No reviews with {r.reviewFilter} {r.reviewFilter === 1 ? 'star' : 'stars'} yet.</p>
        ) : (
          <ul className="mk-rv-list">
            {shown.map(rv => {
              const name = rv.user.name ?? 'Customer'
              return (
                <li key={rv.id}>
                  <article className="mk-rv-item">
                    <header className="mk-rv-who">
                      <span className="mk-rv-face" aria-hidden="true">
                        {rv.user.avatar
                          ? <Image src={rv.user.avatar} alt="" width={32} height={32} className="mk-rv-faceimg" />
                          : name[0].toUpperCase()}
                      </span>
                      <span className="mk-rv-name"><b>{name}</b><time dateTime={rv.createdAt}>{day(rv.createdAt)}</time></span>
                      {rv.source === 'daraz' && <span className="mk-rv-src">Bought on Daraz</span>}
                    </header>
                    <p className="mk-rv-rate"><Stars value={rv.rating} size={14} /><span className="mk-sr">{rv.rating} out of 5</span>
                      {rv.variant && <span className="mk-pd-muted">{rv.variant}</span>}</p>
                    {rv.comment && <p className="mk-rv-text">{rv.comment}</p>}
                    {rv.images.length > 0 && (
                      <div className="mk-rv-pics">
                        {rv.images.map(src => (
                          <a key={src} href={src} target="_blank" rel="noopener noreferrer">
                            {/* Small, below the fold and from Daraz's image servers: a plain img. */}
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={src} alt="Photo from the buyer" loading="lazy" referrerPolicy="no-referrer" width={72} height={72} />
                          </a>
                        ))}
                      </div>
                    )}
                    <div className="mk-rv-act">
                      <button type="button" className="mk-btn mk-btn-quiet" aria-pressed={r.helpful.has(rv.id)} onClick={() => r.toggleHelpful(rv.id)}>
                        <ThumbsUp size={16} aria-hidden="true" />Helpful
                      </button>
                      {r.myReviewIds.has(rv.id) && (
                        <>
                          <button type="button" className="mk-btn mk-btn-quiet" onClick={() => r.startEditReview(rv)}>
                            <Pencil size={16} aria-hidden="true" />Edit
                          </button>
                          <button type="button" className="mk-btn mk-btn-quiet" onClick={() => r.deleteReview(rv.id)}>
                            <Trash2 size={16} aria-hidden="true" />Delete
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                </li>
              )
            })}
          </ul>
        )}
        </>
      )}

      <div className="mk-rv-foot">
        {more && <Btn variant="secondary" onClick={() => r.setReviewsExpanded(true)}>{more}</Btn>}
        {!r.showReviewForm && <Btn variant="secondary" className="mk-rv-write" onClick={openForm}>Write a review</Btn>}
      </div>
      {message}
      {form}
    </div>
  )
}
