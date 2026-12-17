import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { renderPitchSvgDocument } from '../shared/pitchSvgRenderer.ts';
import type { PitchVisualState } from '../types/telegramBot.ts';

const require = createRequire(import.meta.url);
const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
interface GifencModule {
  GIFEncoder: () => {
    writeFrame: (
      index: Uint8Array,
      width: number,
      height: number,
      opts?: { palette?: number[][]; delay?: number; repeat?: number }
    ) => void;
    finish: () => void;
    bytes: () => Uint8Array;
  };
  quantize: (
    rgba: Uint8Array | Uint8ClampedArray,
    maxColors: number,
    options?: { format?: 'rgb565' | 'rgb444' | 'rgba4444' }
  ) => number[][];
  applyPalette: (
    rgba: Uint8Array | Uint8ClampedArray,
    palette: number[][],
    format?: 'rgb565' | 'rgb444' | 'rgba4444'
  ) => Uint8Array;
}
const { GIFEncoder, applyPalette, quantize } = require('gifenc') as GifencModule;

export const GIF_WIDTH = 640;
export const GIF_HEIGHT = 392;
const MAX_CACHE_SIZE = 8;

const gifCache = new Map<string, Buffer>();
let cachedFontFiles: string[] | null = null;

function getBundledFontFiles(): string[] {
  if (cachedFontFiles) return cachedFontFiles;
  const candidates = [
    path.join(CURRENT_DIR, 'fonts', 'NotoSansArabic-Bold.ttf'),
    path.join(CURRENT_DIR, 'fonts', 'DejaVuSans-Bold.ttf'),
    path.join(process.cwd(), 'src', 'server', 'fonts', 'NotoSansArabic-Bold.ttf'),
    path.join(process.cwd(), 'src', 'server', 'fonts', 'DejaVuSans-Bold.ttf'),
  ];
  cachedFontFiles = [...new Set(candidates.filter((p) => fs.existsSync(p)))];
  return cachedFontFiles;
}

function getCacheKey(visual: PitchVisualState): string {
  const champsKey = (visual.champions ?? [])
    .map((c) => `${c.name}:${c.role}:${c.jerseyNumber}`)
    .join(',');
  return [
    visual.mode,
    visual.variant ?? 'classic',
    visual.kickingTeam,
    visual.defendingTeam,
    visual.shotDir ?? '',
    visual.diveDir ?? '',
    visual.winningTeam ?? '',
    champsKey,
  ].join('|');
}

export function clearGifCache(): void {
  gifCache.clear();
}

export function renderPitchGifBuffer(
  visual: PitchVisualState,
  options?: { useCache?: boolean }
): Buffer {
  const useCache = options?.useCache !== false;
  const cacheKey = useCache ? getCacheKey(visual) : '';
  if (useCache) {
    const cached = gifCache.get(cacheKey);
    if (cached) return cached;
  }

  const frameCount = visual.mode === 'victory' ? 14 : 18;
  const delayMs = visual.mode === 'ready' ? 110 : visual.mode === 'victory' ? 100 : 90;
  const keyProgress =
    visual.mode === 'goal'
      ? 0.65
      : visual.mode === 'saved'
      ? 0.56
      : visual.mode === 'missed'
      ? 0.36
      : visual.mode === 'victory'
      ? 0.5
      : 0.72;

  const encoder = GIFEncoder();
  const fontFiles = getBundledFontFiles();
  const fontConfig = {
    ...(fontFiles.length > 0 ? { fontFiles } : {}),
    loadSystemFonts: fontFiles.length === 0,
  };

  // Build ONE 256-color rgb565 Global Color Table from the richest peak frame so every frame matches 1:1
  const keySvg = renderPitchSvgDocument(visual, keyProgress, GIF_WIDTH, GIF_HEIGHT);
  const keyRendered = new Resvg(keySvg, {
    fitTo: { mode: 'width', value: GIF_WIDTH },
    font: fontConfig,
  }).render();
  const globalPalette = quantize(keyRendered.pixels, 256, { format: 'rgb565' });

  for (let i = 0; i < frameCount; i++) {
    const progress = i / frameCount;
    const svg = renderPitchSvgDocument(visual, progress, GIF_WIDTH, GIF_HEIGHT);
    const resvg = new Resvg(svg, {
      fitTo: { mode: 'width', value: GIF_WIDTH },
      font: fontConfig,
    });
    const rendered = resvg.render();
    const indexed = applyPalette(rendered.pixels, globalPalette, 'rgb565');

    encoder.writeFrame(indexed, rendered.width, rendered.height, {
      palette: i === 0 ? globalPalette : undefined,
      delay: delayMs,
      repeat: 0,
    });
  }

  encoder.finish();
  const buffer = Buffer.from(encoder.bytes());

  if (useCache) {
    if (gifCache.size >= MAX_CACHE_SIZE) {
      const firstKey = gifCache.keys().next().value;
      if (firstKey) gifCache.delete(firstKey);
    }
    gifCache.set(cacheKey, buffer);
  }

  return buffer;
}
