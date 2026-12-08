// Runs once when the server starts (Next's instrumentation hook).
//
// The product video worker: a conversion that was running, or waiting, when the last process
// stopped is taken up again here, without waiting for somebody to open an admin page.
export async function register() {
  // Next calls this in every runtime. The worker uses the disk and ffmpeg, so its import sits
  // inside this check (the pattern of the Next guide): the edge copy of this file never pulls
  // in fs or child_process.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // `next build` loads this file too: a build converts nothing.
    if (process.env.NEXT_PHASE === 'phase-production-build') return
    // Not under `next dev`, unless asked for: a developer's machine pointed at another database
    // has none of that database's files, and would mark its waiting videos as failed.
    if (process.env.NODE_ENV === 'development' && process.env.VIDEO_WORKER_DEV !== '1') return
    try {
      const { startVideoWorker } = await import('@/lib/video/store')
      startVideoWorker()
    } catch (e) {
      // Never a reason for the server not to start.
      console.warn('[video] the worker could not be started (non-fatal):', e)
    }
  }
}
