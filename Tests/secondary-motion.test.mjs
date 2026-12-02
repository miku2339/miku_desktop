import assert from 'node:assert/strict';
import test from 'node:test';

import * as THREE from '../Wallpaper/companion/vendor/three.module.js';
import { createSecondaryMotion, findChains } from '../Wallpaper/companion/secondary-motion.js';

// A head with a twintail hanging straight down, and a two-column skirt (front and back).
function rig() {
  const model = new THREE.Object3D();
  const head = new THREE.Bone(); head.name = '頭'; head.position.set(0, 10, 0); model.add(head);
  const bones = new Map([['頭', head]]);
  let parent = head;
  for (const [index, digit] of ['１', '２', '３', '４'].entries()) {
    const bone = new THREE.Bone(); bone.name = `左髪${digit}`;
    bone.position.set(index === 0 ? 1 : 0, index === 0 ? 0 : -2, 0);
    parent.add(bone); bones.set(bone.name, bone); parent = bone;
  }
  const hips = new THREE.Bone(); hips.name = '下半身'; hips.position.set(0, 6, 0); model.add(hips); bones.set('下半身', hips);
  for (const [column, z] of [[0, 1], [1, -1]]) {
    let ringParent = hips;
    for (let ring = 0; ring < 3; ring += 1) {
      const bone = new THREE.Bone(); bone.name = `スカート_${ring}_${column}`;
      bone.position.set(0, ring === 0 ? 0 : -1, ring === 0 ? z : 0);
      ringParent.add(bone); bones.set(bone.name, bone); ringParent = bone;
    }
  }
  model.updateMatrixWorld(true);
  const rest = new Map([...bones.values()].map(bone => [bone, bone.quaternion.clone()]));
  const resetPose = () => { for (const [bone, q] of rest) bone.quaternion.copy(q); };
  return { model, bones, resetPose };
}

const tip = (bones, name) => bones.get(name).getWorldPosition(new THREE.Vector3());

test('finds hair tails and skirt columns', () => {
  const { bones } = rig();
  const chains = findChains(bones);
  assert.deepEqual(chains.map(chain => [chain.kind, chain.bones.length]), [['hair', 4], ['skirt', 3], ['skirt', 3]]);
});

test('hair trails behind as she moves, swings past, then settles', () => {
  const { model, bones, resetPose } = rig();
  const motion = createSecondaryMotion({ bones });
  const restTip = tip(bones, '左髪４');
  let trailing = 0;
  let overshoot = 0;
  for (let frame = 0; frame < 300; frame += 1) {
    resetPose();
    model.position.x = Math.min(frame, 45) * 0.1; // walks right for 1.5 s, then stops
    motion.apply(model, 1 / 30);
    const offset = tip(bones, '左髪４').x - model.position.x - restTip.x;
    if (frame < 45) trailing = Math.min(trailing, offset);
    else overshoot = Math.max(overshoot, offset);
    if (frame === 299) assert.ok(Math.abs(offset) < 0.05, `settles back: ${offset}`);
  }
  assert.ok(trailing < -0.2, `tip trails while walking: ${trailing}`);
  assert.ok(overshoot > 0.05, `tip swings forward when she stops: ${overshoot}`);
});

test('a skirt panel never folds in towards her legs', () => {
  const { model, bones, resetPose } = rig();
  const motion = createSecondaryMotion({ bones });
  const restFront = tip(bones, 'スカート_2_0');
  const restBack = tip(bones, 'スカート_2_1');
  let frontInward = 0;
  let backOutward = 0;
  for (let frame = 0; frame < 40; frame += 1) {
    resetPose();
    model.position.z = frame * 0.12; // walking forward (+z): the hem is left behind
    motion.apply(model, 1 / 30);
    frontInward = Math.min(frontInward, tip(bones, 'スカート_2_0').z - model.position.z - restFront.z);
    backOutward = Math.min(backOutward, tip(bones, 'スカート_2_1').z - model.position.z - restBack.z);
  }
  assert.ok(frontInward > -1e-3, `front panel stays out of her legs: ${frontInward}`);
  assert.ok(backOutward < -0.01, `back panel flares out behind: ${backOutward}`);
});

test('a jump across the screen is not a swing', () => {
  const { model, bones, resetPose } = rig();
  const motion = createSecondaryMotion({ bones });
  const restTip = tip(bones, '左髪４');
  resetPose(); motion.apply(model, 1 / 30);
  resetPose(); model.position.x = 40; motion.apply(model, 1 / 30);
  const offset = tip(bones, '左髪４').sub(model.position).sub(restTip);
  assert.ok(offset.length() < 1e-6, `no swing after a teleport: ${offset.toArray()}`);
});

test('the swing is capped however hard she is flung', () => {
  const { model, bones, resetPose } = rig();
  const motion = createSecondaryMotion({ bones });
  for (let frame = 0; frame < 20; frame += 1) {
    resetPose();
    model.position.x = frame * 2; // just under the teleport threshold every frame
    motion.apply(model, 1 / 30);
  }
  const root = tip(bones, '左髪１');
  const end = tip(bones, '左髪４');
  const hang = new THREE.Vector3(0, -1, 0);
  const angle = end.sub(root).normalize().angleTo(hang);
  assert.ok(angle <= 0.42 + 1e-3, `tail angle ${angle}`);
});
