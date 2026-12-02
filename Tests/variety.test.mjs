import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createActivityFatigue,
  createRoutine,
  createVariety,
  idleContextWeights,
  mulberry32
} from '../Wallpaper/companion/variety.js';

function observeDance(fatigue, duration, fps, totalDuration = duration) {
  fatigue.observe('dance', 0, totalDuration);
  for (let frame = 1; frame <= duration * fps; frame += 1) {
    const time = frame / fps;
    fatigue.observe('dance', time, Math.max(0, totalDuration - time));
  }
}

test('pick never repeats the previous choice for the same key', () => {
  const variety = createVariety(mulberry32(7));
  let previous = null;
  for (let index = 0; index < 200; index += 1) {
    const choice = variety.pick('poke', ['wink', 'surprised', 'pout', 'flustered']);
    assert.notEqual(choice, previous);
    previous = choice;
  }
});

test('pick respects weights', () => {
  const variety = createVariety(mulberry32(3));
  const counts = { a: 0, b: 0, c: 0 };
  for (let index = 0; index < 3000; index += 1) counts[variety.pick(`k${index}`, ['a', 'b', 'c'], { a: 8 })] += 1;
  assert.ok(counts.a > counts.b * 3 && counts.a > counts.c * 3);
});

test('line uses every phrase before repeating and never repeats back to back', () => {
  const variety = createVariety(mulberry32(11));
  const lines = ['one', 'two', 'three', 'four'];
  let previous = null;
  for (let round = 0; round < 25; round += 1) {
    const seen = new Set();
    for (let index = 0; index < lines.length; index += 1) {
      const line = variety.line('k', lines);
      assert.notEqual(line, previous);
      seen.add(line);
      previous = line;
    }
    assert.equal(seen.size, lines.length);
  }
});

test('mood rises with repeated touches and fades after 30 seconds', () => {
  const variety = createVariety(mulberry32(5));
  assert.equal(variety.mood(0), 0);
  for (let index = 0; index < 8; index += 1) variety.noteTouch(index);
  assert.ok(variety.mood(8) > 0.9);
  assert.equal(variety.mood(60), 0);
});

test('routine is stable for a seed, differs across seeds and never loops back to a fixed cycle', () => {
  const a = createRoutine({ seed: 1 });
  const b = createRoutine({ seed: 1 });
  const c = createRoutine({ seed: 2 });
  const names = routine => Array.from({ length: 300 }, (_, index) => routine.behaviorAt(index * 2).name).join(',');
  assert.equal(names(a), names(b));
  assert.notEqual(names(a), names(c));
  const timeline = Array.from({ length: 600 }, (_, index) => a.behaviorAt(index).name);
  assert.notEqual(timeline.slice(0, 150).join(), timeline.slice(150, 300).join());
});

test('routine walks connect: each walk starts where she last stood, within the screen range', () => {
  const routine = createRoutine({ seed: 42, minAnchor: 0.2, maxAnchor: 0.64, startAnchor: 0.22 });
  let anchor = 0.22;
  for (let time = 0; time < 1500; time += 0.5) {
    const behavior = routine.behaviorAt(time);
    if (behavior.name === 'walk') {
      assert.ok(Math.abs(behavior.fromAnchor - anchor) < 1e-9, `walk at ${time} starts at ${behavior.fromAnchor}, expected ${anchor}`);
      assert.ok(behavior.toAnchor >= 0.2 && behavior.toAnchor <= 0.64);
      if (behavior.progress > 0.99) anchor = behavior.toAnchor;
    } else {
      const resting = routine.restingAnchorAt(time);
      if (Math.abs(resting - anchor) > 1e-9) anchor = resting; // finished a walk between samples
    }
  }
});

test('routine mixes all idle actions', () => {
  const routine = createRoutine({ seed: 9 });
  const seen = new Set();
  for (let time = 0; time < 3000; time += 1) seen.add(routine.behaviorAt(time).name);
  for (const name of ['idle', 'walk', 'lookAround', 'hum', 'wave', 'stretch', 'rest-standing']) assert.ok(seen.has(name), name);
});

test('time and weather decide the situational idle actions', () => {
  const seen = contextWeights => {
    const routine = createRoutine({ seed: 4242, contextWeights });
    const names = new Set();
    for (let time = 0; time < 6000; time += 1) names.add(routine.behaviorAt(time).name);
    return names;
  };
  const daytime = seen(() => ({}));
  for (const name of ['dance', 'think', 'tidyHair', 'cheer', 'bored', 'yawn']) assert.ok(daytime.has(name), name);
  for (const name of ['doze', 'shiver', 'skyLook']) assert.ok(!daytime.has(name), `${name} without a reason`);
  const snowyNight = seen(() => ({ doze: 1.6, shiver: 1.6, skyLook: 1.3 }));
  for (const name of ['doze', 'shiver', 'skyLook']) assert.ok(snowyNight.has(name), name);
});

test('new idle actions get a style and a duration in range', () => {
  const routine = createRoutine({ seed: 99 });
  const styles = { dance: new Set(), think: new Set() };
  for (let time = 0; time < 8000; time += 1) {
    const behavior = routine.behaviorAt(time);
    if (styles[behavior.name]) styles[behavior.name].add(behavior.variant.style);
    if (behavior.name === 'dance') assert.ok(behavior.duration >= 6.5 && behavior.duration <= 8.5);
  }
  assert.deepEqual([...styles.dance].sort(), ['idol', 'sway', 'twirl']);
  assert.deepEqual([...styles.think].sort(), ['idea', 'plain']);
});

test('activity fatigue accumulates by danced time and is stable across frame rates', () => {
  const sampledAt60Fps = createActivityFatigue();
  observeDance(sampledAt60Fps, 8, 60);
  assert.equal(sampledAt60Fps.levelAt(8), 1);

  const sampledAt12Fps = createActivityFatigue();
  observeDance(sampledAt12Fps, 4, 12, 8);
  assert.ok(Math.abs(sampledAt12Fps.levelAt(4) - 0.5) < 1e-9);

  const sampledAt60FpsHalfway = createActivityFatigue();
  observeDance(sampledAt60FpsHalfway, 4, 60, 8);
  assert.ok(Math.abs(sampledAt60FpsHalfway.levelAt(4) - sampledAt12Fps.levelAt(4)) < 1e-9);
});

test('activity fatigue does not count a covered dance and recovers after its expected end', () => {
  const covered = createActivityFatigue();
  covered.observe('dance', 0, 8);
  covered.observe('idle', 2);
  const whenCovered = covered.levelAt(2);
  assert.ok(Math.abs(whenCovered - 0.25) < 1e-9);
  assert.ok(covered.levelAt(4) < whenCovered);
  covered.observe('dance', 4, 4);
  covered.observe('dance', 4.05, 3.95);
  assert.ok(covered.levelAt(4.05) > covered.levelAt(4));

  const projected = createActivityFatigue();
  observeDance(projected, 4, 20, 6);
  const atLastFrame = projected.levelAt(4);
  assert.ok(projected.levelAt(5.9) > atLastFrame);
  const atExpectedEnd = projected.levelAt(6);
  assert.ok(projected.levelAt(7) < atExpectedEnd);
  assert.equal(projected.levelAt(200), 0);
});

test('resting recovers activity fatigue faster than ordinary activity', () => {
  const ordinary = createActivityFatigue();
  observeDance(ordinary, 8, 20);
  ordinary.observe('idle', 8);

  const resting = createActivityFatigue();
  observeDance(resting, 8, 20);
  resting.observe('rest-standing', 8, 9);

  assert.ok(resting.levelAt(12) < ordinary.levelAt(12));
  assert.equal(resting.levelAt(17), 0);
  assert.equal(ordinary.levelAt(128), 0);
});

test('routine samples context weights only when an action starts after the idle gap', () => {
  let useCurrentContext = false;
  let samples = 0;
  const routine = createRoutine({
    seed: 7,
    contextWeights: () => {
      samples += 1;
      return useCurrentContext ? { dance: 1e12, walk: 0 } : { walk: 1e12, dance: 0 };
    }
  });

  assert.equal(routine.behaviorAt(0).name, 'idle');
  assert.equal(routine.behaviorAt(1).name, 'idle');
  assert.equal(routine.restingAnchorAt(1), 0.22);
  assert.equal(samples, 0);

  useCurrentContext = true;
  assert.equal(routine.behaviorAt(6).name, 'dance');
  assert.equal(samples, 1);
});

test('idle context weights keep the established late-night and weather choices', () => {
  assert.deepEqual(idleContextWeights(23, 'snow'), {
    doze: 1.6,
    yawn: 1.5,
    cheer: 0.5,
    dance: 0.5,
    'rest-standing': 1,
    sneeze: 0.9,
    shiver: 1.6,
    skyLook: 1.3
  });
});

test('dancing makes the next idle action favor rest, then enough rest restores the seeded distribution', () => {
  const fatigue = createActivityFatigue();
  const baselineWeights = idleContextWeights(12, 'clear', fatigue.levelAt(0));
  observeDance(fatigue, 8, 20);
  const dancedWeights = idleContextWeights(12, 'clear', fatigue.levelAt(8));
  fatigue.observe('rest-standing', 8, 9);
  const recoveredWeights = idleContextWeights(12, 'clear', fatigue.levelAt(17));

  function countFirstRests(weights) {
    let rests = 0;
    for (let seed = 1; seed <= 240; seed += 1) {
      const routine = createRoutine({ seed, contextWeights: () => weights });
      let firstAction = null;
      for (let step = 0; step <= 240 && firstAction === null; step += 1) {
        const name = routine.behaviorAt(5 + step * 0.05).name;
        if (name !== 'idle') firstAction = name;
      }
      assert.notEqual(firstAction, null, `seed ${seed}`);
      if (firstAction === 'rest-standing') rests += 1;
    }
    return rests;
  }

  const baselineRests = countFirstRests(baselineWeights);
  const dancedRests = countFirstRests(dancedWeights);
  const recoveredRests = countFirstRests(recoveredWeights);
  assert.ok(baselineRests > 0);
  assert.ok(dancedRests > baselineRests * 5, `${dancedRests} dance-fatigued rests vs ${baselineRests} baseline rests`);
  assert.equal(recoveredRests, baselineRests);
});
