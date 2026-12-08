import * as THREE from 'three';
import {
  CRANKSHAFT_X,
  ChassisKinematicsState,
  FIXED_PIVOT_X,
  FIXED_PIVOT_Y,
  FOOT_PAD_RADIUS,
  HOLY_NUMBERS,
  JANSEN_SCALE,
  LEG_SPACING,
  LegJoints2D,
  NUM_LEGS,
  getLegZ,
  sampleFootLocus2D,
} from '../kinematics/jansen';
import { StrandbeestMaterials, createStrandbeestMaterials } from './materials';

const TUBE_RADIUS = 0.0096;
const FRAME_TUBE_RADIUS = 0.0135;
const UPPER_TRUSS_RADIUS = 0.0115;
const SAIL_MAST_RADIUS = 0.0105;
const JOINT_CAP_RADIUS = 0.0158;
const JOINT_CAP_LENGTH = 0.052;
const CRANK_WEB_RADIUS = 0.0102;
const CRANK_PIN_RADIUS = 0.011;

interface LinkDef {
  from: keyof LegJoints2D;
  to: keyof LegJoints2D;
  /** Local Z offset (meters) to prevent coplanar clipping between overlapping PVC rods */
  zLayer: number;
}

/**
 * The 10 moving PVC links per leg (the 11th Holy Number, crank `m = O->P`,
 * is rendered as the single offset crankshaft throw/web).
 */
const LEG_LINKS: LinkDef[] = [
  { from: 'P', to: 'B', zLayer: 0.012 }, // j = 50.0
  { from: 'P', to: 'C', zLayer: -0.012 }, // k = 61.9
  { from: 'A', to: 'B', zLayer: 0.0 }, // b = 41.5
  { from: 'A', to: 'C', zLayer: 0.0 }, // c = 39.3
  { from: 'A', to: 'D', zLayer: 0.012 }, // d = 40.1
  { from: 'B', to: 'D', zLayer: 0.012 }, // e = 55.8
  { from: 'D', to: 'E', zLayer: 0.0 }, // f = 39.4
  { from: 'C', to: 'E', zLayer: 0.012 }, // g = 36.7
  { from: 'E', to: 'F', zLayer: 0.0 }, // h = 65.7
  { from: 'C', to: 'F', zLayer: -0.012 }, // i = 49.0
];

const JOINT_KEYS: (keyof LegJoints2D)[] = ['A', 'B', 'C', 'D', 'E'];

interface SailData {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  basePositions: Float32Array;
  uCoords: Float32Array;
  vCoords: Float32Array;
  phase: number;
}

const UP_Y = new THREE.Vector3(0, 1, 0);

function createTubeMesh(
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  radius: number,
  material: THREE.Material,
  radialSegments = 10
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(p2, p1);
  const length = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, length, radialSegments);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.addVectors(p1, p2).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(UP_Y, dir.normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export class StrandbeestModel {
  public readonly root = new THREE.Group();
  private readonly materials: StrandbeestMaterials;
  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];

  // Instanced meshes for the single serial row of 26 non-mirrored legs
  private readonly legRodMesh: THREE.InstancedMesh;
  private readonly jointCapMesh: THREE.InstancedMesh;
  private readonly footPadMesh: THREE.InstancedMesh;
  private readonly crankWebMesh: THREE.InstancedMesh;
  private readonly crankPinMesh: THREE.InstancedMesh;

  // Mechanism Mode visual overlay (Leg 1 highlighted in amber, offset white crankshaft ring,
  // glowing cyan-white flat-bottom foot locus curve, moving white tracking dot)
  private readonly mechanismGroup = new THREE.Group();
  private readonly highlightRodMesh: THREE.InstancedMesh;
  private readonly crankPinDot: THREE.Mesh;
  private readonly footTrackingDot: THREE.Mesh;
  private readonly footTrackingHalo: THREE.Mesh;

  // 6 animated warm translucent curved fabric sails
  private readonly sails: SailData[] = [];

  // Reusable math scratch objects
  private readonly _p1 = new THREE.Vector3();
  private readonly _p2 = new THREE.Vector3();
  private readonly _mid = new THREE.Vector3();
  private readonly _dir = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _mat = new THREE.Matrix4();
  private readonly _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly _zRotQuat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    Math.PI / 2
  );

  constructor() {
    this.materials = createStrandbeestMaterials();

    // 1. Build static PVC chassis supporting the single offset crankshaft & central pivot axle
    this.buildChassisTruss();

    // 2. Build elevated trapezoidal/triangular 3D upper support truss + 6 glowing curved sails
    this.buildUpperTrussAndSails();

    // 3. Create instanced meshes for all 26 serial legs & 26 crank throws
    const unitCyl = new THREE.CylinderGeometry(1, 1, 1, 10);
    this.disposableGeometries.push(unitCyl);

    const totalRods = NUM_LEGS * LEG_LINKS.length; // 260
    this.legRodMesh = new THREE.InstancedMesh(unitCyl, this.materials.pvcTube, totalRods);
    this.legRodMesh.castShadow = true;
    this.legRodMesh.receiveShadow = true;
    this.root.add(this.legRodMesh);

    const capGeo = new THREE.CylinderGeometry(
      JOINT_CAP_RADIUS,
      JOINT_CAP_RADIUS,
      JOINT_CAP_LENGTH,
      12
    );
    this.disposableGeometries.push(capGeo);
    const totalCaps = NUM_LEGS * JOINT_KEYS.length; // 130
    this.jointCapMesh = new THREE.InstancedMesh(capGeo, this.materials.jointCap, totalCaps);
    this.jointCapMesh.castShadow = true;
    this.jointCapMesh.receiveShadow = true;
    this.root.add(this.jointCapMesh);

    const footGeo = new THREE.CylinderGeometry(FOOT_PAD_RADIUS, FOOT_PAD_RADIUS, 0.044, 14);
    this.disposableGeometries.push(footGeo);
    this.footPadMesh = new THREE.InstancedMesh(footGeo, this.materials.footPad, NUM_LEGS);
    this.footPadMesh.castShadow = true;
    this.footPadMesh.receiveShadow = true;
    this.root.add(this.footPadMesh);

    this.crankWebMesh = new THREE.InstancedMesh(
      unitCyl,
      this.materials.crankSteel,
      NUM_LEGS * 2
    );
    this.crankWebMesh.castShadow = true;
    this.root.add(this.crankWebMesh);

    const crankPinGeo = new THREE.CylinderGeometry(
      CRANK_PIN_RADIUS,
      CRANK_PIN_RADIUS,
      0.056,
      12
    );
    this.disposableGeometries.push(crankPinGeo);
    this.crankPinMesh = new THREE.InstancedMesh(
      crankPinGeo,
      this.materials.crankSteel,
      NUM_LEGS
    );
    this.crankPinMesh.castShadow = true;
    this.root.add(this.crankPinMesh);

    // 4. Build Mechanism Mode overlay (Leg 1 = index 0 at front +Z end)
    this.highlightRodMesh = new THREE.InstancedMesh(
      unitCyl,
      this.materials.highlightAmber,
      LEG_LINKS.length + 1 // 10 moving links + 1 amber crank link O->P = full 11-link highlight
    );
    this.highlightRodMesh.castShadow = true;
    this.mechanismGroup.add(this.highlightRodMesh);

    const { crankDot, footDot, footHalo } = this.buildMechanismCurves();
    this.crankPinDot = crankDot;
    this.footTrackingDot = footDot;
    this.footTrackingHalo = footHalo;

    this.mechanismGroup.visible = false;
    this.root.add(this.mechanismGroup);
  }

  private addStaticTube(
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    radius: number,
    material: THREE.Material
  ): void {
    const mesh = createTubeMesh(p1, p2, radius, material);
    this.disposableGeometries.push(mesh.geometry);
    this.root.add(mesh);
  }

  private addStaticCap(pos: THREE.Vector3, radius = 0.018, length = 0.036): void {
    const geo = new THREE.CylinderGeometry(radius, radius, length, 12);
    this.disposableGeometries.push(geo);
    const mesh = new THREE.Mesh(geo, this.materials.jointCap);
    mesh.position.copy(pos);
    mesh.quaternion.copy(this._zRotQuat);
    mesh.castShadow = true;
    this.root.add(mesh);
  }

  private buildChassisTruss(): void {
    // Leg 1 (index 0) is at +Z, Leg 26 (index 25) is at -Z
    const zFront = getLegZ(0);
    const zBack = getLegZ(NUM_LEGS - 1);
    const zStart = zBack - 0.10;
    const zEnd = zFront + 0.10;

    const topRailX = 0.28;
    const topRailY = 0.27;
    const outerRightX = 0.42;

    // 1. Single continuous offset steel crankshaft rail on the -X side (x = -0.451 m, y = 0)
    this.addStaticTube(
      new THREE.Vector3(CRANKSHAFT_X, 0, zStart),
      new THREE.Vector3(CRANKSHAFT_X, 0, zEnd),
      0.012,
      this.materials.crankSteel
    );

    // 2. Central fixed-pivot PVC axle holding all 26 fixed A joints (x = +0.005 m, y = -0.094 m)
    this.addStaticTube(
      new THREE.Vector3(FIXED_PIVOT_X, FIXED_PIVOT_Y, zStart),
      new THREE.Vector3(FIXED_PIVOT_X, FIXED_PIVOT_Y, zEnd),
      FRAME_TUBE_RADIUS,
      this.materials.pvcFrame
    );

    // 3. Opposite (+X) longitudinal balance/truss rail
    this.addStaticTube(
      new THREE.Vector3(outerRightX, FIXED_PIVOT_Y, zStart),
      new THREE.Vector3(outerRightX, FIXED_PIVOT_Y, zEnd),
      FRAME_TUBE_RADIUS * 0.9,
      this.materials.pvcFrame
    );

    // 4. Longitudinal upper chassis spine rails supporting the elevated trapezoidal tower
    this.addStaticTube(
      new THREE.Vector3(-topRailX, topRailY, zStart),
      new THREE.Vector3(-topRailX, topRailY, zEnd),
      FRAME_TUBE_RADIUS,
      this.materials.pvcFrame
    );
    this.addStaticTube(
      new THREE.Vector3(topRailX, topRailY, zStart),
      new THREE.Vector3(topRailX, topRailY, zEnd),
      FRAME_TUBE_RADIUS,
      this.materials.pvcFrame
    );

    // Structural A-frame ribs placed cleanly at midpoints between legs
    const ribCount = 8;
    for (let r = 0; r <= ribCount; r++) {
      const t = r / ribCount;
      const zRib = zBack - LEG_SPACING * 0.5 + t * (zFront - zBack + LEG_SPACING);

      const crankPt = new THREE.Vector3(CRANKSHAFT_X, 0, zRib);
      const pivotA = new THREE.Vector3(FIXED_PIVOT_X, FIXED_PIVOT_Y, zRib);
      const rightRail = new THREE.Vector3(outerRightX, FIXED_PIVOT_Y, zRib);
      const topL = new THREE.Vector3(-topRailX, topRailY, zRib);
      const topR = new THREE.Vector3(topRailX, topRailY, zRib);

      // Triangulated chassis rib tying offset crankshaft, central pivot A, and upper spine
      this.addStaticTube(crankPt, topL, TUBE_RADIUS, this.materials.pvcFrame);
      this.addStaticTube(crankPt, pivotA, TUBE_RADIUS, this.materials.pvcFrame);
      this.addStaticTube(pivotA, topL, TUBE_RADIUS, this.materials.pvcFrame);
      this.addStaticTube(pivotA, topR, TUBE_RADIUS, this.materials.pvcFrame);
      this.addStaticTube(pivotA, rightRail, TUBE_RADIUS * 0.9, this.materials.pvcFrame);
      this.addStaticTube(rightRail, topR, TUBE_RADIUS * 0.9, this.materials.pvcFrame);
      this.addStaticTube(topL, topR, TUBE_RADIUS, this.materials.pvcFrame);

      this.addStaticCap(crankPt, 0.022, 0.032);
      this.addStaticCap(pivotA, 0.02, 0.03);
      this.addStaticCap(topL, 0.017, 0.028);
      this.addStaticCap(topR, 0.017, 0.028);
    }
  }

  /**
   * Builds the elevated trapezoidal/triangular 3D support truss lifting the 6 bright
   * warm off-white translucent curved sails centered directly over x = 0.
   */
  private buildUpperTrussAndSails(): void {
    const sailCount = 6;
    const zMin = getLegZ(NUM_LEGS - 1) - LEG_SPACING * 0.45;
    const zMax = getLegZ(0) + LEG_SPACING * 0.45;
    const totalSpan = zMax - zMin;
    const bayWidth = totalSpan / sailCount;

    const chassisTopX = 0.28;
    const chassisTopY = 0.27;
    const deckX = 0.14;
    const deckY = 0.76;
    const sailBottomY = 0.80;
    const sailTopY = 1.98;
    const mastTopX = 0.16;
    const mastMidX = -0.05;
    const mastMidY = (sailBottomY + sailTopY) * 0.52;

    const bayFrames: {
      baseL: THREE.Vector3;
      baseR: THREE.Vector3;
      deckL: THREE.Vector3;
      deckR: THREE.Vector3;
      low: THREE.Vector3;
      mid: THREE.Vector3;
      top: THREE.Vector3;
    }[] = [];

    for (let m = 0; m <= sailCount; m++) {
      const z = zMin + m * bayWidth;
      const baseL = new THREE.Vector3(-chassisTopX, chassisTopY, z);
      const baseR = new THREE.Vector3(chassisTopX, chassisTopY, z);
      const deckL = new THREE.Vector3(-deckX, deckY, z);
      const deckR = new THREE.Vector3(deckX, deckY, z);
      const low = new THREE.Vector3(-0.07, sailBottomY, z);
      const mid = new THREE.Vector3(mastMidX, mastMidY, z);
      const top = new THREE.Vector3(mastTopX, sailTopY, z);

      bayFrames.push({ baseL, baseR, deckL, deckR, low, mid, top });

      // Trapezoidal / triangular 3D support truss frame
      this.addStaticTube(baseL, deckL, UPPER_TRUSS_RADIUS, this.materials.pvcFrame);
      this.addStaticTube(baseR, deckR, UPPER_TRUSS_RADIUS, this.materials.pvcFrame);
      this.addStaticTube(deckL, deckR, UPPER_TRUSS_RADIUS, this.materials.pvcFrame);
      this.addStaticTube(baseL, deckR, UPPER_TRUSS_RADIUS * 0.78, this.materials.pvcFrame);
      this.addStaticTube(baseR, deckL, UPPER_TRUSS_RADIUS * 0.78, this.materials.pvcFrame);

      // Curved sail mast rib rising from elevated truss deck
      this.addStaticTube(deckL, low, SAIL_MAST_RADIUS, this.materials.pvcSailMast);
      this.addStaticTube(deckR, low, SAIL_MAST_RADIUS, this.materials.pvcSailMast);
      this.addStaticTube(deckR, mid, SAIL_MAST_RADIUS * 0.85, this.materials.pvcSailMast);
      this.addStaticTube(low, mid, SAIL_MAST_RADIUS, this.materials.pvcSailMast);
      this.addStaticTube(mid, top, SAIL_MAST_RADIUS, this.materials.pvcSailMast);

      this.addStaticCap(deckL, 0.017, 0.028);
      this.addStaticCap(deckR, 0.017, 0.028);
      this.addStaticCap(low, 0.016, 0.026);
      this.addStaticCap(mid, 0.016, 0.026);
      this.addStaticCap(top, 0.016, 0.026);
    }

    // Longitudinal elevated truss deck rails
    this.addStaticTube(
      bayFrames[0].deckL,
      bayFrames[sailCount].deckL,
      UPPER_TRUSS_RADIUS,
      this.materials.pvcFrame
    );
    this.addStaticTube(
      bayFrames[0].deckR,
      bayFrames[sailCount].deckR,
      UPPER_TRUSS_RADIUS,
      this.materials.pvcFrame
    );

    // Longitudinal sail boom, mid-batten, and ridge rails
    this.addStaticTube(
      bayFrames[0].low,
      bayFrames[sailCount].low,
      SAIL_MAST_RADIUS,
      this.materials.pvcSailMast
    );
    this.addStaticTube(
      bayFrames[0].mid,
      bayFrames[sailCount].mid,
      SAIL_MAST_RADIUS * 0.9,
      this.materials.pvcSailMast
    );
    this.addStaticTube(
      bayFrames[0].top,
      bayFrames[sailCount].top,
      SAIL_MAST_RADIUS,
      this.materials.pvcSailMast
    );

    // Alternating Warren-truss diagonals + 6 bright warm curved sails
    for (let s = 0; s < sailCount; s++) {
      if (s % 2 === 0) {
        this.addStaticTube(
          bayFrames[s].baseL,
          bayFrames[s + 1].deckL,
          UPPER_TRUSS_RADIUS * 0.72,
          this.materials.pvcFrame
        );
        this.addStaticTube(
          bayFrames[s].baseR,
          bayFrames[s + 1].deckR,
          UPPER_TRUSS_RADIUS * 0.72,
          this.materials.pvcFrame
        );
      } else {
        this.addStaticTube(
          bayFrames[s].deckL,
          bayFrames[s + 1].baseL,
          UPPER_TRUSS_RADIUS * 0.72,
          this.materials.pvcFrame
        );
        this.addStaticTube(
          bayFrames[s].deckR,
          bayFrames[s + 1].baseR,
          UPPER_TRUSS_RADIUS * 0.72,
          this.materials.pvcFrame
        );
      }

      const z0 = zMin + s * bayWidth + 0.03;
      const z1 = zMin + (s + 1) * bayWidth - 0.03;
      this.createCurvedSail(
        z0,
        z1,
        bayFrames[s].low.x,
        sailBottomY,
        mastMidX,
        mastMidY,
        mastTopX,
        sailTopY,
        s
      );
    }
  }

  private createCurvedSail(
    z0: number,
    z1: number,
    xLow: number,
    yLow: number,
    xMid: number,
    yMid: number,
    xTop: number,
    yTop: number,
    sailIndex: number
  ): void {
    const segU = 10;
    const segV = 14;

    const vertCount = (segU + 1) * (segV + 1);
    const positions = new Float32Array(vertCount * 3);
    const basePositions = new Float32Array(vertCount * 3);
    const uCoords = new Float32Array(vertCount);
    const vCoords = new Float32Array(vertCount);
    const indices: number[] = [];

    let ptr = 0;
    let vIdx = 0;
    for (let iv = 0; iv <= segV; iv++) {
      const v = iv / segV;
      const invV = 1 - v;
      const baseX = invV * invV * xLow + 2 * invV * v * xMid + v * v * xTop;
      const baseY = invV * invV * yLow + 2 * invV * v * yMid + v * v * yTop;
      const archCurve = Math.sin(v * Math.PI);

      for (let iu = 0; iu <= segU; iu++) {
        const u = iu / segU;
        const z = z0 + u * (z1 - z0);
        const edgePin = 0.35 + 0.65 * Math.sin(u * Math.PI);
        const x = baseX + archCurve * edgePin * 0.17;

        positions[ptr] = x;
        positions[ptr + 1] = baseY;
        positions[ptr + 2] = z;

        basePositions[ptr] = x;
        basePositions[ptr + 1] = baseY;
        basePositions[ptr + 2] = z;

        uCoords[vIdx] = u;
        vCoords[vIdx] = v;

        ptr += 3;
        vIdx++;
      }
    }

    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = iv * (segU + 1) + iu;
        const b = a + 1;
        const c = a + (segU + 1);
        const d = c + 1;
        indices.push(a, b, d, a, d, c);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    this.disposableGeometries.push(geometry);

    const mesh = new THREE.Mesh(geometry, this.materials.sailFabric);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.root.add(mesh);

    this.sails.push({
      mesh,
      geometry,
      basePositions,
      uCoords,
      vCoords,
      phase: sailIndex * 0.85,
    });
  }

  /**
   * Builds the Mechanism Mode analytical overlays on Leg 1 (index 0, front +Z end):
   * - Single offset white crankshaft circle ring + moving crank pin dot
   * - Glowing cyan-white closed flat-bottom foot-path locus + moving white tracking dot
   */
  private buildMechanismCurves(): {
    crankDot: THREE.Mesh;
    footDot: THREE.Mesh;
    footHalo: THREE.Mesh;
  } {
    const zFront = getLegZ(0);
    const crankRadius = HOLY_NUMBERS.m * JANSEN_SCALE;

    // 1. Offset white crankshaft circle ring centered at (CRANKSHAFT_X, 0)
    const ringGeo = new THREE.TorusGeometry(crankRadius, 0.0075, 12, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
    });
    this.disposableGeometries.push(ringGeo);
    this.disposableMaterials.push(ringMat);

    const crankRing = new THREE.Mesh(ringGeo, ringMat);
    crankRing.position.set(CRANKSHAFT_X, 0, zFront + 0.048);
    this.mechanismGroup.add(crankRing);

    // Moving white dot on the crank pin P
    const crankDotGeo = new THREE.SphereGeometry(0.022, 16, 16);
    this.disposableGeometries.push(crankDotGeo);
    const crankDot = new THREE.Mesh(crankDotGeo, ringMat);
    this.mechanismGroup.add(crankDot);

    // 2. Glowing cyan-white closed flat-bottom foot-path locus curve
    const locusPts = sampleFootLocus2D(140);
    const curveZ = zFront + 0.038;
    const vec3Pts = locusPts.map((pt) => new THREE.Vector3(pt.x, pt.y, curveZ));
    const closedCurve = new THREE.CatmullRomCurve3(vec3Pts, true);

    const coreTubeGeo = new THREE.TubeGeometry(closedCurve, 160, 0.0095, 10, true);
    const coreTubeMat = new THREE.MeshBasicMaterial({
      color: 0xb8fcff,
      transparent: true,
      opacity: 0.96,
    });
    this.disposableGeometries.push(coreTubeGeo);
    this.disposableMaterials.push(coreTubeMat);
    this.mechanismGroup.add(new THREE.Mesh(coreTubeGeo, coreTubeMat));

    const glowTubeGeo = new THREE.TubeGeometry(closedCurve, 160, 0.024, 10, true);
    const glowTubeMat = new THREE.MeshBasicMaterial({
      color: 0x22e4ff,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.disposableGeometries.push(glowTubeGeo);
    this.disposableMaterials.push(glowTubeMat);
    this.mechanismGroup.add(new THREE.Mesh(glowTubeGeo, glowTubeMat));

    // 3. Moving bright white tracking dot + cyan halo riding directly on Leg 1 foot tip F
    const footDotGeo = new THREE.SphereGeometry(0.032, 18, 18);
    const footDotMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.disposableGeometries.push(footDotGeo);
    this.disposableMaterials.push(footDotMat);
    const footDot = new THREE.Mesh(footDotGeo, footDotMat);
    this.mechanismGroup.add(footDot);

    const haloGeo = new THREE.RingGeometry(0.04, 0.068, 28);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x7ef9ff,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.disposableGeometries.push(haloGeo);
    this.disposableMaterials.push(haloMat);
    const footHalo = new THREE.Mesh(haloGeo, haloMat);
    this.mechanismGroup.add(footHalo);

    return { crankDot, footDot, footHalo };
  }

  private setTubeInstance(
    mesh: THREE.InstancedMesh,
    index: number,
    radius: number
  ): void {
    this._dir.subVectors(this._p2, this._p1);
    const len = this._dir.length();
    if (len < 1e-6) return;

    this._mid.addVectors(this._p1, this._p2).multiplyScalar(0.5);
    this._dir.multiplyScalar(1 / len);
    this._quat.setFromUnitVectors(UP_Y, this._dir);
    this._scale.set(radius, len, radius);
    this._mat.compose(this._mid, this._quat, this._scale);
    mesh.setMatrixAt(index, this._mat);
  }

  public update(
    state: ChassisKinematicsState,
    worldX: number,
    time: number,
    windSpeed: number,
    mechanismMode: boolean
  ): void {
    this.root.position.set(worldX, state.chassisY, 0);
    this.mechanismGroup.visible = mechanismMode;

    let rodIdx = 0;
    let highlightRodIdx = 0;
    let capIdx = 0;
    let webIdx = 0;

    for (let i = 0; i < state.legs.length; i++) {
      const leg = state.legs[i];
      const { joints, z, legIndex } = leg;

      // Highlight ONLY Leg 1 (index 0, camera-facing +Z end) in Mechanism Mode
      const isHighlighted = mechanismMode && legIndex === 0;

      // 1. Update 10 moving PVC rods for this leg
      for (let l = 0; l < LEG_LINKS.length; l++) {
        const def = LEG_LINKS[l];
        const a = joints[def.from];
        const b = joints[def.to];
        const rodZ = z + def.zLayer;

        this._p1.set(a.x, a.y, rodZ);
        this._p2.set(b.x, b.y, rodZ);

        if (isHighlighted) {
          this.legRodMesh.setMatrixAt(rodIdx++, this._zeroMat);
          this.setTubeInstance(
            this.highlightRodMesh,
            highlightRodIdx++,
            TUBE_RADIUS * 1.24
          );
        } else {
          this.setTubeInstance(this.legRodMesh, rodIdx++, TUBE_RADIUS);
        }
      }

      // 2. Update dark grey joint caps at A, B, C, D, E
      this._scale.set(1, 1, 1);
      for (let j = 0; j < JOINT_KEYS.length; j++) {
        const pt = joints[JOINT_KEYS[j]];
        this._mid.set(pt.x, pt.y, z);
        this._mat.compose(this._mid, this._zRotQuat, this._scale);
        this.jointCapMesh.setMatrixAt(capIdx++, this._mat);
      }

      // 3. Update black foot pad at F
      this._mid.set(joints.F.x, joints.F.y, z);
      this._mat.compose(this._mid, this._zRotQuat, this._scale);
      this.footPadMesh.setMatrixAt(legIndex, this._mat);

      // 4. Update single offset crankshaft webs & crank pin for this leg
      this._p1.set(joints.O.x, joints.O.y, z - 0.024);
      this._p2.set(joints.P.x, joints.P.y, z - 0.024);
      this.setTubeInstance(this.crankWebMesh, webIdx++, CRANK_WEB_RADIUS);

      this._p1.set(joints.O.x, joints.O.y, z + 0.024);
      this._p2.set(joints.P.x, joints.P.y, z + 0.024);
      this.setTubeInstance(this.crankWebMesh, webIdx++, CRANK_WEB_RADIUS);

      this._mid.set(joints.P.x, joints.P.y, z);
      this._mat.compose(this._mid, this._zRotQuat, this._scale);
      this.crankPinMesh.setMatrixAt(legIndex, this._mat);

      // 5. Update Mechanism Mode amber crank link, crank pin dot & foot tracking dot on Leg 1
      if (isHighlighted) {
        this._p1.set(joints.O.x, joints.O.y, z + 0.044);
        this._p2.set(joints.P.x, joints.P.y, z + 0.044);
        this.setTubeInstance(
          this.highlightRodMesh,
          highlightRodIdx++,
          CRANK_WEB_RADIUS * 1.18
        );
        this.crankPinDot.position.set(joints.P.x, joints.P.y, z + 0.048);
        this.footTrackingDot.position.set(joints.F.x, joints.F.y, z + 0.038);
        this.footTrackingHalo.position.set(joints.F.x, joints.F.y, z + 0.04);
        const pulse = 1.0 + 0.14 * Math.sin(time * 5.0);
        this.footTrackingHalo.scale.set(pulse, pulse, 1);
      }
    }

    this.legRodMesh.instanceMatrix.needsUpdate = true;
    this.jointCapMesh.instanceMatrix.needsUpdate = true;
    this.footPadMesh.instanceMatrix.needsUpdate = true;
    this.crankWebMesh.instanceMatrix.needsUpdate = true;
    this.crankPinMesh.instanceMatrix.needsUpdate = true;
    if (mechanismMode) {
      this.highlightRodMesh.instanceMatrix.needsUpdate = true;
    }

    // 6. Gently billow & ripple the 6 warm translucent curved fabric sails
    this.updateSails(time, windSpeed);
  }

  private updateSails(time: number, windSpeed: number): void {
    const normalizedWind = Math.min(Math.max(windSpeed / 15, 0), 1);
    const billowAmp = 0.02 + normalizedWind * 0.13;
    const rippleAmp = normalizedWind * 0.024;
    const rippleFreq = 2.6 + normalizedWind * 4.5;

    for (let s = 0; s < this.sails.length; s++) {
      const sail = this.sails[s];
      const posAttr = sail.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const base = sail.basePositions;
      const uArr = sail.uCoords;
      const vArr = sail.vCoords;

      for (let i = 0; i < uArr.length; i++) {
        const u = uArr[i];
        const v = vArr[i];
        const mask = Math.sin(v * Math.PI) * (0.25 + 0.75 * Math.sin(u * Math.PI));
        const flutter =
          Math.sin(time * rippleFreq + sail.phase + v * 3.4 + u * 2.1) * rippleAmp;

        const idx = i * 3;
        arr[idx] = base[idx] + mask * (billowAmp + flutter);
      }

      posAttr.needsUpdate = true;
      sail.geometry.computeVertexNormals();
    }
  }

  public dispose(): void {
    for (const geo of this.disposableGeometries) {
      geo.dispose();
    }
    for (const mat of this.disposableMaterials) {
      mat.dispose();
    }
    this.materials.dispose();
  }
}
