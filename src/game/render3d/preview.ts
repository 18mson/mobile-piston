import * as THREE from 'three';
import type { CarSpec } from '../types';
import { CarView } from './cars';
import { setGlassSunLight } from './glassMaterial';

const PREVIEW_SUN_DIR = new THREE.Vector3(6, 10, 8).normalize();

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
const cache = new Map<string, string>();
const staticCanvasCache = new Map<string, HTMLCanvasElement>();
let activeKey = '';
let activeView: CarView | null = null;

const PREVIEW_RES = 112;
const STATIC_YAW = 1.42;
const STATIC_PITCH = 0.22;

function createPreviewRenderer(): boolean {
  if (renderer) return true;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = PREVIEW_RES;
    canvas.height = PREVIEW_RES;
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(1);
    renderer.setSize(PREVIEW_RES, PREVIEW_RES, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(34, 1, 0.1, 80);
    camera.position.set(10.6, 5.9, 11.2);
    camera.lookAt(0, 1.15, 0);

    scene.add(new THREE.HemisphereLight('#d7f1ff', '#3d4a33', 1.1));
    const sun = new THREE.DirectionalLight('#fff3d3', 2.1);
    sun.position.set(6, 10, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(256, 256);
    sun.shadow.camera.left = -8;
    sun.shadow.camera.right = 8;
    sun.shadow.camera.top = 8;
    sun.shadow.camera.bottom = -8;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 30;
    scene.add(sun);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.ShadowMaterial({ opacity: 0.32 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(4.6, 32),
      new THREE.MeshBasicMaterial({ color: '#0c1820', transparent: true, opacity: 0.2, depthWrite: false }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.01;
    scene.add(disc);
    return true;
  } catch {
    renderer = null;
    scene = null;
    camera = null;
    return false;
  }
}

function disposeCarView(view: CarView): void {
  view.group.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = mesh.material;
    if (Array.isArray(material)) material.forEach((item) => item.dispose());
    else if (material) material.dispose();
  });
}

function previewKey(car: CarSpec, number: number): string {
  const rim = car.palette.rim;
  const acc = car.palette.accessories?.join(',') ?? '';
  return `${car.id}-${number}-${car.palette.body}-${car.palette.stripe}-${car.palette.glass}-${rim?.color ?? ''}-${rim?.style ?? ''}-${acc}`;
}

function ensurePreviewView(car: CarSpec, number: number): CarView | null {
  if (!createPreviewRenderer() || !renderer || !scene || !camera) return null;
  const key = previewKey(car, number);
  if (activeView && activeKey === key) return activeView;
  if (activeView) {
    scene.remove(activeView.group);
    disposeCarView(activeView);
  }
  activeKey = key;
  activeView = new CarView(car.id, car.palette, number, false);
  scene.add(activeView.group);
  return activeView;
}

function staticCacheKey(car: CarSpec, number: number, yaw: number, pitch: number): string {
  return `${previewKey(car, number)}@${yaw.toFixed(2)}@${pitch.toFixed(2)}`;
}

export function renderCarPreview3D(
  targetCanvas: HTMLCanvasElement,
  car: CarSpec,
  number = 1,
  yaw = 0.72,
  pitch = 0.4,
  useCache = false,
): boolean {
  if (typeof document === 'undefined') return false;
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return false;

  const sKey = useCache ? staticCacheKey(car, number, yaw, pitch) : '';
  if (useCache) {
    const cachedCanvas = staticCanvasCache.get(sKey);
    if (cachedCanvas) {
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
      ctx.drawImage(cachedCanvas, 0, 0, targetCanvas.width, targetCanvas.height);
      return true;
    }
  }

  const view = ensurePreviewView(car, number);
  if (!view || !renderer || !scene || !camera) return false;

  const radius = 16.5;
  const clampedPitch = Math.max(0.15, Math.min(0.88, pitch));
  camera.position.set(
    Math.cos(clampedPitch) * Math.sin(0.75) * radius,
    1.15 + Math.sin(clampedPitch) * radius,
    Math.cos(clampedPitch) * Math.cos(0.75) * radius,
  );
  camera.lookAt(0, 1.15, 0);
  view.group.rotation.y = yaw;
  setGlassSunLight(PREVIEW_SUN_DIR, 1, true);
  view.syncGlassSun();
  renderer.render(scene, camera);

  if (useCache) {
    const offscreen = document.createElement('canvas');
    offscreen.width = PREVIEW_RES;
    offscreen.height = PREVIEW_RES;
    const offCtx = offscreen.getContext('2d');
    if (offCtx) {
      offCtx.imageSmoothingEnabled = false;
      offCtx.drawImage(renderer.domElement, 0, 0, PREVIEW_RES, PREVIEW_RES);
      staticCanvasCache.set(sKey, offscreen);
    }
  }

  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
  ctx.drawImage(renderer.domElement, 0, 0, targetCanvas.width, targetCanvas.height);
  return true;
}

export function areCarPreviewsWarmed(entries: { car: CarSpec; number: number }[]): boolean {
  return entries.every((entry) =>
    staticCanvasCache.has(staticCacheKey(entry.car, entry.number, STATIC_YAW, STATIC_PITCH)),
  );
}

export async function warmCarPreviews(
  entries: { car: CarSpec; number: number }[],
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  if (typeof document === 'undefined') return;
  const total = entries.length;
  const scratch = document.createElement('canvas');
  scratch.width = PREVIEW_RES;
  scratch.height = PREVIEW_RES;

  let done = 0;
  for (const entry of entries) {
    const key = staticCacheKey(entry.car, entry.number, STATIC_YAW, STATIC_PITCH);
    const renderedNow = !staticCanvasCache.has(key);
    if (renderedNow) {
      renderCarPreview3D(scratch, entry.car, entry.number, STATIC_YAW, STATIC_PITCH, true);
    }
    done += 1;
    onProgress?.(done, total);
    if (renderedNow) {
      // Yield after reporting progress so React paints the updated loading bar before the next car renders.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  }
}

export function getCarPreview(car: CarSpec, number = 1): string | null {
  if (typeof document === 'undefined') return null;
  const key = previewKey(car, number);
  const cached = cache.get(key);
  if (cached) return cached;
  const view = ensurePreviewView(car, number);
  if (!view || !renderer || !scene || !camera) return null;

  camera.position.set(10.6, 5.9, 11.2);
  camera.lookAt(0, 1.15, 0);
  view.group.rotation.y = 0;
  setGlassSunLight(PREVIEW_SUN_DIR, 1, true);
  view.syncGlassSun();
  renderer.render(scene, camera);
  const data = (renderer.domElement as HTMLCanvasElement).toDataURL('image/png');
  cache.set(key, data);
  return data;
}
