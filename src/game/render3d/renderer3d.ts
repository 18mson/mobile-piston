import * as THREE from 'three';
import type { CarId, CarPalette, RacerState, Track } from '../types';
import { type World3D } from './world';
import { createVoxelWorld, type VoxelWorld3D } from './voxelWorld';
import { AdaptiveResolutionScaler, detectQualityProfile, type QualityProfile } from './qualityProfile';
import type { VoxelGrid } from '../voxel/grid';
import { MAX_CLIMB_STEP_WU, VOXEL_XY_SIZE } from '../voxel/constants';
import { MAT_DECK, getMaterialDef } from '../voxel/materials';
import type { CheckpointGate } from '../voxel/nav';
import type { RoadGraph } from '../world/worldPackage';
import { CarView } from './cars';
import { CameraRig, type CameraMode } from './cameraRig';
import { createGarageRoom, GARAGE_CAMERA_PRESETS, type GarageFocus } from './garageRoom';
import { AI_LIVERIES, getCar } from '../data/cars';
import { getTire } from '../data/tires';
import type { DrivingLineMode } from '../racingLine';
import { curvatureAt, nearestOnTrack, sampleAtDistance } from '../track/geometry';
import { RENDER_HEIGHT, RENDER_WIDTH, ROAD_Y, WORLD_CENTER_X, WORLD_CENTER_Y, WORLD_SCALE, toSceneX, toSceneZ } from './constants';
import { ParticleFx } from './particles';
import { ArcadeWorldVisuals, SpriteSheetFxPool } from './spriteFx';
import { WeatherFx } from './weatherFx';
import type { ArcadeFxEvent } from '../types';
import type { ArcadeSimState } from '../arcade';
import { setGlassSunLight } from './glassMaterial';
import { PX_TO_WU, REF_H, REF_W } from '../world/worldScale';

export { type CameraMode } from './cameraRig';

interface RenderMode {
  paused?: boolean;
}

export class Renderer3D {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cameraRig = new CameraRig(RENDER_WIDTH / RENDER_HEIGHT);
  private renderWidth = RENDER_WIDTH;
  private renderHeight = RENDER_HEIGHT;
  private world: VoxelWorld3D;
  private qualityProfile: QualityProfile;
  private resScaler: AdaptiveResolutionScaler;
  private track: Track;
  private carRoot = new THREE.Group();
  private attractRoot = new THREE.Group();
  private attractCars: CarView[] = [];
  private cars = new Map<string, CarView>();
  private playerCar: CarView | null = null;
  private player: RacerState | null = null;
  private reducedMotion = false;

  // Cockpit view overlay parts (attached to camera when in cockpit view)
  private cockpitRoot = new THREE.Group();
  private steeringWheel: THREE.Group | null = null;
  private cockpitHoodMat = new THREE.MeshLambertMaterial({ color: '#ff8f3d', flatShading: true });
  private cockpitShadeMat = new THREE.MeshLambertMaterial({ color: '#d93b2b', flatShading: true });
  private cockpitStripeMat = new THREE.MeshLambertMaterial({ color: '#16181d', flatShading: true });
  private cockpitRevLeds: THREE.Mesh[] = [];
  private cockpitClosedFrame = new THREE.Group();
  private cockpitHoodGroup = new THREE.Group();
  private cockpitHoodScoop: THREE.Mesh | null = null;
  private cockpitBlowerGroup = new THREE.Group();
  private cockpitRollCageGroup = new THREE.Group();
  private cockpitOpenWheelsGroup = new THREE.Group();
  private cockpitPopUpsGroup = new THREE.Group();
  private cockpitCenterHood: THREE.Mesh | null = null;
  private cockpitConsoleGroup = new THREE.Group();
  private cockpitDashDeck: THREE.Mesh | null = null;
  private cockpitDashTrim: THREE.Mesh | null = null;
  /** true = centred seat (F1, Guido), false = right-hand driver seat, null = not applied yet */
  private seatLayoutOpen: boolean | null = null;

  // Skid marks on road surface when drifting or slipping
  private skidMesh: THREE.InstancedMesh;
  private skidDummy = new THREE.Object3D();
  private skidIndex = 0;
  private maxSkids = 800;
  private lastSkidPos = new Map<string, { x: number; y: number }>();
  // Dirt, tyre smoke and collision sparks
  private fx = new ParticleFx();
  private spriteFx = new SpriteSheetFxPool();
  private arcadeVisuals = new ArcadeWorldVisuals();
  // Rain streaks + the current weather levels (0..1)
  private weatherFx = new WeatherFx();
  private rainLevel = 0;
  private wetLevel = 0;
  private readonly clearFogColor = new THREE.Color('#a8cfd5');
  private readonly stormFogColor = new THREE.Color('#76838f');
  private readonly clearBackdrop = new THREE.Color('#8ebfcb');
  private readonly stormBackdrop = new THREE.Color('#6b7985');
  private readonly weatherColor = new THREE.Color();

  // Dirt tire tracks left when cars drive offroad on soil/grass or dirt road sections (kept for the match)
  private dirtMesh: THREE.InstancedMesh;
  private dirtDummy = new THREE.Object3D();
  private dirtIndex = 0;
  private maxDirts = 4000;
  private lastDirtPos = new Map<string, { x: number; y: number }>();

  // Expanding water ripple rings when cars splash through puddles
  private wakeMesh: THREE.InstancedMesh;
  private wakeDummy = new THREE.Object3D();
  private wakes: { x: number; z: number; life: number; maxLife: number }[] = [];
  private wakeIndex = 0;
  private maxWakes = 96;
  private lastWakePos = new Map<string, { x: number; y: number }>();
  private lastCarBurstAt = new Map<string, number>();

  // Attract camera smoothing
  private attractCamPos = new THREE.Vector3();
  private attractCamLook = new THREE.Vector3();
  private attractInitialized = false;
  private readonly editorRaycaster = new THREE.Raycaster();
  private readonly editorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -ROAD_Y);
  private readonly editorHit = new THREE.Vector3();
  private readonly editorNdc = new THREE.Vector2();

  // 3D Garage Room state
  private garageRoom = createGarageRoom();
  private garageCarView: CarView | null = null;
  private garageCarKey = '';
  private garageYaw = GARAGE_CAMERA_PRESETS.overview.yaw;
  private garagePitch = GARAGE_CAMERA_PRESETS.overview.pitch;
  private garageDist = GARAGE_CAMERA_PRESETS.overview.distance;
  private garageLook = new THREE.Vector3(0, GARAGE_CAMERA_PRESETS.overview.lookY, 0);
  private garageFocus: GarageFocus = 'overview';
  private garageTargetYaw = GARAGE_CAMERA_PRESETS.overview.yaw;
  private garageTargetPitch = GARAGE_CAMERA_PRESETS.overview.pitch;
  private garageTargetDist = GARAGE_CAMERA_PRESETS.overview.distance;
  private garageTargetLook = new THREE.Vector3(0, GARAGE_CAMERA_PRESETS.overview.lookY, 0);
  private garageUserOrbited = false;
  private garageIdleTimer = 0;
  private readonly garageBgColor = new THREE.Color('#091119');
  private readonly garageFogColor = new THREE.Color('#091119');
  private debugReferenceMesh: THREE.Mesh | null = null;
  private debugReferenceTexture: THREE.Texture | null = null;
  private debugReferenceOpacity = 0.45;
  private debugReferenceLoadId = 0;
  private debugSlopeMesh: THREE.Mesh | null = null;
  private debugSlopeOpacity = 0.62;
  private debugFreeFly = false;
  private debugFreeFlyPos = new THREE.Vector3();
  private debugFreeFlyYaw = 0;
  private debugFreeFlyPitch = 0;
  private debugFreeFlyKeys = new Set<string>();
  private debugFreeFlyDragging = false;
  private debugFreeFlyLastPointer = { x: 0, y: 0 };
  private debugFreeFlyLastTime = 0;
  private debugContactProbe = false;
  private debugContactProbeGroup: THREE.Group | null = null;
  private debugContactHitbox: THREE.LineSegments | null = null;
  private debugContactLines: THREE.LineSegments | null = null;
  private debugContactMarkers: THREE.Mesh[] = [];
  private debugRouteOverlayGroup: THREE.Group | null = null;
  private debugRouteTargetLine: THREE.Line | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    track: Track,
    voxelGrid?: VoxelGrid,
    gates?: CheckpointGate[],
    eventMarkers?: readonly { x: number; y: number }[],
    trafficGraph?: RoadGraph,
  ) {
    this.canvas = canvas;
    this.track = track;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.qualityProfile = detectQualityProfile(this.renderer.getContext());
    this.resScaler = new AdaptiveResolutionScaler(this.qualityProfile);
    this.renderWidth = this.resScaler.currentWidth;
    this.renderHeight = this.resScaler.currentHeight;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(this.renderWidth, this.renderHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = this.qualityProfile.shadowMapEnabled;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor('#8ebfcb', 1);
    canvas.width = this.renderWidth;
    canvas.height = this.renderHeight;
    canvas.dataset.cameraMode = this.cameraRig.mode;
    canvas.dataset.qualityTier = this.qualityProfile.tier;

    this.scene.fog = new THREE.Fog('#a8cfd5', 210, 720);
    this.world = createVoxelWorld(track, this.qualityProfile, voxelGrid, gates, eventMarkers, trafficGraph);
    // V3 camera terrain clamp: deck-aware ground height at a scene point.
    const grid = this.world.grid;
    this.cameraRig.setGroundSampler((sceneX, sceneZ, hintWu) => {
      const wx = sceneX / WORLD_SCALE + WORLD_CENTER_X;
      const wy = sceneZ / WORLD_SCALE + WORLD_CENTER_Y;
      return ROAD_Y + grid.groundHeightForWorld(wx, wy, hintWu) * WORLD_SCALE;
    });
    const worldDiagonalScene = Math.hypot(this.world.grid.worldWidth, this.world.grid.worldHeight) * WORLD_SCALE;
    // V3: mountain silhouettes must read from the valley floor, so the
    // fog far plane scales with the world diagonal instead of the
    // legacy 720-unit cap (which fogged out every peak beyond 2,880 wu).
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.far = THREE.MathUtils.clamp(worldDiagonalScene * 0.8, 720, 4500);
      this.scene.fog.near = Math.min(210, this.scene.fog.far * 0.3);
    }
    this.cameraRig.camera.far = THREE.MathUtils.clamp(worldDiagonalScene + 400, 1600, 9000);
    this.cameraRig.camera.updateProjectionMatrix();
    this.scene.add(this.world.root);
    this.scene.add(this.garageRoom.root);
    this.scene.add(this.carRoot);
    this.scene.add(this.attractRoot);
    this.scene.add(this.cameraRig.camera);

    this.buildCockpitView();
    this.cameraRig.camera.add(this.cockpitRoot);

    for (let i = 0; i < 3; i += 1) {
      const livery = AI_LIVERIES[i];
      const view = new CarView(livery.carId, livery.palette, livery.number, false);
      this.attractCars.push(view);
      this.attractRoot.add(view.group);
    }

    const ambient = new THREE.AmbientLight('#ffffff', 0.28);
    this.scene.add(ambient);

    // Tire skid marks on road surface
    const skidGeo = new THREE.PlaneGeometry(0.36, 0.85);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x14161a,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, this.maxSkids);
    this.skidMesh.frustumCulled = false;
    for (let i = 0; i < this.maxSkids; i += 1) {
      this.skidDummy.position.set(0, -999, 0);
      this.skidDummy.scale.set(0, 0, 0);
      this.skidDummy.updateMatrix();
      this.skidMesh.setMatrixAt(i, this.skidDummy.matrix);
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.skidMesh);

    // Dirt tire tracks on offroad ground & dirt road sections
    const dirtGeo = new THREE.PlaneGeometry(0.44, 0.92);
    dirtGeo.rotateX(-Math.PI / 2);
    const dirtMat = new THREE.MeshBasicMaterial({
      color: 0x4b331e,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.dirtMesh = new THREE.InstancedMesh(dirtGeo, dirtMat, this.maxDirts);
    this.dirtMesh.frustumCulled = false;
    for (let i = 0; i < this.maxDirts; i += 1) {
      this.dirtDummy.position.set(0, -999, 0);
      this.dirtDummy.scale.set(0, 0, 0);
      this.dirtDummy.updateMatrix();
      this.dirtMesh.setMatrixAt(i, this.dirtDummy.matrix);
    }
    this.dirtMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.dirtMesh);

    // Expanding water ripples when cars drive through puddles
    const wakeGeo = new THREE.RingGeometry(0.45, 0.72, 14);
    wakeGeo.rotateX(-Math.PI / 2);
    const wakeMat = new THREE.MeshBasicMaterial({
      color: 0xdcf6fc,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
    });
    this.wakeMesh = new THREE.InstancedMesh(wakeGeo, wakeMat, this.maxWakes);
    this.wakeMesh.frustumCulled = false;
    for (let i = 0; i < this.maxWakes; i += 1) {
      this.wakeDummy.position.set(0, -999, 0);
      this.wakeDummy.scale.set(0, 0, 0);
      this.wakeDummy.updateMatrix();
      this.wakeMesh.setMatrixAt(i, this.wakeDummy.matrix);
      this.wakes.push({ x: 0, z: -999, life: 0, maxLife: 0.48 });
    }
    this.wakeMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.wakeMesh);
    this.scene.add(this.fx.mesh);
    this.scene.add(this.spriteFx.root);
    this.scene.add(this.arcadeVisuals.root);
    this.scene.add(this.weatherFx.mesh);
  }

  private buildCockpitView(): void {
    // Pixel-art GT cockpit interior matching reference image (windshield frame, mirrors, dash, digital cluster, racing wheel & gloves)
    // Positioned in camera local space (looking down -Z)
    const interiorDarkMat = new THREE.MeshLambertMaterial({ color: '#141a20', flatShading: true });
    const dashMat = new THREE.MeshLambertMaterial({ color: '#222b34', flatShading: true });
    const trimAccentMat = new THREE.MeshLambertMaterial({ color: '#3b4a56', flatShading: true });
    const screenMat = new THREE.MeshBasicMaterial({ color: '#12222d' });
    const mirrorGlassMat = new THREE.MeshBasicMaterial({ color: '#58788a' });
    const mirrorRoadMat = new THREE.MeshBasicMaterial({ color: '#243038' });
    const mirrorCarMat = new THREE.MeshBasicMaterial({ color: '#ff5238' });
    const gloveDarkMat = new THREE.MeshLambertMaterial({ color: '#1b2128', flatShading: true });
    const gloveYellowMat = new THREE.MeshLambertMaterial({ color: '#f5c518', flatShading: true });

    // 1. Right-hand driver seat: the camera sits right of the car's centre line, so only the right A-pillar,
    //    the roof header and the right door are close; the windshield simply runs off the left edge of the screen.
    const roofBar = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.16, 0.22), interiorDarkMat);
    roofBar.position.set(-0.2, 0.52, -0.65);
    this.cockpitClosedFrame.add(roofBar);

    const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.0, 0.2), interiorDarkMat);
    rightPillar.position.set(0.74, 0.1, -0.62);
    rightPillar.rotation.z = 0.2;
    this.cockpitClosedFrame.add(rightPillar);

    // Right door: window sill + door top, beyond the pillar
    const doorSill = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.2, 0.5), interiorDarkMat);
    doorSill.position.set(1.18, -0.3, -0.56);
    this.cockpitClosedFrame.add(doorSill);
    const doorTrim = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.03, 0.5), this.cockpitShadeMat);
    doorTrim.position.set(1.18, -0.195, -0.56);
    this.cockpitClosedFrame.add(doorTrim);
    const sideMirror = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.05), this.cockpitHoodMat);
    sideMirror.position.set(1.08, -0.1, -0.78);
    this.cockpitClosedFrame.add(sideMirror);

    // 3. Rear-view mirror: on the car's centre line, i.e. at the left edge of the screen
    const mirrorGroup = new THREE.Group();
    mirrorGroup.position.set(-0.64, 0.31, -0.70);
    mirrorGroup.rotation.y = -0.2;

    const mirrorStem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.12, 4), interiorDarkMat);
    mirrorStem.position.set(0, 0.08, -0.01);
    const mirrorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 0.024), interiorDarkMat);
    const mirrorSky = new THREE.Mesh(new THREE.PlaneGeometry(0.215, 0.05), mirrorGlassMat);
    mirrorSky.position.set(0, 0, 0.013);
    const mirrorRoad = new THREE.Mesh(new THREE.PlaneGeometry(0.215, 0.025), mirrorRoadMat);
    mirrorRoad.position.set(0, -0.012, 0.014);
    const mirrorTrailingCar = new THREE.Mesh(new THREE.PlaneGeometry(0.032, 0.018), mirrorCarMat);
    mirrorTrailingCar.position.set(0.03, -0.008, 0.015);
    mirrorGroup.add(mirrorStem, mirrorFrame, mirrorSky, mirrorRoad, mirrorTrailingCar);
    this.cockpitClosedFrame.add(mirrorGroup);
    this.cockpitRoot.add(this.cockpitClosedFrame);

    // 4. Visible Hood & Front Fenders (color & attachments match player's selected car)
    const centerHood = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.06, 0.68), this.cockpitHoodMat);
    centerHood.position.set(0, -0.35, -1.06);
    centerHood.rotation.x = 0.05;
    this.cockpitCenterHood = centerHood;
    this.cockpitHoodGroup.add(centerHood);

    const hoodScoop = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.035, 0.36), this.cockpitShadeMat);
    hoodScoop.position.set(0, -0.315, -1.08);
    hoodScoop.rotation.x = 0.05;
    this.cockpitHoodScoop = hoodScoop;
    this.cockpitHoodGroup.add(hoodScoop);

    for (const side of [-1, 1]) {
      const fender = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.10, 0.70), this.cockpitShadeMat);
      fender.position.set(side * 0.58, -0.31, -1.05);
      fender.rotation.x = 0.04;
      this.cockpitHoodGroup.add(fender);
    }
    this.cockpitRoot.add(this.cockpitHoodGroup);

    // Car-specific cockpit features:
    // (a) Bagas supercharger blower
    const chromeBlowerMat = new THREE.MeshLambertMaterial({ color: '#e6ebf0', flatShading: true });
    const blowerBlock = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.18, 0.42), chromeBlowerMat);
    blowerBlock.position.set(0, -0.24, -1.06);
    const blowerIntake = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.1, 0.12), interiorDarkMat);
    blowerIntake.position.set(0, -0.22, -0.84);
    this.cockpitBlowerGroup.add(blowerBlock, blowerIntake);
    this.cockpitRoot.add(this.cockpitBlowerGroup);

    // (b) Hachi open pop-up headlight housings at front corners
    for (const side of [-1, 1]) {
      const popUp = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.18), this.cockpitHoodMat);
      popUp.position.set(side * 0.48, -0.28, -1.32);
      this.cockpitPopUpsGroup.add(popUp);
    }
    this.cockpitRoot.add(this.cockpitPopUpsGroup);

    // (c) Kepik tubular roll-cage bars
    const cageTop = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.8, 8), this.cockpitStripeMat);
    cageTop.rotation.z = Math.PI / 2;
    cageTop.position.set(0, 0.45, -0.62);
    this.cockpitRollCageGroup.add(cageTop);
    for (const side of [-1, 1]) {
      const cageBar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.85, 8), this.cockpitStripeMat);
      cageBar.position.set(side * 0.72, 0.08, -0.64);
      cageBar.rotation.z = side * 0.25;
      this.cockpitRollCageGroup.add(cageBar);
    }
    this.cockpitRoot.add(this.cockpitRollCageGroup);

    // (d) Kart & Kepik exposed front wheels
    const tireMat = new THREE.MeshLambertMaterial({ color: '#181b22', flatShading: true });
    for (const side of [-1, 1]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.2, 10), tireMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(side * 0.74, -0.34, -1.06);
      this.cockpitOpenWheelsGroup.add(wheel);
    }
    this.cockpitRoot.add(this.cockpitOpenWheelsGroup);

    // 5. Sculpted Dashboard & Center Console
    const dashDeck = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.18, 0.42), dashMat);
    dashDeck.position.set(0, -0.39, -0.68);
    this.cockpitDashDeck = dashDeck;
    this.cockpitRoot.add(dashDeck);

    const dashTrim = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.025, 0.04), trimAccentMat);
    dashTrim.position.set(0, -0.31, -0.50);
    this.cockpitDashTrim = dashTrim;
    this.cockpitRoot.add(dashTrim);

    // Centre console (sits between the seats: left of a right-hand driver)
    const consoleStack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.32, 0.22), interiorDarkMat);
    consoleStack.position.set(0.28, -0.44, -0.62);
    const consoleScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.10), screenMat);
    consoleScreen.position.set(0.28, -0.36, -0.505);
    const consoleGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.02), new THREE.MeshBasicMaterial({ color: '#ff8f3d' }));
    consoleGlow.position.set(0.28, -0.38, -0.503);
    this.cockpitConsoleGroup.add(consoleStack, consoleScreen, consoleGlow);
    this.cockpitRoot.add(this.cockpitConsoleGroup);

    // 6. Instrument Binnacle & Digital Gauge Cluster behind wheel
    const binnacleHood = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.20), interiorDarkMat);
    binnacleHood.position.set(-0.06, -0.22, -0.60);
    const clusterBack = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.12), screenMat);
    clusterBack.position.set(-0.06, -0.22, -0.498);
    this.cockpitRoot.add(binnacleHood, clusterBack);

    // Rev indicator LEDs inside cluster
    this.cockpitRevLeds = [];
    const ledColors = ['#34d399', '#34d399', '#a3e635', '#facc15', '#fb923c', '#ef4444', '#ef4444'];
    for (let i = 0; i < ledColors.length; i += 1) {
      const led = new THREE.Mesh(
        new THREE.PlaneGeometry(0.028, 0.016),
        new THREE.MeshBasicMaterial({ color: ledColors[i] }),
      );
      led.position.set(-0.15 + i * 0.032, -0.185, -0.495);
      led.visible = false;
      this.cockpitRoot.add(led);
      this.cockpitRevLeds.push(led);
    }

    // Digital speedometer core graphic on cluster
    const clusterRing = new THREE.Mesh(
      new THREE.RingGeometry(0.028, 0.038, 12),
      new THREE.MeshBasicMaterial({ color: '#ff8f3d', side: THREE.DoubleSide }),
    );
    clusterRing.position.set(-0.06, -0.23, -0.495);
    this.cockpitRoot.add(clusterRing);

    // 7. Steering Column & Racing Wheel with Gloved Hands
    const steeringColumn = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.22, 6), interiorDarkMat);
    steeringColumn.position.set(-0.06, -0.34, -0.52);
    steeringColumn.rotation.x = Math.PI / 5;
    this.cockpitRoot.add(steeringColumn);

    const wheelGroup = new THREE.Group();
    wheelGroup.position.set(-0.06, -0.28, -0.43);
    wheelGroup.rotation.x = Math.PI / 6.5;

    // Sport rim
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.019, 6, 12), interiorDarkMat);
    wheelGroup.add(rim);

    // Center spoke + horn emblem
    const spokeH = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.024, 0.016), trimAccentMat);
    const spokeV = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.11, 0.016), trimAccentMat);
    spokeV.position.y = -0.05;
    const centerBoss = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.022, 6), interiorDarkMat);
    centerBoss.rotation.x = Math.PI / 2;
    const emblem = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.025), this.cockpitHoodMat);
    wheelGroup.add(spokeH, spokeV, centerBoss, emblem);

    // Driver hands at 9-and-3 wearing dark racing gloves with yellow accents (matching photo)
    for (const side of [-1, 1]) {
      const glove = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.058, 0.072), gloveDarkMat);
      glove.position.set(side * 0.112, 0, 0.015);
      wheelGroup.add(glove);

      const gloveStripe = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.022, 0.045), gloveYellowMat);
      gloveStripe.position.set(side * 0.112, 0.01, 0.022);
      wheelGroup.add(gloveStripe);

      const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.048, 0.18), interiorDarkMat);
      sleeve.position.set(side * 0.125, -0.06, 0.11);
      sleeve.rotation.x = -Math.PI / 6;
      wheelGroup.add(sleeve);
    }

    this.cockpitRoot.add(wheelGroup);
    this.steeringWheel = wheelGroup;
    this.cockpitRoot.visible = false;
  }

  /** Moves the centre-line parts of the cockpit: right-hand driver seat for two-seaters, centred for F1 / Guido. */
  private applySeatLayout(isOpen: boolean): void {
    if (this.seatLayoutOpen === isOpen) return;
    this.seatLayoutOpen = isOpen;
    const shift = isOpen ? 0 : -0.34;
    this.cockpitHoodGroup.position.x = shift;
    this.cockpitBlowerGroup.position.x = shift;
    this.cockpitPopUpsGroup.position.x = shift;
    this.cockpitRollCageGroup.position.x = shift;
    this.cockpitConsoleGroup.position.x = isOpen ? 0 : -0.84;
    for (const part of [this.cockpitDashDeck, this.cockpitDashTrim]) {
      if (!part) continue;
      part.position.x = isOpen ? 0 : -0.3;
      part.scale.x = isOpen ? 1 : 1.35;
    }
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    this.cameraRig.setReducedMotion(reduced);
  }

  cycleCamera(): CameraMode {
    const nextMode = this.cameraRig.cycle();
    this.canvas.dataset.cameraMode = nextMode;
    return nextMode;
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraRig.setMode(mode, false);
    this.canvas.dataset.cameraMode = mode;
  }

  setDebugReferenceOverlay(enabled: boolean, opacity = this.debugReferenceOpacity): void {
    this.debugReferenceOpacity = THREE.MathUtils.clamp(opacity, 0, 1);
    if (!enabled) {
      this.debugReferenceLoadId += 1;
      delete this.canvas.dataset.debugReferenceOverlay;
      if (this.debugReferenceMesh) {
        this.scene.remove(this.debugReferenceMesh);
        this.debugReferenceMesh.geometry.dispose();
        (this.debugReferenceMesh.material as THREE.Material).dispose();
        this.debugReferenceMesh = null;
      }
      this.debugReferenceTexture?.dispose();
      this.debugReferenceTexture = null;
      return;
    }
    if (this.debugReferenceMesh) {
      (this.debugReferenceMesh.material as THREE.MeshBasicMaterial).opacity = this.debugReferenceOpacity;
      return;
    }

    const loadId = ++this.debugReferenceLoadId;
    this.canvas.dataset.debugReferenceOverlay = 'loading';
    new THREE.TextureLoader().load('/world/alpine-reference.jpg', (texture) => {
      if (loadId !== this.debugReferenceLoadId) {
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.magFilter = THREE.NearestFilter;
      texture.minFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
      this.debugReferenceTexture = texture;

      const segmentsX = 644;
      const segmentsY = 363;
      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      const grid = this.world.grid;
      const widthWu = grid.worldWidth;
      const heightWu = grid.worldHeight;

      for (let row = 0; row <= segmentsY; row += 1) {
        const v = row / segmentsY;
        const worldY = Math.min(grid.worldHeight - 0.01, v * heightWu);
        for (let col = 0; col <= segmentsX; col += 1) {
          const u = col / segmentsX;
          const worldX = Math.min(grid.worldWidth - 0.01, u * widthWu);
          const topWu = grid.getTopHeightAtWorld(worldX, worldY);
          positions.push(
            toSceneX(worldX),
            ROAD_Y + topWu * WORLD_SCALE + 0.04,
            toSceneZ(worldY),
          );
          uvs.push(u, 1 - v);
          if (row < segmentsY && col < segmentsX) {
            const a = row * (segmentsX + 1) + col;
            const b = a + 1;
            const c = a + segmentsX + 1;
            const d = c + 1;
            indices.push(a, c, b, b, c, d);
          }
        }
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: this.debugReferenceOpacity,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'debug-reference-overlay';
      mesh.renderOrder = 20;
      mesh.frustumCulled = false;
      mesh.userData.debugOnly = true;
      this.debugReferenceMesh = mesh;
      this.scene.add(mesh);
      this.canvas.dataset.debugReferenceOverlay = 'ready';
    });
  }

  setDebugSlopeHeatmap(enabled: boolean, opacity = this.debugSlopeOpacity): void {
    this.debugSlopeOpacity = THREE.MathUtils.clamp(opacity, 0.1, 0.9);
    if (!enabled) {
      delete this.canvas.dataset.debugSlopeHeatmap;
      if (this.debugSlopeMesh) {
        this.scene.remove(this.debugSlopeMesh);
        this.debugSlopeMesh.geometry.dispose();
        const material = this.debugSlopeMesh.material as THREE.MeshBasicMaterial;
        material.map?.dispose();
        material.dispose();
        this.debugSlopeMesh = null;
      }
      return;
    }
    if (this.debugSlopeMesh) {
      (this.debugSlopeMesh.material as THREE.MeshBasicMaterial).opacity = this.debugSlopeOpacity;
      this.canvas.dataset.debugSlopeHeatmap = 'ready';
      return;
    }

    this.canvas.dataset.debugSlopeHeatmap = 'loading';
    const grid = this.world.grid;
    const image = document.createElement('canvas');
    image.width = grid.colsX;
    image.height = grid.colsY;
    const context = image.getContext('2d');
    if (!context) {
      delete this.canvas.dataset.debugSlopeHeatmap;
      return;
    }
    const pixels = context.createImageData(grid.colsX, grid.colsY);
    for (let y = 0; y < grid.colsY; y += 1) {
      for (let x = 0; x < grid.colsX; x += 1) {
        const height = grid.getHeightWu(x, y);
        const dx = x + 1 < grid.colsX ? grid.getHeightWu(x + 1, y) - height : 0;
        const dy = y + 1 < grid.colsY ? grid.getHeightWu(x, y + 1) - height : 0;
        const gradePercent = Math.hypot(dx, dy) / grid.voxelXYSizeWu * 100;
        const wall = Math.max(Math.abs(dx), Math.abs(dy)) > grid.maxClimbStepWu;
        const color = wall
          ? [223, 49, 43]
          : gradePercent <= 3
            ? [31, 190, 112]
            : gradePercent <= 8
              ? [241, 206, 55]
              : gradePercent <= 12
                ? [242, 133, 45]
                : [223, 49, 43];
        const offset = (y * grid.colsX + x) * 4;
        pixels.data[offset] = color[0];
        pixels.data[offset + 1] = color[1];
        pixels.data[offset + 2] = color[2];
        pixels.data[offset + 3] = 142;
      }
    }
    context.putImageData(pixels, 0, 0);
    const texture = new THREE.CanvasTexture(image);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;

    const segmentsX = 644;
    const segmentsY = 363;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let row = 0; row <= segmentsY; row += 1) {
      const v = row / segmentsY;
      const worldY = Math.min(grid.worldHeight - 0.01, v * grid.worldHeight);
      for (let col = 0; col <= segmentsX; col += 1) {
        const u = col / segmentsX;
        const worldX = Math.min(grid.worldWidth - 0.01, u * grid.worldWidth);
        const topWu = grid.getTopHeightAtWorld(worldX, worldY);
        positions.push(toSceneX(worldX), ROAD_Y + topWu * WORLD_SCALE + 0.08, toSceneZ(worldY));
        uvs.push(u, 1 - v);
        if (row < segmentsY && col < segmentsX) {
          const a = row * (segmentsX + 1) + col;
          const b = a + 1;
          const c = a + segmentsX + 1;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity: this.debugSlopeOpacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'debug-slope-heatmap';
    mesh.renderOrder = 21;
    mesh.frustumCulled = false;
    mesh.userData.debugOnly = true;
    this.debugSlopeMesh = mesh;
    this.scene.add(mesh);
    this.canvas.dataset.debugSlopeHeatmap = 'ready';
  }

  setDebugVoxelOutline(enabled: boolean): void {
    this.world.chunks.uniforms.uOutline.value = enabled ? 1 : 0;
  }

  setDebugContactProbe(enabled: boolean): void {
    this.debugContactProbe = enabled;
    if (enabled && !this.debugContactProbeGroup) {
      const group = new THREE.Group();
      group.name = 'debug-contact-probe';
      group.renderOrder = 40;
      const hitboxGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(25.4 * WORLD_SCALE, 7 * WORLD_SCALE, 14 * WORLD_SCALE));
      const hitbox = new THREE.LineSegments(
        hitboxGeo,
        new THREE.LineBasicMaterial({ color: '#00e5ff', transparent: true, opacity: 0.95, depthTest: false }),
      );
      hitbox.renderOrder = 41;
      group.add(hitbox);
      this.debugContactHitbox = hitbox;

      const linePositions = new Float32Array(4 * 2 * 3);
      const lineColors = new Float32Array(4 * 2 * 3);
      const physicsColor = new THREE.Color('#00e5ff');
      const meshColor = new THREE.Color('#ff4fd8');
      for (let wheel = 0; wheel < 4; wheel += 1) {
        physicsColor.toArray(lineColors, wheel * 6);
        meshColor.toArray(lineColors, wheel * 6 + 3);
      }
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
      lineGeo.setAttribute('color', new THREE.BufferAttribute(lineColors, 3));
      const lines = new THREE.LineSegments(
        lineGeo,
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, depthTest: false }),
      );
      lines.renderOrder = 42;
      lines.frustumCulled = false;
      group.add(lines);
      this.debugContactLines = lines;

      const markerGeo = new THREE.OctahedronGeometry(0.45);
      const physicsMat = new THREE.MeshBasicMaterial({ color: '#00e5ff', depthTest: false, transparent: true, opacity: 0.95 });
      const meshMat = new THREE.MeshBasicMaterial({ color: '#ff4fd8', depthTest: false, transparent: true, opacity: 0.95 });
      this.debugContactMarkers = [];
      for (let i = 0; i < 8; i += 1) {
        const marker = new THREE.Mesh(markerGeo, i % 2 === 0 ? physicsMat : meshMat);
        marker.renderOrder = 43;
        group.add(marker);
        this.debugContactMarkers.push(marker);
      }
      this.debugContactProbeGroup = group;
      this.scene.add(group);
    }
    if (this.debugContactProbeGroup) this.debugContactProbeGroup.visible = enabled;
    this.canvas.dataset.debugContactProbe = enabled ? 'on' : 'off';
  }

  private debugCorridorHalfWidthWu: number | null = null;

  /** V3.1: corridor half width (wu) drawn inside the route overlay, if any. */
  setDebugCorridorHalfWidth(halfWidthWu: number | null): void {
    this.debugCorridorHalfWidthWu = halfWidthWu;
  }

  setDebugRouteOverlay(enabled: boolean): void {
    if (this.debugRouteOverlayGroup) {
      this.scene.remove(this.debugRouteOverlayGroup);
      this.debugRouteOverlayGroup.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else if (material) material.dispose();
      });
      this.debugRouteOverlayGroup = null;
      this.debugRouteTargetLine = null;
    }
    if (!enabled) return;
    const group = new THREE.Group();
    group.name = 'debug-route-overlay';
    const samples = this.track.samples;
    const positions = new Float32Array(samples.length * 3);
    const colors = new Float32Array(samples.length * 3);
    const green = new THREE.Color('#2ee66b');
    const yellow = new THREE.Color('#ffd34d');
    const red = new THREE.Color('#ff4b3e');
    const color = new THREE.Color();
    samples.forEach((sample, index) => {
      const topWu = this.world.grid.getTopHeightAtWorld(sample.x, sample.y);
      positions[index * 3] = toSceneX(sample.x);
      positions[index * 3 + 1] = ROAD_Y + (topWu + 1.5) * WORLD_SCALE;
      positions[index * 3 + 2] = toSceneZ(sample.y);
      const curvature = Math.abs(curvatureAt(this.track, sample.dist, 96));
      if (curvature < 0.002) color.copy(green);
      else if (curvature < 0.006) color.lerpColors(green, yellow, (curvature - 0.002) / 0.004);
      else color.lerpColors(yellow, red, Math.min(1, (curvature - 0.006) / 0.008));
      color.toArray(colors, index * 3);
    });
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    lineGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const line = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, depthTest: false }),
    );
    line.renderOrder = 44;
    line.frustumCulled = false;
    group.add(line);

    const pointPositions: number[] = [];
    samples.forEach((sample, index) => {
      if (index % 25 !== 0) return;
      pointPositions.push(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]);
    });
    const pointGeo = new THREE.BufferGeometry();
    pointGeo.setAttribute('position', new THREE.Float32BufferAttribute(pointPositions, 3));
    const points = new THREE.Points(
      pointGeo,
      new THREE.PointsMaterial({ color: '#ffffff', size: 5, sizeAttenuation: false, depthTest: false, transparent: true, opacity: 0.9 }),
    );
    points.renderOrder = 45;
    points.frustumCulled = false;
    group.add(points);
    // Corridor edges (V3.1): offset lines at ±half width where the
    // active event boundary is walled/warned.
    if (this.debugCorridorHalfWidthWu !== null) {
      for (const sign of [-1, 1] as const) {
        const corridorPositions = new Float32Array(samples.length * 3);
        samples.forEach((sample, index) => {
          const ox = sample.x + sample.nx * sign * this.debugCorridorHalfWidthWu!;
          const oy = sample.y + sample.ny * sign * this.debugCorridorHalfWidthWu!;
          const topWu = this.world.grid.getTopHeightAtWorld(ox, oy);
          corridorPositions[index * 3] = toSceneX(ox);
          corridorPositions[index * 3 + 1] = ROAD_Y + (topWu + 1.5) * WORLD_SCALE;
          corridorPositions[index * 3 + 2] = toSceneZ(oy);
        });
        const corridorGeo = new THREE.BufferGeometry();
        corridorGeo.setAttribute('position', new THREE.BufferAttribute(corridorPositions, 3));
        const corridorLine = new THREE.Line(
          corridorGeo,
          new THREE.LineBasicMaterial({
            color: sign < 0 ? '#ff8f3d' : '#4dd0e1',
            transparent: true,
            opacity: 0.9,
            depthTest: false,
          }),
        );
        corridorLine.renderOrder = 44;
        corridorLine.frustumCulled = false;
        group.add(corridorLine);
      }
    }
    const targetGeo = new THREE.BufferGeometry();
    targetGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const targetLine = new THREE.Line(
      targetGeo,
      new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95, depthTest: false }),
    );
    targetLine.renderOrder = 46;
    targetLine.frustumCulled = false;
    group.add(targetLine);
    this.debugRouteTargetLine = targetLine;
    this.debugRouteOverlayGroup = group;
    this.scene.add(group);
  }

  private updateDebugRouteTarget(player: { x: number; y: number; z: number; s: number; vx: number; vy: number }): void {
    if (!this.debugRouteTargetLine) return;
    const speed = Math.hypot(player.vx, player.vy);
    const lookAhead = THREE.MathUtils.clamp(42 + speed * 0.55, 54, 142);
    const target = sampleAtDistance(this.track, player.s + lookAhead);
    const attribute = this.debugRouteTargetLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    attribute.setXYZ(0, toSceneX(player.x), ROAD_Y + (player.z + 1.5) * WORLD_SCALE, toSceneZ(player.y));
    attribute.setXYZ(
      1,
      toSceneX(target.x),
      ROAD_Y + (this.world.grid.getTopHeightAtWorld(target.x, target.y) + 1.5) * WORLD_SCALE,
      toSceneZ(target.y),
    );
    attribute.needsUpdate = true;
  }

  private updateDebugContactProbe(player: { x: number; y: number; z: number; angle: number }): void {
    if (!this.debugContactProbe || !this.debugContactProbeGroup || !this.debugContactHitbox || !this.debugContactLines) return;
    const grid = this.world.grid;
    const hitbox = this.debugContactHitbox;
    hitbox.position.set(toSceneX(player.x), ROAD_Y + player.z * WORLD_SCALE + 3.5 * WORLD_SCALE, toSceneZ(player.y));
    hitbox.rotation.set(0, -player.angle, 0);

    const linePositions = this.debugContactLines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const forward = { x: Math.cos(player.angle), y: Math.sin(player.angle) };
    const right = { x: -Math.sin(player.angle), y: Math.cos(player.angle) };
    const offsets = [
      { long: 9.5, lat: -6.5 },
      { long: 9.5, lat: 6.5 },
      { long: -9.5, lat: -6.5 },
      { long: -9.5, lat: 6.5 },
    ];
    offsets.forEach((offset, wheel) => {
      const wx = player.x + forward.x * offset.long + right.x * offset.lat;
      const wy = player.y + forward.y * offset.long + right.y * offset.lat;
      const zPhys = grid.groundHeightForWorld(wx, wy, player.z);
      const zMesh = grid.columnTopWu(grid.worldToColX(wx), grid.worldToColY(wy));
      const physMarker = this.debugContactMarkers[wheel * 2];
      const meshMarker = this.debugContactMarkers[wheel * 2 + 1];
      physMarker?.position.set(toSceneX(wx), ROAD_Y + zPhys * WORLD_SCALE, toSceneZ(wy));
      meshMarker?.position.set(toSceneX(wx), ROAD_Y + zMesh * WORLD_SCALE, toSceneZ(wy));
      linePositions.setXYZ(wheel * 2, toSceneX(wx), ROAD_Y + zPhys * WORLD_SCALE, toSceneZ(wy));
      linePositions.setXYZ(wheel * 2 + 1, toSceneX(wx), ROAD_Y + zMesh * WORLD_SCALE, toSceneZ(wy));
    });
    linePositions.needsUpdate = true;
  }

  debugTopdownGridDataUrl(): string {
    const grid = this.world.grid;
    const image = document.createElement('canvas');
    image.width = grid.colsX;
    image.height = grid.colsY;
    const context = image.getContext('2d');
    if (!context) return this.canvas.toDataURL('image/png');
    const pixels = context.createImageData(grid.colsX, grid.colsY);
    const colors = new Map<number, readonly [number, number, number]>();
    for (let i = 0; i < grid.materials.length; i += 1) {
      const material = grid.deckLevels[i] > grid.heights[i] ? MAT_DECK : grid.materials[i];
      let color = colors.get(material);
      if (!color) {
        const hex = getMaterialDef(material).color;
        color = [
          Number.parseInt(hex.slice(1, 3), 16),
          Number.parseInt(hex.slice(3, 5), 16),
          Number.parseInt(hex.slice(5, 7), 16),
        ];
        colors.set(material, color);
      }
      const offset = i * 4;
      pixels.data[offset] = color[0];
      pixels.data[offset + 1] = color[1];
      pixels.data[offset + 2] = color[2];
      pixels.data[offset + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    return image.toDataURL('image/png');
  }

  private handleDebugFreeFlyKeyDown = (event: KeyboardEvent): void => {
    if (!this.debugFreeFly) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input,textarea,select,[contenteditable="true"]')) return;
    if (
      ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space', 'PageUp', 'PageDown', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight'].includes(event.code)
    ) {
      this.debugFreeFlyKeys.add(event.code);
      if (event.code !== 'ShiftLeft' && event.code !== 'ShiftRight' && event.code !== 'ControlLeft' && event.code !== 'ControlRight') {
        event.preventDefault();
      }
    }
  };

  private handleDebugFreeFlyKeyUp = (event: KeyboardEvent): void => {
    this.debugFreeFlyKeys.delete(event.code);
  };

  private handleDebugFreeFlyPointerDown = (event: PointerEvent): void => {
    if (!this.debugFreeFly || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('.world-debug,button,a,input,textarea,select,label,[contenteditable="true"]')) return;
    this.debugFreeFlyDragging = true;
    this.debugFreeFlyLastPointer = { x: event.clientX, y: event.clientY };
    event.preventDefault();
  };

  private handleDebugFreeFlyPointerMove = (event: PointerEvent): void => {
    if (!this.debugFreeFly || !this.debugFreeFlyDragging) return;
    const dx = event.clientX - this.debugFreeFlyLastPointer.x;
    const dy = event.clientY - this.debugFreeFlyLastPointer.y;
    this.debugFreeFlyLastPointer = { x: event.clientX, y: event.clientY };
    this.debugFreeFlyYaw += dx * 0.004;
    this.debugFreeFlyPitch = THREE.MathUtils.clamp(this.debugFreeFlyPitch - dy * 0.003, -1.45, 1.45);
  };

  private handleDebugFreeFlyPointerUp = (): void => {
    this.debugFreeFlyDragging = false;
  };

  private handleDebugFreeFlyBlur = (): void => {
    this.debugFreeFlyKeys.clear();
    this.debugFreeFlyDragging = false;
  };

  setDebugFreeFly(enabled: boolean): void {
    if (enabled === this.debugFreeFly) {
      if (enabled) this.canvas.dataset.debugFreeFly = 'ready';
      return;
    }
    this.debugFreeFly = enabled;
    this.debugFreeFlyKeys.clear();
    this.debugFreeFlyDragging = false;
    this.debugFreeFlyLastTime = 0;
    if (!enabled) {
      window.removeEventListener('keydown', this.handleDebugFreeFlyKeyDown);
      window.removeEventListener('keyup', this.handleDebugFreeFlyKeyUp);
      window.removeEventListener('pointermove', this.handleDebugFreeFlyPointerMove);
      window.removeEventListener('pointerup', this.handleDebugFreeFlyPointerUp);
      window.removeEventListener('pointercancel', this.handleDebugFreeFlyPointerUp);
      window.removeEventListener('blur', this.handleDebugFreeFlyBlur);
      window.removeEventListener('pointerdown', this.handleDebugFreeFlyPointerDown);
      delete this.canvas.dataset.debugFreeFly;
      this.cameraRig.reset();
      return;
    }

    const camera = this.cameraRig.camera;
    const direction = new THREE.Vector3();
    camera.getWorldDirection(direction);
    if (camera.position.lengthSq() > 1 && direction.lengthSq() > 0.001) {
      this.debugFreeFlyPos.copy(camera.position);
      this.debugFreeFlyYaw = Math.atan2(direction.z, direction.x);
      this.debugFreeFlyPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(direction.y, -1, 1)), -1.45, 1.45);
    } else if (this.player) {
      this.debugFreeFlyPos.set(toSceneX(this.player.x), ROAD_Y + 65, toSceneZ(this.player.y) + 18);
      this.debugFreeFlyYaw = -Math.PI / 2;
      this.debugFreeFlyPitch = -1.25;
    } else {
      this.debugFreeFlyPos.set(0, ROAD_Y + 65, 18);
      this.debugFreeFlyYaw = -Math.PI / 2;
      this.debugFreeFlyPitch = -1.25;
    }
    window.addEventListener('keydown', this.handleDebugFreeFlyKeyDown);
    window.addEventListener('keyup', this.handleDebugFreeFlyKeyUp);
    window.addEventListener('pointermove', this.handleDebugFreeFlyPointerMove);
    window.addEventListener('pointerup', this.handleDebugFreeFlyPointerUp);
    window.addEventListener('pointercancel', this.handleDebugFreeFlyPointerUp);
    window.addEventListener('blur', this.handleDebugFreeFlyBlur);
    window.addEventListener('pointerdown', this.handleDebugFreeFlyPointerDown);
    this.canvas.dataset.debugFreeFly = 'ready';
  }

  private updateDebugFreeFly(): void {
    if (!this.debugFreeFly) return;
    const now = performance.now();
    const dt = this.debugFreeFlyLastTime ? THREE.MathUtils.clamp((now - this.debugFreeFlyLastTime) / 1000, 0, 0.1) : 0;
    this.debugFreeFlyLastTime = now;
    const keys = this.debugFreeFlyKeys;
    const fast = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const slow = keys.has('ControlLeft') || keys.has('ControlRight');
    const speed = (fast ? 170 : slow ? 10 : 45) * dt;
    const forwardH = new THREE.Vector3(Math.cos(this.debugFreeFlyYaw), 0, Math.sin(this.debugFreeFlyYaw));
    const rightH = new THREE.Vector3(-Math.sin(this.debugFreeFlyYaw), 0, Math.cos(this.debugFreeFlyYaw));
    if (keys.has('KeyW')) this.debugFreeFlyPos.addScaledVector(forwardH, speed);
    if (keys.has('KeyS')) this.debugFreeFlyPos.addScaledVector(forwardH, -speed);
    if (keys.has('KeyD')) this.debugFreeFlyPos.addScaledVector(rightH, speed);
    if (keys.has('KeyA')) this.debugFreeFlyPos.addScaledVector(rightH, -speed);
    if (keys.has('KeyE') || keys.has('Space') || keys.has('PageUp')) this.debugFreeFlyPos.y += speed;
    if (keys.has('KeyQ') || keys.has('PageDown')) this.debugFreeFlyPos.y -= speed;

    const grid = this.world.grid;
    this.debugFreeFlyPos.x = THREE.MathUtils.clamp(this.debugFreeFlyPos.x, toSceneX(0) - 80, toSceneX(grid.worldWidth) + 80);
    this.debugFreeFlyPos.z = THREE.MathUtils.clamp(this.debugFreeFlyPos.z, toSceneZ(0) - 80, toSceneZ(grid.worldHeight) + 80);
    // Never sink below the local terrain/deck surface (elevated terrain
    // makes the old absolute ROAD_Y+1.5 floor useless underground).
    const hintWu = (this.debugFreeFlyPos.y - ROAD_Y) / WORLD_SCALE;
    const groundY =
      ROAD_Y +
      grid.groundHeightForWorld(
        this.debugFreeFlyPos.x / WORLD_SCALE + WORLD_CENTER_X,
        this.debugFreeFlyPos.z / WORLD_SCALE + WORLD_CENTER_Y,
        hintWu,
      ) *
        WORLD_SCALE;
    this.debugFreeFlyPos.y = THREE.MathUtils.clamp(Math.max(this.debugFreeFlyPos.y, groundY + 1.2), ROAD_Y + 1.5, 900);

    const camera = this.cameraRig.camera;
    camera.position.copy(this.debugFreeFlyPos);
    const cosPitch = Math.cos(this.debugFreeFlyPitch);
    const target = new THREE.Vector3(
      this.debugFreeFlyPos.x + Math.cos(this.debugFreeFlyYaw) * cosPitch,
      this.debugFreeFlyPos.y + Math.sin(this.debugFreeFlyPitch),
      this.debugFreeFlyPos.z + Math.sin(this.debugFreeFlyYaw) * cosPitch,
    );
    camera.lookAt(target);
  }

  getDebugFreeFlyPose(): { x: number; y: number; headingRad: number } | null {
    const camera = this.cameraRig.camera;
    if (this.debugFreeFly) {
      return {
        x: this.debugFreeFlyPos.x / WORLD_SCALE + WORLD_CENTER_X,
        y: this.debugFreeFlyPos.z / WORLD_SCALE + WORLD_CENTER_Y,
        headingRad: this.debugFreeFlyYaw,
      };
    }
    const direction = new THREE.Vector3();
    camera.getWorldDirection(direction);
    if (direction.lengthSq() < 0.001) return null;
    return {
      x: camera.position.x / WORLD_SCALE + WORLD_CENTER_X,
      y: camera.position.z / WORLD_SCALE + WORLD_CENTER_Y,
      headingRad: Math.atan2(direction.z, direction.x),
    };
  }

  setDrivingLineMode(mode: DrivingLineMode): void {
    this.world.setRacingLineMode(mode);
  }

  get viewMode(): CameraMode {
    return this.cameraRig.mode;
  }

  setRacers(racers: RacerState[], cameraMode?: CameraMode, smoothFromAttract = false): void {
    this.disposeCars();
    for (const racer of racers) {
      const view = new CarView(racer.carId, racer.palette, racer.number, racer.isPlayer);
      this.cars.set(racer.id, view);
      this.carRoot.add(view.group);
      if (racer.isPlayer) {
        this.playerCar = view;
        this.player = racer;
        this.cameraRig.setSeatOffset(racer.carId === 'guido' || racer.carId === 'francesco' ? 0 : 0.5);
      }
    }
    const mode = cameraMode ?? this.cameraRig.mode;
    if (smoothFromAttract && this.attractInitialized) {
      this.cameraRig.syncFromWorld(this.attractCamPos, this.attractCamLook);
      this.cameraRig.setMode(mode, false);
    } else {
      this.cameraRig.setMode(mode, true);
    }
    this.canvas.dataset.cameraMode = mode;
  }

  getAttractLeadState(time: number) {
    const clock = this.reducedMotion ? 0 : time;
    const baseDistance = this.track.length * this.track.attract.fraction + clock * 36;
    const sample = sampleAtDistance(this.track, baseDistance);
    const livery = AI_LIVERIES[0];
    return {
      carId: livery.carId,
      palette: livery.palette,
      x: sample.x,
      y: sample.y,
      angle: Math.atan2(sample.ty, sample.tx),
      vx: sample.tx * 36,
      vy: sample.ty * 36,
      s: ((baseDistance % this.track.length) + this.track.length) % this.track.length,
    };
  }

  /** Rain intensity and road wetness (0..1). Cheap to call every frame: it only touches the scene when the values change. */
  setWeather(rain: number, wetness: number): void {
    const r = Math.min(1, Math.max(0, rain));
    const w = Math.min(1, Math.max(0, wetness));
    if (Math.abs(r - this.rainLevel) < 0.002 && Math.abs(w - this.wetLevel) < 0.002) return;
    this.rainLevel = r;
    this.wetLevel = w;
    this.world.setWeather(r, w);
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      fog.color.copy(this.clearFogColor).lerp(this.stormFogColor, r);
      fog.near = 210 - 80 * r;
      fog.far = 720 - 240 * r;
    }
    this.weatherColor.copy(this.clearBackdrop).lerp(this.stormBackdrop, r);
    this.renderer.setClearColor(this.weatherColor, 1);
  }

  resetMarks(): void {
    this.skidIndex = 0;
    this.lastSkidPos.clear();
    for (let i = 0; i < this.maxSkids; i += 1) {
      this.skidDummy.position.set(0, -999, 0);
      this.skidDummy.scale.set(0, 0, 0);
      this.skidDummy.updateMatrix();
      this.skidMesh.setMatrixAt(i, this.skidDummy.matrix);
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;

    this.dirtIndex = 0;
    this.lastDirtPos.clear();
    for (let i = 0; i < this.maxDirts; i += 1) {
      this.dirtDummy.position.set(0, -999, 0);
      this.dirtDummy.scale.set(0, 0, 0);
      this.dirtDummy.updateMatrix();
      this.dirtMesh.setMatrixAt(i, this.dirtDummy.matrix);
    }
    this.dirtMesh.instanceMatrix.needsUpdate = true;
    this.lastWakePos.clear();
    for (let i = 0; i < this.maxWakes; i += 1) {
      this.wakes[i].life = 0;
      this.wakeDummy.position.set(0, -999, 0);
      this.wakeDummy.scale.set(0, 0, 0);
      this.wakeDummy.updateMatrix();
      this.wakeMesh.setMatrixAt(i, this.wakeDummy.matrix);
    }
    this.wakeMesh.instanceMatrix.needsUpdate = true;
    this.fx.clear();
    this.weatherFx.clear();
  }

  setGarageCar(carId: CarId, palette: CarPalette, number: number): void {
    const key = `${carId}:${number}:${JSON.stringify(palette)}`;
    if (key === this.garageCarKey && this.garageCarView) return;
    this.garageCarKey = key;
    if (this.garageCarView) {
      this.garageRoom.turntable.remove(this.garageCarView.group);
      this.garageCarView.dispose();
      this.garageCarView = null;
    }
    const view = new CarView(carId, palette, number, false);
    view.group.position.set(0, 0.12, 0);
    view.group.rotation.y = 0;
    this.garageRoom.turntable.add(view.group);
    this.garageCarView = view;
  }

  setGarageFocus(focus: GarageFocus): void {
    this.garageFocus = focus;
    const preset = GARAGE_CAMERA_PRESETS[focus];
    this.garageTargetYaw = preset.yaw;
    this.garageTargetPitch = preset.pitch;
    this.garageTargetDist = preset.distance;
    this.garageTargetLook.set(preset.lookX, preset.lookY, preset.lookZ);
    this.garageUserOrbited = false;
    this.garageIdleTimer = 0;
  }

  orbitGarageCamera(deltaYaw: number, deltaPitch: number): void {
    this.garageTargetYaw += deltaYaw;
    this.garageTargetPitch = Math.max(0.08, Math.min(0.78, this.garageTargetPitch + deltaPitch));
    this.garageUserOrbited = true;
    this.garageIdleTimer = 0;
  }

  exitGarage(): void {
    if (!this.garageRoom.root.visible) return;
    this.garageRoom.root.visible = false;
    this.world.root.visible = true;
    this.skidMesh.visible = true;
    this.dirtMesh.visible = true;
    this.wakeMesh.visible = true;
    this.fx.mesh.visible = true;
    this.weatherFx.mesh.visible = true;
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      fog.color.copy(this.clearFogColor).lerp(this.stormFogColor, this.rainLevel);
      fog.near = 210 - 80 * this.rainLevel;
      fog.far = 720 - 240 * this.rainLevel;
    }
    this.weatherColor.copy(this.clearBackdrop).lerp(this.stormBackdrop, this.rainLevel);
    this.renderer.setClearColor(this.weatherColor, 1);
  }

  get voxelWorld(): VoxelWorld3D {
    return this.world;
  }

  get currentQualityProfile(): QualityProfile {
    return this.qualityProfile;
  }

  private syncRenderSize(): void {
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    if (cw <= 0 || ch <= 0) return;
    const rawAspect = cw / ch;
    let targetW = this.resScaler.currentWidth;
    let targetH = this.resScaler.currentHeight;
    if (rawAspect < 1.45) {
      const aspect = Math.max(0.65, Math.min(1.45, rawAspect));
      const budget = targetW * targetH;
      targetW = Math.round(Math.sqrt(budget * aspect));
      targetH = Math.round(targetW / aspect);
    }
    if (targetW === this.renderWidth && targetH === this.renderHeight) return;
    this.renderWidth = targetW;
    this.renderHeight = targetH;
    this.renderer.setSize(targetW, targetH, false);
    this.cameraRig.camera.aspect = targetW / targetH;
    this.cameraRig.camera.updateProjectionMatrix();
  }

  renderGarage(dt: number): void {
    this.syncRenderSize();
    this.garageRoom.root.visible = true;
    this.world.root.visible = false;
    this.carRoot.visible = false;
    this.attractRoot.visible = false;
    this.cockpitRoot.visible = false;
    this.skidMesh.visible = false;
    this.dirtMesh.visible = false;
    this.wakeMesh.visible = false;
    this.fx.mesh.visible = false;
    this.weatherFx.mesh.visible = false;

    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      fog.color.copy(this.garageFogColor);
      fog.near = 26;
      fog.far = 62;
    }
    this.renderer.setClearColor(this.garageBgColor, 1);

    if (this.garageUserOrbited) {
      this.garageIdleTimer += dt;
    }
    if (!this.reducedMotion && this.garageFocus === 'overview' && (!this.garageUserOrbited || this.garageIdleTimer > 3.5)) {
      this.garageTargetYaw += dt * 0.16;
    }

    const alpha = Math.min(1, dt * 8.5);
    this.garageYaw += (this.garageTargetYaw - this.garageYaw) * alpha;
    this.garagePitch += (this.garageTargetPitch - this.garagePitch) * alpha;
    this.garageDist += (this.garageTargetDist - this.garageDist) * alpha;
    this.garageLook.lerp(this.garageTargetLook, alpha);

    const cosP = Math.cos(this.garagePitch);
    const camX = this.garageLook.x + Math.cos(this.garageYaw) * cosP * this.garageDist;
    const camY = this.garageLook.y + Math.sin(this.garagePitch) * this.garageDist;
    const camZ = this.garageLook.z + Math.sin(this.garageYaw) * cosP * this.garageDist;
    this.cameraRig.camera.position.set(camX, camY, camZ);
    this.cameraRig.camera.lookAt(this.garageLook);
    const narrowBoost = this.cameraRig.camera.aspect < 1.35 ? Math.min(16, (1.35 - this.cameraRig.camera.aspect) * 24) : 0;
    this.cameraRig.camera.fov = 44 + narrowBoost;
    this.cameraRig.camera.updateProjectionMatrix();

    this.garageCarView?.updateShowcase(dt);
    setGlassSunLight(new THREE.Vector3(0.45, 0.82, 0.55).normalize(), 1.0, true);
    this.renderer.render(this.scene, this.cameraRig.camera);
  }

  renderAttract(time: number, dt: number): void {
    this.syncRenderSize();
    if (this.garageRoom.root.visible) this.exitGarage();
    this.carRoot.visible = false;
    this.attractRoot.visible = true;
    this.cockpitRoot.visible = false;
    this.world.updateRacingLine(0, 0, 0, 0, this.cameraRig.mode, false);

    const clock = this.reducedMotion ? 0 : time;
    const baseDistance = this.track.length * this.track.attract.fraction + clock * 36;
    let leadScene = new THREE.Vector3();
    let leadForward = new THREE.Vector3(1, 0, 0);

    this.attractCars.forEach((view, index) => {
      const ahead = index * 38;
      const lateral = index === 0 ? 0 : index === 1 ? -16 : 16;
      const sample = sampleAtDistance(this.track, baseDistance + ahead);
      const worldX = sample.x + sample.nx * lateral;
      const worldY = sample.y + sample.ny * lateral;
      const fake = {
        id: `attract-${index}`,
        label: '',
        carId: AI_LIVERIES[index].carId,
        number: AI_LIVERIES[index].number,
        isPlayer: false,
        palette: AI_LIVERIES[index].palette,
        skill: 1,
        x: worldX,
        y: worldY,
        angle: Math.atan2(sample.ty, sample.tx),
        vx: sample.tx * 36,
        vy: sample.ty * 36,
        steer: Math.sin(clock * 1.1 + index) * 0.12,
        nitro: 0,
        nitroActive: false,
        drifting: false,
        lap: 0,
        s: 0,
        progress: 0,
        startedLap: true,
        passedHalf: false,
        finished: false,
        finishTime: null,
        lapStartTime: 0,
        bestLapMs: null,
        lastLapMs: null,
        lapTimes: [],
        stuckTime: 0,
        impact: 0,
        padCooldown: 0,
        prevX: worldX,
        prevY: worldY,
        prevAngle: Math.atan2(sample.ty, sample.tx),
        wrongWay: false,
        wrongWayTime: 0,
        yawRate: 0,
        longAccel: 0,
      } as RacerState;
      view.update(fake, dt);
      if (index === 0) {
        leadScene = new THREE.Vector3(toSceneX(worldX), ROAD_Y, toSceneZ(worldY));
        leadForward = new THREE.Vector3(sample.tx, 0, sample.ty);
      }
    });

    const focus = new THREE.Vector3(leadScene.x, 1.2, leadScene.z);
    this.world.update(time, dt, focus, this.reducedMotion, this.cameraRig.camera);
    this.weatherFx.update(dt, focus, this.reducedMotion ? 0 : this.rainLevel);

    // Attract view: pleasant overview chase
    const desired = leadScene.clone().addScaledVector(leadForward, -26).add(new THREE.Vector3(0, 14.0, 0));
    const look = leadScene.clone().addScaledVector(leadForward, 24).add(new THREE.Vector3(0, 1.5, 0));

    if (!this.attractInitialized) {
      this.attractCamPos.copy(desired);
      this.attractCamLook.copy(look);
      this.attractInitialized = true;
    } else {
      const alpha = Math.min(1, dt * 2.8);
      this.attractCamPos.lerp(desired, alpha);
      this.attractCamLook.lerp(look, alpha);
    }

    this.cameraRig.camera.position.copy(this.attractCamPos);
    this.cameraRig.camera.lookAt(this.attractCamLook);
    const narrowBoost = this.cameraRig.camera.aspect < 1.35 ? Math.min(16, (1.35 - this.cameraRig.camera.aspect) * 24) : 0;
    this.cameraRig.camera.fov = 54 + narrowBoost;
    this.cameraRig.camera.updateProjectionMatrix();

    const sunInfo = this.world.getSunLight();
    setGlassSunLight(sunInfo.dir, sunInfo.strength, true);

    this.renderer.render(this.scene, this.cameraRig.camera);
  }

  renderEditor(focusWorldX: number, focusWorldY: number, zoomSceneY: number, time: number, dt: number): void {
    this.syncRenderSize();
    if (this.garageRoom.root.visible) this.exitGarage();
    this.world.root.visible = true;
    this.carRoot.visible = false;
    this.attractRoot.visible = false;
    this.cockpitRoot.visible = false;
    this.world.updateRacingLine(0, 0, 0, 0, this.cameraRig.mode, false);

    const sx = toSceneX(focusWorldX);
    const sz = toSceneZ(focusWorldY);
    const focus = new THREE.Vector3(sx, ROAD_Y, sz);
    this.cameraRig.camera.position.set(sx, ROAD_Y + zoomSceneY, sz + zoomSceneY * 0.25);
    this.cameraRig.camera.lookAt(focus);
    this.cameraRig.camera.fov = 52;
    this.cameraRig.camera.updateProjectionMatrix();

    this.world.update(time, dt, focus, this.reducedMotion, this.cameraRig.camera);
    this.renderer.render(this.scene, this.cameraRig.camera);
  }

  screenToWorld(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.editorNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.editorRaycaster.setFromCamera(this.editorNdc, this.cameraRig.camera);
    if (!this.editorRaycaster.ray.intersectPlane(this.editorPlane, this.editorHit)) {
      return null;
    }
    return {
      x: this.editorHit.x / WORLD_SCALE + WORLD_CENTER_X,
      y: this.editorHit.z / WORLD_SCALE + WORLD_CENTER_Y,
    };
  }

  renderRace(
    racers: RacerState[],
    player: RacerState,
    time: number,
    dt: number,
    impact: number,
    mode: 'countdown' | 'racing' | 'finished' | 'paused' | RenderMode,
    alpha = 1,
  ): void {
    this.syncRenderSize();
    if (this.garageRoom.root.visible) this.exitGarage();
    this.player = player;
    this.carRoot.visible = true;
    this.attractRoot.visible = false;
    const isPaused = mode === 'paused';
    const effectiveDt = isPaused ? 0 : dt;

    for (const racer of racers) {
      const src = racer.id === player.id ? player : racer;
      const prevX = src.prevX ?? src.x;
      const prevY = src.prevY ?? src.y;
      const prevZ = src.prevZ ?? src.z ?? 0;
      const prevAngle = src.prevAngle ?? src.angle;
      const diffAngle = Math.atan2(Math.sin(src.angle - prevAngle), Math.cos(src.angle - prevAngle));
      const interpAngle = prevAngle + diffAngle * alpha;
      const interpX = THREE.MathUtils.lerp(prevX, src.x, alpha);
      const interpY = THREE.MathUtils.lerp(prevY, src.y, alpha);
      const interpZ = THREE.MathUtils.lerp(prevZ, src.z ?? 0, alpha);
      const trackHit = nearestOnTrack(this.track, interpX, interpY);
      const offroad = trackHit.distance > this.track.width / 2 + this.track.shoulder * 0.45;
      // Cosmetic slope pitch (V3): sample the drivable surface ahead and
      // behind along the heading; purely visual, physics untouched.
      const grid = this.world.grid;
      const aheadX = interpX + Math.cos(interpAngle) * 12;
      const aheadY = interpY + Math.sin(interpAngle) * 12;
      const behindX = interpX - Math.cos(interpAngle) * 12;
      const behindY = interpY - Math.sin(interpAngle) * 12;
      const zAhead = grid.groundHeightForWorld(aheadX, aheadY, interpZ);
      const zBehind = grid.groundHeightForWorld(behindX, behindY, interpZ);
      const pitchRad = THREE.MathUtils.clamp(Math.atan2(zAhead - zBehind, 24), -0.4, 0.4);
      this.cars
        .get(racer.id)
        ?.update(src, effectiveDt, interpX, interpY, interpAngle, offroad, interpZ, pitchRad);

      // Emit cosmetic Teardown paint/spark micro-voxel debris on hard bumps (cars stay undamaged)
      if (!isPaused && src.impact > 0.48) {
        const lastBurst = this.lastCarBurstAt.get(racer.id) ?? -99;
        if (time - lastBurst > 0.25) {
          this.lastCarBurstAt.set(racer.id, time);
          this.world.debris.spawnBurst({
            x: interpX,
            y: interpY,
            z: interpZ + 2,
            material: 15,
            count: 8,
            speed: 55,
            colorHex: src.palette.body,
          });
        }
      }

      // Deposit permanent tire ruts on offroad soil/grass and muddy dirt road sections
      const speed = Math.hypot(src.vx, src.vy);
      if ((offroad || src.surface === 'dirt') && speed > 12 && !isPaused) {
        const lastDirt = this.lastDirtPos.get(racer.id);
        const dirtDist = lastDirt ? Math.hypot(interpX - lastDirt.x, interpY - lastDirt.y) : 999;
        if (dirtDist >= 0.56) {
          this.lastDirtPos.set(racer.id, { x: interpX, y: interpY });

          const sceneX = toSceneX(interpX);
          const sceneZ = toSceneZ(interpY);
          const cosA = Math.cos(interpAngle);
          const sinA = Math.sin(interpAngle);
          const rearX = -0.95;
          const trackY = src.surface === 'dirt' ? ROAD_Y + 0.036 : ROAD_Y + 0.022;
          for (const side of [-1.22, 1.22]) {
            const markX = sceneX + rearX * cosA - side * sinA;
            const markZ = sceneZ + rearX * sinA + side * cosA;
            this.dirtDummy.position.set(markX, trackY, markZ);
            this.dirtDummy.rotation.set(0, -interpAngle, 0);
            this.dirtDummy.scale.set(1, 1, 1);
            this.dirtDummy.updateMatrix();
            this.dirtMesh.setMatrixAt(this.dirtIndex, this.dirtDummy.matrix);
            this.dirtIndex = (this.dirtIndex + 1) % this.maxDirts;
          }
          this.dirtMesh.instanceMatrix.needsUpdate = true;
        }
      } else {
        this.lastDirtPos.delete(racer.id);
      }

      // Expanding water ripples when driving through puddles
      if (src.surface === 'puddle' && speed > 10 && !isPaused) {
        const lastWake = this.lastWakePos.get(racer.id);
        const wakeDist = lastWake ? Math.hypot(interpX - lastWake.x, interpY - lastWake.y) : 999;
        if (wakeDist >= 1.45) {
          this.lastWakePos.set(racer.id, { x: interpX, y: interpY });
          const sceneX = toSceneX(interpX);
          const sceneZ = toSceneZ(interpY);
          const cosA = Math.cos(interpAngle);
          const sinA = Math.sin(interpAngle);
          for (const side of [-1.15, 1.15]) {
            const w = this.wakes[this.wakeIndex];
            w.x = sceneX - 0.35 * cosA - side * sinA;
            w.z = sceneZ - 0.35 * sinA + side * cosA;
            w.life = w.maxLife;
            this.wakeIndex = (this.wakeIndex + 1) % this.maxWakes;
          }
        }
      } else {
        this.lastWakePos.delete(racer.id);
      }

      if (src.drifting && speed > 32 && !isPaused) {
        const last = this.lastSkidPos.get(racer.id);
        const dist = last ? Math.hypot(interpX - last.x, interpY - last.y) : 999;
        if (dist >= 0.58) {
          this.lastSkidPos.set(racer.id, { x: interpX, y: interpY });

          const sceneX = toSceneX(interpX);
          const sceneZ = toSceneZ(interpY);
          const cosA = Math.cos(interpAngle);
          const sinA = Math.sin(interpAngle);

          // Rear wheel offsets relative to car heading
          const rearX = -0.95;
          for (const side of [-1.22, 1.22]) {
            const markX = sceneX + rearX * cosA - side * sinA;
            const markZ = sceneZ + rearX * sinA + side * cosA;

            this.skidDummy.position.set(markX, ROAD_Y + 0.024, markZ);
            this.skidDummy.rotation.set(0, -interpAngle, 0);
            this.skidDummy.scale.set(1, 1, 1);
            this.skidDummy.updateMatrix();

            this.skidMesh.setMatrixAt(this.skidIndex, this.skidDummy.matrix);
            this.skidIndex = (this.skidIndex + 1) % this.maxSkids;
          }
          this.skidMesh.instanceMatrix.needsUpdate = true;
        }
      } else {
        this.lastSkidPos.delete(racer.id);
      }

      // Dirt thrown up by the tyres, drift smoke and collision sparks
      if (!isPaused && !this.reducedMotion) {
        this.fx.emitForRacer(src, interpX, interpY, interpAngle, effectiveDt, this.wetLevel);
      }
    }
    this.fx.update(this.reducedMotion ? 0 : effectiveDt);

    if (!isPaused) {
      let wakeDirty = false;
      for (let i = 0; i < this.maxWakes; i += 1) {
        const w = this.wakes[i];
        if (w.life <= 0) continue;
        w.life = Math.max(0, w.life - effectiveDt);
        const progress = 1 - w.life / w.maxLife;
        if (w.life <= 0) {
          this.wakeDummy.position.set(0, -999, 0);
          this.wakeDummy.scale.set(0, 0, 0);
        } else {
          const s = 0.65 + progress * 2.1;
          this.wakeDummy.position.set(w.x, ROAD_Y + 0.072, w.z);
          this.wakeDummy.rotation.set(0, 0, 0);
          this.wakeDummy.scale.set(s, 1, s);
        }
        this.wakeDummy.updateMatrix();
        this.wakeMesh.setMatrixAt(i, this.wakeDummy.matrix);
        wakeDirty = true;
      }
      if (wakeDirty) this.wakeMesh.instanceMatrix.needsUpdate = true;
    }

    const playerSpeed = Math.hypot(player.vx, player.vy);
    // Gate visuals highlight the next gate on gate worlds (alpine + events);
    // worlds without checkpoint visuals treat this as a no-op.
    this.world.setActiveCheckpoint(player.nextGate ?? 1);
    this.world.setRacingLineConfig(getCar(player.carId), getTire(player.tire), this.wetLevel);
    this.world.updateRacingLine(player.x, player.y, player.angle, playerSpeed, this.cameraRig.mode, true);

    const playerView = this.cars.get(player.id);
    this.playerCar = playerView ?? null;

    // Cockpit visibility & clipping handling:
    // Only switch to driver interior when the camera rig actually arrives inside (disabled on post-finish orbit)
    const isFinished = mode === 'finished';
    const isCockpit = this.cameraRig.inCockpit && !isFinished;
    if (this.playerCar) {
      // Hide player's full body mesh only when fully seated in cockpit to prevent eye clipping
      // When flying in from outside, the car body remains visible as the camera enters
      this.playerCar.group.visible = !isCockpit;
      this.playerCar.setTopdownHighlight(this.cameraRig.mode === 'top' && mode === 'countdown');
    }
    this.cockpitRoot.visible = isCockpit;

    if (isCockpit) {
      if (this.steeringWheel) {
        this.steeringWheel.rotation.z = -player.steer * 0.95;
      }
      this.cockpitHoodMat.color.set(player.palette.body);
      this.cockpitShadeMat.color.set(player.palette.shade);
      this.cockpitStripeMat.color.set(player.palette.stripe);

      const cid = player.carId;
      const isOpen = cid === 'guido' || cid === 'francesco';
      this.cockpitClosedFrame.visible = !isOpen;
      this.applySeatLayout(isOpen);
      this.cockpitHoodGroup.visible = cid !== 'guido' && cid !== 'francesco';
      if (this.cockpitCenterHood) {
        this.cockpitCenterHood.material = cid === 'sally' || cid === 'storm' ? this.cockpitStripeMat : this.cockpitHoodMat;
      }
      if (this.cockpitHoodScoop) {
        this.cockpitHoodScoop.visible = cid === 'mcqueen' || cid === 'cruz' || cid === 'storm';
      }
      this.cockpitBlowerGroup.visible = cid === 'mater';
      this.cockpitPopUpsGroup.visible = cid === 'chick';
      this.cockpitRollCageGroup.visible = cid === 'mcqueen' || cid === 'chick';
      this.cockpitOpenWheelsGroup.visible = isOpen;

      const speed = Math.hypot(player.vx, player.vy);
      const revRatio = Math.min(1, speed / 220);
      const litLeds = Math.round(revRatio * this.cockpitRevLeds.length);
      for (let i = 0; i < this.cockpitRevLeds.length; i += 1) {
        this.cockpitRevLeds[i].visible = i < litLeds;
      }
    }

    const playerPrevX = player.prevX ?? player.x;
    const playerPrevY = player.prevY ?? player.y;
    const playerPrevZ = player.prevZ ?? player.z ?? 0;
    const playerPrevAngle = player.prevAngle ?? player.angle;
    const playerDiff = Math.atan2(Math.sin(player.angle - playerPrevAngle), Math.cos(player.angle - playerPrevAngle));
    const playerInterpAngle = playerPrevAngle + playerDiff * alpha;
    const playerInterpX = THREE.MathUtils.lerp(playerPrevX, player.x, alpha);
    const playerInterpY = THREE.MathUtils.lerp(playerPrevY, player.y, alpha);
    const playerInterpZ = THREE.MathUtils.lerp(playerPrevZ, player.z ?? 0, alpha);
    const interpPlayer = {
      ...player,
      x: playerInterpX,
      y: playerInterpY,
      z: playerInterpZ,
      angle: playerInterpAngle,
    };

    const focus = new THREE.Vector3(toSceneX(playerInterpX), ROAD_Y + playerInterpZ * WORLD_SCALE, toSceneZ(playerInterpY));
    if (effectiveDt > 0 && this.resScaler.recordFrame(effectiveDt, this.renderer)) {
      this.syncRenderSize();
    }
    this.world.update(time, effectiveDt, focus, this.reducedMotion, this.cameraRig.camera);
    this.weatherFx.update(effectiveDt, focus, this.reducedMotion ? 0 : this.rainLevel);

    // Update unified camera rig with smoothly interpolated player (orbiting dynamic angles after finish)
    this.cameraRig.update(interpPlayer, effectiveDt, impact, isFinished);
    this.updateDebugFreeFly();
    this.updateDebugContactProbe(interpPlayer);
    this.updateDebugRouteTarget(interpPlayer);

    const sunInfo = this.world.getSunLight();
    setGlassSunLight(sunInfo.dir, sunInfo.strength, !isCockpit);

    this.renderer.render(this.scene, this.cameraRig.camera);
  }

  syncArcade(
    arcade: ArcadeSimState | null,
    racers: RacerState[],
    events: ArcadeFxEvent[],
    time: number,
    dt: number,
  ): void {
    for (const ev of events) {
      this.spriteFx.spawn(ev);
    }
    this.spriteFx.update(dt, racers);
    if (arcade) {
      this.arcadeVisuals.sync(arcade.pickups, arcade.projectiles, arcade.mines, racers, time);
    } else {
      this.arcadeVisuals.clear();
    }
  }

  clearArcade(): void {
    this.spriteFx.clear();
    this.arcadeVisuals.clear();
  }

  dispose(): void {
    this.setDebugFreeFly(false);
    this.world.dispose?.();
    this.spriteFx.dispose();
    this.arcadeVisuals.dispose();
    this.disposeCars();
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const material = mesh.material;
      if (Array.isArray(material)) {
        for (const item of material) this.disposeMaterial(item);
      } else if (material) {
        this.disposeMaterial(material);
      }
    });
    this.renderer.dispose();
  }

  private disposeMaterial(material: THREE.Material): void {
    const typed = material as THREE.MeshLambertMaterial & { map?: THREE.Texture };
    if (typed.map) typed.map.dispose();
    material.dispose();
  }

  private disposeCars(): void {
    for (const view of this.cars.values()) {
      this.carRoot.remove(view.group);
      view.group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = mesh.material;
        if (Array.isArray(material)) {
          material.forEach((item) => {
            const typed = item as THREE.MeshLambertMaterial & { map?: THREE.Texture };
            typed.map?.dispose();
            item.dispose();
          });
        } else if (material) {
          const typed = material as THREE.MeshLambertMaterial & { map?: THREE.Texture };
          typed.map?.dispose();
          material.dispose();
        }
      });
    }
    this.cars.clear();
    this.playerCar = null;
  }
}
