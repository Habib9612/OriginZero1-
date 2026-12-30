import { useEffect, useRef } from 'react';
import { cn } from '@/src/lib/utils';

const CANVAS_EXTENT = 1.45;
const GRID_SIZE = 92;

function createRng(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RING_BANDS: Array<[number, number, 0 | 1 | 2, number]> = [
  [0, 0.13, 2, 1],
  [0.13, 0.19, 1, 0.95],
  [0.24, 0.37, 0, 0.92],
  [0.42, 0.46, 1, 0.7],
  [0.5, 0.67, 0, 0.88],
  [0.71, 0.745, 1, 0.6],
  [0.79, 1, 0, 0.8],
];

interface TargetCell {
  x: number;
  y: number;
  r: number;
  size: number;
  tone: 0 | 1 | 2;
  sx: number;
  sy: number;
  delay: number;
}

interface TargetStray {
  angle: number;
  phase: number;
  speed: number;
  size: number;
  tone: 0 | 1 | 2;
}

function buildTargetGeometry(): { cells: TargetCell[]; strays: TargetStray[] } {
  const rand = createRng(20);
  const step = 2 / GRID_SIZE;
  const cells: TargetCell[] = [];

  for (let row = -GRID_SIZE / 2 - 6; row < GRID_SIZE / 2 + 6; row++) {
    for (let col = -GRID_SIZE / 2 - 6; col < GRID_SIZE / 2 + 6; col++) {
      const x = (col + 0.5) * step;
      const y = (row + 0.5) * step;
      const r = Math.hypot(x, y);
      const isCrosshair =
        (Math.abs(x) < step * 1.05 || Math.abs(y) < step * 1.05) && r > 0.86 && r < 1.11;
      const band = RING_BANDS.find(([minR, maxR]) => r >= minR && r < maxR);

      if (!band && !isCrosshair) continue;

      let scale = 1;
      let tone: 0 | 1 | 2 = 1;

      if (!isCrosshair && band) {
        const [minR, maxR, bandTone, bandDensity] = band;
        const t = (r - minR) / (maxR - minR);
        const directional = 0.5 + 0.5 * (x * 0.7 + y * 0.7) / Math.max(r, 0.001);
        scale =
          bandTone === 2
            ? 0.94
            : bandDensity * (0.42 + 0.5 * directional + 0.22 * (1 - t));
        scale = Math.min(0.96, scale + (rand() - 0.5) * 0.16);
        if (r > 0.86 && rand() < (r - 0.86) * 4.4) continue;
        tone = bandTone;
      }

      const scatterAngle = Math.atan2(y, x) + (rand() - 0.5) * 1.3;
      const scatterDist = Math.min(1.42, 0.35 + rand() * 1.15);

      cells.push({
        x,
        y,
        r,
        size: scale * step,
        tone,
        sx: Math.cos(scatterAngle) * scatterDist,
        sy: Math.sin(scatterAngle) * scatterDist,
        delay: r * 0.55 + rand() * 0.25,
      });
    }
  }

  const strays: TargetStray[] = Array.from({ length: 330 }, () => {
    const pick = rand();
    return {
      angle: rand() * Math.PI * 2,
      phase: rand(),
      speed: 0.035 + rand() * 0.05,
      size: step * (0.3 + rand() * rand() * 1.7),
      tone: pick < 0.62 ? 0 : pick < 0.9 ? 1 : 2,
    };
  });

  return { cells, strays };
}

const LIGHT_PALETTE = ['#4b04d3', '#0e0d14', '#c2ee3a'] as const;
const DARK_PALETTE = ['#6420f0', '#dec8f8', '#c2ee3a'] as const;

export function TargetCanvas({
  dark = false,
  accent = 'agents',
  pulse = 0,
  className,
}: {
  dark?: boolean;
  accent?: 'agents' | 'models';
  pulse?: number;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef({ accent, pulseAt: -10, now: 0 });

  stateRef.current.accent = accent;

  useEffect(() => {
    if (pulse > 0) {
      stateRef.current.pulseAt = stateRef.current.now;
    }
  }, [pulse]);

  useEffect(() => {
    const root = containerRef.current;
    const canvas = canvasRef.current;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas?.getContext('2d') ?? null;
    } catch {
      ctx = null;
    }
    if (!root || !canvas || !ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const palette = dark ? DARK_PALETTE : LIGHT_PALETTE;
    const { cells, strays } = buildTargetGeometry();
    const pointer = { x: 99, y: 99, on: 0 };

    let pxSize = 0;
    let unitScale = 0;
    let rafId = 0;
    let lastTs = 0;
    let elapsed = 0;
    let modelBlend = 0;

    const draw = () => {
      if (!ctx || !pxSize) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(unitScale, 0, 0, unitScale, pxSize / 2, pxSize / 2);

      const pulseRadius = (elapsed - stateRef.current.pulseAt) * 0.95;
      const paths = [new Path2D(), new Path2D(), new Path2D()];

      for (const cell of cells) {
        const t = reducedMotion
          ? 1
          : Math.min(1, Math.max(0, (elapsed - cell.delay) / 1.25));
        const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);

        let x = cell.sx + (cell.x - cell.sx) * eased;
        let y = cell.sy + (cell.y - cell.sy) * eased;
        let size = cell.size;
        let tone: 0 | 1 | 2 = cell.tone;

        if (!reducedMotion) {
          size *= 1 + 0.16 * Math.sin(cell.r * 15 - elapsed * 1.5);
        }
        if (tone === 0 && cell.r < modelBlend) {
          tone = 2;
        }
        const waveDelta = Math.abs(cell.r - pulseRadius);
        if (waveDelta < 0.12) {
          size *= 1 + (0.12 - waveDelta) * 7;
          tone = 2;
        }
        if (pointer.on > 0.01) {
          const dx = x - pointer.x;
          const dy = y - pointer.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 0.24 && dist > 0) {
            const push = ((0.24 - dist) / dist) * 0.5 * pointer.on;
            x += dx * push;
            y += dy * push;
          }
        }
        paths[tone].rect(x - size / 2, y - size / 2, size, size);
      }

      for (const stray of strays) {
        const p = reducedMotion ? stray.phase : (stray.phase + elapsed * stray.speed) % 1;
        const r = CANVAS_EXTENT - 0.03 - p * (CANVAS_EXTENT - 1);
        const a = stray.angle + p * 0.35;
        const s = stray.size * Math.min(1, p * 5, (1 - p) * 6);
        paths[stray.tone].rect(Math.cos(a) * r - s / 2, Math.sin(a) * r - s / 2, s, s);
      }

      paths.forEach((path, idx) => {
        ctx!.fillStyle = palette[idx];
        ctx!.fill(path);
      });
    };

    const tick = (ts: number) => {
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0;
      lastTs = ts;
      elapsed += dt;
      stateRef.current.now = elapsed;

      const targetBlend = stateRef.current.accent === 'models' ? 1.1 : 0;
      modelBlend += (targetBlend - modelBlend) * Math.min(1, dt * 3.2);
      draw();
      rafId = requestAnimationFrame(tick);
    };

    const updateSize = () => {
      pxSize = Math.round(root.clientWidth * Math.min(window.devicePixelRatio || 1, 2));
      if (!pxSize) return;
      canvas.width = pxSize;
      canvas.height = pxSize;
      unitScale = pxSize / (CANVAS_EXTENT * 2);
      draw();
    };

    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
    ro?.observe(root);
    updateSize();

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([entry]) => {
            cancelAnimationFrame(rafId);
            lastTs = 0;
            if (entry?.isIntersecting && !reducedMotion) {
              rafId = requestAnimationFrame(tick);
            }
          })
        : null;
    io?.observe(root);

    const onPointerMove = (e: PointerEvent) => {
      const rect = root.getBoundingClientRect();
      if (!rect.width) return;
      const factor = (CANVAS_EXTENT * 2) / rect.width;
      pointer.x = (e.clientX - rect.left - rect.width / 2) * factor;
      pointer.y = (e.clientY - rect.top - rect.height / 2) * factor;
      pointer.on = 1;
    };

    if (!reducedMotion) {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      if (!io) {
        rafId = requestAnimationFrame(tick);
      }
    }

    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      io?.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, [dark]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={cn('pointer-events-none aspect-square', className)}
    >
      <canvas ref={canvasRef} className="absolute inset-0 size-full" />
    </div>
  );
}
