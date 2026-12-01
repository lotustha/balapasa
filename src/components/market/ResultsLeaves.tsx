'use client'

import dynamic from 'next/dynamic'

// The results page's Marketplace client parts, loaded lazily. ProductsListing is a server
// component that chooses between the shells; a client module it imported directly would be
// part of /products' JavaScript for Classic visitors too, rendered or not. Through next/dynamic
// (server rendering on) its code is fetched only by a page that renders it.

const ResultsTools = dynamic(() => import('@/components/market/ResultsTools'))
export const ReadMore = dynamic(() => import('@/components/market/ResultsTools').then(m => m.ReadMore))
export const ResultsFilters = dynamic(() => import('@/components/market/ResultsFilters'))

export default ResultsTools
