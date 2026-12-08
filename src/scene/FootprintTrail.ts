import * as THREE from 'three';
import { ChassisKinematicsState, NUM_LEGS } from '../kinematics/jansen';

const MAX_FOOTPRINTS = 600;
const PER_LEG_STRIDE_COOLDOWN = 0.85; // Prevents any leg from ever double-stamping within one 1.63m stride
const MAX_TRAIL_DIST = 15.0; // Distance behind the Strandbeest where footprints fade completely
const FOOTPRINT_LIFETIME = 28.0; // Safety max age (seconds)
const MAX_FOOTPRINT_OPACITY = 0.46; // Subtle, natural sand indentation blending into ripples
const FRONT_FOOT_CONTACT_OFFSET = 0.42; // Front-most possible foot pad contact X relative to worldX

/**
 * Generates a subtle, soft-edged warm dark-brown oval/rectangular sand indentation
 * matching the Strandbeest's foot pad shape (no harsh pure-black dots).
 */
function createFootprintTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;

  // Subtle sunlit displaced sand rim along the trailing edge
  ctx.save();
  ctx.translate(cx + 3, cy + 3);
  ctx.scale(1.22, 0.76);
  const rimGrad = ctx.createRadialGradient(0, 0, size * 0.24, 0, 0, size * 0.46);
  rimGrad.addColorStop(0.0, 'rgba(235, 198, 148, 0.0)');
  rimGrad.addColorStop(0.64, 'rgba(235, 198, 148, 0.28)');
  rimGrad.addColorStop(1.0, 'rgba(235, 198, 148, 0.0)');
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.46, 0, Math.PI * 2);
  ctx.fillStyle = rimGrad;
  ctx.fill();
  ctx.restore();

  // Soft-edged warm dark-brown oval/pill indentation matching the foot pad
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1.22, 0.74);
  const cavityGrad = ctx.createRadialGradient(-2, -1, 3, 0, 0, size * 0.43);
  cavityGrad.addColorStop(0.0, 'rgba(72, 46, 25, 0.92)');
  cavityGrad.addColorStop(0.42, 'rgba(84, 54, 30, 0.72)');
  cavityGrad.addColorStop(0.74, 'rgba(104, 70, 42, 0.28)');
  cavityGrad.addColorStop(1.0, 'rgba(104, 70, 42, 0.0)');

  ctx.beginPath();
  ctx.arc(0, 0, size * 0.43, 0, Math.PI * 2);
  ctx.fillStyle = cavityGrad;
  ctx.fill();
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Single InstancedMesh pool (600 instances) stamping authentic multi-row staggered
 * wave footprints across all 26 legs as each individual leg enters ground contact,
 * with a strict forward-boundary guard ensuring footprints NEVER appear ahead of the machine.
 */
export class FootprintTrail {
  public readonly mesh: THREE.InstancedMesh;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly texture: THREE.CanvasTexture;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly alphaArray: Float32Array;
  private readonly alphaAttr: THREE.InstancedBufferAttribute;

  private readonly posX = new Float32Array(MAX_FOOTPRINTS);
  private readonly birthTimes = new Float32Array(MAX_FOOTPRINTS);
  private readonly active = new Uint8Array(MAX_FOOTPRINTS);

  // Per-leg touchdown tracking across all 26 legs
  private readonly wasGrounded: boolean[] = new Array(NUM_LEGS).fill(false);
  private readonly lastLegStampX = new Float32Array(NUM_LEGS).fill(-1e9);
  private initialized = false;
  private lastWorldX = 0;
  private cursor = 0;

  private readonly _mat = new THREE.Matrix4();
  private readonly _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    -Math.PI / 2
  );
  private readonly _scale = new THREE.Vector3(1, 1, 1);

  constructor() {
    // Slightly oval/rectangular footprint matching the black foot pad
    this.geometry = new THREE.PlaneGeometry(0.135, 0.088);
    this.texture = createFootprintTexture();

    this.alphaArray = new Float32Array(MAX_FOOTPRINTS);
    this.alphaAttr = new THREE.InstancedBufferAttribute(this.alphaArray, 1);
    this.geometry.setAttribute('aAlpha', this.alphaAttr);

    this.material = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
      fog: true,
    });

    this.material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aAlpha;
          varying float vAlpha;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vAlpha = aAlpha;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vAlpha;`
        )
        .replace(
          '#include <dithering_fragment>',
          `gl_FragColor.a *= vAlpha;
          #include <dithering_fragment>`
        );
    };

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, MAX_FOOTPRINTS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;

    this.clear();
  }

  /** Clears and hides all footprints (called on startup and on any reset/wrap). */
  public clear(): void {
    for (let i = 0; i < MAX_FOOTPRINTS; i++) {
      this.mesh.setMatrixAt(i, this._zeroMat);
      this.active[i] = 0;
      this.alphaArray[i] = 0;
      this.posX[i] = 0;
      this.birthTimes[i] = 0;
    }
    this.wasGrounded.fill(false);
    this.lastLegStampX.fill(-1e9);
    this.initialized = false;
    this.cursor = 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }

  private stamp(x: number, z: number, time: number): void {
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_FOOTPRINTS;

    this._pos.set(x, 0.008, z);
    const jitterScale = 0.94 + ((idx * 37) % 11) * 0.012;
    this._scale.set(jitterScale, jitterScale, 1);
    this._mat.compose(this._pos, this._quat, this._scale);
    this.mesh.setMatrixAt(idx, this._mat);
    this.mesh.instanceMatrix.needsUpdate = true;

    this.posX[idx] = x;
    this.birthTimes[idx] = time;
    this.active[idx] = 1;
    this.alphaArray[idx] = MAX_FOOTPRINT_OPACITY;
  }

  public update(state: ChassisKinematicsState, worldX: number, time: number): void {
    // If worldX ever wraps or resets backwards, clear all active footprints immediately
    if (worldX < this.lastWorldX - 0.5) {
      this.clear();
    }
    this.lastWorldX = worldX;

    // On first frame, record initial ground states without pre-populating any footprints
    if (!this.initialized) {
      for (let i = 0; i < state.legs.length; i++) {
        this.wasGrounded[i] = state.legs[i].grounded;
      }
      this.initialized = true;
      return;
    }

    const frontContactEdge = worldX + FRONT_FOOT_CONTACT_OFFSET;

    // 1. Stamp ONE footprint per leg when that specific leg transitions into ground contact
    //    (with per-leg stride cooldown so it never double-stamps in one step)
    if (state.deltaWorldX > 1e-6) {
      for (let i = 0; i < state.legs.length; i++) {
        const leg = state.legs[i];
        const enteredContact = leg.grounded && !this.wasGrounded[i];

        if (enteredContact) {
          const footWorldX = worldX + leg.joints.F.x;
          const passedCooldown = footWorldX - this.lastLegStampX[i] >= PER_LEG_STRIDE_COOLDOWN;

          if (passedCooldown && footWorldX <= frontContactEdge) {
            this.stamp(footWorldX, leg.z, time);
            this.lastLegStampX[i] = footWorldX;
          }
        }

        this.wasGrounded[i] = leg.grounded;
      }
    }

    // 2. Strict per-frame boundary & fade pass on EVERY footprint instance:
    //    - Immediately hide (scale = 0) if ahead of the front-most foot contact edge
    //    - Immediately hide (scale = 0) if past rear cutoff distance or max age
    //    - Smoothly fade opacity over distance behind the Strandbeest
    let needsAlphaUpdate = false;
    let needsMatrixUpdate = false;

    for (let i = 0; i < MAX_FOOTPRINTS; i++) {
      if (this.active[i] === 0) continue;

      const fx = this.posX[i];
      const distBehind = worldX - fx;
      const age = time - this.birthTimes[i];

      if (fx > frontContactEdge || distBehind >= MAX_TRAIL_DIST || age >= FOOTPRINT_LIFETIME) {
        this.active[i] = 0;
        this.alphaArray[i] = 0;
        this.mesh.setMatrixAt(i, this._zeroMat);
        needsAlphaUpdate = true;
        needsMatrixUpdate = true;
      } else {
        const distFade = 1 - Math.max(0, distBehind) / MAX_TRAIL_DIST;
        const ageFade = 1 - Math.max(0, age) / FOOTPRINT_LIFETIME;
        this.alphaArray[i] = Math.pow(Math.min(distFade, ageFade), 1.35) * MAX_FOOTPRINT_OPACITY;
        needsAlphaUpdate = true;
      }
    }

    if (needsAlphaUpdate) {
      this.alphaAttr.needsUpdate = true;
    }
    if (needsMatrixUpdate) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.geometry.dispose();
    this.texture.dispose();
    this.material.dispose();
  }
}
