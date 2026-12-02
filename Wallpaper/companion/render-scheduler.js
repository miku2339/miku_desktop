const MAX_FPS = 30;
const FRAME_LEAD_MS = 1000 / 60;

/** Sleep until near the next drawing deadline, then align drawing with the display. */
export function createRenderScheduler({
  interval,
  active = () => false,
  onFrame,
  now = () => performance.now(),
  requestFrame = callback => requestAnimationFrame(callback),
  cancelFrame = handle => cancelAnimationFrame(handle),
  setTimer = (callback, delay) => setTimeout(callback, delay),
  clearTimer = handle => clearTimeout(handle)
}) {
  let running = false;
  let paused = false;
  let fps = MAX_FPS;
  let interactionFPS = MAX_FPS;
  let raf = null;
  let timer = null;
  let deadline = 0;
  let scheduledInterval = 1000 / MAX_FPS;
  let lastTimestamp = null;
  let lastFrameAt = null;

  function frameInterval() {
    const requested = Number(interval());
    const limit = active() ? interactionFPS : fps;
    return Math.max(1000 / limit, Number.isFinite(requested) && requested > 0 ? requested : 1000 / MAX_FPS);
  }

  function cancelPending() {
    if (raf !== null) cancelFrame(raf);
    if (timer !== null) clearTimer(timer);
    raf = timer = null;
  }

  function request() {
    if (!running || paused || raf !== null) return;
    raf = requestFrame(frame);
  }

  function schedule(nextDeadline, nextInterval) {
    scheduledInterval = nextInterval;
    deadline = nextDeadline;
    const delay = deadline - now() - FRAME_LEAD_MS;
    if (delay > 0) {
      timer = setTimer(() => {
        timer = null;
        request();
      }, delay);
    } else request();
  }

  function refresh() {
    if (!running || paused) return;
    const nextInterval = frameInterval();
    if (nextInterval === scheduledInterval && (raf !== null || timer !== null)) return;
    cancelPending();
    schedule((lastTimestamp ?? now()) + nextInterval, nextInterval);
  }

  function frame(timestamp) {
    raf = null;
    if (!running || paused) return;
    if (timestamp + 0.5 < deadline) {
      request();
      return;
    }
    // A one-second background tick advances one second, but a suspended page never catches up.
    const firstFrame = lastTimestamp === null;
    const delta = firstFrame ? 0 : Math.min(
      Math.max(0, (timestamp - lastTimestamp) / 1000),
      Math.max(0.1, scheduledInterval / 1000 * 1.1)
    );
    const nextInterval = frameInterval();
    // Keep the cadence between display ticks (24 fps on 60 Hz alternates 33/50 ms).
    // After a missed deadline, start a new cadence instead of drawing catch-up frames.
    const nextDeadline = firstFrame || nextInterval !== scheduledInterval || timestamp >= deadline + nextInterval
      ? timestamp + nextInterval : deadline + nextInterval;
    lastTimestamp = timestamp;
    lastFrameAt = now();
    schedule(nextDeadline, nextInterval);
    try {
      onFrame(timestamp, delta);
    } finally {
      // Rendering may change the background's animation rate; errors keep their next tick.
      refresh();
    }
  }

  function start() {
    if (running && (paused || raf !== null || timer !== null)) return;
    running = true;
    lastTimestamp = null;
    deadline = now();
    scheduledInterval = frameInterval();
    request();
  }

  function stop() {
    running = false;
    cancelPending();
    lastTimestamp = null;
  }

  function status() {
    return { running, paused, fps, interactionFPS, rafPending: raf !== null, timerPending: timer !== null, lastFrameAt };
  }

  return {
    start,
    stop,
    refresh,
    status,
    setBudget(budget = {}) {
      const requestedFPS = Number(budget?.fps);
      const nextFPS = Number.isFinite(requestedFPS) && requestedFPS > 0 ? Math.min(MAX_FPS, Math.max(1, requestedFPS)) : fps;
      const requestedInteractionFPS = Number(budget?.interactionFPS);
      const nextInteractionFPS = Number.isFinite(requestedInteractionFPS) && requestedInteractionFPS > 0
        ? Math.min(MAX_FPS, Math.max(1, requestedInteractionFPS)) : interactionFPS;
      const nextPaused = typeof budget?.paused === 'boolean' ? budget.paused : paused;
      if (nextFPS === fps && nextInteractionFPS === interactionFPS && nextPaused === paused) return { paused, fps, interactionFPS };
      const resuming = paused && !nextPaused;
      fps = nextFPS;
      interactionFPS = nextInteractionFPS;
      paused = nextPaused;
      cancelPending();
      if (paused || resuming) lastTimestamp = null;
      if (running && !paused) {
        if (resuming) {
          deadline = now();
          scheduledInterval = frameInterval();
          request();
        } else {
          const nextInterval = frameInterval();
          schedule((lastTimestamp ?? now()) + nextInterval, nextInterval);
        }
      }
      return { paused, fps, interactionFPS };
    }
  };
}
