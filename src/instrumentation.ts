// Runs once when the server starts (Next's instrumentation hook).
//
// The product video worker: a conversion that was running, or waiting, when the last process
// stopped is taken up again here, without waiting for somebody to open an admin page. Only in
// the Node.js server: the worker uses the disk and ffmpeg.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // `next build` loads this file too: a build converts nothing.
  if (process.env.NEXT_PHASE === 'phase-production-build') return
  try {
    const { startVideoWorker } = await import('@/lib/video/store')
    startVideoWorker()
  } catch (e) {
    // Never a reason for the server not to start.
    console.warn('[video] the worker could not be started (non-fatal):', e)
  }
}
