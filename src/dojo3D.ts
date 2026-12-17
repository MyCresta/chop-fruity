import * as THREE from 'three';
import { type ChopBlade, type SliceSegment, type GameMode } from './types';

export type FruitKind =
  | 'watermelon'
  | 'pineapple'
  | 'orange'
  | 'kiwi'
  | 'dragonfruit'
  | 'apple'
  | 'mango'
  | 'coconut'
  | 'bomb';

export interface FruitSpec {
  kind: FruitKind;
  name: string;
  radius: number; // world radius in meters
  juiceColor: number;
  juiceHex: string;
  fleshHex: string;
  points: number;
  scaleY?: number; // slight elongation for pineapple / mango
}

export const FRUIT_SPECS: Record<FruitKind, FruitSpec> = {
  watermelon: {
    kind: 'watermelon',
    name: 'WATERMELON',
    radius: 0.56,
    juiceColor: 0xff2e55,
    juiceHex: '#ff2e55',
    fleshHex: '#ff6b8b',
    points: 15,
  },
  pineapple: {
    kind: 'pineapple',
    name: 'PINEAPPLE',
    radius: 0.48,
    juiceColor: 0xfacc15,
    juiceHex: '#facc15',
    fleshHex: '#fef08a',
    points: 20,
    scaleY: 1.18,
  },
  orange: {
    kind: 'orange',
    name: 'ORANGE',
    radius: 0.44,
    juiceColor: 0xfb923c,
    juiceHex: '#fb923c',
    fleshHex: '#fdba74',
    points: 10,
  },
  kiwi: {
    kind: 'kiwi',
    name: 'KIWI',
    radius: 0.40,
    juiceColor: 0x4ade80,
    juiceHex: '#4ade80',
    fleshHex: '#86efac',
    points: 15,
  },
  dragonfruit: {
    kind: 'dragonfruit',
    name: 'DRAGONFRUIT',
    radius: 0.48,
    juiceColor: 0xf43f8e,
    juiceHex: '#f43f8e',
    fleshHex: '#fdf2f8',
    points: 25,
    scaleY: 1.12,
  },
  apple: {
    kind: 'apple',
    name: 'APPLE',
    radius: 0.43,
    juiceColor: 0xef4444,
    juiceHex: '#ef4444',
    fleshHex: '#fef3c7',
    points: 10,
  },
  mango: {
    kind: 'mango',
    name: 'MANGO',
    radius: 0.45,
    juiceColor: 0xfbbf24,
    juiceHex: '#fbbf24',
    fleshHex: '#fde68a',
    points: 20,
    scaleY: 1.15,
  },
  coconut: {
    kind: 'coconut',
    name: 'COCONUT',
    radius: 0.45,
    juiceColor: 0xf8fafc,
    juiceHex: '#f8fafc',
    fleshHex: '#ffffff',
    points: 20,
  },
  bomb: {
    kind: 'bomb',
    name: 'BOMB',
    radius: 0.46,
    juiceColor: 0xff5500,
    juiceHex: '#ff5500',
    fleshHex: '#ff3b30',
    points: 0,
  },
};

export const PLAYABLE_FRUITS: FruitKind[] = [
  'watermelon',
  'pineapple',
  'orange',
  'kiwi',
  'dragonfruit',
  'apple',
  'mango',
  'coconut',
];

export interface FlyingFruit3D {
  uid: number;
  kind: FruitKind;
  mesh: THREE.Group;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  sliced: boolean;
  /** Optional menu chop-to-play metadata */
  menuAction?: GameMode | 'rematch' | 'menu';
  menuLabel?: string;
  baseY?: number;
}

interface SlicedHalf3D {
  group: THREE.Group;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  localPlane: THREE.Plane;
  worldPlane: THREE.Plane;
  materials: THREE.Material[];
  life: number;
  maxLife: number;
}

interface JuiceParticle3D {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface SlashFlash2D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  life: number;
  maxLife: number;
}

interface PopLabel2D {
  x: number;
  y: number;
  text: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

export interface SliceHit3D {
  fruit: FlyingFruit3D;
  screenX: number; // pixels
  screenY: number; // pixels
  cutAngle2D: number; // radians in screen coords (+x right, +y down)
  signedOffsetNorm: number; // -1..+1 relative to fruit screen radius
  centerDistRatio: number; // 0..1
  isFlatHand: boolean;
}

export class Dojo3DStage {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly fxCanvas: HTMLCanvasElement;
  private readonly fxCtx: CanvasRenderingContext2D;

  private readonly skinTextures = new Map<FruitKind, THREE.CanvasTexture>();
  private readonly interiorTextures = new Map<FruitKind, THREE.CanvasTexture>();
  private readonly interiorMats = new Map<FruitKind, THREE.MeshStandardMaterial>();
  private readonly dropMats = new Map<FruitKind, THREE.MeshBasicMaterial>();
  private readonly sphereGeo = new THREE.SphereGeometry(1, 24, 18);
  private readonly capUnitGeo = new THREE.CircleGeometry(1, 24);
  private readonly dropGeo = new THREE.SphereGeometry(0.065, 8, 6);

  private readonly halves: SlicedHalf3D[] = [];
  private readonly drops: JuiceParticle3D[] = [];
  private readonly flashes: SlashFlash2D[] = [];
  private readonly labels: PopLabel2D[] = [];
  private readonly lanterns: THREE.PointLight[] = [];

  private time = 0;
  private shake = 0;
  private bombFlash = 0;

  constructor(stageContainer: HTMLElement, fxCanvas: HTMLCanvasElement) {
    this.fxCanvas = fxCanvas;
    this.fxCtx = fxCanvas.getContext('2d')!;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    // Cap internal backbuffer to ~1080p & skip expensive shadow map passes so laptop iGPUs hold 60fps even on 4K TVs!
    this.renderer.setPixelRatio(this.getCappedPixelRatio(window.innerWidth, window.innerHeight));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    // CRITICAL: enables real arbitrary-angle 3D planar slicing of every fruit!
    this.renderer.localClippingEnabled = true;
    stageContainer.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x160c07);
    this.scene.fog = new THREE.FogExp2(0x160c07, 0.036);

    this.camera = new THREE.PerspectiveCamera(
      52,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      60
    );
    this.camera.position.set(0, 1.55, 5.4);
    this.camera.lookAt(0, 1.4, -7.5);

    this.buildDojoLighting();
    this.buildDojoArchitecture();
    this.buildFruitTextures();
    this.warmupClippedShaders();
    this.resize();

    window.addEventListener('resize', this.resize);
  }

  /**
   * Pre-compile Three.js clipping-plane shaders once at startup so the first fruit slice never stalls the GPU!
   */
  private warmupClippedShaders(): void {
    const dummyPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const mat = new THREE.MeshStandardMaterial({
      map: this.skinTextures.get('watermelon') ?? null,
      clippingPlanes: [dummyPlane],
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(this.sphereGeo, mat);
    m.position.set(0, -100, -5);
    this.scene.add(m);
    this.renderer.compile(this.scene, this.camera);
    this.scene.remove(m);
    mat.dispose();
  }

  private getCappedPixelRatio(w: number, h: number): number {
    const maxPixels = 1920 * 1080;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const pixels = Math.max(1, w * h * dpr * dpr);
    return pixels <= maxPixels ? dpr : Math.max(0.5, dpr * Math.sqrt(maxPixels / pixels));
  }

  public resize = (): void => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = this.getCappedPixelRatio(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);

    this.fxCanvas.width = Math.floor(w * dpr);
    this.fxCanvas.height = Math.floor(h * dpr);
    this.fxCanvas.style.width = `${w}px`;
    this.fxCanvas.style.height = `${h}px`;
    this.fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  private buildDojoLighting(): void {
    const hemi = new THREE.HemisphereLight(0xffeed6, 0x2b160d, 1.05);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff4df, 1.85);
    key.position.set(3.5, 8.5, 6.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 30;
    key.shadow.camera.left = -8;
    key.shadow.camera.right = 8;
    key.shadow.camera.top = 8;
    key.shadow.camera.bottom = -4;
    this.scene.add(key);

    // Warm rim spotlight highlighting approaching 3D fruits right in front of you!
    const chopSpot = new THREE.SpotLight(0xffe0a3, 45, 22, Math.PI / 3.5, 0.5, 1.2);
    chopSpot.position.set(0, 6.2, 3.8);
    chopSpot.target.position.set(0, 1.2, -1.5);
    this.scene.add(chopSpot, chopSpot.target);

    const cyanRim = new THREE.PointLight(0x38bdf8, 14, 18, 1.5);
    cyanRim.position.set(-4.8, 2.8, 1.5);
    this.scene.add(cyanRim);

    const crimsonRim = new THREE.PointLight(0xfb7185, 14, 18, 1.5);
    crimsonRim.position.set(4.8, 2.8, 1.5);
    this.scene.add(crimsonRim);
  }

  private buildDojoArchitecture(): void {
    // 1. Deep Perspective Polished Wooden Dojo Floor (y = -1.6)
    const floorCanvas = document.createElement('canvas');
    floorCanvas.width = 512;
    floorCanvas.height = 512;
    const fctx = floorCanvas.getContext('2d')!;
    fctx.fillStyle = '#4a2915';
    fctx.fillRect(0, 0, 512, 512);
    for (let x = 0; x < 512; x += 64) {
      fctx.fillStyle = x % 128 === 0 ? 'rgba(255,215,160,0.06)' : 'rgba(0,0,0,0.09)';
      fctx.fillRect(x, 0, 64, 512);
      fctx.strokeStyle = 'rgba(15,6,2,0.55)';
      fctx.lineWidth = 3;
      fctx.beginPath();
      fctx.moveTo(x, 0);
      fctx.lineTo(x, 512);
      fctx.stroke();
    }
    for (let y = 0; y < 512; y += 128) {
      fctx.strokeStyle = 'rgba(15,6,2,0.4)';
      fctx.lineWidth = 2;
      fctx.beginPath();
      fctx.moveTo(0, y);
      fctx.lineTo(512, y);
      fctx.stroke();
    }
    const floorTex = new THREE.CanvasTexture(floorCanvas);
    floorTex.wrapS = THREE.RepeatWrapping;
    floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(5, 9);
    floorTex.colorSpace = THREE.SRGBColorSpace;

    const floorY = -1.55;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 28),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.34, metalness: 0.12 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, floorY, -8);
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Subtle glowing gold floor marker line showing the prime Chop Zone (z = 0)!
    const zoneBar = new THREE.Mesh(
      new THREE.BoxGeometry(8.5, 0.02, 0.1),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.45 })
    );
    zoneBar.position.set(0, floorY + 0.015, 0.0);
    this.scene.add(zoneBar);

    // 2. Shoji Paper Side Walls with Wooden Lattice Frames & Glowing Paper Lanterns
    const shojiCanvas = document.createElement('canvas');
    shojiCanvas.width = 256;
    shojiCanvas.height = 256;
    const sctx = shojiCanvas.getContext('2d')!;
    sctx.fillStyle = '#381e10';
    sctx.fillRect(0, 0, 256, 256);
    sctx.fillStyle = '#6e4526';
    for (let y = 16; y < 240; y += 56) {
      for (let x = 16; x < 240; x += 56) {
        sctx.fillRect(x, y, 44, 44);
      }
    }
    const shojiTex = new THREE.CanvasTexture(shojiCanvas);
    shojiTex.wrapS = THREE.RepeatWrapping;
    shojiTex.wrapT = THREE.RepeatWrapping;
    shojiTex.repeat.set(6, 2);
    shojiTex.colorSpace = THREE.SRGBColorSpace;

    const wallMat = new THREE.MeshStandardMaterial({
      map: shojiTex,
      roughness: 0.72,
      metalness: 0.05,
    });
    const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(28, 8.5), wallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-6.8, 2.6, -8);
    const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(28, 8.5), wallMat);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(6.8, 2.6, -8);
    this.scene.add(leftWall, rightWall);

    // Timber rafters & glowing dojo paper lanterns receding down the hall!
    const timberMat = new THREE.MeshStandardMaterial({ color: 0x241208, roughness: 0.7 });
    const lanternMat = new THREE.MeshStandardMaterial({
      color: 0xffd166,
      emissive: 0xff9f1c,
      emissiveIntensity: 0.95,
      roughness: 0.5,
    });
    const postGeo = new THREE.BoxGeometry(0.32, 8.5, 0.32);
    const beamGeo = new THREE.BoxGeometry(14.2, 0.38, 0.36);
    const lanternGeo = new THREE.SphereGeometry(0.28, 16, 14);

    for (let i = 0; i < 4; i++) {
      const z = -1.8 - i * 4.5;
      const lp = new THREE.Mesh(postGeo, timberMat);
      lp.position.set(-6.55, 2.6, z);
      const rp = new THREE.Mesh(postGeo, timberMat);
      rp.position.set(6.55, 2.6, z);
      const beam = new THREE.Mesh(beamGeo, timberMat);
      beam.position.set(0, 6.2, z);
      this.scene.add(lp, rp, beam);

      // Hanging glowing paper lanterns on left & right!
      for (const side of [-1, 1]) {
        const lan = new THREE.Mesh(lanternGeo, lanternMat);
        lan.scale.set(0.9, 1.3, 0.9);
        lan.position.set(side * 5.65, 4.65, z);
        this.scene.add(lan);

        if (i < 2) {
          const pl = new THREE.PointLight(0xffb703, 12, 11, 1.6);
          pl.position.set(side * 5.2, 4.5, z);
          this.scene.add(pl);
          this.lanterns.push(pl);
        }
      }
    }

    // 3. Far Dojo Shrine Back Wall (z = -17.5) with Rising Sun & Katana Emblem
    const backCanvas = document.createElement('canvas');
    backCanvas.width = 512;
    backCanvas.height = 512;
    const bctx = backCanvas.getContext('2d')!;
    bctx.fillStyle = '#2d170c';
    bctx.fillRect(0, 0, 512, 512);
    // Warm wooden wall grain
    bctx.strokeStyle = 'rgba(0,0,0,0.35)';
    bctx.lineWidth = 4;
    for (let y = 0; y < 512; y += 36) {
      bctx.beginPath();
      bctx.moveTo(0, y);
      bctx.lineTo(512, y);
      bctx.stroke();
    }
    // Painted Dojo Crest
    bctx.strokeStyle = 'rgba(250, 204, 21, 0.35)';
    bctx.lineWidth = 14;
    bctx.beginPath();
    bctx.arc(256, 230, 128, 0, Math.PI * 2);
    bctx.stroke();
    bctx.fillStyle = 'rgba(220, 38, 38, 0.32)';
    bctx.beginPath();
    bctx.arc(256, 230, 96, 0, Math.PI * 2);
    bctx.fill();
    bctx.fillStyle = 'rgba(254, 243, 199, 0.45)';
    bctx.font = '900 44px "Segoe UI", sans-serif';
    bctx.textAlign = 'center';
    bctx.fillText('CHOP DOJO', 256, 245);

    const backTex = new THREE.CanvasTexture(backCanvas);
    backTex.colorSpace = THREE.SRGBColorSpace;
    const backWall = new THREE.Mesh(
      new THREE.PlaneGeometry(14.5, 8.8),
      new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.78 })
    );
    backWall.position.set(0, 2.7, -17.5);
    this.scene.add(backWall);
  }

  /**
   * Create a full 3D sculpted fruit mesh (sphere/ovoid body + 3D leafy stems/crowns/bomb fuse).
   */
  public createFruitMesh(kind: FruitKind): THREE.Group {
    const spec = FRUIT_SPECS[kind];
    const root = new THREE.Group();
    const scaleY = spec.scaleY ?? 1.0;

    const skinMat = new THREE.MeshStandardMaterial({
      map: this.skinTextures.get(kind) ?? null,
      emissive: kind === 'bomb' ? 0xff0800 : 0x000000,
      roughness: kind === 'bomb' ? 0.35 : kind === 'apple' ? 0.22 : 0.44,
      metalness: kind === 'bomb' ? 0.72 : 0.06,
    });

    const body = new THREE.Mesh(this.sphereGeo, skinMat);
    body.scale.set(spec.radius, spec.radius * scaleY, spec.radius);
    body.castShadow = true;
    if (kind === 'bomb') body.name = 'bomb-shell';
    root.add(body);

    // Extra 3D sculptural details!
    if (kind === 'pineapple') {
      const leafMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.55 });
      for (let i = 0; i < 7; i++) {
        const ang = (i / 7) * Math.PI * 2;
        const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.48, 5), leafMat);
        leaf.position.set(Math.cos(ang) * 0.1, spec.radius * scaleY + 0.14, Math.sin(ang) * 0.1);
        leaf.rotation.z = -Math.cos(ang) * 0.45;
        leaf.rotation.x = Math.sin(ang) * 0.45;
        root.add(leaf);
      }
    } else if (kind === 'apple' || kind === 'orange' || kind === 'mango') {
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.032, 0.2, 8),
        new THREE.MeshStandardMaterial({ color: 0x5c3317, roughness: 0.8 })
      );
      stem.position.y = spec.radius * scaleY + 0.06;
      stem.rotation.z = 0.2;
      root.add(stem);

      const leaf = new THREE.Mesh(
        new THREE.SphereGeometry(0.12, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.45 })
      );
      leaf.scale.set(1.3, 0.22, 0.65);
      leaf.position.set(0.14, spec.radius * scaleY + 0.12, 0);
      leaf.rotation.z = 0.35;
      root.add(leaf);
    } else if (kind === 'dragonfruit') {
      const tipMat = new THREE.MeshStandardMaterial({ color: 0x4ade80, roughness: 0.45 });
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const fin = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.26, 4), tipMat);
        fin.position.set(Math.cos(ang) * spec.radius * 0.92, (i % 2 === 0 ? 0.14 : -0.14), Math.sin(ang) * spec.radius * 0.92);
        fin.rotation.z = -Math.cos(ang) * 1.1;
        fin.rotation.x = Math.sin(ang) * 1.1;
        root.add(fin);
      }
    } else if (kind === 'bomb') {
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.16, 0.14, 14),
        new THREE.MeshStandardMaterial({ color: 0x374151, metalness: 0.7, roughness: 0.3 })
      );
      cap.position.y = spec.radius + 0.04;
      root.add(cap);

      const fuse = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, 0.26, 8),
        new THREE.MeshStandardMaterial({ color: 0xd6a26e, roughness: 0.9 })
      );
      fuse.position.set(0.06, spec.radius + 0.2, 0);
      fuse.rotation.z = -0.45;
      root.add(fuse);

      const spark = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xfde047 })
      );
      spark.position.set(0.14, spec.radius + 0.32, 0);
      spark.name = 'bomb-spark';
      root.add(spark);
    }

    return root;
  }

  public addFruitToScene(fruit: FlyingFruit3D): void {
    this.scene.add(fruit.mesh);
  }

  public removeFruitFromScene(fruit: FlyingFruit3D): void {
    this.scene.remove(fruit.mesh);
  }

  public clearEffects(): void {
    for (const h of this.halves) {
      this.scene.remove(h.group);
      h.materials.forEach((m) => m.dispose());
    }
    this.halves.length = 0;

    for (const d of this.drops) {
      this.scene.remove(d.mesh);
    }
    this.drops.length = 0;
    this.flashes.length = 0;
    this.labels.length = 0;
    this.bombFlash = 0;
    this.shake = 0;
  }

  /**
   * Project a 3D fruit into screen pixels and check if a chop segment slices through it!
   */
  public projectFruit(fruit: FlyingFruit3D): { x: number; y: number; radiusPx: number; visible: boolean } {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pos = fruit.mesh.position;

    const pCenter = pos.clone().project(this.camera);
    if (pCenter.z > 1 || pCenter.z < -1) {
      return { x: 0, y: 0, radiusPx: 0, visible: false };
    }

    const sx = (pCenter.x * 0.5 + 0.5) * w;
    const sy = (-pCenter.y * 0.5 + 0.5) * h;

    // Project edge point offset by fruit world radius along camera-right to get true perspective pixel radius
    const rWorld = FRUIT_SPECS[fruit.kind].radius * (FRUIT_SPECS[fruit.kind].scaleY ? 1.06 : 1.0);
    const pEdge = pos.clone().add(new THREE.Vector3(rWorld, 0, 0)).project(this.camera);
    const ex = (pEdge.x * 0.5 + 0.5) * w;
    const radiusPx = Math.max(12, Math.abs(ex - sx));

    const visible = sx >= 0 && sx <= w && sy >= 0 && sy <= h;
    return { x: sx, y: sy, radiusPx, visible };
  }

  public testSliceHit(fruit: FlyingFruit3D, seg: SliceSegment): SliceHit3D | null {
    if (fruit.sliced) return null;
    // Allow slicing once the fruit has flown well into dojo striking depth
    if (fruit.mesh.position.z < -11.5 || fruit.mesh.position.z > 4.2) return null;

    const proj = this.projectFruit(fruit);
    if (!proj.visible) return null;

    const w = window.innerWidth;
    const h = window.innerHeight;
    const ax = seg.x1 * w;
    const ay = seg.y1 * h;
    const bx = seg.x2 * w;
    const by = seg.y2 * h;

    const vx = bx - ax;
    const vy = by - ay;
    const lenSq = vx * vx + vy * vy;
    if (lenSq < 9) return null;

    const t = Math.max(0, Math.min(1, ((proj.x - ax) * vx + (proj.y - ay) * vy) / lenSq));
    const px = ax + t * vx;
    const py = ay + t * vy;
    const dist = Math.hypot(px - proj.x, py - proj.y);

    if (dist > proj.radiusPx * (fruit.kind === 'bomb' ? 0.84 : 1.06)) return null;

    const len = Math.sqrt(lenSq);
    const ux = vx / len;
    const uy = vy / len;
    // Screen-space perpendicular normal (pointing +90° from chop vector)
    const nx = -uy;
    const ny = ux;
    const signedOffsetPx = (ax - proj.x) * nx + (ay - proj.y) * ny;

    return {
      fruit,
      screenX: px,
      screenY: py,
      cutAngle2D: Math.atan2(vy, vx),
      signedOffsetNorm: Math.max(-0.66, Math.min(0.66, signedOffsetPx / Math.max(1, proj.radiusPx))),
      centerDistRatio: Math.min(1, Math.abs(signedOffsetPx) / Math.max(1, proj.radiusPx)),
      isFlatHand: seg.isFlatHand,
    };
  }

  /**
   * Perform REAL 3D arbitrary-angle planar slicing on the 3D fruit mesh!
   * Both halves use Three.js local clipping planes + exact circular juicy cross-section flesh caps!
   */
  public sliceFruit3D(hit: SliceHit3D, seg: SliceSegment): void {
    const f = hit.fruit;
    const spec = FRUIT_SPECS[f.kind];
    const w = window.innerWidth;
    const h = window.innerHeight;

    // 2D slash flash on FX overlay
    const ux2 = Math.cos(hit.cutAngle2D);
    const uy2 = Math.sin(hit.cutAngle2D);
    const proj = this.projectFruit(f);
    const flen = Math.max(90, proj.radiusPx * 2.4);
    this.flashes.push({
      x1: hit.screenX - ux2 * flen,
      y1: hit.screenY - uy2 * flen,
      x2: hit.screenX + ux2 * flen,
      y2: hit.screenY + uy2 * flen,
      color: f.kind === 'bomb' ? '#ff3b30' : '#ffffff',
      life: 0,
      maxLife: 0.25,
    });

    // Remove the whole 3D fruit from the scene
    this.scene.remove(f.mesh);

    if (f.kind === 'bomb') {
      this.bombFlash = 0.4;
      this.shake = 0.12;
      this.spawnJuiceBurst3D(f.mesh.position, 'bomb', 28, 5.5);
      return;
    }

    // Convert 2D screen chop angle (+x right, +y DOWN) -> 3D world cut vector (+x right, +y UP)!
    const cutDirWorld = new THREE.Vector3(Math.cos(hit.cutAngle2D), -Math.sin(hit.cutAngle2D), 0).normalize();
    // Normal perpendicular to the chop plane in 3D world space!
    const normalWorld = new THREE.Vector3(-cutDirWorld.y, cutDirWorld.x, 0).normalize();

    // Note: in screen space, ny = ux = cos(θ), nx = -uy = -sin(θ) -> in 3D Y-up, y flips sign
    // so world offset along normalWorld is -hit.signedOffsetNorm * spec.radius!
    const dLocal = -hit.signedOffsetNorm * spec.radius;

    // Transform the 3D world normal into the fruit's local object frame!
    const invQ = f.mesh.quaternion.clone().invert();
    const normalLocal = normalWorld.clone().applyQuaternion(invQ).normalize();

    const scaleY = spec.scaleY ?? 1.0;
    const effR = spec.radius * (scaleY > 1 ? 1.04 : 1.0);
    const capRadius = Math.sqrt(Math.max(0.015, effR * effR - dLocal * dLocal));

    // Spawn TWO solid 3D clipped halves (+1 and -1 sides of the exact cut plane)!
    for (const side of [-1, 1] as const) {
      const halfGroup = new THREE.Group();
      halfGroup.position.copy(f.mesh.position);
      halfGroup.quaternion.copy(f.mesh.quaternion);

      const localPlane = new THREE.Plane(
        normalLocal.clone().multiplyScalar(side),
        -dLocal * side
      );
      const worldPlane = localPlane.clone();

      const ownedMats: THREE.Material[] = [];

      // Clipped 3D outer fruit shell (with full 3D stems/crowns/leaves!)
      const clonedFruit = this.createFruitMesh(f.kind);
      clonedFruit.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const orig = m.material as THREE.MeshStandardMaterial;
          const clippedMat = orig.clone();
          clippedMat.clippingPlanes = [worldPlane];
          clippedMat.side = THREE.DoubleSide;
          m.material = clippedMat;
          ownedMats.push(clippedMat);
        }
      });
      halfGroup.add(clonedFruit);

      // Reuse pre-allocated unit CircleGeometry & shared interior material (zero per-slice allocations!)
      const capMesh = new THREE.Mesh(
        this.capUnitGeo,
        this.interiorMats.get(f.kind)!
      );
      capMesh.scale.setScalar(capRadius);
      // Sit right on the plane `normalLocal · p = dLocal`
      capMesh.position.copy(normalLocal).multiplyScalar(dLocal);
      // Orient cap's normal outward from the cut face
      const capOutNormal = normalLocal.clone().multiplyScalar(-side);
      const zAxis = new THREE.Vector3(0, 0, 1);
      if (capOutNormal.dot(zAxis) < -0.999) {
        capMesh.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
      } else {
        capMesh.quaternion.setFromUnitVectors(zAxis, capOutNormal);
      }
      halfGroup.add(capMesh);

      // Initialize world clipping plane immediately
      halfGroup.updateMatrixWorld(true);
      worldPlane.copy(localPlane).applyMatrix4(halfGroup.matrixWorld);

      // Launch each 3D half apart perpendicular to your exact chop plane + slight forward pop!
      const sepSpeed = 1.65 + Math.min(1.4, seg.speed * 0.45);
      const vel = f.vel.clone().multiplyScalar(0.55);
      vel.addScaledVector(normalWorld, side * sepSpeed);
      vel.addScaledVector(cutDirWorld, 0.65);
      vel.y += 0.9;
      vel.z = Math.max(vel.z, 1.1); // Continue gently past camera for epic 3D pop!

      const rotVel = new THREE.Vector3(
        f.rotVel.x + (Math.random() - 0.5) * 3.5,
        f.rotVel.y + side * (2.6 + Math.random() * 1.5),
        f.rotVel.z - side * (2.2 + Math.random() * 1.5)
      );

      this.scene.add(halfGroup);
      this.halves.push({
        group: halfGroup,
        vel,
        rotVel,
        localPlane,
        worldPlane,
        materials: ownedMats,
        life: 0,
        maxLife: 2.2,
      });
    }

    // 3D glossy juice droplet burst (uses shared material — zero shader compile overhead!)
    this.spawnJuiceBurst3D(f.mesh.position, f.kind, 18, 3.8);

    this.shake = Math.max(this.shake, hit.centerDistRatio < 0.22 ? 0.16 : 0.09);
  }

  private spawnJuiceBurst3D(
    origin: THREE.Vector3,
    kind: FruitKind,
    count: number,
    power: number
  ): void {
    const sharedMat = this.dropMats.get(kind)!;
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.dropGeo, sharedMat);
      mesh.position.copy(origin);
      const sc = 0.6 + Math.random() * 1.25;
      mesh.scale.setScalar(sc);

      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.35) * Math.PI;
      const spd = (0.35 + Math.random() * 0.85) * power;
      const vel = new THREE.Vector3(
        Math.cos(theta) * Math.cos(phi) * spd,
        Math.sin(phi) * spd + 1.2,
        Math.sin(theta) * Math.cos(phi) * spd + 1.2
      );

      this.scene.add(mesh);
      this.drops.push({
        mesh,
        vel,
        life: 0,
        maxLife: 0.65 + Math.random() * 0.35,
      });
    }
  }

  public spawnLabel(x: number, y: number, text: string, color: string, scale = 1.0): void {
    this.labels.push({ x, y, text, color, scale, life: 0, maxLife: 0.95 });
  }

  public render(dt: number, fruits: FlyingFruit3D[], blades: ChopBlade[]): void {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 1.4);
    this.bombFlash = Math.max(0, this.bombFlash - dt * 2.0);

    // Subtle warm lantern flicker
    this.lanterns.forEach((l, i) => {
      l.intensity = 11 + Math.sin(this.time * 4.5 + i * 2.1) * 1.8;
    });

    // Flicker bomb sparks on active 3D bombs
    for (const f of fruits) {
      if (f.kind === 'bomb' && !f.sliced) {
        const shell = f.mesh.getObjectByName('bomb-shell') as THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>;
        shell.material.emissiveIntensity = 0.5 + 0.38 * Math.sin(this.time * 10);
        const spark = f.mesh.getObjectByName('bomb-spark');
        if (spark) {
          spark.scale.setScalar(0.8 + Math.sin(this.time * 10) * 0.35);
        }
      }
    }

    // Update 3D sliced halves & transform their clipping planes live every frame!
    for (let i = this.halves.length - 1; i >= 0; i--) {
      const h = this.halves[i];
      h.life += dt;
      if (h.life >= h.maxLife || h.group.position.y < -4.5 || h.group.position.z > 8.5) {
        this.scene.remove(h.group);
        h.materials.forEach((m) => m.dispose());
        this.halves.splice(i, 1);
        continue;
      }

      h.vel.y -= 7.8 * dt;
      h.group.position.addScaledVector(h.vel, dt);
      h.group.rotation.x += h.rotVel.x * dt;
      h.group.rotation.y += h.rotVel.y * dt;
      h.group.rotation.z += h.rotVel.z * dt;

      // Sync hardware clipping plane to the tumbling half's world matrix!
      h.group.updateMatrixWorld(true);
      h.worldPlane.copy(h.localPlane).applyMatrix4(h.group.matrixWorld);
    }

    // Update 3D juice droplets
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.life += dt;
      if (d.life >= d.maxLife) {
        this.scene.remove(d.mesh);
        this.drops.splice(i, 1);
        continue;
      }
      d.vel.y -= 9.5 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      const shrink = Math.max(0.01, 1 - d.life / d.maxLife);
      d.mesh.scale.setScalar(shrink);
    }

    // Camera subtle impact shake
    const camX = this.shake > 0.002 ? (Math.random() - 0.5) * this.shake : 0;
    const camY = 1.55 + (this.shake > 0.002 ? (Math.random() - 0.5) * this.shake : 0);
    this.camera.position.set(camX, camY, 5.4);
    this.camera.lookAt(0, 1.4, -7.5);

    this.renderer.render(this.scene, this.camera);

    // Draw crisp 2D FX overlay (katana ribbons, cut flashes, menu fruit labels, score pops)
    this.renderFXOverlay(dt, fruits, blades);
  }

  private renderFXOverlay(dt: number, fruits: FlyingFruit3D[], blades: ChopBlade[]): void {
    const ctx = this.fxCtx;
    const w = window.innerWidth;
    const h = window.innerHeight;
    ctx.clearRect(0, 0, w, h);

    // Screen-facing warning stays legible while the shell spins.
    for (const f of fruits) {
      if (f.sliced || f.kind !== 'bomb') continue;
      const p = this.projectFruit(f);
      if (!p.visible) continue;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.strokeStyle = '#ff3428';
      ctx.shadowColor = '#ff1a00';
      ctx.shadowBlur = 12;
      ctx.lineWidth = 3 + Math.sin(this.time * 10);
      ctx.beginPath();
      ctx.arc(0, 0, p.radiusPx + 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.font = `900 ${Math.round(p.radiusPx * 1.5)}px system-ui`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#280704';
      ctx.fillStyle = '#fff';
      ctx.strokeText('!', 0, 0);
      ctx.fillText('!', 0, 0);
      ctx.restore();
    }

    // Menu Chop-To-Play labels & glowing rings under floating 3D menu fruits
    for (const f of fruits) {
      if (f.sliced || !f.menuLabel) continue;
      const proj = this.projectFruit(f);
      if (!proj.visible) continue;

      ctx.save();
      ctx.strokeStyle = f.menuAction === 'zen' ? '#facc15' : '#22c55e';
      ctx.lineWidth = 3.5;
      ctx.setLineDash([12, 8]);
      ctx.translate(proj.x, proj.y);
      ctx.rotate(this.time * 0.9);
      ctx.beginPath();
      ctx.arc(0, 0, proj.radiusPx * 1.24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.font = '900 18px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#160c07';
      const ly = proj.y + proj.radiusPx + 30;
      ctx.strokeText(f.menuLabel, proj.x, ly, w * 0.26);
      ctx.fillStyle = '#fef3c7';
      ctx.fillText(f.menuLabel, proj.x, ly, w * 0.26);
      ctx.restore();
    }

    // Katana cut flashes
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const fl = this.flashes[i];
      fl.life += dt;
      if (fl.life >= fl.maxLife) {
        this.flashes.splice(i, 1);
        continue;
      }
      const p = 1 - fl.life / fl.maxLife;
      ctx.save();
      ctx.globalAlpha = p;
      ctx.strokeStyle = fl.color;
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 18;
      ctx.lineWidth = 7 * p;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(fl.x1, fl.y1);
      ctx.lineTo(fl.x2, fl.y2);
      ctx.stroke();
      ctx.restore();
    }

    // Pop labels
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const lb = this.labels[i];
      lb.life += dt;
      if (lb.life >= lb.maxLife) {
        this.labels.splice(i, 1);
        continue;
      }
      const prog = lb.life / lb.maxLife;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (1 - prog) * 1.8);
      ctx.font = `900 ${Math.round(30 * lb.scale)}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#160c07';
      ctx.strokeText(lb.text, lb.x, lb.y - prog * 58);
      ctx.fillStyle = lb.color;
      ctx.fillText(lb.text, lb.x, lb.y - prog * 58);
      ctx.restore();
    }

    if (this.bombFlash > 0.01) {
      ctx.fillStyle = `rgba(255, 240, 200, ${this.bombFlash * 0.75})`;
      ctx.fillRect(0, 0, w, h);
    }

    // Dual-hand katana chop trails
    for (const blade of blades) {
      this.drawChopBlade(ctx, w, h, blade);
    }
  }

  private drawChopBlade(ctx: CanvasRenderingContext2D, w: number, h: number, blade: ChopBlade): void {
    const glowColor = blade.id === 1 ? '#f472b6' : blade.isFlatHand ? '#38bdf8' : '#facc15';
    const pts = blade.trail;
    if (pts.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 1; i < pts.length; i++) {
        const frac = i / (pts.length - 1);
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const width = (blade.isChopping ? 18 : 8) * frac;

        ctx.strokeStyle = glowColor;
        ctx.globalAlpha = frac * (blade.isChopping ? 0.76 : 0.34);
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(p0.x * w, p0.y * h);
        ctx.lineTo(p1.x * w, p1.y * h);
        ctx.stroke();

        if (blade.isChopping) {
          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = frac * 0.94;
          ctx.lineWidth = Math.max(2, width * 0.42);
          ctx.beginPath();
          ctx.moveTo(p0.x * w, p0.y * h);
          ctx.lineTo(p1.x * w, p1.y * h);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    if (blade.handedness !== 'Mouse') {
      const bx = blade.x * w;
      const by = blade.y * h;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(blade.handAngle);
      ctx.strokeStyle = glowColor;
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = blade.isFlatHand ? 14 : 5;
      ctx.lineWidth = blade.isFlatHand ? 4.5 : 2.5;
      const halfBlade = blade.isFlatHand ? 34 : 20;
      ctx.beginPath();
      ctx.moveTo(-halfBlade, 0);
      ctx.lineTo(halfBlade, 0);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  /* ============================================================================
   * High-Res Procedural PBR Fruit Outer Skins & Freshly-Sliced Cross-Sections
   * ========================================================================== */
  private buildFruitTextures(): void {
    for (const kind of Object.keys(FRUIT_SPECS) as FruitKind[]) {
      this.skinTextures.set(kind, this.makeSkinTexture(kind));
      const intTex = this.makeInteriorTexture(kind);
      this.interiorTextures.set(kind, intTex);
      this.interiorMats.set(
        kind,
        new THREE.MeshStandardMaterial({
          map: intTex,
          roughness: 0.24,
          metalness: 0.05,
          side: THREE.DoubleSide,
        })
      );
      this.dropMats.set(
        kind,
        new THREE.MeshBasicMaterial({ color: FRUIT_SPECS[kind].juiceColor })
      );
    }
  }

  private makeSkinTexture(kind: FruitKind): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d')!;

    if (kind === 'watermelon') {
      ctx.fillStyle = '#14532d';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 18;
      for (let x = 16; x < 512; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        for (let y = 0; y <= 256; y += 32) {
          ctx.lineTo(x + Math.sin(y * 0.08) * 9, y);
        }
        ctx.stroke();
      }
    } else if (kind === 'pineapple') {
      ctx.fillStyle = '#eab308';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = '#a16207';
      ctx.lineWidth = 5;
      for (let d = -256; d < 768; d += 36) {
        ctx.beginPath();
        ctx.moveTo(d, 0);
        ctx.lineTo(d + 256, 256);
        ctx.moveTo(d, 256);
        ctx.lineTo(d + 256, 0);
        ctx.stroke();
      }
    } else if (kind === 'orange') {
      ctx.fillStyle = '#f97316';
      ctx.fillRect(0, 0, 512, 256);
      ctx.fillStyle = 'rgba(234, 88, 12, 0.45)';
      for (let i = 0; i < 420; i++) {
        ctx.beginPath();
        ctx.arc(Math.random() * 512, Math.random() * 256, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 'kiwi') {
      ctx.fillStyle = '#7c5329';
      ctx.fillRect(0, 0, 512, 256);
      ctx.fillStyle = 'rgba(54, 32, 12, 0.4)';
      for (let i = 0; i < 600; i++) {
        ctx.fillRect(Math.random() * 512, Math.random() * 256, 4, 2);
      }
    } else if (kind === 'dragonfruit') {
      ctx.fillStyle = '#db2777';
      ctx.fillRect(0, 0, 512, 256);
      ctx.fillStyle = '#f472b6';
      for (let x = 24; x < 512; x += 64) {
        for (let y = 32; y < 256; y += 64) {
          ctx.beginPath();
          ctx.arc(x, y, 14, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (kind === 'apple') {
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, '#ef4444');
      g.addColorStop(0.6, '#dc2626');
      g.addColorStop(1, '#991b1b');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 512, 256);
    } else if (kind === 'mango') {
      const g = ctx.createLinearGradient(0, 0, 512, 256);
      g.addColorStop(0, '#ef4444');
      g.addColorStop(0.45, '#f59e0b');
      g.addColorStop(1, '#facc15');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 512, 256);
    } else if (kind === 'coconut') {
      ctx.fillStyle = '#5c3317';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = 'rgba(30, 12, 4, 0.5)';
      ctx.lineWidth = 3;
      for (let i = 0; i < 160; i++) {
        const y = Math.random() * 256;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(512, y + (Math.random() - 0.5) * 14);
        ctx.stroke();
      }
    } else {
      // Bomb iron skin with red skull danger band
      ctx.fillStyle = '#18181b';
      ctx.fillRect(0, 0, 512, 256);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(0, 108, 512, 40);
      ctx.fillStyle = '#fef08a';
      ctx.font = '900 28px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      for (let x = 64; x < 512; x += 128) {
        ctx.fillText('✖ DANGER', x, 138);
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private makeInteriorTexture(kind: FruitKind): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const cx = 128;
    const cy = 128;
    const r = 126;

    ctx.translate(cx, cy);

    if (kind === 'watermelon') {
      ctx.fillStyle = '#14532d';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d9f99d';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.91, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff2e55';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1c1917';
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        ctx.save();
        ctx.rotate(a);
        ctx.beginPath();
        ctx.ellipse(r * 0.52, 0, 7, 3.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else if (kind === 'orange') {
      ctx.fillStyle = '#ea580c';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fffbeb';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 8; i++) {
        const a0 = (i / 8) * Math.PI * 2 + 0.08;
        const a1 = ((i + 1) / 8) * Math.PI * 2 - 0.08;
        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, r * 0.82, a0, a1);
        ctx.closePath();
        ctx.fill();
      }
    } else if (kind === 'kiwi') {
      ctx.fillStyle = '#785028';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ecfccb';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#18181b';
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * r * 0.54, Math.sin(a) * r * 0.54, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 'dragonfruit') {
      ctx.fillStyle = '#db2777';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fdf2f8';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#18181b';
      for (let i = 0; i < 32; i++) {
        const a = i * 2.39996;
        const d = Math.sqrt(i / 32) * r * 0.74;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 'pineapple') {
      ctx.fillStyle = '#ca8a04';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'coconut') {
      ctx.fillStyle = '#451a03';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#bae6fd';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Apple & Mango
      ctx.fillStyle = kind === 'apple' ? '#dc2626' : '#f59e0b';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = kind === 'apple' ? '#fef9c3' : '#fde047';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#78350f';
      ctx.beginPath();
      ctx.ellipse(-10, 0, 5, 9, -0.2, 0, Math.PI * 2);
      ctx.ellipse(10, 0, 5, 9, 0.2, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}
