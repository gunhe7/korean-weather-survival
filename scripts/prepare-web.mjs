import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'www');
const isProd = process.argv.includes('--prod') || String(process.env.NODE_ENV || '').toLowerCase() === 'production';

const FILES = [
  'index.html',
  'style.css',
  'manifest.json',
  'sw.js',
  'privacy-policy.html',
  'delete-account.html'
];
const DIRS = ['js', 'assets'];

function stripSourceMaps(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      stripSourceMaps(full);
    } else if (entry.name.endsWith('.map')) {
      fs.rmSync(full, { force: true });
    }
  }
}

async function hardenJsFiles(jsDir) {
  if (!fs.existsSync(jsDir)) return;
  let obfuscator = null;
  let terser = null;

  try {
    const mod = await import('javascript-obfuscator');
    obfuscator = mod.default || mod;
  } catch {}
  if (!obfuscator) {
    try {
      terser = await import('terser');
    } catch {}
  }

  if (!obfuscator && !terser) {
    console.warn('[prepare-web] Warning: neither javascript-obfuscator nor terser installed; skipping JS obfuscation.');
    return;
  }

  const jsFiles = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'));
  for (const file of jsFiles) {
    const fullPath = path.join(jsDir, file);
    const src = fs.readFileSync(fullPath, 'utf8');
    try {
      if (obfuscator && typeof obfuscator.obfuscate === 'function') {
        // WebView 60fps-safe obfuscation: preserves cross-script globals and Firebase save keys
        const res = obfuscator.obfuscate(src, {
          compact: true,
          controlFlowFlattening: false,
          deadCodeInjection: false,
          disableConsoleOutput: true,
          identifierNamesGenerator: 'hexadecimal',
          renameGlobals: false,
          rotateStringArray: true,
          selfDefending: false,
          simplify: true,
          sourceMap: false,
          splitStrings: false,
          stringArray: true,
          stringArrayEncoding: ['base64'],
          stringArrayThreshold: 0.75,
          transformObjectKeys: false
        });
        fs.writeFileSync(fullPath, res.getObfuscatedCode(), 'utf8');
        console.log(`[prepare-web] Obfuscated js/${file}`);
      } else if (terser && typeof terser.minify === 'function') {
        const res = await terser.minify(src, {
          compress: { drop_console: true, passes: 2 },
          mangle: { toplevel: false },
          sourceMap: false
        });
        if (res && res.code) {
          fs.writeFileSync(fullPath, res.code, 'utf8');
          console.log(`[prepare-web] Minified js/${file}`);
        }
      }
    } catch (err) {
      console.error(`[prepare-web] Failed hardening js/${file}:`, err && err.message);
      throw err;
    }
  }
}

function injectProductionFlag(htmlPath) {
  if (!fs.existsSync(htmlPath)) return;
  let html = fs.readFileSync(htmlPath, 'utf8');
  if (html.includes('window.KWS_PRODUCTION_BUILD')) return;
  const flagScript = '  <script>window.KWS_PRODUCTION_BUILD=true;</script>\n';
  if (html.includes('<script src="js/data.js')) {
    html = html.replace('  <script src="js/data.js', flagScript + '  <script src="js/data.js');
  } else {
    html = html.replace('</head>', flagScript + '</head>');
  }
  fs.writeFileSync(htmlPath, html, 'utf8');
  console.log('[prepare-web] Injected window.KWS_PRODUCTION_BUILD=true into www/index.html');
}

async function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  for (const f of FILES) {
    const src = path.join(root, f);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(outDir, f));
    }
  }

  for (const d of DIRS) {
    const src = path.join(root, d);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(outDir, d), { recursive: true });
    }
  }

  stripSourceMaps(outDir);

  if (isProd) {
    injectProductionFlag(path.join(outDir, 'index.html'));
    await hardenJsFiles(path.join(outDir, 'js'));
    console.log('Prepared hardened PRODUCTION mobile web bundle in ./www');
  } else {
    console.log('Prepared offline mobile web bundle in ./www');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
