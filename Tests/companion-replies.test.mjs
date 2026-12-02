import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { createRelationship } from '../Wallpaper/companion/relationship.js';
import * as talkingModule from '../Wallpaper/companion/talking.js';

const companionSource = readFileSync(
  new URL('../Wallpaper/companion/companion.js', import.meta.url),
  'utf8'
);

function sourceSection(startMarker, endMarker) {
  const start = companionSource.indexOf(startMarker);
  const end = companionSource.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error(`Missing companion.js section: ${startMarker}`);
  return companionSource.slice(start, end);
}

const allowlistsSource = sourceSection('const ALLOWED_EMOTIONS', 'const CONTROLLED_BONES');
const talkingSource = sourceSection('// While a line is in the speech bubble', '// How she feels');
const replySource = sourceSection(
  'function applyReply(',
  '\n\nwindow.mikuCompanion = Object.freeze({'
);
const companionAPISource = sourceSection(
  'window.mikuCompanion = Object.freeze({',
  "\n\ndocument.body.classList.toggle('interaction-enabled'"
);

class FakeClassList {
  constructor() {
    this.values = new Set();
  }

  add(...names) {
    for (const name of names) this.values.add(name);
  }

  remove(...names) {
    for (const name of names) this.values.delete(name);
  }

  contains(name) {
    return this.values.has(name);
  }

  toggle(name, force) {
    if (force ?? !this.values.has(name)) this.values.add(name);
    else this.values.delete(name);
  }
}

function createHarness({ reduced = false } = {}) {
  let elapsed = 0;
  let nextTimer = 1;
  const reactionCalls = [];
  const vowelNames = ['あ', 'い', 'う', 'え', 'お'];
  const influences = vowelNames.map(() => 0);
  const state = {
    activeElapsed: 0,
    anchorHold: null,
    bubbleTimer: null,
    currentAnchor: 0.43,
    emotion: 'calm',
    forcedScene: null,
    interactive: true,
    loadedScenes: ['shibuya'],
    model: { morphTargetInfluences: influences },
    morphs: Object.fromEntries(vowelNames.map((name, index) => [name, index])),
    pinnedAnchor: null,
    pendingCallReply: null,
    pointer: null,
    previewElapsed: null,
    reaction: null,
    ready: true,
    callOverRequested: false,
    sceneSlotSeconds: 300,
    sunrise: 6,
    sunset: 18,
    talk: null,
    thinking: false,
    upset: { x: 0, v: 0, side: 1 }
  };
  state.bubbleHideAt = 0;
  state.pendingVoice = null;
  const timers = [];
  const reducedMotion = { matches: reduced };
  const speechBubble = {
    classList: new FakeClassList(),
    dataset: {}
  };
  const bubbleText = { textContent: '' };
  const relationship = createRelationship();
  const dailyResult = { arrived: false, calling: null };

  const context = vm.createContext({
    THREE: {
      MathUtils: {
        clamp: (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value))
      }
    },
    bubbleText,
    carry: { reset() {} },
    chooseVariant: () => ({ flip: 1 }),
    clearTimeout() {},
    document: { body: { classList: new FakeClassList() } },
    dailyResult,
    endHover() {},
    finishPointer() {},
    hitTest() {},
    HOVER_PHRASES: { 'zh-Hant': {} },
    normalizeHour: value => value,
    performance: { now: () => elapsed * 1000 },
    reducedMotion,
    relationship,
    renderState() {},
    renderScheduler: { refresh() {} },
    resetMorphs: () => influences.fill(0),
    showsCharacter: true,
    speechBubble,
    state,
    status: () => ({
      emotion: state.emotion,
      reaction: state.reaction?.type ?? null
    }),
    updateCharacterBounds() {},
    variety: { chance: () => false },
    window: {
      mikuCompanion: null,
      setTimeout: (callback, ms) => {
        timers.push(ms);
        return nextTimer++;
      }
    }
  });

  Object.assign(context, talkingModule);
  context.currentElapsed = () => elapsed;
  context.startReaction = (type, options = {}) => {
    reactionCalls.push({ type, options });
    state.reaction = {
      type,
      touch: Boolean(options.touch),
      variant: options.variant ?? null
    };
    return true;
  };

  vm.runInContext(allowlistsSource, context, { filename: 'companion.js#allowlists' });
  vm.runInContext(
    `${talkingSource}\nglobalThis.__talking = { startTalking, applyTalking, setThinking };`,
    context,
    { filename: 'companion.js#talking' }
  );
  vm.runInContext(replySource, context, { filename: 'companion.js#reply' });
  vm.runInContext(companionAPISource, context, { filename: 'companion.js#api' });

  return {
    api: context.window.mikuCompanion,
    bubbleText,
    dailyResult,
    influences,
    reactionCalls,
    reducedMotion,
    setElapsed(value) {
      elapsed = value;
      state.activeElapsed = value;
    },
    speechBubble,
    state,
    talking: context.__talking,
    timers
  };
}

function mouthIsClosed(influences) {
  return influences.every(value => value === 0);
}

test('reduced motion prevents talking morphs from starting', () => {
  const harness = createHarness({ reduced: true });
  harness.talking.startTalking('這是一段測試文字');
  harness.setElapsed(0.2);
  harness.talking.applyTalking(0.2);

  assert.equal(mouthIsClosed(harness.influences), true);
  assert.equal(harness.state.talk, null);
});

test('enabling reduced motion during a reply stops further talking morphs', () => {
  const harness = createHarness();
  harness.talking.startTalking('這是一段測試文字');
  harness.setElapsed(0.1);
  harness.talking.applyTalking(0.1);
  assert.equal(mouthIsClosed(harness.influences), false);

  harness.influences.fill(0);
  harness.reducedMotion.matches = true;
  harness.setElapsed(0.2);
  harness.talking.applyTalking(0.2);

  assert.equal(mouthIsClosed(harness.influences), true);
  assert.equal(harness.state.talk, null);
});

test('a failed request cannot resume the previous reply mouth movement', () => {
  const harness = createHarness();
  harness.talking.startTalking('這是一段足夠長、仍未說完的回覆文字');
  harness.setElapsed(0.05);
  harness.talking.setThinking(true);
  harness.setElapsed(0.1);
  harness.talking.setThinking(false);
  harness.influences.fill(0);
  harness.setElapsed(0.2);
  harness.talking.applyTalking(0.2);

  assert.equal(harness.speechBubble.classList.contains('visible'), false);
  assert.equal(mouthIsClosed(harness.influences), true);
  assert.equal(harness.state.talk, null);
});

test('resetting memory clears reply reaction, emotion, bubble and mouth state', () => {
  const harness = createHarness();
  harness.api.receiveReply({ emotion: 'pout', action: 'pout', text: '哼哼哼' });
  harness.setElapsed(0.2);
  harness.talking.applyTalking(0.2);

  harness.api.setRelationship({
    reset: true,
    friendship: 30,
    offended: false,
    strikesToday: 0
  });

  assert.deepEqual(
    {
      bubbleVisible: harness.speechBubble.classList.contains('visible'),
      emotion: harness.state.emotion,
      mouthClosed: mouthIsClosed(harness.influences),
      reaction: harness.state.reaction?.type ?? null,
      talk: harness.state.talk,
      thinking: harness.state.thinking
    },
    {
      bubbleVisible: false,
      emotion: 'calm',
      mouthClosed: true,
      reaction: null,
      talk: null,
      thinking: false
    }
  );
});

test('ordinary relationship sync keeps the current reply speaking', () => {
  const harness = createHarness();
  harness.api.receiveReply({ emotion: 'happy', action: 'idle', text: '很高興見到你！' });
  const activeTalk = harness.state.talk;

  harness.api.setRelationship({
    reset: false,
    friendship: 45,
    offended: false,
    strikesToday: 0
  });

  assert.equal(harness.state.talk, activeTalk);
  assert.equal(harness.speechBubble.classList.contains('visible'), true);
  assert.equal(harness.state.emotion, 'happy');
});

test('a reply is delayed only while an explicit call-over is still approaching', () => {
  const ordinary = createHarness();
  ordinary.api.receiveReply({ emotion: 'happy', action: 'idle', text: '普通回覆' });
  assert.equal(ordinary.speechBubble.classList.contains('visible'), true);

  const called = createHarness();
  called.state.callOverRequested = true;
  called.dailyResult.calling = 'walking';
  called.api.receiveReply({ emotion: 'happy', action: 'wave', text: '行近先講' });

  assert.equal(called.speechBubble.classList.contains('visible'), false);
  assert.equal(JSON.stringify(called.state.pendingCallReply), JSON.stringify({ emotion: 'happy', action: 'wave', text: '行近先講' }));
  assert.equal(called.state.reaction, null);

  const returning = createHarness();
  returning.state.callOverRequested = true;
  returning.dailyResult.calling = 'returning';
  returning.api.receiveReply({ emotion: 'happy', action: 'wave', text: '返途中回覆' });

  assert.equal(returning.speechBubble.classList.contains('visible'), true);
  assert.equal(returning.state.pendingCallReply, null);
  assert.equal(returning.state.reaction?.type, 'wave');
});

test('every supported reply action routes to its intended reaction', () => {
  const routes = new Map([
    ['wave', 'wave'],
    ['nod', 'hello'],
    ['bow', 'bow'],
    ['shakeHead', 'shakeHead'],
    ['laugh', 'laugh'],
    ['clap', 'clap'],
    ['cheer', 'cheer'],
    ['shy', 'shy'],
    ['sad', 'sad'],
    ['pout', 'pout'],
    ['surprised', 'surprised'],
    ['think', 'think'],
    ['dance', 'dance'],
    ['idolPose', 'idolPose'],
    ['yawn', 'yawn'],
    ['stretch', 'stretch'],
    ['rest', 'rest'],
    ['idle', null]
  ]);

  for (const [action, expectedReaction] of routes) {
    const harness = createHarness();
    harness.api.receiveReply({ emotion: 'calm', action, text: '好。' });
    assert.equal(
      harness.state.reaction?.type ?? null,
      expectedReaction,
      `${action} should route to ${expectedReaction ?? 'no reaction'}`
    );
  }
});

test('she waves once for hello, then nods instead of waving again and again', () => {
  const harness = createHarness();
  harness.setElapsed(10);
  harness.api.receiveReply({ emotion: 'happy', action: 'wave', text: '嗨！' });
  assert.equal(harness.state.reaction?.type, 'wave');
  harness.setElapsed(40);
  harness.api.receiveReply({ emotion: 'happy', action: 'wave', text: '對呀！' });
  assert.equal(harness.state.reaction?.type, 'hello', 'a second wave half a minute later is a nod');
  harness.setElapsed(10 + 151);
  harness.api.receiveReply({ emotion: 'happy', action: 'wave', text: '掰掰～' });
  assert.equal(harness.state.reaction?.type, 'wave', 'a while later she can wave again');
});

test('offended cheerful replies do not replace an active touch reaction', () => {
  for (const action of ['clap', 'laugh', 'dance', 'shy']) {
    const harness = createHarness();
    harness.api.setRelationship({ friendship: 30, offended: true, strikesToday: 1 });
    const touchReaction = { type: 'headPat', touch: true, variant: null };
    harness.state.reaction = touchReaction;

    harness.api.receiveReply({ emotion: 'happy', action, text: '好。' });

    assert.equal(harness.state.reaction, touchReaction, `${action} replaced the touch reaction`);
    assert.equal(harness.reactionCalls.length, 0, `${action} started while offended`);
  }
});

test('reply gestures never open a second line of dialogue', () => {
  const gestures = [
    'bow', 'shakeHead', 'laugh', 'clap', 'cheer', 'shy', 'sad', 'pout',
    'surprised', 'think', 'dance', 'idolPose', 'yawn'
  ];

  for (const action of gestures) {
    const harness = createHarness();
    harness.api.receiveReply({ emotion: 'calm', action, text: '好。' });
    assert.equal(harness.state.reaction?.variant?.talk, false, `${action} may speak over the reply`);
  }
});

test('a reply read aloud waits for the audio before moving her mouth', () => {
  const harness = createHarness();
  harness.api.receiveReply({ emotion: 'happy', action: 'idle', text: '辛苦晒～我陪你', voiced: true });
  assert.equal(harness.speechBubble.classList.contains('visible'), true);
  assert.equal(harness.state.talk, null);
  harness.setElapsed(1.5);
  harness.talking.applyTalking(1.5);
  assert.equal(mouthIsClosed(harness.influences), true, 'the mouth stays still while the audio is generated');

  harness.api.startVoice({ text: '辛苦晒～我陪你', duration: 3 });
  assert.equal(harness.state.talk.start, 1.5);
  assert.equal(harness.state.talk.end, 4.5);
  harness.setElapsed(1.6);
  harness.talking.applyTalking(1.6);
  assert.equal(mouthIsClosed(harness.influences), false, 'the mouth moves once the audio plays');
});

test('her mouth follows the whole audio, not the 8 s text limit', () => {
  const harness = createHarness();
  harness.api.receiveReply({ emotion: 'calm', action: 'idle', text: '短句', voiced: true });
  harness.api.startVoice({ text: '短句', duration: 12 });
  harness.influences.fill(0);
  harness.setElapsed(11.9);
  harness.talking.applyTalking(11.9);
  assert.notEqual(harness.state.talk, null);
  harness.setElapsed(12.4);
  harness.talking.applyTalking(12.4);
  assert.equal(harness.state.talk, null, 'it stops right after the audio ends');
});

test('the bubble stays up until the audio has finished', () => {
  const harness = createHarness();
  harness.api.receiveReply({ emotion: 'calm', action: 'idle', text: '好', voiced: true });
  harness.api.startVoice({ text: '好', duration: 20 });
  assert.ok(harness.timers.at(-1) >= 21500, `bubble hides after ${harness.timers.at(-1)} ms`);
});

test('stopping the audio closes her mouth', () => {
  const harness = createHarness();
  harness.api.receiveReply({ emotion: 'calm', action: 'idle', text: '這是一段會被打斷的回覆', voiced: true });
  harness.api.startVoice({ text: '這是一段會被打斷的回覆', duration: 5 });
  harness.api.stopVoice();
  harness.influences.fill(0);
  harness.setElapsed(0.2);
  harness.talking.applyTalking(0.2);
  assert.equal(mouthIsClosed(harness.influences), true);
});

test('a voice that fails at once falls back to text timing; a late failure does not', () => {
  const quick = createHarness();
  quick.api.receiveReply({ emotion: 'calm', action: 'idle', text: '連唔到語音', voiced: true });
  quick.setElapsed(0.5);
  quick.api.voiceFailed();
  assert.equal(quick.state.talk?.voiced, false);

  const late = createHarness();
  late.api.receiveReply({ emotion: 'calm', action: 'idle', text: '生成太耐', voiced: true });
  late.setElapsed(9);
  late.api.voiceFailed();
  assert.equal(late.state.talk, null);
});

test('replies that are not read aloud still talk straight away', () => {
  const harness = createHarness();
  harness.api.receiveReply({ emotion: 'calm', action: 'idle', text: '冇語音' });
  assert.equal(harness.state.talk?.voiced, false);
});

test('reduced motion keeps her mouth still even with audio', () => {
  const harness = createHarness({ reduced: true });
  harness.api.receiveReply({ emotion: 'calm', action: 'idle', text: '安靜', voiced: true });
  harness.api.startVoice({ text: '安靜', duration: 2 });
  assert.equal(harness.state.talk, null);
});

test('a reply held while she walks over keeps talking if its audio already started', () => {
  const harness = createHarness();
  harness.state.callOverRequested = true;
  harness.dailyResult.calling = 'walking';
  harness.api.receiveReply({ emotion: 'happy', action: 'idle', text: '我嚟喇', voiced: true });
  harness.api.startVoice({ text: '我嚟喇', duration: 4 });
  const playing = harness.state.talk;

  harness.dailyResult.calling = 'returning';
  harness.api.receiveReply(harness.state.pendingCallReply);
  assert.equal(harness.state.talk, playing);
});

test('finishing the model reply preserves audio already streaming', () => {
  const harness = createHarness();
  harness.talking.setThinking(true);
  harness.api.startVoiceStream({ text: '我先陪你坐一下。' });
  const playing = harness.state.talk;
  harness.setElapsed(3);
  harness.talking.setThinking(false);
  harness.api.receiveReply({ emotion: 'gentle', action: 'idle', text: '我先陪你坐一下。慢慢說就好。', voiced: true });
  assert.equal(harness.state.talk, playing);
  assert.equal(harness.state.pendingVoice, null);
  harness.influences.fill(0);
  harness.talking.applyTalking(3.2);
  assert.equal(mouthIsClosed(harness.influences), false);
});

test('a final bubble never re-arms text mouth timing after streamed audio', () => {
  for (const paused of [false, true]) {
    const harness = createHarness();
    harness.api.startVoiceStream({ text: '這段語音還沒結束。' });
    if (paused) harness.api.pauseVoiceStream();
    harness.setElapsed(5);
    harness.api.receiveReply({ emotion: 'calm', action: 'idle', text: '這段語音還沒結束。', voiced: true });
    harness.setElapsed(5.1);
    harness.api.voiceFailed();
    assert.equal(harness.state.pendingVoice, null);
    assert.equal(harness.state.talk, null);
    assert.equal(harness.state.streamingVoice, false);
  }
});
