import * as THREE from 'three';

export interface StrandbeestMaterials {
  pvcTube: THREE.MeshStandardMaterial;
  pvcFrame: THREE.MeshStandardMaterial;
  pvcSailMast: THREE.MeshStandardMaterial;
  jointCap: THREE.MeshStandardMaterial;
  footPad: THREE.MeshStandardMaterial;
  crankSteel: THREE.MeshStandardMaterial;
  sailFabric: THREE.MeshStandardMaterial;
  highlightAmber: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createStrandbeestMaterials(): StrandbeestMaterials {
  // Warm beige / yellowish-tan PVC electrical conduit ("gele elektrabuis")
  const pvcTube = new THREE.MeshStandardMaterial({
    color: 0xe8d39f,
    roughness: 0.42,
    metalness: 0.03,
  });

  // Slightly deeper warm tan PVC for the structural chassis & upper truss tower
  const pvcFrame = new THREE.MeshStandardMaterial({
    color: 0xdcc286,
    roughness: 0.46,
    metalness: 0.04,
  });

  // Warm cream-tan PVC for upper sail mast ribs
  const pvcSailMast = new THREE.MeshStandardMaterial({
    color: 0xe7d3a0,
    roughness: 0.44,
    metalness: 0.03,
  });

  // Dark grey molded joint caps / pivot bushings
  const jointCap = new THREE.MeshStandardMaterial({
    color: 0x34383f,
    roughness: 0.54,
    metalness: 0.14,
  });

  // Matte black rubber foot pads
  const footPad = new THREE.MeshStandardMaterial({
    color: 0x16181c,
    roughness: 0.85,
    metalness: 0.05,
  });

  // Brushed dark steel for the central crankshaft and crank webs
  const crankSteel = new THREE.MeshStandardMaterial({
    color: 0x676d77,
    roughness: 0.34,
    metalness: 0.65,
  });

  // Bright warm off-white translucent fabric sails glowing in golden sunset light
  const sailFabric = new THREE.MeshStandardMaterial({
    color: 0xfffaf0,
    emissive: 0xffd296,
    emissiveIntensity: 0.44,
    roughness: 0.58,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  // Bright amber/orange highlight for Mechanism Mode active leg
  const highlightAmber = new THREE.MeshStandardMaterial({
    color: 0xff851b,
    emissive: 0xff6200,
    emissiveIntensity: 0.55,
    roughness: 0.32,
    metalness: 0.08,
  });

  return {
    pvcTube,
    pvcFrame,
    pvcSailMast,
    jointCap,
    footPad,
    crankSteel,
    sailFabric,
    highlightAmber,
    dispose: () => {
      pvcTube.dispose();
      pvcFrame.dispose();
      pvcSailMast.dispose();
      jointCap.dispose();
      footPad.dispose();
      crankSteel.dispose();
      sailFabric.dispose();
      highlightAmber.dispose();
    },
  };
}
