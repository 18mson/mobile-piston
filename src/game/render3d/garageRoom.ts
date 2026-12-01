import * as THREE from 'three';

export type GarageFocus = 'overview' | 'glass' | 'rim' | 'roof' | 'front' | 'rear' | 'side';

export interface GarageCameraPreset {
  yaw: number;
  pitch: number;
  distance: number;
  lookX: number;
  lookY: number;
  lookZ: number;
}

/** NFS Heat-inspired camera framing presets per customization focus. */
export const GARAGE_CAMERA_PRESETS: Record<GarageFocus, GarageCameraPreset> = {
  overview: { yaw: 0.64, pitch: 0.26, distance: 10.6, lookX: 0, lookY: 0.35, lookZ: 0 },
  glass: { yaw: 0.52, pitch: 0.34, distance: 7.8, lookX: 0.1, lookY: 0.85, lookZ: 0 },
  rim: { yaw: 1.38, pitch: 0.16, distance: 7.4, lookX: 0.45, lookY: 0.4, lookZ: 0 },
  roof: { yaw: 0.72, pitch: 0.54, distance: 8.0, lookX: -0.2, lookY: 0.95, lookZ: 0 },
  front: { yaw: 0.22, pitch: 0.22, distance: 7.6, lookX: 1.0, lookY: 0.5, lookZ: 0 },
  rear: { yaw: 2.74, pitch: 0.26, distance: 7.8, lookX: -1.0, lookY: 0.68, lookZ: 0 },
  side: { yaw: 1.54, pitch: 0.22, distance: 8.4, lookX: 0, lookY: 0.5, lookZ: 0 },
};

function flatMat(color: string): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({ color, flatShading: true });
}

function glowMat(color: string): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color });
}

function addBoxProp(
  parent: THREE.Object3D,
  size: [number, number, number],
  pos: [number, number, number],
  mat: THREE.Material,
  castShadow = false,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), mat);
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** Builds a pixel-art 3D industrial garage bay inspired by NFS Heat. */
export function createGarageRoom(): { root: THREE.Group; turntable: THREE.Group } {
  const root = new THREE.Group();
  root.visible = false;

  const floorMat = flatMat('#121a24');
  const tileMat = flatMat('#192432');
  const wallMat = flatMat('#17212e');
  const steelMat = flatMat('#243344');
  const shutterMat = flatMat('#1d2938');
  const darkMat = flatMat('#0b1118');
  const redMat = flatMat('#c9382e');
  const orangeGlow = glowMat('#ff8f3d');
  const cyanGlow = glowMat('#2ee6ff');
  const lightBarMat = glowMat('#edf8ff');
  const warmLightMat = glowMat('#ffd099');

  // Industrial workshop floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(44, 36), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // Subtle floor bay grid strips
  for (let gx = -16; gx <= 16; gx += 4) {
    addBoxProp(root, [0.08, 0.015, 32], [gx, 0.008, 0], tileMat);
  }
  for (let gz = -12; gz <= 12; gz += 4) {
    addBoxProp(root, [36, 0.015, 0.08], [0, 0.008, gz], tileMat);
  }

  // Center car turntable with orange + cyan rim accents
  const turntable = new THREE.Group();
  root.add(turntable);

  const deck = new THREE.Mesh(new THREE.CylinderGeometry(5.15, 5.45, 0.12, 32), tileMat);
  deck.position.y = 0.06;
  deck.receiveShadow = true;
  turntable.add(deck);

  const outerRing = new THREE.Mesh(new THREE.RingGeometry(5.12, 5.34, 36), orangeGlow);
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.position.y = 0.126;
  turntable.add(outerRing);

  const innerRing = new THREE.Mesh(new THREE.RingGeometry(3.75, 3.88, 32), cyanGlow);
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.y = 0.126;
  turntable.add(innerRing);

  // Garage walls (back, left, right, front behind camera)
  addBoxProp(root, [44, 12, 0.6], [0, 6, -16], wallMat);
  addBoxProp(root, [44, 12, 0.6], [0, 6, 16], wallMat);
  addBoxProp(root, [0.6, 12, 32], [-20, 6, 0], wallMat);
  addBoxProp(root, [0.6, 12, 32], [20, 6, 0], wallMat);

  // Lower hazard trim & upper neon trim around walls
  addBoxProp(root, [43, 0.18, 0.12], [0, 1.15, -15.64], orangeGlow);
  addBoxProp(root, [43, 0.12, 0.12], [0, 7.6, -15.64], cyanGlow);
  addBoxProp(root, [0.12, 0.18, 31], [-19.64, 1.15, 0], orangeGlow);
  addBoxProp(root, [0.12, 0.12, 31], [-19.64, 7.6, 0], cyanGlow);
  addBoxProp(root, [0.12, 0.18, 31], [19.64, 1.15, 0], orangeGlow);
  addBoxProp(root, [0.12, 0.12, 31], [19.64, 7.6, 0], cyanGlow);

  // Roll-up garage bay door on back wall
  addBoxProp(root, [14, 7.4, 0.28], [0, 3.7, -15.56], shutterMat);
  for (let row = 0; row < 8; row += 1) {
    addBoxProp(root, [13.6, 0.14, 0.14], [0, 0.8 + row * 0.86, -15.38], steelMat);
  }
  // Illuminated bay header sign above door
  addBoxProp(root, [7.6, 0.9, 0.3], [0, 8.6, -15.5], darkMat);
  addBoxProp(root, [6.8, 0.22, 0.12], [0, 8.6, -15.32], orangeGlow);

  // Structural steel columns along walls
  for (const px of [-16, -8.5, 8.5, 16]) {
    addBoxProp(root, [0.85, 11.5, 0.85], [px, 5.75, -15.2], steelMat, true);
    addBoxProp(root, [0.85, 11.5, 0.85], [px, 5.75, 15.2], steelMat);
  }
  for (const pz of [-9, 0, 9]) {
    addBoxProp(root, [0.85, 11.5, 0.85], [-19.2, 5.75, pz], steelMat, true);
    addBoxProp(root, [0.85, 11.5, 0.85], [19.2, 5.75, pz], steelMat, true);
  }

  // Ceiling rafters & overhead shop light bars
  for (const cz of [-7, 0, 7]) {
    addBoxProp(root, [38, 0.55, 0.55], [0, 10.6, cz], steelMat);
    addBoxProp(root, [9.2, 0.18, 0.42], [0, 10.15, cz], lightBarMat);
  }
  for (const lx of [-11.5, 11.5]) {
    addBoxProp(root, [0.42, 0.18, 12], [lx, 9.8, -2], warmLightMat);
  }

  // Left wall: mechanics tool chest, diagnostic bench, and tire stack
  addBoxProp(root, [1.5, 2.2, 4.4], [-18.4, 1.1, -6.5], redMat, true);
  addBoxProp(root, [0.1, 1.8, 4.0], [-17.62, 1.1, -6.5], steelMat);
  addBoxProp(root, [1.6, 1.9, 3.6], [-18.4, 0.95, 2.0], steelMat, true);
  addBoxProp(root, [0.22, 1.25, 2.2], [-18.1, 2.55, 2.0], darkMat);
  addBoxProp(root, [0.1, 0.95, 1.9], [-17.95, 2.55, 2.0], cyanGlow);

  // Right wall: tire rack & pit oil drums
  addBoxProp(root, [1.4, 4.2, 5.2], [18.4, 2.1, -4.5], darkMat, true);
  for (const ty of [1.2, 2.8]) {
    for (let ti = 0; ti < 4; ti += 1) {
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.55, 14), darkMat);
      tire.rotation.z = Math.PI / 2;
      tire.position.set(18.15, ty, -6.2 + ti * 1.15);
      tire.castShadow = true;
      root.add(tire);
    }
  }
  for (const [dz, mat] of [
    [3.5, redMat],
    [5.1, steelMat],
  ] as const) {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 1.55, 14), mat);
    drum.position.set(18.2, 0.78, dz);
    drum.castShadow = true;
    root.add(drum);
  }

  // Dramatic NFS Heat workshop lighting (warm overhead + cyan/orange rim)
  const ambient = new THREE.HemisphereLight('#a8d6f0', '#1b1412', 1.15);
  root.add(ambient);

  const keyLight = new THREE.DirectionalLight('#fff2df', 1.65);
  keyLight.position.set(5, 12, 7);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 36;
  keyLight.shadow.camera.left = -10;
  keyLight.shadow.camera.right = 10;
  keyLight.shadow.camera.top = 10;
  keyLight.shadow.camera.bottom = -10;
  root.add(keyLight);

  const cyanRim = new THREE.PointLight('#2ee6ff', 38, 28, 1.6);
  cyanRim.position.set(-10, 4.5, -7);
  root.add(cyanRim);

  const orangeRim = new THREE.PointLight('#ff8f3d', 36, 28, 1.6);
  orangeRim.position.set(10, 4.2, 6.5);
  root.add(orangeRim);

  return { root, turntable };
}
