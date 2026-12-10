// Who may upload which image through /api/upload/image. The route stores the bytes as sent, so
// a customer (profile photo, chat photo) may only send ordinary photos; staff may also send the
// SVG / icon files the settings page uses for logos and favicons. Pure: no imports.

export const CUSTOMER_IMAGE_MAX_BYTES = 10 * 1024 * 1024
const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']
const STAFF_EXTRA_TYPES = ['image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/avif']
const STAFF_ROLES = ['STAFF', 'MANAGER', 'ADMIN']

export interface UploadRefusal { status: number; error: string }

export function imageUploadRefusal(a: { contentType: string; bytes: number; role: string | null }): UploadRefusal | null {
  if (!a.role) return { status: 401, error: 'Sign in to upload' }
  const type = a.contentType.split(';')[0].trim().toLowerCase()
  const staff = STAFF_ROLES.includes(a.role)
  if (!type.startsWith('image/')) return { status: 400, error: 'Expected image content-type' }
  if (!PHOTO_TYPES.includes(type) && !(staff && STAFF_EXTRA_TYPES.includes(type))) {
    return { status: 415, error: 'Send a JPG, PNG, WebP or GIF photo' }
  }
  if (a.bytes < 512) return { status: 400, error: 'File too small' }
  if (!staff && a.bytes > CUSTOMER_IMAGE_MAX_BYTES) return { status: 413, error: 'Photo is too large (10 MB at most)' }
  return null
}
