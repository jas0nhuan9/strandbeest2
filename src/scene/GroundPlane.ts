import * as THREE from 'three';

export interface GroundPlaneHandle {
  mesh: THREE.Mesh;
  /** Repositions the ground plane in exact tile multiples to stay beneath the Strandbeest without texture swimming */
  syncWithWorldX: (worldX: number) => void;
  dispose: () => void;
}

const PLANE_SIZE = 160;
const TILE_WORLD_SIZE = 2.0; // Each repeating texture tile spans 2m x 2m

function createGroundTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Warm, neutral studio-sand base
  ctx.fillStyle = '#e7e1d5';
  ctx.fillRect(0, 0, size, size);

  // Subtle organic mineral/sand speckles
  for (let i = 0; i < 3600; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const shade = Math.random() > 0.5 ? 'rgba(175, 162, 140, 0.14)' : 'rgba(255, 252, 245, 0.18)';
    ctx.fillStyle = shade;
    ctx.fillRect(x, y, 2, 2);
  }

  // Fine sub-meter grid lines (every 0.5m)
  ctx.strokeStyle = 'rgba(135, 124, 108, 0.14)';
  ctx.lineWidth = 1;
  const step = size / 4;
  for (let i = 1; i < 4; i++) {
    const pos = Math.round(i * step) + 0.5;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();
  }

  // Primary 2m reference lines so zero-slip foot contact is clearly verifiable
  ctx.strokeStyle = 'rgba(120, 108, 92, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0.5, 0);
  ctx.lineTo(0.5, size);
  ctx.moveTo(0, 0.5);
  ctx.lineTo(size, 0.5);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  const repeats = PLANE_SIZE / TILE_WORLD_SIZE;
  texture.repeat.set(repeats, repeats);
  texture.anisotropy = 8;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createGroundPlane(): GroundPlaneHandle {
  const geometry = new THREE.PlaneGeometry(PLANE_SIZE, PLANE_SIZE);
  geometry.rotateX(-Math.PI / 2);

  const texture = createGroundTexture();
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.92,
    metalness: 0.0,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.position.set(0, 0, 0);

  return {
    mesh,
    syncWithWorldX(worldX: number) {
      // Snap plane center in exact integer multiples of TILE_WORLD_SIZE
      // so the ground pattern never slides relative to planted feet
      mesh.position.x = Math.round(worldX / TILE_WORLD_SIZE) * TILE_WORLD_SIZE;
    },
    dispose() {
      geometry.dispose();
      texture.dispose();
      material.dispose();
    },
  };
}
