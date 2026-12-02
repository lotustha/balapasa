// Friendly labels for the raw PnD status strings — displayed on the
// /track-order timeline. Kept colocated with the data so a new PnD status
// only needs one edit.

/** A status's words, its emoji (drawn by Classic pages) and an icon name (drawn by Marketplace pages). */
export type StatusIconName = 'clipboard' | 'alert' | 'check' | 'truck' | 'warehouse' | 'package' | 'pin' | 'send' | 'store' | 'bike' | 'bell' | 'repeat' | 'x' | 'delivered' | 'return' | 'dot'
export interface StatusLabel { label: string; icon: string; iconName: StatusIconName }

export const PND_STATUS_LABELS: Record<string, StatusLabel> = {
  package_pickup_assigned:                          { label: 'Pickup assigned to a rider', icon: '📋', iconName: 'clipboard' },
  package_pickup_1st_attempt_failed:                { label: 'First pickup attempt missed', icon: '⚠️', iconName: 'alert' },
  package_pickup_reattempt_failed:                  { label: 'Pickup retries failed',     icon: '⚠️', iconName: 'alert' },
  package_pickup_success:                           { label: 'Picked up from store',      icon: '✅', iconName: 'check' },
  waiting_for_drop_off:                             { label: 'Heading to drop-off',       icon: '🚚', iconName: 'truck' },
  package_arrived_at_hub:                           { label: 'Arrived at hub',            icon: '🏬', iconName: 'warehouse' },
  package_received_at_hub:                          { label: 'Received at hub',           icon: '📦', iconName: 'package' },
  received_at_lastmile_station:                     { label: 'Reached your area',         icon: '📍', iconName: 'pin' },
  package_ready_to_dispatch_last_mile_station:      { label: 'Ready for last-mile dispatch', icon: '📤', iconName: 'send' },
  package_dispatched_to_last_mile_station_transporter: { label: 'Dispatched to last-mile transporter', icon: '🚛', iconName: 'truck' },
  package_stationed_in_from_transporter:            { label: 'Arrived at last-mile station', icon: '🏪', iconName: 'store' },
  ready_for_dispatched_last_mile_hero:              { label: 'Ready to assign rider',     icon: '🛵', iconName: 'bike' },
  out_for_delivery:                                 { label: 'Out for delivery',          icon: '🛵', iconName: 'bike' },
  about_to_deliver:                                 { label: 'Rider is nearby',           icon: '🔔', iconName: 'bell' },
  '1st_attempt_failed':                             { label: 'First delivery attempt missed', icon: '⚠️', iconName: 'alert' },
  package_redelivery:                               { label: 'Redelivery scheduled',      icon: '🔁', iconName: 'repeat' },
  package_reattempts_failed:                        { label: 'Delivery attempts failed',  icon: '❌', iconName: 'x' },
  delivered:                                        { label: 'Delivered',                 icon: '🎉', iconName: 'delivered' },
  delivery_failed_and_cancelled:                    { label: 'Delivery cancelled',        icon: '❌', iconName: 'x' },
  return_at_transit_hub:                            { label: 'Returning to us',           icon: '↩️', iconName: 'return' },
  package_returned_from_transit_hub_to_transporter: { label: 'Returning to transporter',  icon: '↩️', iconName: 'return' },
  received_from_transporter_to_dispatched_hub:      { label: 'Returning via hub',         icon: '↩️', iconName: 'return' },
  fd_package_ready_to_return_to_shipper:            { label: 'Ready to return to shipper', icon: '↩️', iconName: 'return' },
  package_returned:                                 { label: 'Package returned',          icon: '↩️', iconName: 'return' },
  package_returned_from_lastmile_sation_to_transporter: { label: 'Returned via transporter', icon: '↩️', iconName: 'return' },
  cr_package_ready_to_delivered_to_qcc:             { label: 'Returning via quality-check', icon: '↩️', iconName: 'return' },
  // A seller's order (vendor lifecycle). Plain marks only: the Marketplace pages draw the icon.
  placed:                                           { label: 'Order placed',              icon: '•', iconName: 'clipboard' },
  accepted_by_seller:                               { label: 'Accepted by the seller',    icon: '•', iconName: 'check' },
  packed:                                           { label: 'Packed by the seller',      icon: '•', iconName: 'package' },
  handed_to_courier:                                { label: 'With the courier',          icon: '•', iconName: 'truck' },
  returned_to_seller:                               { label: 'Returned to the seller',    icon: '•', iconName: 'return' },
  cancelled_by_seller:                              { label: 'Cancelled by the seller',   icon: '•', iconName: 'x' },
  cancelled_no_response:                            { label: 'Cancelled: not accepted in time', icon: '•', iconName: 'x' },
  cancelled_late:                                   { label: 'Cancelled: not sent in time', icon: '•', iconName: 'x' },
  cancelled_by_admin:                               { label: 'Cancelled by Bala Pasa',    icon: '•', iconName: 'x' },
  shipment_entered:                                 { label: 'Tracking number added',     icon: '•', iconName: 'send' },
  courier_silent:                                   { label: 'Delayed with the courier',  icon: '•', iconName: 'alert' },
  reported_lost:                                    { label: 'Delayed with the courier',  icon: '•', iconName: 'alert' },
  lost_by_courier:                                  { label: 'Lost by the courier',       icon: '•', iconName: 'x' },
}

// Internal sources (admin clicks, system inserts) get the raw event name
// rendered with Title Case.
export function friendlyStatusLabel(rawStatus: string): StatusLabel {
  const pnd = PND_STATUS_LABELS[rawStatus]
  if (pnd) return pnd
  const pretty = rawStatus
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
  return { label: pretty, icon: '•', iconName: 'dot' }
}
