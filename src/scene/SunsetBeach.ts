import * as THREE from 'three';

/** Normalized direction toward the low golden sunset sun over the ocean horizon (-Z, +X) */
export const SUN_DIRECTION = new THREE.Vector3(0.55, 0.14, -0.823).normalize();

/** Warm golden-amber horizon fog color shared between FogExp2 and the sky dome */
export const HORIZON_FOG_COLOR = 0xe8a05d;

/** Ocean surf wave period in seconds (shared with Web Audio surf synthesizer) */
export const WAVE_PERIOD = 7.4;

export interface SunsetBeachHandle {
  group: THREE.Group;
  skyDome: THREE.Mesh;
  beachMesh: THREE.Mesh;
  setReflectionTexture: (tex: THREE.Texture, width: number, height: number) => void;
  /** Returns normalized 0..1 wave wash intensity for syncing Web Audio ocean surf */
  update: (time: number, worldX: number, windSpeed: number) => number;
  dispose: () => void;
}

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uHorizonColor;
uniform float uTime;
varying vec3 vWorldDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 2.03 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float h = clamp(dir.y, 0.0, 1.0);

  vec3 zenithCol = vec3(0.14, 0.22, 0.42);
  vec3 midSkyCol = vec3(0.56, 0.39, 0.46);
  vec3 horizonCol = uHorizonColor;

  vec3 col = mix(horizonCol, midSkyCol, smoothstep(0.04, 0.34, h));
  col = mix(col, zenithCol, smoothstep(0.26, 0.80, h));

  // Soft radial atmospheric sunset sun glow (smooth exponential falloff, no hard disc)
  vec3 sunDirN = normalize(uSunDir);
  float sunDot = clamp(dot(dir, sunDirN), -1.0, 1.0);
  float sunAngle = acos(sunDot);
  col += vec3(1.0, 0.48, 0.16) * exp(-sunAngle * 2.6) * 0.48;
  col += vec3(1.0, 0.72, 0.34) * exp(-sunAngle * 8.5) * 0.72;
  col += vec3(1.0, 0.90, 0.64) * exp(-sunAngle * 26.0) * 1.15;
  col += vec3(1.0, 0.97, 0.86) * exp(-sunAngle * 68.0) * 0.95;

  // Soft sunlit coastal cloud wisps
  if (dir.y > 0.03) {
    vec2 cloudUV = dir.xz / (dir.y + 0.18) * 1.1 + vec2(uTime * 0.006, 0.0);
    float c = fbm(cloudUV * vec2(1.0, 2.1));
    float cloudMask = smoothstep(0.46, 0.78, c)
      * smoothstep(0.03, 0.18, dir.y)
      * smoothstep(0.75, 0.24, dir.y);
    vec3 cloudLit = mix(vec3(0.94, 0.54, 0.35), vec3(1.0, 0.86, 0.56), exp(-sunAngle * 2.4));
    col = mix(col, cloudLit, cloudMask * 0.44);
  }

  // Directional warm horizon mist band (exact same formula used by ocean horizon fade)
  vec3 horizDir = normalize(vec3(dir.x, 0.0, dir.z));
  float horizSunAng = acos(clamp(dot(horizDir, normalize(vec3(sunDirN.x, 0.0, sunDirN.z))), -1.0, 1.0));
  vec3 mistColor = horizonCol + vec3(1.0, 0.68, 0.34) * exp(-horizSunAng * 2.8) * 0.44;

  float mistBand = exp(-max(dir.y, 0.0) * 14.0);
  col = mix(col, mistColor, mistBand * 0.88);
  if (dir.y < 0.0) {
    col = mistColor;
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

export function createSunsetBeach(): SunsetBeachHandle {
  const group = new THREE.Group();

  // 1. Procedural Sunset Sky Dome
  const skyGeo = new THREE.SphereGeometry(160, 48, 32);
  const skyUniforms = {
    uSunDir: { value: SUN_DIRECTION.clone() },
    uHorizonColor: { value: new THREE.Color(HORIZON_FOG_COLOR) },
    uTime: { value: 0 },
  };
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyDome);

  // 2. Infinite Procedural Coastal Beach & Ocean Plane
  const beachGeo = new THREE.PlaneGeometry(340, 340, 1, 1);
  beachGeo.rotateX(-Math.PI / 2);

  const fallbackData = new Uint8Array([0, 0, 0, 0]);
  const fallbackTex = new THREE.DataTexture(fallbackData, 1, 1, THREE.RGBAFormat);
  fallbackTex.needsUpdate = true;

  const beachUniforms = {
    uTime: { value: 0 },
    uWindSpeed: { value: 7.5 },
    uWalkerX: { value: 0 },
    uSunDir: { value: SUN_DIRECTION.clone() },
    uHorizonColor: { value: new THREE.Color(HORIZON_FOG_COLOR) },
    uWavePeriod: { value: WAVE_PERIOD },
    uReflectionMap: { value: fallbackTex as THREE.Texture },
    uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
  };

  const beachMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.0,
  });

  beachMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = beachUniforms.uTime;
    shader.uniforms.uWindSpeed = beachUniforms.uWindSpeed;
    shader.uniforms.uWalkerX = beachUniforms.uWalkerX;
    shader.uniforms.uSunDir = beachUniforms.uSunDir;
    shader.uniforms.uHorizonColor = beachUniforms.uHorizonColor;
    shader.uniforms.uWavePeriod = beachUniforms.uWavePeriod;
    shader.uniforms.uReflectionMap = beachUniforms.uReflectionMap;
    shader.uniforms.uResolution = beachUniforms.uResolution;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vBeachWorldPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vBeachWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindSpeed;
        uniform float uWalkerX;
        uniform vec3 uSunDir;
        uniform vec3 uHorizonColor;
        uniform float uWavePeriod;
        uniform sampler2D uReflectionMap;
        uniform vec2 uResolution;
        varying vec3 vBeachWorldPos;

        float bHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }

        float bNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(bHash(i), bHash(i + vec2(1.0, 0.0)), f.x),
            mix(bHash(i + vec2(0.0, 1.0)), bHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        float bFbm(vec2 p) {
          mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * bNoise(p);
            p = rot * p * 2.03 + vec2(17.3, 9.2);
            a *= 0.5;
          }
          return v;
        }

        // Delicate organic wind-blown beach sand ripples with 2D domain-warping & branching
        vec3 sandRippleField(vec2 p) {
          // Organic 2D domain warp creates sinuous bending and natural ripple bifurcation
          vec2 warpVec = vec2(
            bFbm(p * 0.62 + vec2(3.1, 1.7)),
            bFbm(p * 0.62 + vec2(8.4, 5.9))
          ) - 0.5;
          vec2 q = p + warpVec * 1.15;
          float microWarp = bFbm(q * 1.65) * 3.8;

          // Finer multi-angled ripple wave trains that organically merge & branch
          vec2 dirA = normalize(vec2(-0.28, 0.96));
          vec2 dirB = normalize(vec2( 0.16, 0.987));
          float branchMask = smoothstep(0.28, 0.72, bFbm(p * 0.38 + vec2(11.3, 4.2)));

          float phA = dot(q, dirA) * 26.5 + microWarp;
          float phB = dot(q, dirB) * 34.0 + microWarp * 1.15 + 1.4;

          float rA = sin(phA) + 0.18 * sin(phA * 2.0 - 0.5);
          float dA = cos(phA) + 0.36 * cos(phA * 2.0 - 0.5);
          float rB = sin(phB) + 0.14 * sin(phB * 2.0 - 0.4);
          float dB = cos(phB) + 0.28 * cos(phB * 2.0 - 0.4);

          float h = mix(rA, rB, branchMask * 0.55) * 0.45 + 0.5;
          vec2 grad = mix(dirA * dA, dirB * dB, branchMask * 0.55) * 0.34;
          return vec3(grad, clamp(h, 0.0, 1.0));
        }

        // Multi-directional layered Gerstner-style wave height + analytical gradient
        vec3 organicOceanWave(vec2 p, float t) {
          vec2 grad = vec2(0.0);
          float h = 0.0;

          vec2 d1 = normalize(vec2( 0.24,  0.97));
          vec2 d2 = normalize(vec2(-0.42,  0.91));
          vec2 d3 = normalize(vec2( 0.61,  0.79));
          vec2 d4 = normalize(vec2(-0.73,  0.68));
          vec2 d5 = normalize(vec2( 0.86,  0.51));
          vec2 d6 = normalize(vec2(-0.31,  0.95));

          float ph1 = dot(p, d1) * 1.15 + t * 1.65;
          float ph2 = dot(p, d2) * 1.85 + t * 2.15 + 1.3;
          float ph3 = dot(p, d3) * 2.90 + t * 2.75 + 2.7;
          float ph4 = dot(p, d4) * 4.30 + t * 3.40 + 0.8;
          float ph5 = dot(p, d5) * 6.40 + t * 4.10 + 4.1;
          float ph6 = dot(p, d6) * 9.20 + t * 5.05 + 5.5;

          float s1 = sin(ph1); float c1 = cos(ph1);
          float s2 = sin(ph2); float c2 = cos(ph2);
          float s3 = sin(ph3); float c3 = cos(ph3);
          float s4 = sin(ph4); float c4 = cos(ph4);
          float s5 = sin(ph5); float c5 = cos(ph5);
          float s6 = sin(ph6); float c6 = cos(ph6);

          h += s1 * 0.34 + s2 * 0.24 + s3 * 0.16 + s4 * 0.11 + s5 * 0.08 + s6 * 0.05;
          grad += d1 * (c1 * 0.34 * 1.15)
                + d2 * (c2 * 0.24 * 1.85)
                + d3 * (c3 * 0.16 * 2.90)
                + d4 * (c4 * 0.11 * 4.30)
                + d5 * (c5 * 0.08 * 6.40)
                + d6 * (c6 * 0.05 * 9.20);

          float f0 = bFbm(p * 0.65 + vec2(t * 0.22, t * 0.48));
          float fx = bFbm((p + vec2(0.18, 0.0)) * 0.65 + vec2(t * 0.22, t * 0.48));
          float fz = bFbm((p + vec2(0.0, 0.18)) * 0.65 + vec2(t * 0.22, t * 0.48));
          grad += vec2(fx - f0, fz - f0) * 2.8;
          h += (f0 - 0.5) * 0.42;

          return vec3(grad, h);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 wp = vBeachWorldPos.xz;

        // Shoreline runs parallel to the Strandbeest's +X walking direction
        float coastCurve = -2.42 + 0.34 * sin(wp.x * 0.13) + 0.15 * sin(wp.x * 0.29 + 1.1);

        // Cyclical ocean wave wash advancing close to Leg 26 & receding smoothly
        float wavePhase = (uTime / uWavePeriod) * 6.2831853;
        float swashOffset = sin(wp.x * 0.19) * 0.55 + bFbm(wp * 0.12) * 0.45;
        float primarySwash = 0.5 + 0.5 * sin(wavePhase + swashOffset);
        float swashCurve = pow(primarySwash, 1.35);
        float waterEdge = coastCurve - 1.05 + swashCurve * 1.85;

        // Glossy wet-sand strip extending beneath & beside the ocean-side legs
        float wetEdge = coastCurve + 2.65 + 0.24 * sin(wp.x * 0.23);

        // Positive = landward (beach), Negative = seaward (ocean)
        float dWater = wp.y - waterEdge;

        // 1. Crisp Wind-Rippled Golden Dry Sand
        vec3 rippleInfo = sandRippleField(wp);
        float fineGrain = bNoise(wp * 20.0);
        float macroSand = bFbm(wp * 0.24);

        vec3 drySandLight = vec3(0.88, 0.73, 0.53);
        vec3 drySandDark  = vec3(0.76, 0.60, 0.42);
        vec3 drySand = mix(drySandDark, drySandLight, rippleInfo.z * 0.34 + macroSand * 0.66);
        drySand += (fineGrain - 0.5) * 0.045;

        // 2. Dynamic Glossy Wet-Sand Zone right below the receding foam line
        float wetFactor = 1.0 - smoothstep(coastCurve + 0.55, wetEdge, wp.y);
        float swashSheen = smoothstep(0.0, 0.22, dWater) * (1.0 - smoothstep(0.22, 2.25, dWater));
        float effectiveWet = clamp(wetFactor + swashSheen * 0.58, 0.0, 1.0);

        vec3 wetSand = vec3(0.29, 0.21, 0.15) * (0.88 + 0.22 * macroSand);
        vec3 beachCol = mix(drySand, wetSand, effectiveWet);

        // 3. Organic Layered Gerstner/FBM Ocean Water & Crisp White Sea Foam
        float isWater = 1.0 - smoothstep(-0.12, 0.12, dWater);
        float seaDepth = clamp(-dWater / 16.0, 0.0, 1.0);

        vec3 waveData = organicOceanWave(wp, uTime);
        float waveH = waveData.z;
        float foamNoise = bFbm(wp * vec2(1.15, 1.95) + vec2(uTime * 0.14, uTime * 0.52));
        float fineFoam = bFbm(wp * 3.8 + vec2(-uTime * 0.18, uTime * 0.72));

        vec3 shallowTurquoise = vec3(0.16, 0.45, 0.47);
        vec3 midOcean = vec3(0.09, 0.27, 0.36);
        vec3 deepOcean = vec3(0.07, 0.16, 0.27);
        vec3 waterCol = mix(shallowTurquoise, midOcean, smoothstep(0.0, 0.28, seaDepth));
        waterCol = mix(waterCol, deepOcean, smoothstep(0.22, 0.95, seaDepth));

        float crestGlow = smoothstep(0.12, 0.72, waveH) * (1.0 - seaDepth * 0.52);
        waterCol += vec3(0.30, 0.21, 0.10) * crestGlow * 0.48;

        float leadingFoam = (1.0 - smoothstep(0.0, 0.44, abs(dWater)))
          * smoothstep(0.22, 0.62, foamNoise * 0.65 + fineFoam * 0.35 + 0.26);
        float trailingLace = smoothstep(0.0, 0.16, dWater)
          * (1.0 - smoothstep(0.16, 1.05, dWater))
          * smoothstep(0.50, 0.76, fineFoam);
        float offshoreCrest = smoothstep(0.32, 0.78, waveH)
          * smoothstep(0.36, 0.72, foamNoise)
          * smoothstep(0.5, 3.0, -dWater)
          * smoothstep(46.0, 8.0, -dWater);

        float totalFoam = clamp(leadingFoam * 1.25 + offshoreCrest * 0.72, 0.0, 1.0);
        vec3 foamColor = vec3(1.0, 0.96, 0.90);
        waterCol = mix(waterCol, foamColor, totalFoam);

        vec3 finalSurface = mix(beachCol, waterCol, isWater);
        finalSurface = mix(finalSurface, foamColor, trailingLace * (1.0 - isWater) * 0.65);

        // Pre-sample planar leg reflection for crisp glossy wet-sand mirror contrast
        vec2 screenUV = gl_FragCoord.xy / max(uResolution, vec2(1.0));
        vec2 reflDistort = waveData.xy * mix(0.0018, 0.011, isWater);
        vec2 reflUV = vec2(screenUV.x, 1.0 - screenUV.y) + reflDistort;
        vec4 legRefl = texture2D(uReflectionMap, clamp(reflUV, 0.002, 0.998));
        float mirrorMask = clamp(effectiveWet * 0.96 + isWater * (0.48 - totalFoam * 0.45), 0.0, 1.0);
        float legReflBase = legRefl.a * mirrorMask;

        finalSurface *= (1.0 - legReflBase * 0.54);
        diffuseColor.rgb = finalSurface;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float waterRough = mix(0.05, 0.48, totalFoam);
        float sandRough = mix(0.90, 0.04, effectiveWet);
        roughnessFactor = mix(sandRough, waterRough, isWater);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        // Softly perturb the PBR surface normal with delicate domain-warped beach sand ripples
        float dryMask = (1.0 - effectiveWet) * (1.0 - isWater);
        float rippleDistFade = 1.0 - smoothstep(12.0, 44.0, length(wp - vec2(uWalkerX, 0.0)));
        vec2 sandSlope = rippleInfo.xy * dryMask * rippleDistFade * 0.36;
        vec3 worldPerturbedN = normalize(vec3(-sandSlope.x, 1.0, -sandSlope.y));
        normal = normalize((viewMatrix * vec4(worldPerturbedN, 0.0)).xyz);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Organic Gerstner/FBM wave normals for glossy wet-sand & ocean reflections
        vec3 viewDirW = normalize(cameraPosition - vBeachWorldPos);
        float normalStrength = mix(0.018, 0.17, isWater);
        vec3 surfN = normalize(vec3(-waveData.x * normalStrength, 1.0, -waveData.y * normalStrength));

        vec3 reflDir = reflect(-viewDirW, surfN);
        float fresnel = pow(1.0 - max(dot(viewDirW, surfN), 0.0), 2.75);

        // Reflected sunset sky gradient
        vec3 skyRefl = mix(vec3(0.99, 0.68, 0.36), vec3(0.24, 0.30, 0.48), clamp(reflDir.y * 2.1, 0.0, 1.0));

        // Boosted glistening golden sun specular highlights on wet sand strip & ocean ripples
        float sunSpecDot = max(dot(reflDir, normalize(uSunDir)), 0.0);
        float sunSpecBroad = pow(sunSpecDot, mix(18.0, 42.0, isWater));
        float sunSpecSharp = pow(sunSpecDot, mix(110.0, 230.0, isWater));
        float microGlint = smoothstep(0.42, 0.84, fineFoam);
        vec3 sunGlitter = vec3(1.0, 0.78, 0.38) * sunSpecBroad * mix(1.22, 0.95, isWater)
                        + vec3(1.0, 0.94, 0.76) * sunSpecSharp * (1.9 + microGlint * 2.0);
        sunGlitter *= (1.0 - totalFoam * 0.92);

        float reflStrength = max(effectiveWet * 0.90, isWater * (0.92 - totalFoam * 0.75));
        vec3 envRefl = (skyRefl * (0.20 + 0.72 * fresnel) + sunGlitter) * reflStrength;

        // Crisp mirror-like reflection of the Strandbeest legs & sails on glossy wet sand
        float legReflStrength = legReflBase * (0.72 + 0.28 * fresnel);
        totalEmissiveRadiance += mix(envRefl, legRefl.rgb * 1.42 + sunGlitter * 0.48, legReflStrength);`
      )
      .replace(
        '#include <fog_fragment>',
        `// Directional warm atmospheric horizon-blend mist matching the sky dome to the exact pixel
        float camDist = length(vBeachWorldPos.xz - cameraPosition.xz);
        vec3 rayXZ = normalize(vec3(vBeachWorldPos.x - cameraPosition.x, 0.0, vBeachWorldPos.z - cameraPosition.z));
        vec3 sunXZ = normalize(vec3(uSunDir.x, 0.0, uSunDir.z));
        float horizSunAng = acos(clamp(dot(rayXZ, sunXZ), -1.0, 1.0));
        vec3 horizonMistCol = uHorizonColor + vec3(1.0, 0.68, 0.34) * exp(-horizSunAng * 2.8) * 0.44;

        // Smooth exponential mist dissolving the distant ocean-to-sky horizon edge completely
        float mistFactor = 1.0 - exp(-pow(camDist * 0.0175, 1.65));
        mistFactor = clamp(mistFactor + smoothstep(85.0, 155.0, camDist), 0.0, 1.0);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, horizonMistCol, mistFactor);`
      );
  };

  const beachMesh = new THREE.Mesh(beachGeo, beachMat);
  beachMesh.receiveShadow = true;
  beachMesh.position.set(0, 0, 0);
  group.add(beachMesh);

  return {
    group,
    skyDome,
    beachMesh,
    setReflectionTexture(tex: THREE.Texture, width: number, height: number) {
      beachUniforms.uReflectionMap.value = tex;
      beachUniforms.uResolution.value.set(width, height);
    },
    update(time: number, worldX: number, windSpeed: number): number {
      skyUniforms.uTime.value = time;
      beachUniforms.uTime.value = time;
      beachUniforms.uWindSpeed.value = windSpeed;
      beachUniforms.uWalkerX.value = worldX;

      skyDome.position.x = worldX;
      beachMesh.position.x = worldX;

      const wavePhase = (time / WAVE_PERIOD) * Math.PI * 2;
      return Math.pow(0.5 + 0.5 * Math.sin(wavePhase), 1.35);
    },
    dispose() {
      skyGeo.dispose();
      skyMat.dispose();
      beachGeo.dispose();
      beachMat.dispose();
      fallbackTex.dispose();
    },
  };
}
