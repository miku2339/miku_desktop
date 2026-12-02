import * as THREE from './vendor/three.module.js';

// Hair and skirt follow-through without a physics engine.
//
// Each chain hangs from a root that moves with her body. When the root moves, the rest of
// the chain is left a little behind (inertia) and springs back, so twintails trail as she
// walks, swing forward when she stops, and the skirt hem sways and settles. The first bone
// of each chain stays under the hand-made animation; only the bones below it are moved.

const FULLWIDTH_DIGITS = '１２３４５６７８９';
const SETTINGS = {
  // frequency (Hz), damping ratio, how far the tip is left behind per unit moved,
  // reach (world units → radians) and the largest swing (radians).
  hair: { frequency: 0.9, damping: 0.24, inertia: 1, reach: 2.4, limit: 0.42 },
  skirt: { frequency: 1.8, damping: 0.42, inertia: 1, reach: 7, limit: 0.16 }
};
// A root that jumps further than this in one frame was moved, not swung (scene change,
// waking up in bed, dragging to another screen): start the chain at rest again.
const TELEPORT = 2.5;
const MAX_STEP = 1 / 60;

/** Hair tails (左髪１…) and skirt columns (スカート_ring_column) present in the model. */
export function findChains(bones) {
  const chains = [];
  for (const side of ['左', '右']) {
    const list = [];
    for (const digit of FULLWIDTH_DIGITS) {
      const bone = bones.get(`${side}髪${digit}`);
      if (!bone) break;
      list.push(bone);
    }
    if (list.length >= 3) chains.push({ kind: 'hair', bones: list });
  }
  for (let column = 0; bones.has(`スカート_0_${column}`); column += 1) {
    const list = [];
    for (let ring = 0; bones.has(`スカート_${ring}_${column}`); ring += 1) list.push(bones.get(`スカート_${ring}_${column}`));
    if (list.length >= 2) chains.push({ kind: 'skirt', bones: list });
  }
  return chains;
}

export function createSecondaryMotion({ bones, chains = findChains(bones) } = {}) {
  const states = chains.map(chain => ({
    ...chain,
    settings: SETTINGS[chain.kind],
    offset: new THREE.Vector2(),
    velocity: new THREE.Vector2(),
    previous: null,
    // Spread the swing down the chain, more towards the tip.
    shares: (() => {
      const moving = chain.bones.length - 1;
      const total = (moving * (moving + 1)) / 2;
      return Array.from({ length: moving }, (_, index) => (index + 1) / total);
    })()
  }));
  const skirtCenter = new THREE.Vector3();
  const root = new THREE.Vector3();
  const outward = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const localAxis = new THREE.Vector3();
  const parentQuaternion = new THREE.Quaternion();
  const turn = new THREE.Quaternion();

  function reset() {
    for (const state of states) {
      state.offset.set(0, 0);
      state.velocity.set(0, 0);
      state.previous = null;
    }
  }

  function integrate(state, delta) {
    const { frequency, damping } = state.settings;
    const omega = 2 * Math.PI * frequency;
    let remaining = delta;
    while (remaining > 1e-6) {
      const step = Math.min(MAX_STEP, remaining);
      remaining -= step;
      for (const key of ['x', 'y']) {
        const accel = -omega * omega * state.offset[key] - 2 * damping * omega * state.velocity[key];
        state.velocity[key] += accel * step;
        state.offset[key] += state.velocity[key] * step;
      }
    }
  }

  /** Call once per frame after the body is posed; `delta` is the animation time step in seconds. */
  function apply(model, delta) {
    if (!states.length) return;
    model.updateMatrixWorld(true);
    const skirts = states.filter(state => state.kind === 'skirt');
    if (skirts.length) {
      skirtCenter.set(0, 0, 0);
      for (const state of skirts) skirtCenter.add(state.bones[0].getWorldPosition(root));
      skirtCenter.multiplyScalar(1 / skirts.length);
    }

    for (const state of states) {
      const { settings } = state;
      state.bones[0].getWorldPosition(root);
      if (state.previous) {
        const dx = root.x - state.previous.x;
        const dz = root.z - state.previous.z;
        if (Math.hypot(dx, dz, root.y - state.previous.y) > TELEPORT || !(delta >= 0) || delta > 0.25) {
          state.offset.set(0, 0);
          state.velocity.set(0, 0);
        } else if (delta > 0) {
          // The tip stays where it was while the root moves on, then springs after it.
          state.offset.x -= dx * settings.inertia;
          state.offset.y -= dz * settings.inertia;
          integrate(state, delta);
        }
      } else {
        state.previous = new THREE.Vector3();
      }
      state.previous.copy(root);

      // Swing direction in the ground plane, in world units of tip travel.
      let swingX = state.offset.x;
      let swingZ = state.offset.y;
      if (state.kind === 'skirt') {
        // A skirt panel can flare out or sway sideways, never fold in through her legs.
        outward.set(root.x - skirtCenter.x, 0, root.z - skirtCenter.z);
        if (outward.lengthSq() > 1e-8) {
          outward.normalize();
          const radial = swingX * outward.x + swingZ * outward.z;
          if (radial < 0) {
            swingX -= outward.x * radial;
            swingZ -= outward.z * radial;
          }
        }
      }
      let angle = Math.hypot(swingX, swingZ) / settings.reach;
      if (angle < 1e-4) continue;
      angle = Math.min(angle, settings.limit);
      // Rotating about (swing × up) moves a hanging tip towards the swing direction.
      axis.set(-swingZ, 0, swingX).normalize();

      for (let index = 1; index < state.bones.length; index += 1) {
        const bone = state.bones[index];
        if (!bone.parent) continue;
        bone.parent.getWorldQuaternion(parentQuaternion);
        localAxis.copy(axis).applyQuaternion(parentQuaternion.invert());
        turn.setFromAxisAngle(localAxis, angle * state.shares[index - 1]);
        bone.quaternion.premultiply(turn);
      }
    }
  }

  function status() {
    return states.map(state => ({ kind: state.kind, bones: state.bones.length, offset: state.offset.toArray() }));
  }

  return { apply, reset, status, chainCount: states.length };
}
