import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createRenderScheduler } from '../Wallpaper/companion/render-scheduler.js';
import { createActivityFatigue } from '../Wallpaper/companion/variety.js';
import * as talkingModule from '../Wallpaper/companion/talking.js';

function createClock(displayFPS = 60) {
  let time = 0;
  let nextID = 0;
  const events = new Map();
  const wakes = { frame: 0, timer: 0 };
  const errors = [];
  const add = (kind, callback, at) => {
    const id = ++nextID;
    events.set(id, { kind, callback, at });
    return id;
  };
  return {
    wakes,
    errors,
    events,
    now: () => time,
    requestFrame: callback => add('frame', callback, (Math.floor(time * displayFPS / 1000 + 1e-7) + 1) * 1000 / displayFPS),
    cancelFrame: id => events.delete(id),
    setTimer: (callback, delay) => add('timer', callback, time + delay),
    clearTimer: id => events.delete(id),
    jump(milliseconds) { time += milliseconds; },
    advance(milliseconds) {
      const end = time + milliseconds;
      let guard = 0;
      while (events.size) {
        const [id, event] = [...events].sort((a, b) => a[1].at - b[1].at)[0];
        if (event.at > end) break;
        assert.ok(++guard < 10_000, 'the scheduler must yield to the clock');
        events.delete(id);
        time = Math.max(time, event.at);
        wakes[event.kind] += 1;
        try { event.callback(time); } catch (error) { errors.push(error); }
      }
      time = end;
    }
  };
}

function harness(interval = 1000 / 30, displayFPS = 60, onFrame = null) {
  const clock = createClock(displayFPS);
  const frames = [];
  const desired = { interval, active: false };
  const scheduler = createRenderScheduler({
    ...clock,
    interval: () => desired.interval,
    active: () => desired.active,
    onFrame(timestamp, delta) {
      frames.push({ timestamp, delta });
      onFrame?.(timestamp, delta);
    }
  });
  return { clock, frames, desired, scheduler };
}

test('a one-second background cadence sleeps between frames and preserves elapsed time', () => {
  const { clock, frames, scheduler } = harness(1000);
  scheduler.start();
  clock.advance(10_050);
  assert.equal(frames.length, 11);
  assert.ok(clock.wakes.frame <= 12, 'no 60 Hz RAF polling while waiting for a 1 Hz draw');
  assert.ok(clock.wakes.timer <= 11);
  assert.ok(Math.abs(frames.reduce((total, frame) => total + frame.delta, 0) - 10) < 0.02);
  assert.equal(scheduler.status().timerPending, true);
});

for (const displayFPS of [60, 120]) {
  test(`normal animation remains 30 fps on a ${displayFPS} Hz display`, () => {
    const { clock, frames, scheduler } = harness(1000 / 30, displayFPS);
    scheduler.start();
    clock.advance(10_000);
    assert.ok(frames.length >= 298 && frames.length <= 301, `${frames.length} draws`);
    assert.ok(frames.slice(1).every(frame => frame.delta >= 1 / 30 - 0.001));
    assert.ok(frames.slice(1).every(frame => frame.delta < 0.05));
  });
}

test('power budgets reduce the drawing cadence without creating a second loop', () => {
  const { clock, frames, scheduler } = harness();
  scheduler.start();
  clock.advance(1000);
  const normal = frames.length;
  scheduler.setBudget({ fps: 15 });
  scheduler.setBudget({ fps: 15 });
  clock.advance(1000);
  const low = frames.length - normal;
  scheduler.setBudget({ fps: 10 });
  clock.advance(1000);
  const critical = frames.length - normal - low;
  assert.ok(normal >= 29 && normal <= 31);
  assert.ok(low >= 14 && low <= 16);
  assert.ok(critical >= 9 && critical <= 11);
  assert.equal(clock.events.size, 1);
  scheduler.setBudget({ fps: 30 });
  const resumed = frames.length;
  clock.advance(1000);
  assert.ok(frames.length - resumed >= 29);
});

test('pause cancels both timer and RAF, and resume starts once with no paused-time delta', () => {
  const { clock, frames, scheduler } = harness(1000);
  scheduler.start();
  clock.advance(50);
  scheduler.setBudget({ paused: true });
  assert.equal(clock.events.size, 0);
  assert.equal(scheduler.status().timerPending, false);
  clock.advance(600_000);
  assert.equal(frames.length, 1);
  scheduler.setBudget({ fps: 15 });
  scheduler.start();
  assert.equal(clock.events.size, 0, 'starting cannot bypass the native pause budget');
  assert.deepEqual(scheduler.setBudget({ paused: false }), { paused: false, fps: 15, interactionFPS: 30 });
  for (let index = 0; index < 20; index++) scheduler.start();
  clock.advance(30);
  assert.equal(frames.length, 2);
  assert.equal(frames.at(-1).delta, 0);
  assert.equal(clock.events.size, 1);
});

test('pausing an immediate RAF cancels it too', () => {
  const { clock, frames, scheduler } = harness();
  scheduler.start();
  assert.equal(scheduler.status().rafPending, true);
  scheduler.setBudget({ paused: true });
  clock.advance(1000);
  assert.equal(frames.length, 0);
  assert.equal(clock.events.size, 0);
});

test('visibility stop and restart discard the inactive interval', () => {
  const { clock, frames, scheduler } = harness();
  scheduler.start();
  clock.advance(100);
  scheduler.stop();
  const count = frames.length;
  clock.advance(600_000);
  scheduler.setBudget({ fps: 10 });
  assert.equal(clock.events.size, 0, 'a budget change cannot restart a hidden page');
  scheduler.start();
  clock.advance(20);
  assert.equal(frames.length, count + 1);
  assert.equal(frames.at(-1).delta, 0);
  assert.equal(clock.events.size, 1);
});

for (const [interval, maximum] of [[1000 / 30, 0.1], [1000, 1.1]]) {
  test(`a suspended ${interval.toFixed(1)} ms cadence advances only one bounded frame`, () => {
    const { clock, frames, scheduler } = harness(interval);
    scheduler.start();
    clock.advance(50);
    const count = frames.length;
    clock.jump(600_000);
    clock.advance(20);
    assert.equal(frames.length, count + 1);
    assert.ok(frames.at(-1).delta <= maximum);
    assert.equal(clock.events.size, 1, 'no queue of catch-up frames');
  });
}

test('a render error leaves the next draw scheduled', () => {
  let calls = 0;
  const { clock, frames, scheduler } = harness(1000, 60, () => {
    if (++calls === 1) throw new Error('render failed');
  });
  scheduler.start();
  clock.advance(2100);
  assert.equal(clock.errors.length, 1);
  assert.equal(frames.length, 3);
  assert.equal(clock.events.size, 1);
});

test('a newly active background immediately changes from a slow timer to animation', () => {
  const { clock, frames, desired, scheduler } = harness(1000);
  scheduler.start();
  clock.advance(100);
  desired.interval = 1000 / 30;
  scheduler.refresh();
  clock.advance(1000);
  assert.ok(frames.length >= 30);
  desired.interval = 1000;
  scheduler.refresh();
  const count = frames.length;
  clock.advance(900);
  assert.equal(frames.length, count);
  assert.equal(clock.events.size, 1);
});

test('invalid budgets cannot remove the frame-rate limit or bypass a pause', () => {
  const { scheduler } = harness();
  assert.deepEqual(scheduler.setBudget({ fps: 1000, interactionFPS: 1000 }), { paused: false, fps: 30, interactionFPS: 30 });
  assert.deepEqual(scheduler.setBudget({ fps: NaN, paused: true }), { paused: true, fps: 30, interactionFPS: 30 });
  assert.deepEqual(scheduler.setBudget({ fps: -1, paused: 'false' }), { paused: true, fps: 30, interactionFPS: 30 });
  assert.deepEqual(scheduler.setBudget(null), { paused: true, fps: 30, interactionFPS: 30 });
});

for (const displayFPS of [60, 120]) {
  test(`the battery cadence averages 24 fps on a ${displayFPS} Hz display`, () => {
    const { clock, frames, scheduler } = harness(1000 / 30, displayFPS);
    scheduler.setBudget({ fps: 24 });
    scheduler.start();
    clock.advance(10_000);
    assert.ok(frames.length >= 239 && frames.length <= 241, `${frames.length} draws`);
    const deltas = frames.slice(1).map(frame => frame.delta);
    if (displayFPS === 60) {
      assert.ok(deltas.some(delta => Math.abs(delta - 1 / 30) < 0.001));
      assert.ok(deltas.some(delta => Math.abs(delta - 1 / 20) < 0.001));
    } else assert.ok(deltas.every(delta => Math.abs(delta - 1 / 24) < 0.001));
    assert.equal(clock.events.size, 1);
  });
}

test('activity changes 24 → 30 → 24 immediately with one pending draw', () => {
  const { clock, frames, desired, scheduler } = harness();
  scheduler.setBudget({ fps: 24, interactionFPS: 30 });
  scheduler.start();
  clock.advance(1000);
  const idle = frames.length;
  desired.active = true;
  scheduler.refresh();
  clock.advance(1000);
  const active = frames.length - idle;
  desired.active = false;
  scheduler.refresh();
  clock.advance(1000);
  const returned = frames.length - idle - active;
  assert.ok(idle >= 23 && idle <= 25);
  assert.ok(active >= 29 && active <= 31);
  assert.ok(returned >= 23 && returned <= 25);
  assert.equal(clock.events.size, 1);
});

test('activity respects explicit interaction caps and a native pause', () => {
  const { clock, frames, desired, scheduler } = harness();
  desired.active = true;
  scheduler.setBudget({ fps: 15, interactionFPS: 15 });
  scheduler.start();
  clock.advance(1000);
  assert.ok(frames.length >= 14 && frames.length <= 16);
  scheduler.setBudget({ fps: 10, interactionFPS: 10 });
  const previous = frames.length;
  clock.advance(1000);
  assert.ok(frames.length - previous >= 9 && frames.length - previous <= 11);
  scheduler.setBudget({ paused: true, fps: 24, interactionFPS: 30 });
  const paused = frames.length;
  desired.active = false;
  scheduler.refresh();
  desired.active = true;
  scheduler.refresh();
  clock.advance(1000);
  assert.equal(frames.length, paused);
  assert.equal(clock.events.size, 0);
});

test('interaction limits cannot accelerate a background or reduced-motion cadence', () => {
  const { clock, frames, desired, scheduler } = harness(1000);
  desired.active = true;
  scheduler.setBudget({ fps: 24, interactionFPS: 30 });
  scheduler.start();
  clock.advance(3050);
  assert.equal(frames.length, 4);
  assert.ok(clock.wakes.frame <= 5);
});

test('a missed 24 fps deadline skips elapsed frames instead of drawing a catch-up burst', () => {
  const { clock, frames, scheduler } = harness();
  scheduler.setBudget({ fps: 24 });
  scheduler.start();
  clock.advance(100);
  const before = frames.length;
  clock.jump(600_000);
  clock.advance(20);
  assert.equal(frames.length, before + 1);
  assert.ok(frames.at(-1).delta <= 0.1);
  const resumed = frames.length;
  clock.advance(1000);
  assert.ok(frames.length - resumed >= 23 && frames.length - resumed <= 25);
});

const companionSource = readFileSync(new URL('../Wallpaper/companion/companion.js', import.meta.url), 'utf8');

function companionSection(start, end) {
  const from = companionSource.indexOf(start);
  const to = companionSource.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  return companionSource.slice(from, to);
}

function companionHarness() {
  const clock = createClock();
  const frames = [];
  const classes = new Set();
  const state = {
    activeElapsed: 0, thinking: false, pointer: null, pendingVoice: null, streamingVoice: false,
    currentAnchor: 0.43, morphs: {}, model: { morphTargetInfluences: [] }
  };
  const reducedMotion = { matches: false };
  const context = vm.createContext({
    ...talkingModule,
    THREE: { MathUtils: { clamp: (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value)) } },
    ALLOWED_EMOTIONS: new Set(['calm']),
    state,
    reducedMotion,
    showsCharacter: true,
    currentElapsed: () => state.activeElapsed,
    performance: { now: clock.now },
    clearTimeout() {},
    window: { setTimeout: () => 0, innerWidth: 1600, innerHeight: 1000 },
    speechBubble: { dataset: {}, classList: {
      contains: name => classes.has(name),
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name))
    } },
    bubbleText: { textContent: '' },
    normalizedPointer: event => event.point,
    relationship: { offended: false, level: 1, snubs: () => false },
    carry: { begin() {}, move() {}, release() {}, reset() {} },
    shake: { begin() {}, sample() {}, release: () => ({ peak: 0 }), reset() {} },
    endHover() {},
    chooseVariant: () => ({ style: 'plain' }),
    variety: { noteTouch() {}, chance: () => false },
    reportTouch() {}, showTouchPhrase() {}, postNative() {},
    groundAnchor: anchor => anchor,
    holdAnchor: anchor => { state.anchorHold = { anchor }; },
    springs: { anchor: { x: 0.43, v: 0 } },
    canvas: { hasPointerCapture: () => false },
    CAMERA_HEIGHT: 29,
    renderScheduler: null
  });
  vm.runInContext([
    companionSection('function renderInteractionActive()', 'function frameInterval()'),
    companionSection('// While a line is in the speech bubble', '// How she feels'),
    companionSection('function moveGrabbedPointer(', 'function spawnHoverNote(')
  ].join('\n'), context);
  const scheduler = createRenderScheduler({
    ...clock,
    interval: () => reducedMotion.matches ? 1000 : 1000 / 30,
    active: () => context.renderInteractionActive(),
    onFrame(timestamp, delta) {
      state.activeElapsed += delta;
      frames.push({ timestamp, delta });
      context.applyTalking(state.activeElapsed);
    }
  });
  context.renderScheduler = scheduler;
  scheduler.setBudget({ fps: 24, interactionFPS: 30 });
  scheduler.start();
  function countSecond(expected) {
    const before = frames.length;
    clock.advance(1000);
    const count = frames.length - before;
    assert.ok(Math.abs(count - expected) <= 1, `${count} draws instead of ${expected}`);
  }
  return { clock, frames, state, reducedMotion, context, scheduler, countSecond };
}

test('waiting for audio and thinking remain at 24 fps; WAV playback and stop switch promptly', () => {
  const { context, state, countSecond } = companionHarness();
  context.setThinking(true);
  countSecond(24);
  context.setThinking(false);
  context.showBubble('這一句要等聲音開始。', 'calm', null, { talk: false });
  assert.ok(state.pendingVoice);
  countSecond(24);
  context.startVoice({ text: '這一句現在真的開始播放。', duration: 10 });
  countSecond(30);
  context.stopVoice();
  countSecond(24);
});

test('text and WAV timings stop boosting after their actual end', () => {
  const { context, clock, state, countSecond } = companionHarness();
  context.startTalking('這是一段足夠長、會持續說話的測試文字。');
  countSecond(30);
  clock.advance(8000);
  assert.equal(context.renderInteractionActive(), false);
  countSecond(24);
  context.startVoice({ text: '短句', duration: 0.2 });
  clock.advance(500);
  assert.equal(state.talk, null);
  countSecond(24);
});

test('PCM playback, underrun, restart and cancellation follow audible speech', () => {
  const { context, state, countSecond } = companionHarness();
  context.startVoiceStream({ text: '這是一段持續播放的語音。' });
  countSecond(30);
  context.pauseVoiceStream();
  assert.equal(state.streamingVoice, true, 'the stream can remain open while its buffer is silent');
  countSecond(24);
  context.startVoiceStream({ text: '現在有新的音訊可以播放了。' });
  countSecond(30);
  context.stopVoice();
  countSecond(24);
});

test('a quick voice failure boosts only its text fallback; a late failure stays idle', () => {
  const { context, state, countSecond, clock } = companionHarness();
  context.showBubble('這是一段足夠長的文字備援回覆。', 'calm', null, { talk: false });
  context.voiceFailed();
  countSecond(30);
  context.setThinking(true);
  countSecond(24);
  context.setThinking(false);
  context.showBubble('這一句已經等待太久。', 'calm', null, { talk: false });
  clock.advance(3000);
  context.voiceFailed();
  assert.equal(state.talk, null);
  countSecond(24);
});

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  test(`only a real drag boosts to 30 fps, and ${type} returns to 24 fps`, () => {
    const { context, state, countSecond } = companionHarness();
    const pointer = { id: 1, zone: 'torso', dragging: false, startX: 0, startY: 0, startAnchor: 0.43, startWorldY: 0 };
    state.pointer = pointer;
    countSecond(24);
    const event = { pointerId: 1, clientX: 30, clientY: 0, point: { x: 0.5, y: 0.5 } };
    context.moveGrabbedPointer(pointer, event, state.activeElapsed);
    countSecond(30);
    context.finishPointer({ ...event, type });
    assert.equal(state.pointer, null);
    countSecond(24);
  });
}

test('voice activity cannot restart a stopped or paused renderer, or boost other layers', () => {
  const { context, state, clock, scheduler, reducedMotion, countSecond } = companionHarness();
  scheduler.stop();
  context.startVoiceStream({ text: '停止的畫面不會被我重新開啟。' });
  assert.equal(clock.events.size, 0);
  scheduler.start();
  scheduler.setBudget({ paused: true });
  context.startVoice({ text: '暫停時也不能繞過。', duration: 10 });
  assert.equal(clock.events.size, 0);
  scheduler.setBudget({ paused: false });
  context.showsCharacter = false;
  scheduler.refresh();
  countSecond(24);
  context.showsCharacter = true;
  reducedMotion.matches = true;
  scheduler.refresh();
  const before = clock.wakes.frame;
  clock.advance(2000);
  assert.ok(clock.wakes.frame - before <= 3);
  assert.equal(state.talk, null);
});

test('the desktop budget releases an active interaction before suspending it', () => {
  const source = readFileSync(new URL('../Wallpaper/companion/companion.js', import.meta.url), 'utf8');
  const from = source.indexOf('function startLoop()');
  const to = source.indexOf('function normalizedPointer(', from);
  const { scheduler, clock } = harness();
  const calls = [];
  const state = { initialized: true, lastModelElapsed: 10, pendingShake: {}, lastImpact: 1 };
  const activityFatigue = createActivityFatigue();
  activityFatigue.observe('dance', 0, 8);
  const context = vm.createContext({
    renderScheduler: scheduler,
    activityFatigue,
    performance: { now: clock.now },
    state,
    springDelta: 0.1,
    document: { hidden: false },
    finishPointer: (_event, options) => calls.push(['pointer', options.reset]),
    endHover: () => calls.push(['hover']),
    carry: { reset: () => calls.push(['carry']) },
    shake: { reset: () => calls.push(['shake']) }
  });
  vm.runInContext(source.slice(from, to), context);
  context.startLoop();
  clock.advance(2000);
  context.applyRenderBudget({ paused: true });
  const beforePause = activityFatigue.levelAt(2);
  assert.ok(beforePause > 0 && activityFatigue.levelAt(6) < beforePause);
  assert.equal(JSON.stringify(calls), JSON.stringify([['pointer', true], ['hover'], ['carry'], ['shake']]));
  assert.equal(state.lastModelElapsed, null);
  assert.equal(state.pendingShake, null);
  assert.equal(state.lastImpact, 0);
  assert.equal(clock.events.size, 0);
  context.document.hidden = true;
  context.applyRenderBudget({ paused: false });
  assert.equal(clock.events.size, 0);
  context.document.hidden = false;
  context.startLoop();
  assert.equal(clock.events.size, 1);
});
