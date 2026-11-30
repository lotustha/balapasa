/**
 * Trending products: the top five by the trending score (the scoring is trendingRows in
 * src/lib/catalog/home-market.ts, shared with the home page). When the database cannot be read,
 * this route alone falls back to a sample ranking, as it always did; the home page never shows it.
 */

import { getShopScope } from '@/lib/catalog/scope'
import { trending } from '@/lib/catalog/home-market'

const TOP_N = 5

// Mock trending data (used when DB is not connected)
import type { Product } from '@/components/ui/ProductCard'

const MOCK_TRENDING: Product[] = [
  { id: '2',  name: 'Smart Watch Series X',       slug: 'smart-watch-x',        price: 12000, salePrice: null, images: ['https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=400&h=400&fit=crop'], rating: 4.7, reviewCount: 189, isNew: true,  brand: 'WearTech',      stock: 8  },
  { id: '6',  name: 'Vitamin C Serum 30ml',        slug: 'vitamin-c-serum',      price: 1800,  salePrice: null, images: ['https://images.unsplash.com/photo-1620916566398-39f1143ab7be?w=400&h=400&fit=crop'], rating: 4.8, reviewCount: 445, isNew: true,  brand: 'GlowLab',       stock: 25 },
  { id: '1',  name: 'AirPods Pro Max Clone',        slug: 'airpods-pro-max',      price: 8500,  salePrice: 6800,images: ['https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=400&h=400&fit=crop'], rating: 4.5, reviewCount: 234, isNew: false, brand: 'SoundX',        stock: 15 },
  { id: '3',  name: 'CeraVe Foaming Cleanser',     slug: 'cerave-cleanser',      price: 1200,  salePrice: 980, images: ['https://images.unsplash.com/photo-1556228578-8c89e6adf883?w=400&h=400&fit=crop'], rating: 4.9, reviewCount: 512, isNew: false, brand: 'CeraVe',        stock: 42 },
  { id: '12', name: 'Retinol Night Cream',          slug: 'retinol-cream',        price: 2200,  salePrice: 1650,images: ['https://images.unsplash.com/photo-1617897903246-719242758050?w=400&h=400&fit=crop'], rating: 4.7, reviewCount: 334, isNew: false, brand: 'SkinFix',       stock: 22 },
]

export async function GET() {
  try {
    const scope = await getShopScope()
    return Response.json({ products: await trending(scope), source: 'live' })
  } catch {
    // DB not available — fall back to mock ranking
    const mockScored = MOCK_TRENDING.map(p => ({
      ...p,
      _score: p.rating * Math.log(p.reviewCount + 1) + (p.salePrice ? 1.5 : 0) + (p.isNew ? 1.8 : 0),
    }))
    const ranked = mockScored.sort((a, b) => b._score - a._score).slice(0, TOP_N)
    return Response.json({ products: ranked.map(({ _score, ...p }) => p), source: 'mock' })
  }
}
