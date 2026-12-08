import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { solveChassisStep } from '../kinematics/jansen';
import { StrandbeestModel } from '../scene/StrandbeestModel';
import {
  HORIZON_FOG_COLOR,
  SUN_DIRECTION,
  createSunsetBeach,
} from '../scene/SunsetBeach';
import { FootprintTrail } from '../scene/FootprintTrail';
import { BeachAudio } from '../audio/BeachAudio';

export interface TelemetryData {
  walkSpeed: number; // m/s
  crankRpm: number; // RPM
}

interface StrandbeestCanvasProps {
  isPlaying: boolean;
  windSpeed: number;
  mechanismMode: boolean;
  soundEnabled: boolean;
  onTelemetryUpdate?: (data: TelemetryData) => void;
}

/** Converts wind speed (m/s) into crankshaft angular velocity (rad/s) */
const WIND_TO_OMEGA = 0.42;

export const StrandbeestCanvas: React.FC<StrandbeestCanvasProps> = ({
  isPlaying,
  windSpeed,
  mechanismMode,
  soundEnabled,
  onTelemetryUpdate,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<BeachAudio | null>(null);
  const stateRef = useRef({
    isPlaying,
    windSpeed,
    mechanismMode,
    soundEnabled,
    onTelemetryUpdate,
  });

  useEffect(() => {
    stateRef.current.isPlaying = isPlaying;
    stateRef.current.windSpeed = windSpeed;
    stateRef.current.mechanismMode = mechanismMode;
    stateRef.current.soundEnabled = soundEnabled;
    stateRef.current.onTelemetryUpdate = onTelemetryUpdate;

    if (audioRef.current) {
      audioRef.current.setEnabled(soundEnabled);
    }
  }, [isPlaying, windSpeed, mechanismMode, soundEnabled, onTelemetryUpdate]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const audio = new BeachAudio();
    audioRef.current = audio;

    // Scene with warm golden-amber exponential fog blending ocean/beach seamlessly into sunset sky
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(HORIZON_FOG_COLOR);
    scene.fog = new THREE.FogExp2(HORIZON_FOG_COLOR, 0.0155);

    // Elevated 3/4 coastal camera framing:
    // trailing footprints (-X foreground-left), walking Strandbeest (center),
    // ocean shoreline & wet-sand reflections (-Z), and glowing sunset sun path over the water
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(44, width / height, 0.05, 260);
    camera.position.set(-4.5, 2.75, 4.95);

    // Mirror camera for real-time planar leg reflections on glossy wet sand
    const mirrorCamera = new THREE.PerspectiveCamera(44, width / height, 0.05, 260);

    // Renderer with crisp soft shadows & ACES Filmic tone mapping
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    const dpr = Math.min(window.devicePixelRatio, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.appendChild(renderer.domElement);

    // Crisp planar reflection render target for glossy wet-sand leg reflections
    const reflTarget = new THREE.WebGLRenderTarget(
      Math.max(384, Math.floor(width * 0.75)),
      Math.max(384, Math.floor(height * 0.75)),
      {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
      }
    );

    // OrbitControls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.target.set(0.35, 1.05, -0.55);
    controls.minDistance = 1.6;
    controls.maxDistance = 20;
    controls.maxPolarAngle = Math.PI * 0.488;
    controls.update();

    // Lighting: Low-angle golden sunset DirectionalLight casting long sharp shadows
    const hemiLight = new THREE.HemisphereLight(0xffd0a1, 0x6f543d, 0.85);
    scene.add(hemiLight);

    const sunOffset = SUN_DIRECTION.clone().multiplyScalar(24);
    const sunLight = new THREE.DirectionalLight(0xffb566, 2.65);
    sunLight.position.copy(sunOffset);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 52;
    const shadowBound = 7.2;
    sunLight.shadow.camera.left = -shadowBound;
    sunLight.shadow.camera.right = shadowBound;
    sunLight.shadow.camera.top = shadowBound;
    sunLight.shadow.camera.bottom = -shadowBound;
    sunLight.shadow.bias = -0.00035;
    sunLight.shadow.normalBias = 0.014;
    sunLight.shadow.radius = 1.4;
    scene.add(sunLight);
    scene.add(sunLight.target);

    // Cool coastal sky fill from the beach side so camera-facing PVC rods stay crisp
    const beachFill = new THREE.DirectionalLight(0xbed2f2, 0.58);
    beachFill.position.set(-5.0, 4.5, 8.5);
    scene.add(beachFill);

    // Procedural Sunset Beach, Ocean Waves & Sky Dome
    const beach = createSunsetBeach();
    beach.setReflectionTexture(reflTarget.texture, width * dpr, height * dpr);
    scene.add(beach.group);

    // Recessed Sand Footprints Trail
    const footprints = new FootprintTrail();
    scene.add(footprints.mesh);

    // Strandbeest 3D Model (18 pairs = 36 legs, elevated truss, 6 glowing sails, Mechanism Mode)
    const strandbeest = new StrandbeestModel();
    scene.add(strandbeest.root);

    // Simulation state
    let crankAngle = 0;
    let worldX = 0;
    let simTime = 0;
    let envTime = 0;
    let smoothedWalkSpeed = 0;
    let lastTelemetryPush = 0;

    // Seed an initial walking state so footprints & leg pose look alive right away
    const initialState = solveChassisStep(crankAngle, crankAngle);
    strandbeest.update(
      initialState,
      worldX,
      0,
      stateRef.current.windSpeed,
      stateRef.current.mechanismMode
    );

    const savedBg = scene.background;
    const savedFog = scene.fog;
    const clearColorScratch = new THREE.Color(0x000000);

    let rafId = 0;
    let lastTime = performance.now();

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);

      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      envTime += dt;

      const {
        isPlaying: playing,
        windSpeed: wind,
        mechanismMode: mechMode,
        onTelemetryUpdate: reportTelemetry,
      } = stateRef.current;

      let instantWalkSpeed = 0;
      let crankRpm = 0;

      if (playing) {
        simTime += dt;
        const prevAngle = crankAngle;
        const omega = wind * WIND_TO_OMEGA;
        crankAngle -= omega * dt;
        crankRpm = (omega / (Math.PI * 2)) * 60;

        const kinState = solveChassisStep(prevAngle, crankAngle);
        worldX += kinState.deltaWorldX;
        instantWalkSpeed = dt > 1e-4 ? kinState.deltaWorldX / dt : 0;

        // Smooth camera & OrbitControls tracking parallel to the shoreline
        camera.position.x += kinState.deltaWorldX;
        controls.target.x += kinState.deltaWorldX;

        // Keep low-angle sunset shadow camera centered on the Strandbeest
        sunLight.position.set(worldX + sunOffset.x, sunOffset.y, sunOffset.z);
        sunLight.target.position.set(worldX, 0.4, 0);
        sunLight.target.updateMatrixWorld();

        strandbeest.update(kinState, worldX, simTime, wind, mechMode);
        footprints.update(kinState, worldX, simTime);
      } else {
        const kinState = solveChassisStep(crankAngle, crankAngle);
        strandbeest.update(kinState, worldX, simTime, wind, mechMode);
      }

      const waveWash = beach.update(envTime, worldX, wind);
      audio.update(waveWash, playing ? wind : wind * 0.65, envTime);

      smoothedWalkSpeed += (instantWalkSpeed - smoothedWalkSpeed) * Math.min(1, dt * 8);
      if (reportTelemetry && now - lastTelemetryPush > 100) {
        lastTelemetryPush = now;
        reportTelemetry({
          walkSpeed: Math.max(0, smoothedWalkSpeed),
          crankRpm: Math.max(0, crankRpm),
        });
      }

      controls.update();

      // --- Pass 1: Render Strandbeest planar reflection into reflTarget ---
      mirrorCamera.fov = camera.fov;
      mirrorCamera.aspect = camera.aspect;
      mirrorCamera.updateProjectionMatrix();
      mirrorCamera.position.set(camera.position.x, -camera.position.y, camera.position.z);
      mirrorCamera.up.set(0, 1, 0);
      mirrorCamera.lookAt(controls.target.x, -controls.target.y, controls.target.z);

      beach.group.visible = false;
      footprints.mesh.visible = false;
      scene.background = null;
      scene.fog = null;

      renderer.setRenderTarget(reflTarget);
      renderer.setClearColor(clearColorScratch, 0);
      renderer.clear();
      renderer.render(scene, mirrorCamera);

      // --- Pass 2: Main coastal scene render ---
      renderer.setRenderTarget(null);
      scene.background = savedBg;
      scene.fog = savedFog;
      beach.group.visible = true;
      footprints.mesh.visible = true;
      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      const currentDpr = Math.min(window.devicePixelRatio, 2);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(currentDpr);
      renderer.setSize(w, h);
      reflTarget.setSize(
        Math.max(384, Math.floor(w * 0.75)),
        Math.max(384, Math.floor(h * 0.75))
      );
      beach.setReflectionTexture(reflTarget.texture, w * currentDpr, h * currentDpr);
    };

    window.addEventListener('resize', handleResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      controls.dispose();
      audio.dispose();
      audioRef.current = null;
      reflTarget.dispose();
      strandbeest.dispose();
      footprints.dispose();
      beach.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div ref={containerRef} className="viewport-canvas" />;
};
