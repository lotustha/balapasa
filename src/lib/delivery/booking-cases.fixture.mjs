// What each booking path writes (assign-delivery's old Pick & Drop, Pathao and MANUAL paths, and
// bookingWrite for the new format), starting from an order last booked with Pick & Drop.
export const BOOKING_CASES = [
  ['new-format Pick & Drop', { shippingProvider: 'PICKNDROP', carrierTrackingId: 'FAKE-P2', pndOrderId: 'FAKE-P2', pathaoOrderId: 'FAKE-P2' }, 'FAKE-P2'],
  ['old-format Pick & Drop', { shippingProvider: 'PICKNDROP', carrierTrackingId: null, pndOrderId: 'FAKE-P1', pathaoOrderId: 'FAKE-P1' }, 'FAKE-P1'],
  ['re-assigned to Manual with a tracking number', { shippingProvider: 'PICKNDROP', carrierTrackingId: null, pndOrderId: 'FAKE-P1', pathaoOrderId: 'FAKE-RIDER-9' }, null],
  ['re-assigned to Manual without one', { shippingProvider: 'PICKNDROP', carrierTrackingId: null, pndOrderId: 'FAKE-P1', pathaoOrderId: null }, null],
  ['new-format Pick & Drop, then Manual', { shippingProvider: 'PICKNDROP', carrierTrackingId: 'FAKE-P2', pndOrderId: 'FAKE-P2', pathaoOrderId: null }, null],
  ['re-assigned by the old Pathao form', { shippingProvider: 'PICKNDROP', carrierTrackingId: null, pndOrderId: 'FAKE-P1', pathaoOrderId: '4LHV8CX' }, null],
  ['new-format Pathao', { shippingProvider: 'PATHAO', carrierTrackingId: 'FAKE-H', pndOrderId: null, pathaoOrderId: '4LHV8CX' }, null],
  ['new-format Hello Service after Pick & Drop', { shippingProvider: 'HELLOSERVICE', carrierTrackingId: 'FAKE-HSN', pndOrderId: 'FAKE-P1', pathaoOrderId: 'FAKE-P1' }, null],
  ['not booked', { shippingProvider: 'PICKNDROP', carrierTrackingId: null, pndOrderId: null, pathaoOrderId: null }, null],
  ['empty ids', { shippingProvider: 'PICKNDROP', carrierTrackingId: '', pndOrderId: '', pathaoOrderId: '' }, null],
]

