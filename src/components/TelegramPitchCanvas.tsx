import React, { useEffect, useMemo, useState } from 'react';
import { Direction, PitchVisualState } from '../types/telegramBot';

interface TelegramPitchCanvasProps {
  visual: PitchVisualState;
}

const CROWD_COLORS = [
  '#EF4444',
  '#3B82F6',
  '#F59E0B',
  '#10B981',
  '#EC4899',
  '#E2E8F0',
  '#A855F7',
  '#F97316',
];

const CONFETTI_PIECES = [
  { x: 110, y: 65, c: '#F59E0B', r: 22, speed: 55 },
  { x: 195, y: 95, c: '#EC4899', r: -18, speed: 70 },
  { x: 280, y: 55, c: '#10B981', r: 45, speed: 62 },
  { x: 380, y: 78, c: '#38BDF8', r: -35, speed: 75 },
  { x: 510, y: 62, c: '#FBBF24', r: 15, speed: 66 },
  { x: 605, y: 90, c: '#F43F5E', r: -40, speed: 58 },
  { x: 700, y: 72, c: '#A855F7', r: 30, speed: 68 },
  { x: 155, y: 170, c: '#38BDF8', r: 60, speed: 52 },
  { x: 260, y: 210, c: '#F59E0B', r: -25, speed: 64 },
  { x: 545, y: 195, c: '#10B981', r: 50, speed: 60 },
  { x: 655, y: 165, c: '#EC4899', r: -15, speed: 72 },
  { x: 445, y: 225, c: '#FBBF24', r: 35, speed: 56 },
];

const READY_LOOP_MS = 3200;
const RESULT_LOOP_MS = 2400;
const VICTORY_LOOP_MS = 2200;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function easeInOutQuad(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

function getGoalCoords(dir?: Direction): { x: number; y: number } {
  switch (dir) {
    case 'left':
      return { x: 262, y: 112 };
    case 'right':
      return { x: 538, y: 112 };
    case 'top-left':
      return { x: 248, y: 82 };
    case 'bottom-left':
      return { x: 248, y: 156 };
    case 'top-right':
      return { x: 552, y: 82 };
    case 'bottom-right':
      return { x: 552, y: 156 };
    default:
      return { x: 400, y: 110 };
  }
}

function getKeeperTarget(dir?: Direction): { x: number; y: number; rot: number; scale: number } {
  switch (dir) {
    case 'left':
      return { x: 274, y: 134, rot: -54, scale: 1 };
    case 'right':
      return { x: 526, y: 134, rot: 54, scale: 1 };
    case 'top-left':
      return { x: 268, y: 102, rot: -44, scale: 1 };
    case 'bottom-left':
      return { x: 268, y: 158, rot: -70, scale: 1 };
    case 'top-right':
      return { x: 532, y: 102, rot: 44, scale: 1 };
    case 'bottom-right':
      return { x: 532, y: 158, rot: 70, scale: 1 };
    default:
      return { x: 400, y: 124, rot: 0, scale: 1.07 };
  }
}

export const TelegramPitchCanvas: React.FC<TelegramPitchCanvasProps> = ({ visual }) => {
  const {
    mode,
    variant = 'classic',
    kickingTeam,
    defendingTeam,
    shotDir,
    diveDir,
    winningTeam = 'red',
    champions = [],
  } = visual;

  const loopMs =
    mode === 'victory'
      ? VICTORY_LOOP_MS
      : mode === 'ready'
      ? READY_LOOP_MS
      : RESULT_LOOP_MS;

  const [progress, setProgress] = useState<number>(0);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setProgress(mode === 'ready' ? 0.78 : 0.65);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = (now - startTime) % loopMs;
      setProgress(elapsed / loopMs);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [loopMs, shotDir, diveDir, mode]);

  const keeperPrimary = defendingTeam === 'red' ? '#DC2626' : '#0284C7';
  const keeperAccent = defendingTeam === 'red' ? '#FCA5A5' : '#67E8F9';
  const strikerPrimary = kickingTeam === 'red' ? '#DC2626' : '#2563EB';
  const strikerHighlight = kickingTeam === 'red' ? '#EF4444' : '#3B82F6';

  const crowdRows = useMemo(() => {
    const rows: Array<{ row: number; dots: Array<{ x: number; y: number; color: string }> }> = [];
    for (let r = 0; r < 5; r++) {
      const dots: Array<{ x: number; y: number; color: string }> = [];
      for (let c = 0; c < 44; c++) {
        const idx = (r * 13 + c * 7) % CROWD_COLORS.length;
        dots.push({
          x: 16 + c * 17.5 + (r % 2) * 7,
          y: 36 + r * 17,
          color: CROWD_COLORS[idx],
        });
      }
      rows.push({ row: r, dots });
    }
    return rows;
  }, []);

  const target = getGoalCoords(shotDir);
  const keeperEnd = getKeeperTarget(diveDir);

  let strikerX = 400;
  let strikerY = 385;
  let leftLegAngle = 0;
  let rightLegAngle = 0;
  let strikerBodyTilt = 0;
  let strikerScale = 1;

  let ballX = 400;
  let ballY = 316;
  let ballScale = 1;
  let ballSpin = 0;
  let ballOpacity = 1;

  let keeperX = 400;
  let keeperY = 140;
  let keeperRot = 0;
  let keeperScale = 1;

  let keeperLeftElbow = { x: -24, y: 2 };
  let keeperLeftHand = { x: -30, y: -6 };
  let keeperRightElbow = { x: 24, y: 2 };
  let keeperRightHand = { x: 30, y: -6 };

  let beamOpacity = 0;
  let netRippleScaleY = 1;
  let netRippleOffsetY = 0;
  let confettiProgress = 0;
  let confettiOpacity = 0;
  let goalBannerOpacity = 0;
  let shockwaveProgress = 0;
  let shockwaveOpacity = 0;

  if (mode === 'ready') {
    if (progress < 0.22) {
      const p = easeInOutQuad(progress / 0.22);
      strikerY = lerp(332, 336, Math.sin(p * Math.PI));
      strikerScale = lerp(0.95, 0.90, Math.sin(p * Math.PI));
      ballY = lerp(304, 316, easeOutCubic(progress / 0.18));
      ballScale = lerp(1.06, 1, easeOutCubic(progress / 0.18));
    } else if (progress < 0.70) {
      const walkT = (progress - 0.22) / 0.48;
      strikerY = lerp(334, 392, easeInOutQuad(walkT));
      strikerScale = lerp(0.95, 1, walkT);
      const stride = Math.sin(walkT * Math.PI * 3);
      leftLegAngle = stride * 18;
      rightLegAngle = -stride * 18;
      strikerBodyTilt = stride * 3;
      strikerY -= Math.abs(stride) * 3.5;
    } else {
      strikerY = 392;
      strikerScale = 1;
      const breathe = Math.sin(((progress - 0.70) / 0.30) * Math.PI * 2);
      strikerY += breathe * 1.5;
    }

    if (progress < 0.54) {
      const swayT = progress / 0.54;
      keeperX = 400 + Math.sin(swayT * Math.PI * 2) * 34;
      const shuffleBounce = Math.abs(Math.sin(swayT * Math.PI * 4));
      keeperY = 142 - shuffleBounce * 4;
      keeperRot = Math.sin(swayT * Math.PI * 2) * 5;
      keeperLeftElbow = { x: -24, y: 2 };
      keeperLeftHand = { x: -32, y: -4 };
      keeperRightElbow = { x: 24, y: 2 };
      keeperRightHand = { x: 32, y: -4 };
    } else {
      const beckonT = (progress - 0.54) / 0.46;
      keeperX = 400;
      keeperY = 141 - Math.abs(Math.sin(beckonT * Math.PI * 2)) * 2.5;
      keeperRot = 0;
      const curl = (Math.sin(beckonT * Math.PI * 4 - Math.PI / 2) + 1) / 2;
      keeperRightElbow = { x: 26, y: -4 };
      keeperRightHand = { x: lerp(34, 14, curl), y: lerp(-12, -20, curl) };
      keeperLeftElbow = { x: -24, y: 3 };
      keeperLeftHand = { x: -30, y: -2 };
    }
  } else if (mode === 'missed') {
    // Missed / timed-out kick: Striker blasts the ball high over the crossbar!
    keeperLeftElbow = { x: -24, y: 2 };
    keeperLeftHand = { x: -30, y: -4 };
    keeperRightElbow = { x: 24, y: 2 };
    keeperRightHand = { x: 30, y: -4 };

    if (progress < 0.14) {
      const k = easeOutCubic(progress / 0.14);
      strikerY = lerp(392, 400, k);
      rightLegAngle = lerp(0, -34, k);
      strikerBodyTilt = lerp(0, -8, k);
    } else if (progress < 0.30) {
      const k = easeOutCubic((progress - 0.14) / 0.16);
      strikerY = lerp(400, 358, k);
      rightLegAngle = lerp(-34, 54, k);
      strikerBodyTilt = lerp(-8, 12, k);
    } else {
      strikerY = 362;
      rightLegAngle = 32;
      strikerBodyTilt = 6;
    }

    if (progress >= 0.22 && progress <= 0.62) {
      const flight = easeOutCubic((progress - 0.22) / 0.40);
      ballX = lerp(400, 428, flight);
      ballY = lerp(316, -24, flight);
      ballScale = lerp(1, 0.55, flight);
      ballSpin = flight * 720;
      ballOpacity = flight > 0.78 ? clamp01(1 - (flight - 0.78) / 0.22) : 1;
    } else if (progress > 0.62) {
      ballOpacity = 0;
    }
  } else if (mode === 'victory') {
    confettiProgress = progress;
    confettiOpacity = 0.95;
  } else {
    // GOAL / SAVED GIF LOOP:
    keeperLeftElbow = { x: -25, y: -16 };
    keeperLeftHand = { x: -36, y: -26 };
    keeperRightElbow = { x: 25, y: -16 };
    keeperRightHand = { x: 36, y: -26 };

    const isShootingLeft =
      shotDir === 'left' || shotDir === 'top-left' || shotDir === 'bottom-left';
    const isShootingRight =
      shotDir === 'right' || shotDir === 'top-right' || shotDir === 'bottom-right';

    if (progress < 0.14) {
      const k = easeOutCubic(progress / 0.14);
      strikerY = lerp(392, 400, k);
      rightLegAngle = lerp(0, -32, k);
      strikerBodyTilt = lerp(0, -6, k);
    } else if (progress < 0.30) {
      const k = easeOutCubic((progress - 0.14) / 0.16);
      strikerY = lerp(400, 358, k);
      strikerX = lerp(400, isShootingLeft ? 392 : isShootingRight ? 408 : 400, k);
      rightLegAngle = lerp(-32, 48, k);
      strikerBodyTilt = lerp(-6, 10, k);
    } else {
      const k = easeOutCubic((progress - 0.30) / 0.25);
      strikerY = lerp(358, 362, k);
      strikerX = isShootingLeft ? 392 : isShootingRight ? 408 : 400;
      rightLegAngle = lerp(48, 28, k);
      strikerBodyTilt = lerp(10, 4, k);
    }

    if (progress >= 0.22 && progress <= 0.48) {
      const flight = easeOutCubic((progress - 0.22) / 0.26);
      ballX = lerp(400, target.x, flight);
      const arcLift = Math.sin(flight * Math.PI) * 26;
      ballY = lerp(316, target.y, flight) - arcLift;
      ballScale = lerp(1, 0.8, flight);
      ballSpin = flight * 540;
      if (mode === 'goal') {
        beamOpacity = clamp01(flight * 1.3);
      }
    } else if (progress > 0.48) {
      if (mode === 'goal') {
        const settle = easeOutCubic((progress - 0.48) / 0.16);
        ballX = target.x;
        ballY = lerp(target.y, target.y + 14, settle);
        ballScale = 0.78;
        ballSpin = 540 + settle * 90;
        beamOpacity = clamp01(1 - (progress - 0.55) / 0.35);
      } else {
        const bounce = easeOutCubic((progress - 0.48) / 0.28);
        const deflectX = isShootingLeft
          ? target.x - 46
          : isShootingRight
          ? target.x + 46
          : 372;
        const deflectY = target.y + 68;
        ballX = lerp(target.x, deflectX, bounce);
        ballY = lerp(target.y, deflectY, bounce) - Math.sin(bounce * Math.PI) * 18;
        ballScale = lerp(0.8, 0.9, bounce);
        ballSpin = 540 - bounce * 260;
      }
    }

    if (progress < 0.22) {
      const crouch = Math.sin((progress / 0.22) * Math.PI);
      keeperY = 140 + crouch * 4;
      keeperScale = 1 - crouch * 0.03;
    } else if (progress < 0.48) {
      const dive = easeOutCubic((progress - 0.22) / 0.26);
      keeperX = lerp(400, keeperEnd.x, dive);
      keeperY = lerp(140, keeperEnd.y, dive) - Math.sin(dive * Math.PI) * 14;
      keeperRot = lerp(0, keeperEnd.rot, dive);
      keeperScale = lerp(1, keeperEnd.scale, dive);
    } else {
      keeperX = keeperEnd.x;
      keeperY = keeperEnd.y;
      keeperRot = keeperEnd.rot;
      keeperScale = keeperEnd.scale;
    }

    if (mode === 'goal' && progress >= 0.46) {
      const after = (progress - 0.46) / 0.54;
      netRippleScaleY = 1 + Math.sin(clamp01(after * 3) * Math.PI * 2) * 0.05 * (1 - after);
      netRippleOffsetY = -Math.sin(clamp01(after * 3) * Math.PI * 2) * 4 * (1 - after);
      confettiProgress = after;
      confettiOpacity = progress < 0.88 ? clamp01(after * 5) : clamp01((1 - progress) / 0.12);
      goalBannerOpacity = progress < 0.90 ? clamp01(after * 5) : clamp01((1 - progress) / 0.10);
    }

    if (mode === 'saved' && progress >= 0.46) {
      const after = clamp01((progress - 0.46) / 0.36);
      shockwaveProgress = after;
      shockwaveOpacity = clamp01(1 - after);
    }
  }

  const topTitle =
    mode === 'victory'
      ? `🏆 ${champions.length} ${champions.length === 1 ? 'لاعب' : 'لاعبين'} • ${
          winningTeam === 'red' ? 'أبطال الفريق الأحمر 🔴' : 'أبطال الفريق الأزرق 🔵'
        }`
      : mode === 'missed'
      ? 'ضاعت فوق العارضة! MISSED 💨'
      : mode === 'ready'
      ? variant === 'advanced'
        ? '⚡ المتطورة — اختر من 5 زوايا ⚡'
        : '⚡ وقت الحسم — اختر زاويتك ⚡'
      : mode === 'goal'
      ? 'هدف رائع! GOAL ⚽'
      : 'تصدى لها الحارس! SAVED 🧤';

  const championColor = winningTeam === 'red' ? '#DC2626' : '#2563EB';
  const championAccent = winningTeam === 'red' ? '#FCA5A5' : '#93C5FD';
  const champSpacing = champions.length <= 3 ? 84 : champions.length <= 5 ? 72 : 58;
  const champStartX = 400 - ((Math.max(1, champions.length) - 1) * champSpacing) / 2;

  return (
    <div className="w-full rounded-xl overflow-hidden border border-slate-700/80 bg-slate-950 select-none">
      {/* Top Broadcast Scoreboard Bar */}
      <div className="bg-slate-900 border-b border-slate-700/80 px-2.5 py-1.5 flex items-center justify-between gap-2">
        <span className="px-2.5 py-0.5 rounded bg-red-600 text-white font-display text-[11px] font-bold tracking-wide shrink-0">
          Nawaf
        </span>
        <span
          className={`font-display font-extrabold text-xs sm:text-sm truncate ${
            mode === 'victory' || mode === 'goal'
              ? 'text-amber-300'
              : mode === 'saved'
              ? 'text-cyan-300'
              : mode === 'missed'
              ? 'text-rose-300'
              : 'text-white'
          }`}
        >
          {topTitle}
        </span>
        <span className="px-2 py-0.5 rounded bg-sky-600 text-white font-mono-num text-[10px] font-bold tracking-wider shrink-0">
          {variant === 'advanced' ? 'PRO 5X' : 'PENALTY'}
        </span>
      </div>

      {/* SVG Stadium Pitch & Animated Characters */}
      <div className="relative w-full aspect-[16/9]">
        <svg viewBox="0 0 800 450" className="w-full h-full block">
          <defs>
            <linearGradient id="sky-night" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#070B19" />
              <stop offset="100%" stopColor="#16223B" />
            </linearGradient>
            <linearGradient id="flood-left" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="rgba(255,255,220,0.42)" />
              <stop offset="100%" stopColor="rgba(255,255,220,0)" />
            </linearGradient>
            <linearGradient id="flood-right" x1="1" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(255,255,220,0.42)" />
              <stop offset="100%" stopColor="rgba(255,255,220,0)" />
            </linearGradient>
            <linearGradient id="turf-base" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#1B6933" />
              <stop offset="100%" stopColor="#268744" />
            </linearGradient>
            <linearGradient id="comet-beam" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="rgba(251,191,36,0)" />
              <stop offset="50%" stopColor="rgba(251,191,36,0.55)" />
              <stop offset="100%" stopColor="rgba(254,240,138,0.95)" />
            </linearGradient>
            <pattern id="net-grid" width="14" height="14" patternUnits="userSpaceOnUse">
              <path
                d="M 0 0 L 14 14 M 14 0 L 0 14"
                stroke="rgba(255,255,255,0.28)"
                strokeWidth="1"
              />
            </pattern>
          </defs>

          {/* Night Sky & Stands Background */}
          <rect x="0" y="0" width="800" height="205" fill="url(#sky-night)" />

          {/* Stadium Crowd */}
          {crowdRows.map((row) => (
            <g key={row.row} opacity="0.9">
              {row.dots.map((d, idx) => (
                <g key={idx}>
                  <circle cx={d.x} cy={d.y - 5} r="3.2" fill="#FDBA74" />
                  <rect
                    x={d.x - 4.5}
                    y={d.y - 1}
                    width="9"
                    height="9"
                    rx="2.5"
                    fill={d.color}
                  />
                </g>
              ))}
            </g>
          ))}

          {/* Floodlight Beams & Towers */}
          <polygon points="36,18 280,190 60,190" fill="url(#flood-left)" />
          <polygon points="764,18 740,190 520,190" fill="url(#flood-right)" />
          <rect
            x="16"
            y="8"
            width="44"
            height="24"
            rx="5"
            fill="#FEF08A"
            stroke="#F59E0B"
            strokeWidth="2"
          />
          <rect
            x="740"
            y="8"
            width="44"
            height="24"
            rx="5"
            fill="#FEF08A"
            stroke="#F59E0B"
            strokeWidth="2"
          />

          {/* Stadium Advertising Boards Behind the Goal */}
          <g>
            <rect x="0" y="138" width="800" height="44" fill="#0B1324" />
            <rect
              x="10"
              y="143"
              width="185"
              height="34"
              rx="4"
              fill="#172554"
              stroke="#3B82F6"
              strokeWidth="1.5"
            />
            <text
              x="102"
              y="165"
              textAnchor="middle"
              fill="#FDE047"
              fontSize="14"
              fontWeight="800"
              fontFamily="Cairo, sans-serif"
            >
              نواف القوت
            </text>

            <rect
              x="204"
              y="143"
              width="190"
              height="34"
              rx="4"
              fill={mode === 'saved' && progress > 0.45 ? '#064E3B' : '#7F1D1D'}
              stroke={mode === 'saved' && progress > 0.45 ? '#34D399' : '#F87171'}
              strokeWidth="1.5"
            />
            <text
              x="299"
              y="165"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="14"
              fontWeight="800"
              fontFamily="Cairo, sans-serif"
            >
              نواف أطلق حارس
            </text>

            <rect
              x="406"
              y="143"
              width="190"
              height="34"
              rx="4"
              fill={mode === 'goal' || mode === 'missed' ? '#9F1239' : '#451A03'}
              stroke={mode === 'goal' || mode === 'missed' ? '#FB7185' : '#FBBF24'}
              strokeWidth="1.5"
            />
            <text
              x="501"
              y="165"
              textAnchor="middle"
              fill="#FDE68A"
              fontSize="14"
              fontWeight="800"
              fontFamily="Cairo, sans-serif"
            >
              يا فاشللل
            </text>

            <rect
              x="605"
              y="143"
              width="185"
              height="34"
              rx="4"
              fill="#172554"
              stroke="#3B82F6"
              strokeWidth="1.5"
            />
            <text
              x="697"
              y="165"
              textAnchor="middle"
              fill="#FDE047"
              fontSize="14"
              fontWeight="800"
              fontFamily="Cairo, sans-serif"
            >
              نواف القوت
            </text>
          </g>

          {/* Striped Green Football Turf */}
          <rect x="0" y="182" width="800" height="268" fill="url(#turf-base)" />
          {[0, 1, 2, 3, 4, 5, 6].map((stripe) => (
            <rect
              key={stripe}
              x="0"
              y={182 + stripe * 38}
              width="800"
              height="19"
              fill="rgba(255,255,255,0.05)"
            />
          ))}

          {/* Pitch Markings */}
          <line x1="0" y1="184" x2="800" y2="184" stroke="rgba(255,255,255,0.75)" strokeWidth="3" />
          <polygon
            points="165,184 635,184 715,355 85,355"
            fill="none"
            stroke="rgba(255,255,255,0.75)"
            strokeWidth="3"
          />
          <polygon
            points="275,184 525,184 555,248 245,248"
            fill="none"
            stroke="rgba(255,255,255,0.65)"
            strokeWidth="2.5"
          />
          <path
            d="M 332 355 Q 400 385 468 355"
            fill="none"
            stroke="rgba(255,255,255,0.75)"
            strokeWidth="2.5"
          />
          <ellipse cx="400" cy="316" rx="7" ry="3.5" fill="#FFFFFF" />

          {/* Goal Frame & Net */}
          <g
            transform={`translate(400, 120) scale(1, ${netRippleScaleY}) translate(-400, ${
              -120 + netRippleOffsetY
            })`}
          >
            <polygon
              points="210,64 590,64 568,184 232,184"
              fill="url(#net-grid)"
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="1.5"
            />
            <polygon
              points="195,58 210,64 232,184 195,190"
              fill="url(#net-grid)"
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="1.5"
            />
            <polygon
              points="605,58 590,64 568,184 605,190"
              fill="url(#net-grid)"
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="1.5"
            />
            <path
              d="M 195 190 L 195 58 L 605 58 L 605 190"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {mode === 'ready' && variant === 'advanced' && (
              <g opacity="0.45">
                <circle
                  cx="248"
                  cy="82"
                  r="9"
                  fill="none"
                  stroke="#FDE047"
                  strokeWidth="1.5"
                  strokeDasharray="3 2"
                />
                <circle
                  cx="248"
                  cy="156"
                  r="9"
                  fill="none"
                  stroke="#FDE047"
                  strokeWidth="1.5"
                  strokeDasharray="3 2"
                />
                <circle
                  cx="400"
                  cy="110"
                  r="9"
                  fill="none"
                  stroke="#FDE047"
                  strokeWidth="1.5"
                  strokeDasharray="3 2"
                />
                <circle
                  cx="552"
                  cy="82"
                  r="9"
                  fill="none"
                  stroke="#FDE047"
                  strokeWidth="1.5"
                  strokeDasharray="3 2"
                />
                <circle
                  cx="552"
                  cy="156"
                  r="9"
                  fill="none"
                  stroke="#FDE047"
                  strokeWidth="1.5"
                  strokeDasharray="3 2"
                />
              </g>
            )}
          </g>

          {/* VICTORY CELEBRATION SCENE */}
          {mode === 'victory' ? (
            <g>
              {/* Champions Celebration Banner */}
              <text
                x="400"
                y="214"
                textAnchor="middle"
                fill="#FACC15"
                stroke="#713F12"
                strokeWidth="1.5"
                fontSize="22"
                fontWeight="900"
                fontFamily="Cairo, sans-serif"
              >
                🏆 أبطال الدوري! 🏆
              </text>

              {/* Winning Team Players in the Penalty Box holding shoulders & jumping */}
              {champions.map((champ, idx) => {
                const cx = champStartX + idx * champSpacing;
                const jumpOffset = Math.abs(Math.sin(progress * Math.PI * 4 + idx * 0.4)) * 18;
                const cy = 328 - jumpOffset;
                const isSolo = champions.length === 1;
                const hasGloves = champ.role === 'goalkeeper' || champ.role === 'both';
                const hasLeftNeighbor = !isSolo && idx > 0;
                const hasRightNeighbor = !isSolo && idx < champions.length - 1;

                return (
                  <g key={`${champ.name}-${idx}`} transform={`translate(${cx}, ${cy})`}>
                    {/* Ground shadow shrinks as player jumps */}
                    <ellipse
                      cx="0"
                      cy={48 + jumpOffset}
                      rx={22 - jumpOffset * 0.3}
                      ry="6"
                      fill="rgba(0,0,0,0.4)"
                    />

                    {/* Name tag floating above player head */}
                    <rect
                      x="-36"
                      y="-72"
                      width="72"
                      height="20"
                      rx="6"
                      fill="rgba(15,23,42,0.9)"
                      stroke={championAccent}
                      strokeWidth="1.2"
                    />
                    <text
                      x="0"
                      y="-58"
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="11"
                      fontWeight="800"
                      fontFamily="Cairo, sans-serif"
                    >
                      {champ.name.slice(0, 10)}
                    </text>

                    {/* Legs */}
                    <path d="M -8 18 L -11 43" stroke="#FDBA74" strokeWidth="8.5" strokeLinecap="round" />
                    <path d="M 8 18 L 11 43" stroke="#FDBA74" strokeWidth="8.5" strokeLinecap="round" />
                    <ellipse cx="-12" cy="44" rx="6.5" ry="3.8" fill="#F59E0B" />
                    <ellipse cx="12" cy="44" rx="6.5" ry="3.8" fill="#F59E0B" />

                    {/* Shorts */}
                    <rect x="-15" y="10" width="30" height="14" rx="3" fill="#0F172A" />

                    {/* Arms: Holding shoulders if neighbors exist, or raised joyfully if outer/solo */}
                    {hasLeftNeighbor ? (
                      <path
                        d="M -16 -12 Q -30 -18 -42 -12"
                        fill="none"
                        stroke={championColor}
                        strokeWidth="8"
                        strokeLinecap="round"
                      />
                    ) : (
                      <path
                        d="M -16 -12 L -32 -30"
                        fill="none"
                        stroke={championColor}
                        strokeWidth="8"
                        strokeLinecap="round"
                      />
                    )}
                    {hasRightNeighbor ? (
                      <path
                        d="M 16 -12 Q 30 -18 42 -12"
                        fill="none"
                        stroke={championColor}
                        strokeWidth="8"
                        strokeLinecap="round"
                      />
                    ) : (
                      <path
                        d="M 16 -12 L 32 -30"
                        fill="none"
                        stroke={championColor}
                        strokeWidth="8"
                        strokeLinecap="round"
                      />
                    )}

                    {/* Goalkeeper Gloves */}
                    {hasGloves && (
                      <>
                        <circle
                          cx={hasLeftNeighbor ? -42 : -33}
                          cy={hasLeftNeighbor ? -12 : -31}
                          r="7"
                          fill="#FFFFFF"
                          stroke={championAccent}
                          strokeWidth="2.5"
                        />
                        <circle
                          cx={hasRightNeighbor ? 42 : 33}
                          cy={hasRightNeighbor ? -12 : -31}
                          r="7"
                          fill="#FFFFFF"
                          stroke={championAccent}
                          strokeWidth="2.5"
                        />
                      </>
                    )}

                    {/* Jersey with Player Name + Random Number */}
                    <rect
                      x="-18"
                      y="-18"
                      width="36"
                      height="33"
                      rx="7"
                      fill={championColor}
                      stroke="rgba(255,255,255,0.35)"
                      strokeWidth="1.5"
                    />
                    <text
                      x="0"
                      y="-7"
                      textAnchor="middle"
                      fill="#FEF08A"
                      fontSize="7.5"
                      fontWeight="800"
                      fontFamily="Cairo, sans-serif"
                    >
                      {champ.name.slice(0, 7)}
                    </text>
                    <text
                      x="0"
                      y="9"
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="15"
                      fontWeight="900"
                      fontFamily="sans-serif"
                    >
                      {champ.jerseyNumber}
                    </text>

                    {/* Head */}
                    <circle cx="0" cy="-30" r="11.5" fill="#FDBA74" />
                    <path d="M -11 -32 Q 0 -44 11 -32 Z" fill="#1E293B" />
                  </g>
                );
              })}

              {/* Confetti Shower */}
              <g opacity={confettiOpacity}>
                {CONFETTI_PIECES.map((p, i) => (
                  <rect
                    key={i}
                    x={p.x}
                    y={p.y + confettiProgress * p.speed}
                    width="11"
                    height="5"
                    rx="1"
                    fill={p.c}
                    transform={`rotate(${p.r + confettiProgress * 140} ${p.x} ${
                      p.y + confettiProgress * p.speed
                    })`}
                  />
                ))}
              </g>
            </g>
          ) : (
            <>
              {/* Golden Comet Beam following Ball on Goal */}
              {beamOpacity > 0 && (
                <polygon
                  opacity={beamOpacity}
                  points={`390,315 410,315 ${ballX + 13},${ballY} ${ballX - 13},${ballY}`}
                  fill="url(#comet-beam)"
                />
              )}

              {/* Animated Goalkeeper Character */}
              <g
                transform={`translate(${keeperX}, ${keeperY}) rotate(${keeperRot}) scale(${keeperScale})`}
              >
                <ellipse cx="0" cy="48" rx="22" ry="6" fill="rgba(0,0,0,0.35)" />
                <path d="M -8 18 L -12 44" stroke="#0F172A" strokeWidth="8" strokeLinecap="round" />
                <path d="M 8 18 L 12 44" stroke="#0F172A" strokeWidth="8" strokeLinecap="round" />
                <ellipse cx="-13" cy="45" rx="6" ry="3.5" fill="#FFFFFF" />
                <ellipse cx="13" cy="45" rx="6" ry="3.5" fill="#FFFFFF" />
                <rect x="-15" y="-14" width="30" height="35" rx="6" fill={keeperPrimary} />

                <path
                  d={`M -14 -8 L ${keeperLeftElbow.x} ${keeperLeftElbow.y} L ${keeperLeftHand.x} ${keeperLeftHand.y}`}
                  fill="none"
                  stroke={keeperPrimary}
                  strokeWidth="7.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx={keeperLeftHand.x}
                  cy={keeperLeftHand.y}
                  r="7.5"
                  fill="#FFFFFF"
                  stroke={keeperAccent}
                  strokeWidth="2.5"
                />

                <path
                  d={`M 14 -8 L ${keeperRightElbow.x} ${keeperRightElbow.y} L ${keeperRightHand.x} ${keeperRightHand.y}`}
                  fill="none"
                  stroke={keeperPrimary}
                  strokeWidth="7.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx={keeperRightHand.x}
                  cy={keeperRightHand.y}
                  r="7.5"
                  fill="#FFFFFF"
                  stroke={keeperAccent}
                  strokeWidth="2.5"
                />

                <circle cx="0" cy="-26" r="11" fill="#FDBA74" />
                <path d="M -11 -28 Q 0 -41 11 -28 Z" fill="#1E293B" />
              </g>

              {/* Expanding Cyan Shockwave Ring on Save */}
              {shockwaveOpacity > 0 && (
                <g transform={`translate(${target.x}, ${target.y})`} opacity={shockwaveOpacity}>
                  <circle
                    cx="0"
                    cy="0"
                    r={18 + shockwaveProgress * 44}
                    fill="rgba(34,211,238,0.22)"
                    stroke="#22D3EE"
                    strokeWidth="3.5"
                  />
                  <circle
                    cx="0"
                    cy="0"
                    r={12 + shockwaveProgress * 26}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth="2"
                    strokeDasharray="6 4"
                  />
                </g>
              )}

              {/* Animated Football */}
              <g
                opacity={ballOpacity}
                transform={`translate(${ballX}, ${ballY}) scale(${ballScale}) rotate(${ballSpin})`}
              >
                <circle cx="0" cy="2" r="14" fill="rgba(0,0,0,0.3)" />
                <circle cx="0" cy="0" r="14" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2" />
                <polygon points="0,-6 6,-1 4,6 -4,6 -6,-1" fill="#0F172A" />
              </g>

              {/* Confetti & GOOOOL! Splash on Goal */}
              {confettiOpacity > 0 && (
                <g opacity={confettiOpacity}>
                  {CONFETTI_PIECES.map((p, i) => (
                    <rect
                      key={i}
                      x={p.x}
                      y={p.y + confettiProgress * p.speed}
                      width="11"
                      height="5"
                      rx="1"
                      fill={p.c}
                      transform={`rotate(${p.r + confettiProgress * 120} ${p.x} ${
                        p.y + confettiProgress * p.speed
                      })`}
                    />
                  ))}
                </g>
              )}

              {goalBannerOpacity > 0 && (
                <g opacity={goalBannerOpacity}>
                  <text
                    x="445"
                    y="150"
                    textAnchor="middle"
                    fill="#FACC15"
                    stroke="#713F12"
                    strokeWidth="1.5"
                    fontSize="26"
                    fontWeight="900"
                    fontFamily="Cairo, sans-serif"
                  >
                    GOOOOL!
                  </text>
                  <text
                    x="685"
                    y="110"
                    textAnchor="middle"
                    fill="#FDE047"
                    fontSize="20"
                    fontWeight="900"
                    fontFamily="Cairo, sans-serif"
                  >
                    GOOOOL!
                  </text>
                </g>
              )}

              {/* Animated Striker (#7) */}
              <g
                transform={`translate(${strikerX}, ${strikerY}) scale(${strikerScale}) rotate(${strikerBodyTilt})`}
              >
                <ellipse cx="0" cy="48" rx="22" ry="7" fill="rgba(0,0,0,0.4)" />

                <g transform={`translate(-8, 18) rotate(${leftLegAngle})`}>
                  <path d="M 0 0 L -3 27" stroke="#FDBA74" strokeWidth="9" strokeLinecap="round" />
                  <ellipse cx="-4" cy="28" rx="7" ry="4" fill="#F59E0B" />
                </g>

                <g transform={`translate(8, 18) rotate(${rightLegAngle})`}>
                  <path d="M 0 0 L 3 27" stroke="#FDBA74" strokeWidth="9" strokeLinecap="round" />
                  <ellipse cx="4" cy="28" rx="7" ry="4" fill="#F59E0B" />
                </g>

                <rect x="-15" y="10" width="30" height="14" rx="3" fill="#0F172A" />
                <path
                  d="M -16 -14 L -28 8"
                  stroke={strikerHighlight}
                  strokeWidth="8"
                  strokeLinecap="round"
                />
                <path
                  d="M 16 -14 L 28 8"
                  stroke={strikerHighlight}
                  strokeWidth="8"
                  strokeLinecap="round"
                />
                <rect x="-17" y="-18" width="34" height="32" rx="7" fill={strikerPrimary} />
                <text
                  x="0"
                  y="4"
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="16"
                  fontWeight="800"
                  fontFamily="sans-serif"
                >
                  7
                </text>
                <circle cx="0" cy="-30" r="12" fill="#1E293B" />
              </g>
            </>
          )}
        </svg>
      </div>
    </div>
  );
};
