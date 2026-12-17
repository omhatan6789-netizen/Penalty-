import JSZip from 'jszip';

export interface GameExportFile {
  path: string;
  content: string;
}

const PENALTY_BOT_LOADERS = import.meta.glob<string>(
  [
    '/telegram-bot/*',
    '/src/shared/penaltyMediaCatalog.ts',
    '/src/shared/pitchSvgRenderer.ts',
    '/src/server/gifGenerator.ts',
    '/src/types/telegramBot.ts',
  ],
  { query: '?raw', import: 'default', eager: false }
);

const PENALTY_FONT_URL_LOADERS = import.meta.glob<string>(
  ['/src/server/fonts/*.ttf'],
  { query: '?url', import: 'default', eager: false }
);

const CLEAN_BOT_CONFIG_FILES: GameExportFile[] = [
  {
    path: '.env.example',
    content:
      '# يستخدم المشروع توكن البوت وقاعدة البيانات الموجودة مسبقاً في nawaf-games\nBOT_TOKEN="YOUR_TELEGRAM_BOT_TOKEN"\nDATABASE_URL="YOUR_POSTGRES_URL"\n',
  },
  {
    path: 'package.json',
    content: `${JSON.stringify(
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
    )}\n`,
  },
  {
    path: 'tsconfig.json',
    content: `${JSON.stringify(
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
    )}\n`,
  },
];

export async function loadGameExportFiles(): Promise<GameExportFile[]> {
  const entries = Object.entries(PENALTY_BOT_LOADERS);
  const loadedFiles = await Promise.all(
    entries.map(async ([rawPath, loadContent]) => {
      const content = await loadContent();
      return {
        path: rawPath.replace(/^\/+/, ''),
        content,
      };
    })
  );
  return [...CLEAN_BOT_CONFIG_FILES, ...loadedFiles].sort((a, b) =>
    a.path.localeCompare(b.path)
  );
}

export async function buildGameZipBlob(): Promise<{ blob: Blob; files: GameExportFile[] }> {
  const files = await loadGameExportFiles();
  const zip = new JSZip();
  for (const file of files) {
    zip.file(file.path, file.content);
  }
  const fontEntries = Object.entries(PENALTY_FONT_URL_LOADERS);
  await Promise.all(
    fontEntries.map(async ([rawPath, loadUrl]) => {
      try {
        const assetUrl = await loadUrl();
        const res = await fetch(assetUrl);
        if (res.ok) {
          const buf = await res.arrayBuffer();
          zip.file(rawPath.replace(/^\/+/, ''), buf);
        }
      } catch {
        // Ignore font fetch failure in fallback builder
      }
    })
  );
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return { blob, files };
}

export async function checkServerZipAvailable(): Promise<boolean> {
  try {
    const res = await fetch('/api/download-zip', { method: 'HEAD', cache: 'no-store' });
    const contentType = res.headers.get('content-type') || '';
    return res.ok && contentType.includes('zip');
  } catch {
    return false;
  }
}
