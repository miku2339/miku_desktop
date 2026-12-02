import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { createCarry } from '../Wallpaper/companion/carry.js';

const companionSource = fs.readFileSync(new URL('../Wallpaper/companion/companion.js', import.meta.url), 'utf8');

function sourceFor(name) {
  const start = companionSource.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} must exist`);
  const body = companionSource.indexOf(') {', start) + 2;
  let depth = 0;
  for (let index = body; index < companionSource.length; index += 1) {
    if (companionSource[index] === '{') depth += 1;
    else if (companionSource[index] === '}') depth -= 1;
    if (depth === 0) return companionSource.slice(start, index + 1);
  }
  throw new Error(`Could not extract ${name}`);
}

function harness({ offended = false, scene = 'shibuya' } = {}) {
  const calls = {
    carryBegin: 0, carryMove: 0, carryRelease: 0, carryReset: 0,
    shakeReset: 0, pin: [], reactions: [], drag: []
  };
  const captures = new Set();
  const context = vm.createContext({
    THREE: { MathUtils: { clamp: (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value)) } },
    state: {
      interactive: true,
      activeScene: scene,
      currentAnchor: 0.3,
      anchorHold: null,
      pinnedAnchor: null,
      pointer: null,
      reaction: null,
      lookTarget: null,
      pendingShake: null,
      lastImpact: 0,
      carryStyle: null
    },
    roomGeometry: { clearForeground: [0.05, 0.64, 0.36, 0.34] },
    relationship: { offended, level: 1, snubs: () => false },
    springs: { anchor: { x: 0.3, v: 0 } },
    reducedMotion: { matches: false },
    renderScheduler: { refresh() {} },
    normalizedPointer: event => event.point,
    currentElapsed: () => 5,
    holdAnchor: null,
    carry: {
      begin: () => { calls.carryBegin += 1; },
      move: () => { calls.carryMove += 1; },
      release: () => { calls.carryRelease += 1; },
      reset: () => { calls.carryReset += 1; }
    },
    shake: {
      begin: () => {}, sample: () => {}, release: () => ({ peak: 0 }),
      reset: () => { calls.shakeReset += 1; }
    },
    endHover: () => {},
    showsCharacter: true,
    sleepState: { phase: 'awake' },
    touchGestures: { reset() {} },
    raycastCharacter: () => ({ zone: 'hand', side: '左' }),
    kick: () => {},
    projectedFaceAnchor: () => null,
    hasNativeBridge: () => true,
    chooseVariant: () => ({ style: 'plain' }),
    variety: { noteTouch: () => {}, chance: () => false },
    reportTouch: () => {},
    showTouchPhrase: () => {},
    postNative: payload => {
      if (payload.type === 'pin') calls.pin.push(payload.x);
      if (payload.type === 'drag') calls.drag.push(payload.active);
    },
    snubTouch: () => {},
    startReaction: type => {
      calls.reactions.push(type);
      context.holdAnchor(context.state.currentAnchor, 5, 12);
    },
    canvas: {
      setPointerCapture: id => captures.add(id),
      hasPointerCapture: id => captures.has(id),
      releasePointerCapture: id => captures.delete(id)
    },
    window: { innerWidth: 1600, innerHeight: 1000 },
    CAMERA_HEIGHT: 29,
    WAVE_GAP: 150,
    TOUCH_WAVE_GAP: 20
  });
  vm.runInContext([
    sourceFor('holdAnchor'),
    sourceFor('groundAnchor'),
    sourceFor('activePointerAnchor'),
    sourceFor('touchedSide'),
    sourceFor('handlePointerDown'),
    sourceFor('moveGrabbedPointer'),
    sourceFor('waveOrNod'),
    sourceFor('finishPointer'),
    'globalThis.api = { activePointerAnchor, groundAnchor, touchedSide, handlePointerDown, moveGrabbedPointer, finishPointer };'
  ].join('\n'), context);
  return { api: context.api, calls, context, captures };
}

function pointer() {
  return {
    id: 1,
    zone: 'hand',
    side: '左',
    startX: 100,
    startY: 100,
    startPointX: 0.3,
    startWorldY: -14.5,
    startAnchor: 0.3,
    started: 0,
    dragging: false,
    greeted: true
  };
}

test('double-click poses respect sleep and touch boundaries', () => {
  const { context, calls } = harness();
  const start = companionSource.indexOf("canvas.addEventListener('dblclick'");
  const end = companionSource.indexOf("canvas.addEventListener('pointerleave'", start);
  let doubleClick;
  context.canvas.addEventListener = (_, listener) => { doubleClick = listener; };
  vm.runInContext(companionSource.slice(start, end), context);
  function click(zone) {
    context.raycastCharacter = () => ({ zone, side: '右' });
    doubleClick({ clientX: 100, clientY: 100 });
  }
  click('chest');
  click('skirt');
  context.sleepState.phase = 'lying';
  click('head');
  context.sleepState.phase = 'awake';
  context.relationship.offended = true;
  click('head');
  context.relationship.offended = false;
  click('head');
  assert.deepEqual(calls.reactions, ['idolPose']);
});

test('another pointer cannot replace the capture or interfere with cancellation', () => {
  const { api, calls, context, captures } = harness();
  const press = id => api.handlePointerDown({
    button: 0, pointerId: id, clientX: 100, clientY: 100, point: { x: 0.3, y: 0.5 }
  });

  press(1);
  api.moveGrabbedPointer(context.state.pointer, { clientX: 101, clientY: 45, point: { x: 0.3, y: 0.3 } }, 5);
  press(2);
  api.finishPointer({ type: 'pointercancel', pointerId: 2 });
  assert.equal(context.state.pointer?.id, 1);
  assert.deepEqual([...captures], [1]);
  assert.deepEqual(calls.drag, [true]);
  assert.equal(calls.carryReset, 0);

  api.finishPointer({ type: 'pointercancel', pointerId: 1 });
  assert.equal(context.state.pointer, null);
  assert.deepEqual([...captures], []);
  assert.deepEqual(calls.drag, [true, false]);
  assert.equal(calls.carryReset, 1);
  assert.equal(calls.shakeReset, 1);
});

test('releasing at the last pointer position preserves the carry throw', () => {
  const { api, context } = harness();
  const held = { ...pointer(), zone: 'body' };
  context.state.pointer = held;
  context.carry = createCarry();
  context.currentElapsed = () => 1.03;
  const first = { clientX: 100, clientY: 72, point: { x: 0.3, y: 0.4 } };
  const last = { clientX: 100, clientY: 45, point: { x: 0.3, y: 0.3 } };
  api.moveGrabbedPointer(held, first, 1);
  api.moveGrabbedPointer(held, last, 1.02);

  const expected = createCarry();
  expected.begin({ pointerY: held.startWorldY, time: 1 });
  expected.move({ pointerY: -first.point.y * context.CAMERA_HEIGHT, time: 1 });
  expected.move({ pointerY: -last.point.y * context.CAMERA_HEIGHT, time: 1.02 });
  const released = expected.release({ time: 1.03 });

  api.finishPointer({ ...last, type: 'pointerup', pointerId: held.id });
  assert.deepEqual(context.carry.status(), released);
});

test('horizontal hand movement leads without starting carry', () => {
  const { api, calls, context } = harness();
  const held = pointer();
  api.moveGrabbedPointer(held, { clientX: 140, clientY: 104, point: { x: 0.4, y: 0.5 } }, 1);
  assert.equal(held.leading, true);
  assert.equal(held.dragging, false);
  assert.equal(calls.carryBegin, 0);
  assert.ok(Math.abs(context.state.anchorHold.anchor - 0.4) < 1e-12);
});

test('holding a hand freezes the root at pointer entry instead of continuing the interrupted walk', () => {
  const { api, context } = harness();
  const held = pointer();
  held.startAnchor = 0.34;
  context.state.pointer = held;
  context.state.anchorHold = { anchor: 0.57, until: 20, releaseEnd: 24 };
  assert.equal(api.activePointerAnchor(true, false, false), 0.34);
  assert.equal(api.activePointerAnchor(true, false, true), 0.57);
});

test('a crossed hand is identified by its bone instead of the opposite screen half', () => {
  const { api } = harness();
  assert.equal(api.touchedSide('右手首', 1), '右');
  assert.equal(api.touchedSide('左人指１', -1), '左');
  assert.equal(api.touchedSide('頭', 1), '左');
});

test('a clear upward pull still enters carry', () => {
  const { api, calls } = harness();
  const held = pointer();
  api.moveGrabbedPointer(held, { clientX: 102, clientY: 50, point: { x: 0.31, y: 0.35 } }, 1);
  assert.equal(held.leading, undefined);
  assert.equal(held.dragging, true);
  assert.equal(calls.carryBegin, 1);
  assert.equal(calls.carryMove, 1);
});

test('after leading sideways, reversing diagonally does not lift her', () => {
  const { api, calls, context } = harness();
  const held = pointer();
  context.state.pointer = held;
  api.moveGrabbedPointer(held, { clientX: 145, clientY: 100, point: { x: 0.41, y: 0.5 } }, 1);
  context.state.currentAnchor = 0.35;
  api.moveGrabbedPointer(held, { clientX: 105, clientY: 45, point: { x: 0.31, y: 0.35 } }, 2);
  api.finishPointer({ type: 'pointerup', pointerId: 1, clientX: 102, clientY: 42, point: { x: 0.3, y: 0.34 } });
  assert.equal(held.dragging, false);
  assert.equal(calls.carryBegin, 0);
  assert.deepEqual(calls.pin, [0.35]);
});

test('an offended relationship excludes hand leading', () => {
  const { api, calls } = harness({ offended: true });
  const held = pointer();
  api.moveGrabbedPointer(held, { clientX: 140, clientY: 104, point: { x: 0.4, y: 0.5 } }, 1);
  assert.equal(held.leading, undefined);
  assert.equal(held.dragging, true);
  assert.equal(calls.carryBegin, 1);
});

test('a hand tap shorter than 0.6 seconds still waves', () => {
  const { api, calls, context } = harness();
  const held = pointer();
  held.started = 4.5;
  held.greeted = false;
  context.state.pointer = held;
  api.finishPointer({
    type: 'pointerup', pointerId: 1, clientX: 100, clientY: 100, point: { x: 0.3, y: 0.5 }
  });
  assert.ok(5 - held.started < 0.6);
  assert.deepEqual(calls.reactions, ['wave']);
});

test('releasing a stationary hand hold stays at the interrupted position without waving or pinning', () => {
  const { api, calls, context } = harness();
  const held = pointer();
  context.state.pointer = held;
  context.state.currentAnchor = 0.35;
  context.state.anchorHold = { anchor: 0.65, until: 20, releaseEnd: 24 };
  api.finishPointer({
    type: 'pointerup', pointerId: 1, clientX: 100, clientY: 100, point: { x: 0.3, y: 0.5 }
  });
  assert.equal(held.dragging, false);
  assert.equal(held.leading, undefined);
  assert.deepEqual(calls.reactions, []);
  assert.equal(context.state.anchorHold.anchor, 0.35);
  assert.deepEqual(calls.pin, []);
});

test('release pins the reached position and discards the unfinished target without waving', () => {
  const { api, calls, context } = harness();
  const held = pointer();
  held.leading = true;
  context.state.pointer = held;
  context.state.currentAnchor = 0.37;
  context.springs.anchor.v = 0.2;
  context.state.anchorHold = { anchor: 0.6, until: 20, releaseEnd: 24 };
  api.finishPointer({
    type: 'pointerup', pointerId: 1, clientX: 220, clientY: 104, point: { x: 0.6, y: 0.5 }
  });
  assert.equal(context.state.pinnedAnchor, 0.37);
  assert.deepEqual(calls.pin, [0.37]);
  assert.deepEqual(calls.reactions, [], 'letting go of her hand is not a wave');
  assert.equal(context.state.anchorHold, null, 'the unfinished target is dropped');
  assert.equal(context.springs.anchor.v, 0, 'she does not slide after release');
});

test('body drag release pins the rendered position and clears horizontal spring momentum', () => {
  const { api, calls, context } = harness();
  const held = pointer();
  held.zone = 'torso';
  held.dragging = true;
  context.state.pointer = held;
  context.state.currentAnchor = 0.37;
  context.springs.anchor.v = 0.24;
  context.state.anchorHold = { anchor: 0.6, until: 20, releaseEnd: 24 };
  api.finishPointer({
    type: 'pointerup', pointerId: 1, clientX: 220, clientY: 104, point: { x: 0.6, y: 0.5 }
  });
  assert.equal(context.state.pinnedAnchor, 0.37);
  assert.deepEqual(calls.pin, [0.37]);
  assert.equal(context.state.anchorHold, null);
  assert.equal(context.springs.anchor.v, 0);
  assert.equal(calls.carryRelease, 1);
});

test('cancelled body drag resets carry and shake state instead of throwing or reacting later', () => {
  const { api, calls, context } = harness();
  const held = pointer();
  held.zone = 'torso';
  held.dragging = true;
  context.state.pointer = held;
  context.state.currentAnchor = 0.37;
  context.state.pendingShake = { peak: 0.9, at: 4 };
  context.state.lastImpact = 0.8;
  api.finishPointer({ type: 'pointercancel', pointerId: 1 });
  assert.equal(calls.carryRelease, 0);
  assert.equal(calls.carryReset, 1);
  assert.equal(calls.shakeReset, 1);
  assert.equal(context.state.pendingShake, null);
  assert.equal(context.state.lastImpact, 0);
});

test('room leading uses the clear-floor boundary for hold, pin and gait destination', () => {
  const { api, context } = harness({ scene: 'room' });
  const held = pointer();
  api.moveGrabbedPointer(held, { clientX: 500, clientY: 104, point: { x: 0.9, y: 0.5 } }, 1);
  assert.equal(context.state.anchorHold.anchor, 0.41);

  const reaction = { leading: held.leading, toAnchor: context.state.anchorHold.anchor };
  context.state.currentAnchor = 0.41;
  const led = reaction.leading && Math.abs(reaction.toAnchor - context.state.currentAnchor) > 0.012;
  assert.equal(led, false, 'walking stops at the same clamped target the model can reach');
  assert.equal(api.groundAnchor(0.9), 0.41);

  context.state.pointer = held;
  api.finishPointer();
  assert.equal(context.state.pinnedAnchor, 0.41);
});
