// 3D-Vorschauen für STL und 3MF
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const THUMB_SIZE = 384;

function makeMaterial() {
  return new THREE.MeshStandardMaterial({
    color: 0xe2d9c8,
    roughness: 0.42,
    metalness: 0.16,
  });
}

function addLights(scene) {
  const key = new THREE.DirectionalLight(0xfff2e2, 2.7);
  key.position.set(3.2, 4.4, 3.4);
  const fill = new THREE.DirectionalLight(0xc4d4ff, 1.15);
  fill.position.set(-4, -1.6, -2.6);
  const ambient = new THREE.HemisphereLight(0xf6eede, 0x24262c, 1.15);
  scene.add(key, fill, ambient);
}

function disposeObject(object) {
  object.traverse((child) => {
    if (!child.isMesh) return;
    child.geometry?.dispose();
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) material?.dispose();
  });
}

function normalize(object) {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;

  const wrapper = new THREE.Group();
  object.position.sub(center);
  wrapper.add(object);
  wrapper.rotation.x = -Math.PI / 2; // Z-up (Druckdateien) → Y-up (three.js)
  wrapper.scale.setScalar(1.4 / maxDim);
  wrapper.updateMatrixWorld(true);

  return { object: wrapper, dims: [size.x, size.y, size.z] };
}

export function loadObject(ext, buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength === 0) {
    throw new Error('Datei konnte nicht gelesen werden');
  }

  if (ext === '3mf') {
    const parsed = new ThreeMFLoader().parse(buffer);
    const holder = new THREE.Group();
    parsed.traverse((child) => {
      if (child.isMesh) child.material = makeMaterial();
    });
    holder.add(parsed);
    return normalize(holder);
  }

  if (ext === 'obj') {
    const parsed = new OBJLoader().parse(new TextDecoder().decode(buffer));
    parsed.traverse((child) => {
      if (child.isMesh) child.material = makeMaterial();
    });
    return normalize(parsed);
  }

  const geometry = new STLLoader().parse(buffer);
  const mesh = new THREE.Mesh(geometry, makeMaterial());
  return normalize(mesh);
}

function fitCamera(camera, controls, object, aspect) {
  const box = new THREE.Box3().setFromObject(object);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(sphere.radius, 0.0001);

  const vFov = (camera.fov * Math.PI) / 180;
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(aspect, 0.2));
  const fov = Math.min(vFov, hFov);
  const distance = (radius / Math.sin(fov / 2)) * 1.04;

  const direction = new THREE.Vector3(0.62, 0.5, 0.85).normalize();
  camera.position.copy(direction.multiplyScalar(distance));
  camera.near = radius * 0.01;
  camera.far = radius * 120;
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();

  if (controls) {
    controls.target.set(0, 0, 0);
    controls.minDistance = radius * 0.8;
    controls.maxDistance = radius * 6;
    controls.update();
  }
}

/* ---------------------------------------------------------------- Mini-Vorschau */

let sharedRenderer = null;
let sharedScene = null;
let sharedCamera = null;

function ensureShared() {
  if (sharedRenderer) return { renderer: sharedRenderer, scene: sharedScene, camera: sharedCamera };

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(1);
  renderer.setSize(THUMB_SIZE, THUMB_SIZE, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  addLights(scene);

  const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);

  sharedRenderer = renderer;
  sharedScene = scene;
  sharedCamera = camera;
  return { renderer, scene, camera };
}

export function objectDims(ext, buffer) {
  const { object, dims } = loadObject(ext, buffer);
  disposeObject(object);
  return dims;
}

export function renderThumbnail(ext, buffer) {
  const { renderer, scene, camera } = ensureShared();
  const { object, dims } = loadObject(ext, buffer);

  scene.add(object);
  fitCamera(camera, null, object, 1);
  renderer.render(scene, camera);

  const snapshot = document.createElement('canvas');
  snapshot.width = renderer.domElement.width;
  snapshot.height = renderer.domElement.height;
  snapshot.getContext('2d').drawImage(renderer.domElement, 0, 0);

  scene.remove(object);
  disposeObject(object);

  return { url: snapshot.toDataURL('image/png'), dims };
}

/* ------------------------------------------------------------- Detail-Ansicht (360°) */

export class DetailViewer {
  constructor() {
    this.renderer = null;
    this.host = null;
    this.object = null;
    this.frame = null;
    this.token = 0;
    this.resizeObserver = new ResizeObserver(() => this.resize());
  }

  ensure() {
    if (this.renderer) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = 'detail-canvas';

    const scene = new THREE.Scene();
    addLights(scene);

    const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 1.1;
    controls.minPolarAngle = 0.35;
    controls.maxPolarAngle = Math.PI - 0.35;
    controls.addEventListener('start', () => {
      controls.autoRotate = false;
    });

    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.controls = controls;
  }

  attach(host) {
    this.ensure();
    this.host = host;
    host.appendChild(this.renderer.domElement);
    this.resizeObserver.disconnect();
    this.resizeObserver.observe(host);
    this.resize();
    this.start();
  }

  resize() {
    if (!this.renderer || !this.host) return;
    const width = Math.max(1, this.host.clientWidth || 260);
    const height = Math.max(1, this.host.clientHeight || 230);
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  start() {
    if (this.frame || !this.renderer) return;
    const loop = () => {
      this.frame = requestAnimationFrame(loop);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  pause() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  setLoading(loading) {
    if (this.host) this.host.classList.toggle('is-loading', loading);
  }

  setObject(object) {
    if (this.object) {
      this.scene.remove(this.object);
      disposeObject(this.object);
    }
    this.object = object;
    if (!object) return;
    this.scene.add(object);
    fitCamera(this.camera, this.controls, object, this.camera.aspect);
    if (this.controls) this.controls.autoRotate = true;
    // sofort ein Bild zeichnen, falls der Browser Animationen gerade drosselt
    this.renderer.render(this.scene, this.camera);
  }

  show(ext, buffer, handlers = {}) {
    this.ensure();
    const token = ++this.token;
    this.setLoading(true);

    try {
      const { object, dims } = loadObject(ext, buffer);
      if (token !== this.token) {
        disposeObject(object);
        return;
      }
      this.setObject(object);
      handlers.onMeta?.({ dims });
    } catch (error) {
      if (token !== this.token) return;
      this.setObject(null);
      handlers.onError?.(error);
    } finally {
      if (token === this.token) this.setLoading(false);
    }
  }
}
