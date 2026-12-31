import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPuddleReflection } from '../src/scene/puddleReflection.ts';

function fixture() {
  const scene = new THREE.Scene();
  const shed = new THREE.Group();
  const wall = new THREE.Mesh();
  const bricks = new THREE.Mesh(undefined, new THREE.MeshStandardMaterial());
  const grass = new THREE.Mesh(undefined, new THREE.MeshStandardMaterial());
  const sun = new THREE.DirectionalLight();
  scene.add(shed, grass, sun);
  shed.add(wall, bricks);
  const reflection = createPuddleReflection(scene, shed, [bricks.material, grass.material]);
  const original = new THREE.WebGLRenderTarget();
  const state = {
    target: original,
    color: new THREE.Color(0x453926),
    alpha: 0.65,
    shadowMap: { needsUpdate: true },
    getClearColor(c: THREE.Color) { return c.copy(this.color); },
    getClearAlpha() { return this.alpha; },
    setClearColor(c: THREE.ColorRepresentation, a: number) { this.color.set(c); this.alpha = a; },
    getRenderTarget() { return this.target; },
    setRenderTarget(t: THREE.WebGLRenderTarget) { this.target = t; },
    draws: 0,
    render(_scene: THREE.Scene, camera: THREE.Camera) {
      this.draws++;
      assert.notEqual(this.target, original);
      assert.equal(this.target.texture.type, THREE.HalfFloatType);
      assert.equal(this.alpha, 0);
      assert.equal(this.shadowMap.needsUpdate, false);
      for (const obj of [wall, sun]) assert.ok(camera.layers.test(obj.layers));
      for (const obj of [bricks, grass]) assert.ok(!camera.layers.test(obj.layers));
    },
  };
  const renderer = state as unknown as THREE.WebGLRenderer;
  const rain = new Float32Array([1, 1, 0, 1]);
  const eye = new THREE.Vector3(-2, 1.5, 8);
  const update = (key = 'day') => reflection.update(renderer, eye, key, rain);
  const uniforms: Record<string, THREE.IUniform> = {};
  bricks.material.onBeforeCompile({ uniforms } as THREE.WebGLProgramParametersWithUniforms, renderer);
  return { eye, rain, state, update, original, uniforms };
}

describe('Shed reflection', () => {
  it('lines the reflected window up with its point on the lawn as the eye moves', () => {
    const { eye, update, uniforms } = fixture();
    const window = new THREE.Vector3(1.2, 1.8, 1.78);
    for (const x of [-2, 0, 3]) {
      eye.x = x;
      update();
      const hit = eye.clone().lerp(new THREE.Vector3(window.x, -window.y, window.z), eye.y / (eye.y + window.y));
      const vp = uniforms.tjMirrorVP.value;
      const uv = window.clone().applyMatrix4(vp);
      hit.applyMatrix4(vp);
      assert.ok(Math.max(Math.abs(uv.x), Math.abs(uv.y)) < 1);
      assert.ok(Math.hypot(uv.x - hit.x, uv.y - hit.y) < 1e-10);
    }
  });

  it('skips dry frames, caches across ripples, and redraws for doors, lights and returning rain', () => {
    const { update, rain, state } = fixture();
    rain[1] = 0;
    update();
    assert.equal(state.draws, 0);
    rain[1] = 0.2;
    update();
    rain[1] = 1;
    rain[2] = 8;
    update();
    assert.equal(state.draws, 1);
    update('night');
    update('night open');
    rain[1] = 0;
    update('night open');
    rain[1] = 1;
    update('night open');
    assert.equal(state.draws, 4);
  });

  it('restores the draw target, clear state and pending shadow update even after an error', () => {
    const { state, update, original, eye } = fixture();
    update();
    eye.x += 0.2;
    const render = state.render;
    state.render = () => { throw new Error('interrupted'); };
    assert.throws(() => update(), /interrupted/);
    assert.equal(state.target, original);
    assert.equal(state.color.getHex(), 0x453926);
    assert.equal(state.alpha, 0.65);
    assert.equal(state.shadowMap.needsUpdate, true);
    state.render = render;
    update();
    assert.equal(state.draws, 2);
  });
});
