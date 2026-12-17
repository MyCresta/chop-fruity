import { type ChopBlade, type SliceSegment } from './types';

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
  baseRadius: number; // pixel radius at depth = 1.0
  juiceColor: string;
  fleshColor: string;
  rindColor: string;
  points: number;
}

export const FRUIT_SPECS: Record<FruitKind, FruitSpec> = {
  watermelon: {
    kind: 'watermelon',
    name: 'WATERMELON',
    baseRadius: 72,
    juiceColor: '#ff2e55',
    fleshColor: '#ff4d6d',
    rindColor: '#1b6b3a',
    points: 15,
  },
  pineapple: {
    kind: 'pineapple',
    name: 'PINEAPPLE',
    baseRadius: 64,
    juiceColor: '#facc15',
    fleshColor: '#fde047',
    rindColor: '#ca8a04',
    points: 20,
  },
  orange: {
    kind: 'orange',
    name: 'ORANGE',
    baseRadius: 56,
    juiceColor: '#fb923c',
    fleshColor: '#fdba74',
    rindColor: '#ea580c',
    points: 10,
  },
  kiwi: {
    kind: 'kiwi',
    name: 'KIWI',
    baseRadius: 50,
    juiceColor: '#4ade80',
    fleshColor: '#86efac',
    rindColor: '#785028',
    points: 15,
  },
  dragonfruit: {
    kind: 'dragonfruit',
    name: 'DRAGONFRUIT',
    baseRadius: 60,
    juiceColor: '#f43f8e',
    fleshColor: '#fdf2f8',
    rindColor: '#db2777',
    points: 25,
  },
  apple: {
    kind: 'apple',
    name: 'APPLE',
    baseRadius: 54,
    juiceColor: '#ef4444',
    fleshColor: '#fef3c7',
    rindColor: '#dc2626',
    points: 10,
  },
  mango: {
    kind: 'mango',
    name: 'MANGO',
    baseRadius: 58,
    juiceColor: '#fbbf24',
    fleshColor: '#fcd34d',
    rindColor: '#f59e0b',
    points: 20,
  },
  coconut: {
    kind: 'coconut',
    name: 'COCONUT',
    baseRadius: 56,
    juiceColor: '#f8fafc',
    fleshColor: '#ffffff',
    rindColor: '#5c3a21',
    points: 20,
  },
  bomb: {
    kind: 'bomb',
    name: 'BOMB',
    baseRadius: 54,
    juiceColor: '#ff5500',
    fleshColor: '#1f2937',
    rindColor: '#111827',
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

export interface FlyingFruit {
  uid: number;
  kind: FruitKind;
  /** Screen pixel coords */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Depth scale: starts small (~0.46) far away and flies slowly toward you (~1.05)! */
  depth: number;
  vDepth: number;
  rot: number;
  vRot: number;
  sliced: boolean;
  /** Optional menu tag for chop-to-play floating fruits! */
  menuAction?: 'classic' | 'zen' | 'rematch' | 'menu';
  menuLabel?: string;
}

export interface SlicedHalf {
  kind: FruitKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  depth: number;
  rot: number;
  vRot: number;
  /** Cut line angle & perpendicular offset in fruit's local sprite space! */
  localCutAngle: number;
  localCutOffset: number; // pixel offset at depth=1
  side: -1 | 1;
  alpha: number;
}

interface JuiceDrop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

interface WallSplatter {
  x: number;
  y: number;
  r: number;
  color: string;
  alpha: number;
  blobs: Array<{ dx: number; dy: number; r: number }>;
}

interface SlashFlash {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  life: number;
  maxLife: number;
}

interface PopLabel {
  x: number;
  y: number;
  text: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

export interface SliceHitResult {
  fruit: FlyingFruit;
  hitX: number;
  hitY: number;
  cutAngle: number;
  /** Normalized closeness to dead center: 0 = exact center, 1 = outer edge */
  centerDistRatio: number;
  isFlatHand: boolean;
}

const SPRITE_SIZE = 220;

export class DojoStageRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly wholeSprites = new Map<FruitKind, HTMLCanvasElement>();
  private readonly cutSprites = new Map<FruitKind, HTMLCanvasElement>();

  public readonly halves: SlicedHalf[] = [];
  private readonly drops: JuiceDrop[] = [];
  private readonly splatters: WallSplatter[] = [];
  private readonly flashes: SlashFlash[] = [];
  private readonly labels: PopLabel[] = [];

  private time = 0;
  private shake = 0;
  private bombFlash = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.prerenderAllSprites();
    this.resize();
    window.addEventListener('resize', this.resize);
  }

  public resize = (): void => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  public clearEffects(): void {
    this.halves.length = 0;
    this.drops.length = 0;
    this.splatters.length = 0;
    this.flashes.length = 0;
    this.labels.length = 0;
  }

  /**
   * Test whether a chop segment intersects a flying fruit and return exact cut angle + offset!
   */
  public testSliceHit(fruit: FlyingFruit, seg: SliceSegment): SliceHitResult | null {
    if (fruit.sliced) return null;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const ax = seg.x1 * w;
    const ay = seg.y1 * h;
    const bx = seg.x2 * w;
    const by = seg.y2 * h;

    const r = FRUIT_SPECS[fruit.kind].baseRadius * fruit.depth;
    const vx = bx - ax;
    const vy = by - ay;
    const lenSq = vx * vx + vy * vy;
    if (lenSq < 9) return null;

    // Closest point on segment [a, b] to fruit center
    const t = Math.max(0, Math.min(1, ((fruit.x - ax) * vx + (fruit.y - ay) * vy) / lenSq));
    const px = ax + t * vx;
    const py = ay + t * vy;
    const dist = Math.hypot(px - fruit.x, py - fruit.y);

    if (dist > r * 1.06) return null;

    const cutAngle = Math.atan2(vy, vx);
    return {
      fruit,
      hitX: px,
      hitY: py,
      cutAngle,
      centerDistRatio: Math.min(1, dist / Math.max(1, r)),
      isFlatHand: seg.isFlatHand,
    };
  }

  /**
   * Cleanly split the fruit into TWO exact clipped halves along the exact chop line & angle!
   */
  public sliceFruitVisual(hit: SliceHitResult, seg: SliceSegment): void {
    const f = hit.fruit;
    const spec = FRUIT_SPECS[f.kind];
    const w = window.innerWidth;
    const h = window.innerHeight;
    const ax = seg.x1 * w;
    const ay = seg.y1 * h;
    const bx = seg.x2 * w;
    const by = seg.y2 * h;

    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / len;
    const uy = dy / len;
    // Unit normal perpendicular to chop direction
    const nx = -uy;
    const ny = ux;

    // Signed perpendicular offset from fruit center to the chop line in pixels
    const signedOffsetPx = (ax - f.x) * nx + (ay - f.y) * ny;
    const maxOffset = spec.baseRadius * 0.65;
    const localCutOffset = Math.max(-maxOffset, Math.min(maxOffset, signedOffsetPx / Math.max(0.3, f.depth)));
    const localCutAngle = hit.cutAngle - f.rot;

    // Spawn crisp katana slash flash right across the cut line
    const flashLen = spec.baseRadius * f.depth * 2.25;
    this.flashes.push({
      x1: hit.hitX - ux * flashLen,
      y1: hit.hitY - uy * flashLen,
      x2: hit.hitX + ux * flashLen,
      y2: hit.hitY + uy * flashLen,
      color: f.kind === 'bomb' ? '#ff3b30' : '#ffffff',
      life: 0,
      maxLife: 0.24,
    });

    if (f.kind === 'bomb') {
      this.bombFlash = 0.95;
      this.shake = 26;
      for (let i = 0; i < 48; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 120 + Math.random() * 520;
        this.drops.push({
          x: f.x,
          y: f.y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          size: 5 + Math.random() * 10,
          color: i % 2 === 0 ? '#ff6b00' : '#fde047',
          life: 0,
          maxLife: 0.75 + Math.random() * 0.4,
        });
      }
      return;
    }

    // Spawn TWO exact clipped halves that separate cleanly perpendicular to your chop angle!
    const sepSpeed = 165 + Math.min(180, seg.speed * 70);
    for (const side of [-1, 1] as const) {
      this.halves.push({
        kind: f.kind,
        x: f.x + nx * side * 7,
        y: f.y + ny * side * 7,
        vx: f.vx * 0.75 + nx * side * sepSpeed + ux * 55,
        vy: f.vy * 0.75 + ny * side * sepSpeed - 55,
        depth: f.depth,
        rot: f.rot,
        vRot: f.vRot + side * (2.6 + Math.random() * 1.8),
        localCutAngle,
        localCutOffset,
        side,
        alpha: 1,
      });
    }

    // Juicy spray droplets aligned with the chop angle
    for (let i = 0; i < 24; i++) {
      const spread = (Math.random() - 0.5) * 1.4;
      const ang = hit.cutAngle + spread + (i % 2 === 0 ? 0 : Math.PI);
      const spd = 100 + Math.random() * 400;
      this.drops.push({
        x: hit.hitX + (Math.random() - 0.5) * 14,
        y: hit.hitY + (Math.random() - 0.5) * 14,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 60,
        size: 3.5 + Math.random() * 6.5,
        color: i % 4 === 0 ? spec.fleshColor : spec.juiceColor,
        life: 0,
        maxLife: 0.55 + Math.random() * 0.35,
      });
    }

    // Sticky juice splatter on the wooden dojo wall!
    const blobs: Array<{ dx: number; dy: number; r: number }> = [];
    for (let b = 0; b < 7; b++) {
      const a = Math.random() * Math.PI * 2;
      const d = 16 + Math.random() * 44;
      blobs.push({ dx: Math.cos(a) * d, dy: Math.sin(a) * d, r: 4 + Math.random() * 12 });
    }
    this.splatters.push({
      x: f.x,
      y: f.y,
      r: 22 + Math.random() * 18,
      color: spec.juiceColor,
      alpha: 0.52,
      blobs,
    });
    if (this.splatters.length > 16) this.splatters.shift();

    this.shake = Math.max(this.shake, hit.centerDistRatio < 0.2 ? 10 : 6);
  }

  public spawnLabel(x: number, y: number, text: string, color: string, scale = 1.0): void {
    this.labels.push({ x, y, text, color, scale, life: 0, maxLife: 0.95 });
  }

  public render(dt: number, fruits: FlyingFruit[], blades: ChopBlade[]): void {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 34);
    this.bombFlash = Math.max(0, this.bombFlash - dt * 1.9);

    const ctx = this.ctx;
    const w = window.innerWidth;
    const h = window.innerHeight;

    ctx.save();
    if (this.shake > 0.3) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }

    // 1. Warm Japanese Fruit Dojo wooden plank backdrop with dramatic spotlight
    this.drawDojoBackdrop(ctx, w, h);

    // 2. Sticky fruit juice splatters fading slowly on the wooden dojo wall
    for (let i = this.splatters.length - 1; i >= 0; i--) {
      const s = this.splatters[i];
      s.alpha -= dt * 0.045;
      if (s.alpha <= 0.01) {
        this.splatters.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = s.alpha;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
      for (const b of s.blobs) {
        ctx.beginPath();
        ctx.arc(s.x + b.dx, s.y + b.dy, b.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 3. Sliced fruit halves tumbling apart along your exact cut line!
    for (let i = this.halves.length - 1; i >= 0; i--) {
      const half = this.halves[i];
      half.vy += 680 * dt;
      half.x += half.vx * dt;
      half.y += half.vy * dt;
      half.rot += half.vRot * dt;
      half.alpha = Math.max(0, half.alpha - dt * 0.42);
      if (half.y > h + 220 || half.alpha <= 0.01) {
        this.halves.splice(i, 1);
        continue;
      }
      this.drawSlicedHalf(ctx, half);
    }

    // 4. Whole flying fruits sorted back-to-front by depth (smaller distant ones behind bigger close ones!)
    const sorted = [...fruits].filter((f) => !f.sliced).sort((a, b) => a.depth - b.depth);
    for (const f of sorted) {
      this.drawWholeFruit(ctx, f);
    }

    // 5. Juice droplets
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.life += dt;
      if (d.life >= d.maxLife) {
        this.drops.splice(i, 1);
        continue;
      }
      d.vy += 860 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      ctx.save();
      ctx.globalAlpha = 1 - d.life / d.maxLife;
      ctx.fillStyle = d.color;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 6. Katana cut flashes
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

    // 7. Floating combo / score pop labels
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
      ctx.strokeStyle = '#1c0f08';
      ctx.strokeText(lb.text, lb.x, lb.y - prog * 58);
      ctx.fillStyle = lb.color;
      ctx.fillText(lb.text, lb.x, lb.y - prog * 58);
      ctx.restore();
    }

    // 8. Bomb blast flash
    if (this.bombFlash > 0.01) {
      ctx.fillStyle = `rgba(255, 240, 200, ${this.bombFlash * 0.8})`;
      ctx.fillRect(0, 0, w, h);
    }

    ctx.restore();

    // 9. Crisp Dual-Hand Katana Chop Trails & Blade Cursors (unshaken on top!)
    for (const blade of blades) {
      this.drawChopBlade(ctx, w, h, blade);
    }
  }

  private drawDojoBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    // Rich warm cedar wood wall gradient
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.44, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
    bg.addColorStop(0, '#5a3219');
    bg.addColorStop(0.55, '#3b1f0e');
    bg.addColorStop(1, '#1c0e06');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle horizontal cedar wood planks
    ctx.strokeStyle = 'rgba(12, 5, 2, 0.36)';
    ctx.lineWidth = 2;
    const plankH = 74;
    for (let y = plankH; y < h; y += plankH) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Subtle Japanese dojo shoji framing pillars on far edges
    ctx.fillStyle = 'rgba(18, 9, 4, 0.55)';
    ctx.fillRect(0, 0, 26, h);
    ctx.fillRect(w - 26, 0, 26, h);

    // Faint golden dojo emblem watermark in center background
    ctx.save();
    ctx.globalAlpha = 0.06;
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, Math.min(w, h) * 0.28, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawWholeFruit(ctx: CanvasRenderingContext2D, f: FlyingFruit): void {
    const sprite = this.wholeSprites.get(f.kind);
    if (!sprite) return;
    const drawSize = SPRITE_SIZE * f.depth;

    ctx.save();
    ctx.translate(f.x, f.y);

    // Soft drop shadow beneath fruit for depth pop
    ctx.save();
    ctx.translate(10 * f.depth, 14 * f.depth);
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(0, 0, FRUIT_SPECS[f.kind].baseRadius * f.depth * 0.96, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Menu chop-to-play glowing halo ring
    if (f.menuAction) {
      const pulse = 1 + Math.sin(this.time * 5 + f.uid) * 0.06;
      const ringR = FRUIT_SPECS[f.kind].baseRadius * f.depth * 1.24 * pulse;
      ctx.save();
      ctx.strokeStyle = f.menuAction === 'zen' ? '#facc15' : '#22c55e';
      ctx.lineWidth = 4;
      ctx.setLineDash([12, 8]);
      ctx.rotate(this.time * 0.8);
      ctx.beginPath();
      ctx.arc(0, 0, ringR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.rotate(f.rot);
    ctx.drawImage(sprite, -drawSize / 2, -drawSize / 2, drawSize, drawSize);

    // Animated sizzling spark on Bomb fuse!
    if (f.kind === 'bomb') {
      const spX = 28 * f.depth;
      const spY = -68 * f.depth;
      const flicker = 0.7 + Math.sin(this.time * 36 + f.uid) * 0.35;
      ctx.fillStyle = '#fde047';
      ctx.shadowColor = '#ff5500';
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.arc(spX, spY, 10 * f.depth * flicker, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    ctx.restore();

    // Menu label neatly beneath floating menu fruit
    if (f.menuLabel) {
      ctx.save();
      ctx.font = '900 18px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#1c0f08';
      const ly = f.y + FRUIT_SPECS[f.kind].baseRadius * f.depth + 28;
      ctx.strokeText(f.menuLabel, f.x, ly);
      ctx.fillStyle = '#fef3c7';
      ctx.fillText(f.menuLabel, f.x, ly);
      ctx.restore();
    }
  }

  private drawSlicedHalf(ctx: CanvasRenderingContext2D, half: SlicedHalf): void {
    const sprite = this.cutSprites.get(half.kind) ?? this.wholeSprites.get(half.kind);
    if (!sprite) return;
    const spec = FRUIT_SPECS[half.kind];
    const drawSize = SPRITE_SIZE * half.depth;
    const halfSize = drawSize / 2;
    const offsetScaled = half.localCutOffset * half.depth;

    ctx.save();
    ctx.globalAlpha = half.alpha;
    ctx.translate(half.x, half.y);
    ctx.rotate(half.rot);

    // Rotate into exact cut-line frame and clip cleanly to side (-1 or +1)
    ctx.rotate(half.localCutAngle);
    ctx.beginPath();
    if (half.side === -1) {
      ctx.rect(-halfSize - 6, -halfSize - 6, drawSize + 12, halfSize + 6 + offsetScaled);
    } else {
      ctx.rect(-halfSize - 6, offsetScaled, drawSize + 12, halfSize + 6 - offsetScaled);
    }
    ctx.clip();

    // Draw exposed juicy fruit interior rotated back to sprite frame
    ctx.save();
    ctx.rotate(-half.localCutAngle);
    ctx.drawImage(sprite, -halfSize, -halfSize, drawSize, drawSize);
    ctx.restore();

    // Bright glossy wet-juice highlight right along the exact fresh cut edge!
    const chordHalf = Math.sqrt(
      Math.max(0, (spec.baseRadius * half.depth) ** 2 - offsetScaled ** 2)
    );
    if (chordHalf > 4) {
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = half.alpha * 0.75;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(-chordHalf, offsetScaled);
      ctx.lineTo(chordHalf, offsetScaled);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawChopBlade(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    blade: ChopBlade
  ): void {
    const glowColor =
      blade.id === 1 ? '#f472b6' : blade.isFlatHand ? '#38bdf8' : '#facc15';

    // 1. Tapered Katana Motion Ribbon Trail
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
        ctx.globalAlpha = frac * (blade.isChopping ? 0.72 : 0.32);
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(p0.x * w, p0.y * h);
        ctx.lineTo(p1.x * w, p1.y * h);
        ctx.stroke();

        // Razor-bright white core when chopping fast!
        if (blade.isChopping) {
          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = frac * 0.92;
          ctx.lineWidth = Math.max(2, width * 0.4);
          ctx.beginPath();
          ctx.moveTo(p0.x * w, p0.y * h);
          ctx.lineTo(p1.x * w, p1.y * h);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 2. Live Karate-Hand Blade Indicator (shows your hand orientation angle!)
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

      // Glowing edge bar aligned with your real flat hand angle!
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
   * High-Detail Procedural Fruit Sprites (Whole + Freshly Sliced Interior)
   * ========================================================================== */
  private prerenderAllSprites(): void {
    for (const kind of Object.keys(FRUIT_SPECS) as FruitKind[]) {
      this.wholeSprites.set(kind, this.renderFruitCanvas(kind, false));
      this.cutSprites.set(kind, this.renderFruitCanvas(kind, true));
    }
  }

  private renderFruitCanvas(kind: FruitKind, isInterior: boolean): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = SPRITE_SIZE;
    c.height = SPRITE_SIZE;
    const ctx = c.getContext('2d')!;
    const cx = SPRITE_SIZE / 2;
    const cy = SPRITE_SIZE / 2;
    const spec = FRUIT_SPECS[kind];
    const r = spec.baseRadius;

    ctx.save();
    ctx.translate(cx, cy);

    if (kind === 'bomb') {
      // Menacing Iron Dojo Bomb
      const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 6, 0, 0, r);
      grad.addColorStop(0, '#4b5563');
      grad.addColorStop(0.55, '#1f2937');
      grad.addColorStop(1, '#030712');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 4;
      ctx.stroke();

      // Warning X emblem
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-18, -18);
      ctx.lineTo(18, 18);
      ctx.moveTo(18, -18);
      ctx.lineTo(-18, 18);
      ctx.stroke();

      // Fuse cap & curved fuse
      ctx.fillStyle = '#374151';
      ctx.fillRect(-12, -r - 8, 24, 14);
      ctx.strokeStyle = '#d6a26e';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(0, -r - 8);
      ctx.quadraticCurveTo(18, -r - 28, 28, -r - 14);
      ctx.stroke();

      ctx.restore();
      return c;
    }

    if (kind === 'watermelon') {
      // Dark green striped rind
      ctx.fillStyle = '#14532d';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();

      if (!isInterior) {
        // Wavy tiger stripes on whole watermelon
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 11;
        for (let sx = -r; sx <= r; sx += 28) {
          ctx.beginPath();
          ctx.moveTo(sx, -r);
          ctx.quadraticCurveTo(sx + 10, 0, sx, r);
          ctx.stroke();
        }
        ctx.restore();
        this.drawGloss(ctx, r);
      } else {
        // Exposed juicy crimson watermelon interior!
        ctx.fillStyle = '#bef264';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ff3b5c';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.81, 0, Math.PI * 2);
        ctx.fill();
        // Black seeds ring
        ctx.fillStyle = '#1c1917';
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          ctx.save();
          ctx.rotate(a);
          ctx.beginPath();
          ctx.ellipse(r * 0.5, 0, 5, 2.8, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    } else if (kind === 'orange') {
      ctx.fillStyle = '#ea580c';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      if (!isInterior) {
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(-4, -4, r * 0.88, 0, Math.PI * 2);
        ctx.fill();
        // Green leaf
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.ellipse(10, -r + 2, 16, 8, -0.4, 0, Math.PI * 2);
        ctx.fill();
        this.drawGloss(ctx, r);
      } else {
        ctx.fillStyle = '#fffbeb';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.89, 0, Math.PI * 2);
        ctx.fill();
        for (let i = 0; i < 8; i++) {
          const a0 = (i / 8) * Math.PI * 2 + 0.08;
          const a1 = ((i + 1) / 8) * Math.PI * 2 - 0.08;
          ctx.fillStyle = '#fb923c';
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, r * 0.8, a0, a1);
          ctx.closePath();
          ctx.fill();
        }
      }
    } else if (kind === 'kiwi') {
      ctx.fillStyle = '#785028';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      if (!isInterior) {
        ctx.fillStyle = '#926234';
        ctx.beginPath();
        ctx.arc(-4, -4, r * 0.86, 0, Math.PI * 2);
        ctx.fill();
        this.drawGloss(ctx, r);
      } else {
        ctx.fillStyle = '#4ade80';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ecfccb';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1c1917';
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(Math.cos(a) * r * 0.52, Math.sin(a) * r * 0.52, 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (kind === 'pineapple') {
      // Spiky green crown
      ctx.fillStyle = '#16a34a';
      for (const ang of [-0.45, -0.2, 0, 0.2, 0.45]) {
        ctx.save();
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(-10, -r * 0.7);
        ctx.lineTo(0, -r * 1.38);
        ctx.lineTo(10, -r * 0.7);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = isInterior ? '#fef08a' : '#eab308';
      ctx.beginPath();
      ctx.ellipse(0, 4, r * 0.86, r * 0.96, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#a16207';
      ctx.lineWidth = isInterior ? 6 : 3;
      ctx.stroke();

      if (!isInterior) {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(0, 4, r * 0.84, r * 0.94, 0, 0, Math.PI * 2);
        ctx.clip();
        ctx.strokeStyle = 'rgba(161, 98, 7, 0.55)';
        ctx.lineWidth = 3;
        for (let d = -r * 2; d <= r * 2; d += 22) {
          ctx.beginPath();
          ctx.moveTo(d, -r);
          ctx.lineTo(d + r * 1.5, r);
          ctx.moveTo(d, r);
          ctx.lineTo(d + r * 1.5, -r);
          ctx.stroke();
        }
        ctx.restore();
        this.drawGloss(ctx, r * 0.86);
      } else {
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.ellipse(0, 4, r * 0.34, r * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 'dragonfruit') {
      ctx.fillStyle = '#db2777';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      // Green dragon scales around edge
      ctx.fillStyle = '#4ade80';
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.save();
        ctx.rotate(a);
        ctx.beginPath();
        ctx.moveTo(r * 0.82, -7);
        ctx.lineTo(r * 1.12, 0);
        ctx.lineTo(r * 0.82, 7);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      if (!isInterior) {
        this.drawGloss(ctx, r);
      } else {
        ctx.fillStyle = '#fdf2f8';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#18181b';
        for (let i = 0; i < 20; i++) {
          const a = i * 2.39996;
          const d = Math.sqrt(i / 20) * r * 0.68;
          ctx.beginPath();
          ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (kind === 'coconut') {
      ctx.fillStyle = '#451a03';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      if (!isInterior) {
        ctx.fillStyle = '#78350f';
        ctx.beginPath();
        ctx.arc(-5, -5, r * 0.86, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#291003';
        ctx.beginPath();
        ctx.arc(-10, -14, 6, 0, Math.PI * 2);
        ctx.arc(10, -14, 6, 0, Math.PI * 2);
        ctx.arc(0, 2, 6, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e0f2fe';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.52, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Apple & Mango
      const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 6, 0, 0, r);
      if (kind === 'apple') {
        grad.addColorStop(0, '#f87171');
        grad.addColorStop(0.6, '#dc2626');
        grad.addColorStop(1, '#991b1b');
      } else {
        grad.addColorStop(0, '#fde047');
        grad.addColorStop(0.6, '#f59e0b');
        grad.addColorStop(1, '#ea580c');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      // Leaf & stem
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(0, -r + 6);
      ctx.lineTo(4, -r - 12);
      ctx.stroke();
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.ellipse(16, -r - 4, 15, 7, -0.3, 0, Math.PI * 2);
      ctx.fill();

      if (!isInterior) {
        this.drawGloss(ctx, r);
      } else {
        ctx.fillStyle = spec.fleshColor;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#78350f';
        ctx.beginPath();
        ctx.ellipse(-6, 0, 3.5, 6, -0.2, 0, Math.PI * 2);
        ctx.ellipse(6, 0, 3.5, 6, 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
    return c;
  }

  private drawGloss(ctx: CanvasRenderingContext2D, r: number): void {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.32, -r * 0.34, r * 0.28, r * 0.14, -0.6, 0, Math.PI * 2);
    ctx.fill();
  }
}
