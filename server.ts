import express from 'express';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { renderPitchGifBuffer } from './src/server/gifGenerator.ts';
import { getScenariosForVariant } from './src/shared/penaltyMediaCatalog.ts';
import type { Direction, GameVariant, PitchVisualState, TeamId } from './src/types/telegramBot.ts';

const PORT = 3000;

const PENALTY_SRC_FILES = [
  'src/shared/penaltyMediaCatalog.ts',
  'src/shared/pitchSvgRenderer.ts',
  'src/server/gifGenerator.ts',
  'src/types/telegramBot.ts',
];

const BOT_ENV_EXAMPLE = `# يستخدم المشروع توكن البوت وقاعدة البيانات الموجودة مسبقاً في nawaf-games
BOT_TOKEN="YOUR_TELEGRAM_BOT_TOKEN"
DATABASE_URL="YOUR_POSTGRES_URL"
`;

const BOT_PACKAGE_JSON = JSON.stringify(
  {
    name: 'nawaf-games-penalty-addon',
    private: true,
    version: '2.2.0',
    type: 'module',
    dependencies: {
      '@resvg/resvg-js': '^2.6.2',
      dotenv: '^16.6.1',
      gifenc: '^1.0.3',
      grammy: '^1.38.3',
      pg: '^8.16.3',
    },
    devDependencies: {
      tsx: '^4.21.0',
    },
  },
  null,
  2
);

const BOT_TSCONFIG_JSON = JSON.stringify(
  {
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      types: ['node'],
      lib: ['ES2022'],
      skipLibCheck: true,
      moduleResolution: 'bundler',
      isolatedModules: true,
      moduleDetection: 'force',
      allowImportingTsExtensions: true,
      noEmit: true,
    },
    include: ['telegram-bot/**/*.ts', 'src/**/*.ts'],
  },
  null,
  2
);

function collectFilesRecursively(baseDir: string, dirPath: string, zip: JSZip) {
  if (!fs.existsSync(dirPath)) return;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      collectFilesRecursively(baseDir, fullPath, zip);
    } else if (entry.isFile()) {
      zip.file(relPath, fs.readFileSync(fullPath));
    }
  }
}

async function createProjectZipBuffer(rootDir: string): Promise<Buffer> {
  const zip = new JSZip();

  zip.file('.env.example', BOT_ENV_EXAMPLE);
  zip.file('package.json', `${BOT_PACKAGE_JSON}\n`);
  zip.file('tsconfig.json', `${BOT_TSCONFIG_JSON}\n`);

  for (const relPath of PENALTY_SRC_FILES) {
    const fullPath = path.join(rootDir, relPath);
    if (fs.existsSync(fullPath)) {
      zip.file(relPath, fs.readFileSync(fullPath));
    }
  }

  collectFilesRecursively(rootDir, path.join(rootDir, 'src', 'server', 'fonts'), zip);
  collectFilesRecursively(rootDir, path.join(rootDir, 'telegram-bot'), zip);

  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

function parsePitchVisualQuery(query: Record<string, unknown>): {
  mode: PitchVisualState['mode'];
  visual: PitchVisualState;
} {
  const modeParam = String(query.mode || 'ready');
  const mode: PitchVisualState['mode'] =
    modeParam === 'goal' ||
    modeParam === 'saved' ||
    modeParam === 'missed' ||
    modeParam === 'victory'
      ? modeParam
      : 'ready';
  const variant: GameVariant = query.variant === 'advanced' ? 'advanced' : 'classic';
  const kickingTeam: TeamId = query.kickingTeam === 'blue' ? 'blue' : 'red';
  const defendingTeam: TeamId =
    query.defendingTeam === 'red'
      ? 'red'
      : query.defendingTeam === 'blue'
      ? 'blue'
      : kickingTeam === 'red'
      ? 'blue'
      : 'red';
  const winningTeam: TeamId =
    query.winningTeam === 'blue' ? 'blue' : query.winningTeam === 'red' ? 'red' : kickingTeam;
  const shotDir = (query.shotDir as Direction) || 'left';
  const diveDir = (query.diveDir as Direction) || (mode === 'saved' ? shotDir : 'center');

  let parsedChampions: PitchVisualState['champions'] | undefined;
  if (mode === 'victory' && typeof query.champions === 'string' && query.champions.trim()) {
    try {
      const raw = JSON.parse(query.champions);
      if (Array.isArray(raw)) {
        const clean = raw
          .slice(0, 12)
          .filter((c) => c && typeof c === 'object' && typeof c.name === 'string')
          .map((c, idx) => ({
            name: String(c.name).slice(0, 32),
            role: (c.role === 'goalkeeper' || c.role === 'both' ? c.role : 'shooter') as
              | 'goalkeeper'
              | 'shooter'
              | 'both',
            jerseyNumber:
              typeof c.jerseyNumber === 'number' && Number.isFinite(c.jerseyNumber)
                ? Math.max(1, Math.min(99, Math.round(c.jerseyNumber)))
                : idx + 1,
          }));
        if (clean.length > 0) parsedChampions = clean;
      }
    } catch {
      // Fallback to default preview champions
    }
  }

  const visual: PitchVisualState = {
    mode,
    variant,
    kickingTeam,
    defendingTeam,
    shotDir,
    diveDir,
    winningTeam,
    champions:
      mode === 'victory'
        ? parsedChampions ??
          (winningTeam === 'red'
            ? [
                { name: 'نواف', role: 'goalkeeper', jerseyNumber: 1 },
                { name: 'layan', role: 'shooter', jerseyNumber: 7 },
                { name: 'Faisal', role: 'shooter', jerseyNumber: 10 },
              ]
            : [
                { name: 'سعود', role: 'goalkeeper', jerseyNumber: 1 },
                { name: 'مها', role: 'shooter', jerseyNumber: 7 },
                { name: 'زياد', role: 'shooter', jerseyNumber: 9 },
              ])
        : undefined,
  };

  return { mode, visual };
}

async function createMediaPackZipBuffer(variant: GameVariant): Promise<Buffer> {
  const scenarios = getScenariosForVariant(variant);
  const zip = new JSZip();
  const indexLines = [
    variant === 'advanced'
      ? 'قائمة ردود قيفات البلنتيات المتطورة (56 مشهد GIF):'
      : 'قائمة ردود قيفات البلنتيات العادية (24 مشهد GIF):',
    'أرسل القيف في القروب ثم اعمل ريبلاي عليه واكتب الجملة المقابلة تماماً:',
    '',
  ];

  for (let i = 0; i < scenarios.length; i++) {
    const s = scenarios[i];
    const buffer = renderPitchGifBuffer(s.visual, { useCache: false });
    zip.file(`${s.label}.gif`, buffer);
    indexLines.push(`${i + 1}. ${s.label}`);
  }

  zip.file('قائمة_الردود.txt', `${indexLines.join('\n')}\n`);

  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'STORE',
  });
}

async function startServer() {
  const app = express();
  const rootDir = process.cwd();

  app.head('/api/download-zip', (_req, res) => {
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="penalty-bot-game.zip"');
    res.status(200).end();
  });

  app.get('/api/download-zip', async (_req, res) => {
    try {
      const buffer = await createProjectZipBuffer(rootDir);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="penalty-bot-game.zip"');
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch (err) {
      console.error('Failed to generate ZIP:', err);
      res.status(500).json({ error: 'Failed to generate ZIP archive' });
    }
  });

  app.get('/api/download-media-pack', async (req, res) => {
    try {
      const variant: GameVariant = req.query.variant === 'advanced' ? 'advanced' : 'classic';
      const filename =
        variant === 'advanced'
          ? 'penalty-advanced-gifs.zip'
          : 'penalty-classic-gifs.zip';
      const buffer = await createMediaPackZipBuffer(variant);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch (err) {
      console.error('Failed to generate media pack ZIP:', err);
      res.status(500).json({ error: 'Failed to generate GIF media pack ZIP' });
    }
  });

  app.get('/api/pitch-gif', (req, res) => {
    try {
      const { mode, visual } = parsePitchVisualQuery(req.query as Record<string, unknown>);
      const buffer = renderPitchGifBuffer(visual, { useCache: true });
      res.setHeader('Content-Type', 'image/gif');
      res.setHeader('Content-Disposition', `inline; filename="${mode}.gif"`);
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buffer);
    } catch (err) {
      console.error('Failed to render pitch GIF:', err);
      res.status(500).json({ error: 'Failed to render GIF' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(rootDir, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
