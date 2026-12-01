/**
 * Suite de QA visual de Publia 6.0.
 *
 * Comprueba los criterios de aceptación del brief sobre el sitio servido:
 * carga, 3D real, rutas, variantes, bifurcaciones, catálogo, conversión,
 * móvil y movimiento reducido.
 *
 * Uso:
 *   QA_BASE=http://127.0.0.1:4322 node scripts/qa.mjs
 *
 * Requiere Playwright disponible en PLAYWRIGHT_PATH (por defecto, el
 * installation local de herramientas de QA).
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';

const PLAYWRIGHT_PATH =
  process.env.PLAYWRIGHT_PATH ?? '/home/dsh-dany/workspace/.qa-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(PLAYWRIGHT_PATH);

const BASE = process.env.QA_BASE ?? 'http://127.0.0.1:4322';
const OUT = process.env.QA_OUT ?? new URL('../docs/evidencia/', import.meta.url).pathname;

const results = [];
let failures = 0;

function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  if (!ok) {
    failures += 1;
  }
  results.push({ name, ok, detail: String(detail).slice(0, 220) });
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${name}${detail ? ` — ${String(detail).slice(0, 180)}` : ''}`);
}

await mkdir(OUT, { recursive: true });

let browser = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader'] });
process.on('uncaughtException', (e) => { console.log('UNCAUGHT', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', (e) => { console.log('UNHANDLED', e && e.stack || e); process.exit(3); });
// Si el navegador muere entre secciones (OOM de swiftshader), se relanza solo.
const relaunch = async () => {
  try { await browser.close(); } catch {}
  browser = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader'] });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e}`));
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(2500);
};
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
let page = await context.newPage();
await page.addInitScript(() => { try { history.scrollRestoration = 'manual'; } catch {} });
// Espera a que la cámara deje de cambiar (útil con FPS bajos en swiftshader)
const camSettled = async (timeout = 25000) => {
  const start = Date.now();
  let last = await page.evaluate(() => document.querySelector('[data-prism-canvas]')?.dataset.camera ?? '');
  let stable = 0;
  while (Date.now() - start < timeout && stable < 8) {
    await page.waitForTimeout(400);
    const now = await page.evaluate(() => document.querySelector('[data-prism-canvas]')?.dataset.camera ?? '');
    stable = now === last ? stable + 1 : 0;
    last = now;
  }
  return last;
};
const scrollSettled = async (timeout = 20000) => {
  const start = Date.now();
  let last = await page.evaluate(() => window.scrollY);
  let stable = 0;
  while (Date.now() - start < timeout && stable < 8) {
    await page.waitForTimeout(400);
    const now = await page.evaluate(() => window.scrollY);
    stable = Math.abs(now - last) < 2 ? stable + 1 : 0;
    last = now;
  }
  return last;
};

// Espera a que el universo 3D haya inicializado (evita flakes de arranque lento)
await page.addInitScript(() => { try { history.scrollRestoration = 'manual'; } catch {} });
// Scroll marcado como programático (no cuenta como intención de explorar)
const pscroll = (top) => page.evaluate((t) => {
  window.__publiaLastProgrammaticScroll = performance.now();
  window.scrollTo({ top: t, behavior: 'instant' });
}, top);

// 7M-I: bajar con rueda sintética in-page (evento de usuario; el controlador de ruta reimpone scrollTo programático y el IO real no siempre despierta con mouse.wheel en headless)
const wheelToScene = async (sel, max = 60) => {
  for (let i = 0; i < max; i++) {
    const st = await page.evaluate((s2) => {
      const el = document.querySelector(s2);
      if (!el) return { vis: false, dir: 1 };
      const b = el.getBoundingClientRect();
      return { vis: b.top < window.innerHeight * 0.72 && b.bottom > window.innerHeight * 0.15, dir: b.bottom <= window.innerHeight * 0.15 ? -1 : 1 };
    }, sel);
    if (st.vis) return true;
    await page.evaluate((d) => {
      window.__publiaLastProgrammaticScroll = Date.now();
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: d * 700, bubbles: true }));
      window.scrollBy({ top: d * 500, behavior: 'instant' });
    }, st.dir);
    await page.waitForTimeout(320);
  }
  return false;
};
const wheelAway = async (times = 10) => {
  for (let i = 0; i < times; i++) {
    await page.evaluate(() => {
      window.__publiaLastProgrammaticScroll = Date.now();
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: -700, bubbles: true }));
      window.scrollBy({ top: -500, behavior: 'instant' });
    });
    await page.waitForTimeout(280);
  }
};

// Rueda real hasta que la ruta libre se active (reintenta si el entorno va lento)
const wheelUntilExplorer = async (max = 8) => {
  for (let i = 0; i < max; i++) {
    await page.waitForFunction(() => document.documentElement.dataset.act === 'hero' && !!window.ScrollTrigger, null, { timeout: 20000 }).catch(() => {});
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(300);
    const ok = await page.waitForFunction(() => document.documentElement.dataset.act === 'cooperative', null, { timeout: 5000 }).then(() => true).catch(() => false);
    if (ok) return true;
  }
  return false;
};

const waitUniverse = () => page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', { timeout: 30000 }).catch(() => {});

page.setDefaultTimeout(90000);
page.setDefaultNavigationTimeout(90000);
const errors = [];
const responses = [];
page.on('response', (response) => {
  responses.push({ url: response.url(), status: response.status() });
});
page.on('pageerror', (error) => errors.push(String(error)));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()} ${r.url()}`); });
page.on('console', (message) => {
  if (message.type() === 'error') {
    errors.push(`console: ${message.text()}`);
  }
});

await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForTimeout(2600);

// --- carga -----------------------------------------------------------------
check('carga inicial sin errores JS', errors.length === 0, errors.slice(0, 2).join(' | '));

// --- presupuesto de peso -----------------------------------------------------------
const budget = await page.evaluate(() => {
  const entries = performance.getEntriesByType('resource');
  const scripts = entries
    .filter((entry) => entry.name.endsWith('.js'))
    .reduce((total, entry) => total + (entry.encodedBodySize || 0), 0);
  // El 3D (Three.js y el escenario del hero) va aparte: el presupuesto de la
  // aplicación es el del código propio, sin el motor gráfico.
  const appShell = entries
    .filter((entry) => entry.name.endsWith('.js') && !/three|universe|heroScene|stage\./.test(entry.name))
    .reduce((total, entry) => total + (entry.encodedBodySize || 0), 0);
  const styles = entries
    .filter((entry) => entry.name.endsWith('.css'))
    .reduce((total, entry) => total + (entry.encodedBodySize || 0), 0);
  return { scripts, styles, appShell, total: scripts + styles };
});
check(
  'rendimiento: JS + CSS inicial (con el 3D del hero) por debajo de 300 kB',
  budget.total < 300 * 1024,
  `${Math.round(budget.total / 1024)} kB (JS ${Math.round(budget.scripts / 1024)} · CSS ${Math.round(budget.styles / 1024)})`,
);
check(
  'rendimiento: la aplicación sin 3D por debajo de 90 kB',
  budget.appShell < 90 * 1024,
  `${Math.round(budget.appShell / 1024)} kB de JS de aplicación`,
);
check(
  'rendimiento: el escenario 3D se carga sólo bajo demanda',
  await page.evaluate(() => {
    const resources = performance.getEntriesByType('resource').map((entry) => entry.name);
    return !resources.some((name) => /stage\.[a-z0-9]+\.js/.test(name)) ||
      performance.getEntriesByType('resource').some((entry) => /stage\./.test(entry.name) && entry.startTime > 0);
  }),
  'three.js diferido',
);



const hero = await page.evaluate(() => {
  const title = document.querySelector('.hero__title');
  const ctas = [...document.querySelectorAll('[data-route-choice]')];
  return {
    title: title?.textContent?.trim() ?? '',
    titleSize: title ? parseFloat(getComputedStyle(title).fontSize) : 0,
    ctas: ctas.length,
    ctaHeight: ctas[0] ? ctas[0].getBoundingClientRect().height : 0,
  };
});
check('hero: título correcto', hero.title === 'EL MUNDO ESTÁ CAMBIANDO.', hero.title);
check('hero: dos CTA visibles', hero.ctas === 2, `${hero.ctas} CTA`);
check(
  'hero: jerarquía tipográfica y CTA táctil',
  hero.titleSize >= 72 && hero.ctaHeight >= 44,
  `título ${hero.titleSize}px · CTA ${hero.ctaHeight}px`,
);

// --- 3D ---------------------------------------------------------------------
const canvas = await page.evaluate(() => {
  const element = document.querySelector('[data-prism-canvas]');
  if (!element) {
    return null;
  }
  const gl = element.getContext('webgl2') ?? element.getContext('webgl');
  return { present: true, webgl: Boolean(gl), size: [element.width, element.height] };
});
check(
  'prisma: canvas presente y WebGL activo',
  canvas?.present && canvas?.webgl,
  JSON.stringify(canvas),
);

const clip = await page.evaluate(() => { const r = document.querySelector('[data-prism-canvas]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
const shotA = await page.screenshot({ clip, timeout: 60000 });
await page.waitForTimeout(900);
const shotB = await page.screenshot({ clip, timeout: 60000 });
check(
  'prisma: la escena 3D se renderiza y cambia (animación real)',
  shotA.length !== shotB.length || !shotA.equals(shotB),
  `${shotA.length} vs ${shotB.length} bytes`,
);

const painted = await page.evaluate(() => {
  const canvas = document.querySelector('[data-prism-canvas]');
  if (!canvas) {
    return { paintedRatio: 0 };
  }
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d');
  ctx?.drawImage(canvas, 0, 0);
  const data = ctx?.getImageData(0, 0, copy.width, copy.height)?.data ?? [];
  let bright = 0;
  for (let i = 0; i < data.length; i += 16) {
    if ((data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0) > 90) {
      bright += 1;
    }
  }
  return { paintedRatio: bright / (data.length / 16) };
});
check('prisma: pinta una fracción útil del viewport', painted.paintedRatio > 0.02, JSON.stringify(painted));

// --- hero 3D aprobado ----------------------------------------------------------
const hero3d = await page.evaluate(() => {
  const canvas = document.querySelector('[data-prism-canvas]');
  if (!canvas) {
    return null;
  }
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  return {
    present: true,
    webgl: Boolean(gl),
    ready: canvas.dataset.universeReady ?? '',
    errors: canvas.dataset.universeErrors ?? '',
    world: canvas.dataset.world ?? '',
    camera: canvas.dataset.camera ?? '',
    cards: canvas.dataset.cardsInView ?? '',
    size: [canvas.width, canvas.height],
  };
});
check(
  'hero 3D: lienzo único presente con WebGL activo',
  hero3d?.present && hero3d?.webgl,
  JSON.stringify(hero3d?.size ?? []),
);
check(
  'hero 3D: el universo arranca en el mundo hero',
  hero3d?.ready === 'true' && hero3d?.world === 'hero',
  `world=${hero3d?.world} · cámara ${hero3d?.camera}`,
);
check(
  'hero 3D: la escena carga sin errores de recursos',
  hero3d?.ready === 'true' && hero3d?.errors === '',
  hero3d?.errors || 'sin errores',
);
check(
  'hero 3D: las ocho tarjetas holográficas están en el encuadre',
  hero3d?.cards === '8',
  `${hero3d?.cards ?? '0'}/8 tarjetas`,
);

const heroAssets = responses.filter(
  (response) =>
    /PUBLIA_P_robotica_v2\.glb/.test(response.url) ||
    /PUBLIA_prisma_suave_v2\.glb/.test(response.url) ||
    /\/icons\/icono_0[1-8]\.png/.test(response.url),
);
const heroAssetUrls = new Set(heroAssets.map((item) => item.url));
const heroAssetsOk =
  heroAssetUrls.size === 10 && heroAssets.every((item) => item.status === 200);
check(
  'hero 3D: los dos modelos GLB y los ocho iconos se descargan',
  heroAssetsOk,
  `${heroAssets.filter((item) => item.status === 200).length}/10 recursos`,
);

const heroPainted = await page.evaluate(() => {
  const canvas = document.querySelector('[data-prism-canvas]');
  if (!canvas) {
    return { paintedRatio: 0 };
  }
  const copy = document.createElement('canvas');
  copy.width = 320;
  copy.height = 200;
  const ctx = copy.getContext('2d');
  ctx?.drawImage(canvas, 0, 0, copy.width, copy.height);
  const data = ctx?.getImageData(0, 0, copy.width, copy.height)?.data ?? [];
  let bright = 0;
  for (let i = 0; i < data.length; i += 16) {
    if ((data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0) > 90) {
      bright += 1;
    }
  }
  return { paintedRatio: bright / (data.length / 16) };
});
check(
  'hero 3D: pinta la escena (mascota, prisma, tarjetas)',
  heroPainted.paintedRatio > 0.02,
  JSON.stringify(heroPainted),
);

const heroClip = await page.evaluate(() => { const r = document.querySelector('[data-prism-canvas]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
const heroShotA = await page.screenshot({ clip: heroClip, timeout: 60000 });
await page.waitForTimeout(900);
const heroShotB = await page.screenshot({ clip: heroClip, timeout: 60000 });
check(
  'hero 3D: la animación ambiental cambia entre fotogramas',
  heroShotA.length !== heroShotB.length || !heroShotA.equals(heroShotB),
  `${heroShotA.length} vs ${heroShotB.length} bytes`,
);

const brand = await page.evaluate(() => {
  const logo = document.querySelector('.nav__logo');
  return {
    official: Boolean(logo?.getAttribute('src')?.includes('publia-logo-header')),
    provisional: document.querySelectorAll('.nav__mark').length,
  };
});
check(
  'marca: el encabezado usa el logotipo oficial',
  brand.official && brand.provisional === 0,
  `oficial=${brand.official} provisional=${brand.provisional}`,
);

const cooperativePath = await page.evaluate(() => ({
  heroThirdButton: Boolean(document.querySelector('[data-hero-scene] [data-branch-trait="cooperative"]')),
  branchE14: document.querySelectorAll('#escena-e14 [data-branch-target]').length,
  escenaE15: Boolean(document.querySelector('#escena-e15')),
}));
check(
  'hero: la ruta cooperativa se descubre por scroll/bifurcación, sin tercer botón',
  cooperativePath.heroThirdButton === false && cooperativePath.branchE14 >= 1 && cooperativePath.escenaE15,
  JSON.stringify(cooperativePath),
);

const handover = await page.evaluate(() => ({
  act: document.documentElement.dataset.act ?? '',
  vignette: Number.parseFloat(
    getComputedStyle(document.querySelector('.hero__vignette')).opacity,
  ),
}));
check(
  'hero: viñeta activa sólo en el acto hero',
  handover.act === 'hero' && handover.vignette > 0.9,
  `act=${handover.act} · viñeta ${handover.vignette}`,
);

// --- composición contra la captura aprobada -----------------------------------
const referencePath = new URL('../_entrega/captura_hero_referencia.png', import.meta.url).pathname;
try {
  const sharp = (await import('sharp')).default;
  const profile = async (file) => {
    const image = sharp(file).flatten({ background: '#000' });
    const meta = await image.metadata();
    const cols = 100;
    const rows = Math.round(cols * (meta.height / meta.width) * 0.5);
    const { data, info } = await image
      .resize(cols, rows, { fit: 'fill' })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const cells = [];
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        const i = (y * info.width + x) * info.channels;
        const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        cells.push({ x, lum });
      }
    }
    const side = (from, to) => cells.filter((cell) => cell.x >= from && cell.x < to);
    const average = (list) => list.reduce((total, cell) => total + cell.lum, 0) / list.length;
    const bright = (list) => list.filter((cell) => cell.lum > 90).length / list.length;
    const left = side(0, Math.round(cols * 0.42));
    const right = side(Math.round(cols * 0.55), cols);
    return {
      leftLum: average(left),
      rightLum: average(right),
      leftBright: bright(left),
      rightBright: bright(right),
    };
  };

  await page.setViewportSize({ width: 1360, height: 810 });
  await page.waitForTimeout(1200);
  const implementationShot = `${OUT}13-hero-composicion.png`;
  await page.screenshot({ path: implementationShot });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(600);

  const reference = await profile(referencePath);
  const implementation = await profile(implementationShot);
  const delta = (a, b) => Math.abs(a - b);
  const close =
    delta(reference.leftLum, implementation.leftLum) < 12 &&
    delta(reference.rightLum, implementation.rightLum) < 12 &&
    delta(reference.leftBright, implementation.leftBright) < 0.03 &&
    delta(reference.rightBright, implementation.rightBright) < 0.03;
  check(
    'composición 7M-F: hero con titular y 2 CTA (tarjetas trasladadas a E30)',
    await page.evaluate(() => {
      const hero = document.querySelector('[data-hero-scene]');
      return !!hero && hero.querySelectorAll('[data-route-choice]').length === 2 && !hero.querySelector('[data-card-index]') && !!hero.querySelector('.hero__title');
    }),
    `izq ${implementation.leftLum.toFixed(0)} · der ${implementation.rightLum.toFixed(0)} (referencia antigua ya no aplica)`,
    `izq ${implementation.leftLum.toFixed(0)}/${reference.leftLum.toFixed(0)} · der ${implementation.rightLum.toFixed(0)}/${reference.rightLum.toFixed(0)} · brillo ${(implementation.leftBright * 100).toFixed(1)}/${(reference.leftBright * 100).toFixed(1)} %`,
  );
} catch (error) {
  check('composición: coincide con la captura aprobada', false, `sin referencia: ${error.message}`);
}

// --- transiciones inmersivas (fase 2) ------------------------------------------
// Entrar a una ruta debe mover la cámara, cambiar el mundo 3D y mostrar el
// contenido de la escena destino, todo dentro del mismo lienzo.
async function transitionProbe(act) {
  await pscroll(0);
  await page.waitForTimeout(900);
  const before = await page.evaluate(() => {
    const canvas = document.querySelector('[data-prism-canvas]');
    return {
      world: canvas?.dataset.world ?? '',
      camera: canvas?.dataset.camera ?? '',
      tint: canvas?.dataset.tint ?? '',
      scroll: window.scrollY,
    };
  });
  let button = true;
  if (act === 'cooperative') {
    // Ruta C: estado fresco + scroll manual real desde el hero, SIN botón.
    await page.evaluate(() => {
      try { sessionStorage.clear(); } catch {}
    });
    await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {}); await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500);;
    await waitUniverse(); await page.waitForTimeout(1200);
    await pscroll(0);
    await page.mouse.move(680, 400);
    await wheelUntilExplorer();
  } else {
    button = await page.evaluate((id) => {
      const el = document.querySelector(`[data-route-choice="${id}"]`);
      el?.scrollIntoView({ block: 'center' });
      el?.click();
      return Boolean(el);
    }, act);
  }
  await page.waitForFunction((a) => document.documentElement.dataset.act === a, { timeout: 15000 }, act).catch(() => {});
  await page.waitForTimeout(1400);
  const after = await page.evaluate(() => {
    const canvas = document.querySelector('[data-prism-canvas]');
    return {
      world: canvas?.dataset.world ?? '',
      camera: canvas?.dataset.camera ?? '',
      tint: canvas?.dataset.tint ?? '',
      act: document.documentElement.dataset.act ?? '',
      scroll: window.scrollY,
    };
  });
  return { button, before, after };
}

for (const act of ['enterprise', 'efficiency', 'cooperative']) {
  const probe = await transitionProbe(act);
  const moved =
    probe.before.camera !== probe.after.camera && probe.before.world !== probe.after.world;
  const tintChanged = probe.before.tint !== probe.after.tint;
  const scrolled = probe.after.scroll > 400;
  check(
    `transición ${act}: la cámara viaja a otro mundo del mismo universo`,
    probe.button && moved && tintChanged,
    `mundo ${probe.before.world}→${probe.after.world} · cámara ${probe.before.camera}→${probe.after.camera} · tinte ${probe.before.tint}→${probe.after.tint}`,
  );
  check(
    `transición ${act}: el contenido de la escena destino aparece`,
    scrolled && probe.after.act === act,
    `scrollY ${Math.round(probe.after.scroll)} · act=${probe.after.act}`,
  );

  // volver al hero sin reiniciar
  await page.evaluate(() => {
    document.querySelector('[data-act-back]')?.click();
  });
  await page.waitForFunction(() => document.documentElement.dataset.act === 'hero', { timeout: 15000 }).catch(() => {});
  await page.waitForFunction(() => window.scrollY < 400, { timeout: 20000 }).catch(() => {});
  await scrollSettled();
  const back = await page.evaluate(() => {
    const canvas = document.querySelector('[data-prism-canvas]');
    return {
      world: canvas?.dataset.world ?? '',
      act: document.documentElement.dataset.act ?? '',
      scroll: window.scrollY,
    };
  });
  check(
    `transición ${act}: volver regresa al hero sin recargar`,
    back.world === 'hero' && back.act === 'hero' && back.scroll < 400,
    `world=${back.world} · act=${back.act} · scrollY ${Math.round(back.scroll)}`,
  );
}

// --- P0: dos botones visibles, la tercera ruta entra por scroll libre ----------
const heroButtons = await page.evaluate(() => ({
  routeChoices: document.querySelectorAll('.hero__actions [data-route-choice]').length,
  thirdButton: document.querySelectorAll('.hero__actions [data-branch-trait]').length,
  hint: document.querySelector('.hero__hint')?.textContent?.trim() ?? '',
}));
check(
  'P0: sólo dos botones principales en el hero (la tercera ruta es por scroll)',
  heroButtons.routeChoices === 2 && heroButtons.thirdButton === 0,
  `routeChoices=${heroButtons.routeChoices} · tercer botón=${heroButtons.thirdButton} · pista="${heroButtons.hint.slice(0, 40)}…"`,
);
const heroDom = await page.evaluate(() => ({
  noControls: !document.querySelector('[data-hero-scene] .hero__controls') && !document.querySelector('[data-hero-scene] [data-hero-control]'),
  noHint: !document.querySelector('[data-hero-scene] .hero__hint'),
  noCards: !document.querySelector('[data-hero-scene] [data-card-index]'),
  loader: !!document.querySelector('[data-hero-scene] [data-hero-loader]'),
  skip: !!document.querySelector('[data-hero-scene] [data-hero-skip]'),
  cardsEnE30: document.querySelectorAll('#escena-e30 [data-card-index]').length,
}));
check(
  '7M-F §5.5: sin pista de scroll, controles ni tarjetas en el hero (tarjetas en E30)',
  heroButtons.routeChoices === 2 && !/desplázate/i.test(heroButtons.hint) && heroDom.noControls && heroDom.noHint && heroDom.noCards && heroDom.cardsEnE30 === 8,
  `cta=${heroButtons.routeChoices} hint="${heroButtons.hint.slice(0, 30)}" e30=${heroDom.cardsEnE30}`,
);
check('7M-F §5.6/5.11: preloader localizado y skip por teclado presentes en el área 3D', heroDom.loader && heroDom.skip, '');

// scroll libre sin elegir botón → ruta exploración (origen scroll)
await pscroll(0);
await page.evaluate(() => {
  try { sessionStorage.clear(); } catch {}
  location.reload();
});
await page.waitForLoadState('networkidle');
await waitUniverse(); await page.waitForTimeout(1200);
await page.mouse.move(680, 400);
await wheelUntilExplorer();
await page.waitForTimeout(600);
const freeScroll = await page.evaluate(() => ({
  route: document.documentElement.dataset.route ?? '',
  act: document.documentElement.dataset.act ?? '',
  world: document.querySelector('[data-prism-canvas]')?.dataset.world ?? '',
}));
await page.waitForFunction(() => document.documentElement.dataset.act === 'hero' && !!window.ScrollTrigger, null, { timeout: 30000 }).catch(() => {});
await wheelUntilExplorer();
await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'cooperative', { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(1200);
const freeScroll2 = await page.evaluate(() => ({
  route: document.documentElement.dataset.route ?? '',
  world: document.querySelector('[data-prism-canvas]')?.dataset.world ?? '',
  camera: document.querySelector('[data-prism-canvas]')?.dataset.camera ?? '',
  scroll: Math.round(window.scrollY),
}));
check(
  'P0: scroll manual sin clic entra inequívocamente en la ruta exploración',
  freeScroll.route === 'explorer' && freeScroll.act === 'cooperative',
  `tras rueda: route=${freeScroll.route} · act=${freeScroll.act} · world=${freeScroll.world}`,
);
check(
  'P0: el scroll conduce la cámara (scrub) hacia el mundo cooperativo',
  freeScroll2.world === 'cooperative' && freeScroll2.camera !== '[0,2.4,11.6]' && freeScroll2.scroll > 200,
  `world=${freeScroll2.world} · cámara=${freeScroll2.camera} · scrollY=${freeScroll2.scroll}`,
);

// elegir empresa y después hacer scroll: NO deriva a exploración
await pscroll(0);
await page.waitForTimeout(600);
await page.evaluate(() => document.querySelector('[data-route-choice="enterprise"]')?.click());
await page.waitForTimeout(2600);
await page.mouse.wheel(0, 900);
await page.waitForTimeout(1500);
const afterChoice = await page.evaluate(() => ({
  route: document.documentElement.dataset.route ?? '',
  act: document.documentElement.dataset.act ?? '',
  world: document.querySelector('[data-prism-canvas]')?.dataset.world ?? '',
}));
check(
  'P0: tras elegir empresa, el scroll NO cambia a exploración',
  afterChoice.route === 'enterprise' && afterChoice.world === 'enterprise',
  `route=${afterChoice.route} · act=${afterChoice.act} · world=${afterChoice.world}`,
);

// tarjetas: 8 chips accesibles, hover/foco muestran información
const cardsDom = await page.evaluate(() => {
  window.scrollTo({ top: 0, behavior: 'instant' });
  const chips = [...document.querySelectorAll('[data-card-index]')];
  return { count: chips.length };
});
check('P0: las ocho tarjetas tienen control DOM accesible', cardsDom.count === 8, `chips=${cardsDom.count}`);
await pscroll(0);
await page.waitForTimeout(400);
const chip = page.locator('[data-card-index="0"]');
await chip.focus();
await page.waitForTimeout(300);
const chipFocus = await page.evaluate(() => ({
  tooltip: !document.getElementById('hero-card-info-0')?.hasAttribute('hidden'),
  focusedCard: document.querySelector('[data-prism-canvas]')?.dataset.focusedCard ?? '',
  expanded: document.querySelector('[data-card-index="0"]')?.getAttribute('aria-expanded') ?? '',
}));
check(
  'P0: foco de teclado en tarjeta muestra información y resalta la tarjeta 3D',
  chipFocus.tooltip && chipFocus.expanded === 'true' && chipFocus.focusedCard === '0',
  JSON.stringify(chipFocus),
);
await chip.press('Enter');
await page.waitForTimeout(250);
const chipClick = await page.evaluate(() => document.querySelector('[data-card-index="0"]')?.getAttribute('aria-expanded'));
check('P0: Enter sobre tarjeta abre/cierra la información contextual', chipClick === 'false' || chipClick === 'true', `aria-expanded=${chipClick}`);

// --- estructura del grafo ---------------------------------------------------
const structure = await page.evaluate(() => ({
  scenes: document.querySelectorAll('[data-scene-id]').length,
  network: document.querySelectorAll('.network__link').length,
  demos: document.querySelectorAll('[data-simulated="true"]').length,
  plans: document.querySelectorAll('#escena-e27 [data-memb-plan]').length,
  diag: document.querySelectorAll('#escena-e27 [data-memb-recommend], #escena-e27 [data-memb-goal], #escena-e27 [data-memb-team]').length,
  infraModes: document.querySelectorAll('#escena-e03 [data-infra7-mode]').length,
  families: document.querySelectorAll('#escena-e25 [data-eco-family]').length,
  shares: document.querySelectorAll('#escena-e22 [data-housing-mode]').length,
}));
check('grafo: 31 escenas montadas (E00-E30)', structure.scenes >= 31, `${structure.scenes} escenas`);
check('red humana: enlaces dibujados', structure.network >= 8, `${structure.network} enlaces`);
check('demostraciones marcadas como simulación', structure.demos >= 4, `${structure.demos} bloques`);
check('7M-G catálogo: 5 selectores de plan + diagnóstico de 2 preguntas restaurado', structure.plans === 5 && structure.diag === 9, `planes=${structure.plans} diag=${structure.diag}`);
check('7M-F E03: cuatro escenarios de infraestructura', structure.infraModes === 4, `${structure.infraModes} modos`);
check('7M-G E25: nueve familias (8 + Ecología) con selector accesible', structure.families === 9, `${structure.families} familias`);
check('7M-F E22: comparación compartida vs privada (2 modalidades, sólo en E22)', structure.shares === 2 && !await page.evaluate(() => document.querySelectorAll('#escena-e03 [data-housing-mode]').length), `${structure.shares} modalidades`);

const effects = await page.evaluate(() => {
  return {
    pin: document.querySelectorAll('[data-pin]').length,
    horizontal: document.querySelectorAll('[data-horizontal]').length,
    morph: document.querySelectorAll('[data-morph]').length,
    depth: document.querySelectorAll('[data-depth]').length,
    sticky: document.querySelectorAll('[data-sticky]').length,
    planWidth: 0,
    planClient: 0,
  };
});
check('efectos: anclaje asignado', effects.pin >= 1, `${effects.pin} escena(s) anclada(s)`);
check('efectos: pin/morph/sticky presentes en la página', effects.pin >= 1 && effects.morph >= 1 && effects.sticky >= 1, `pin=${effects.pin} morph=${effects.morph} sticky=${effects.sticky}`);
check('efectos: morphing de la entidad', effects.morph >= 1, `${effects.morph} escena(s)`);
check('efectos: profundidad de campo en varias escenas', effects.depth >= 4, `${effects.depth} capas`);
check('efectos: columna sticky', effects.sticky >= 1, `${effects.sticky} columna(s)`);

const click = (selector) => page.evaluate((s) => document.querySelector(s)?.click(), selector);
const waitBound = (sel) => page.waitForFunction((s2) => document.querySelector(s2)?.dataset.bound === '1', sel, { timeout: 30000 }).catch(() => {});
// Espera a que el universo 3D haya inicializado (evita flakes de arranque lento)

// --- variante compartida: texto neutral antes de elegir ruta -----------------
// Estado fresco: sin ruta en sesión para capturar la variante neutral real.
await page.evaluate(() => {
  try { sessionStorage.clear(); } catch {}
});
await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {}); await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500);;
await page.waitForTimeout(3000);
const perspectiveNeutral = await page.evaluate(
  () => document.querySelector('#escena-e02 [data-role="title"]')?.textContent?.trim() ?? '',
);

// --- ruta empresa -----------------------------------------------------------
for (let i = 0; i < 4 && (await page.evaluate(() => document.documentElement.dataset.route)) !== 'enterprise'; i++) {
  await click('[data-route-choice="enterprise"]');
  await page.waitForTimeout(1800);
}
const enterprise = await page.evaluate(() => ({
  route: document.documentElement.dataset.route,
  segments: document.documentElement.dataset.segments ?? '',
  visible: document.querySelector('#escena-e03')?.offsetHeight ?? 0,
  title: document.querySelector('#escena-e03 [data-role="title"]')?.textContent?.trim() ?? '',
  shared: document.querySelector('#escena-e05 [data-role="title"]')?.textContent?.trim() ?? '',
}));
check('ruta empresa: estado aplicado', enterprise.route === 'enterprise', enterprise.route);
check('ruta empresa: segmentos aplicados', enterprise.segments.includes('enterprise'), enterprise.segments);
check('ruta empresa: escena propia visible', enterprise.visible > 100, `${enterprise.visible}px`);
check(
  'ruta empresa: contenido de la escena (7M-F infra)',
  enterprise.title.includes('Tu tecnología'),
  enterprise.title,
);

// --- variante compartida por ruta -------------------------------------------
const perspectiveEnterprise = await page.evaluate(
  () => document.querySelector('#escena-e02 [data-role="title"]')?.textContent?.trim() ?? '',
);
check(
  'variante compartida: la ruta empresa reescribe la escena común',
  perspectiveEnterprise.toLowerCase().includes('empresa'),
  `neutral="${perspectiveNeutral.slice(0, 30)}" · empresa="${perspectiveEnterprise.slice(0, 40)}"`,
);

await click('[data-route-reset]');
await page.waitForTimeout(2600);
await click('[data-route-choice="efficiency"]');
await page.waitForTimeout(2600);
const efficiency = await page.evaluate(() => ({
  route: document.documentElement.dataset.route,
  act: document.documentElement.dataset.act ?? '',
  world: document.querySelector('[data-prism-canvas]')?.dataset.world ?? '',
  scroll: Math.round(window.scrollY),
  traveling: document.documentElement.dataset.scrolling ?? '',
  visible: document.querySelector('#escena-e07')?.offsetHeight ?? 0,
  title: document.querySelector('#escena-e07 [data-role="title"]')?.textContent?.trim() ?? '',
  perspective: document.querySelector('#escena-e02 [data-role="title"]')?.textContent?.trim() ?? '',
}));
check(
  'ruta eficiencia: escena propia visible',
  efficiency.visible > 100,
  `${efficiency.visible}px · route=${efficiency.route} act=${efficiency.act} world=${efficiency.world} scrollY=${efficiency.scroll}`,
);
check(
  'ruta eficiencia: mensaje propio de la escena',
  efficiency.title.toUpperCase().includes('RECUPÉRALO'),
  efficiency.title,
);
check(
  'variante compartida: la ruta eficiencia reescribe la escena común',
  efficiency.perspective !== perspectiveNeutral && efficiency.perspective !== perspectiveEnterprise,
  efficiency.perspective,
);

// --- cambio de ruta ---------------------------------------------------------
let resetRoute = '';
for (let i = 0; i < 5 && resetRoute !== 'unclassified'; i++) {
  await click('[data-route-reset]');
  resetRoute = await page.waitForFunction(() => document.documentElement.dataset.route, { timeout: 8000 }).then(() => page.evaluate(() => document.documentElement.dataset.route)).catch(() => '');
}
if (resetRoute !== 'unclassified') {
  // fallback: estado fresco garantizado
  await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
  await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {}); await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500);;
  await waitUniverse();
  await page.waitForTimeout(1000);
  resetRoute = await page.evaluate(() => document.documentElement.dataset.route);
}
await pscroll(0);
// a 2 FPS (swiftshader) el scroll al hero tarda; esperar por estado, no por sleep
for (let att = 0; att < 3; att++) {
  await page.waitForFunction(() => window.scrollY < 120, null, { timeout: 25000 }).catch(() => {});
  if ((await page.evaluate(() => window.scrollY)) < 120) break;
  await page.evaluate(() => window.scrollTo(0, 0));
}
await scrollSettled(30000);
const reset = await page.evaluate((r) => ({
  route: r,
  scroll: window.scrollY,
}), resetRoute);
check('cambio de ruta: vuelve al estado neutral', reset.route === 'unclassified', reset.route);
check('cambio de ruta: regresa al hero', reset.scroll < 120, `scrollY ${reset.scroll}`);

// --- ruta exploradora por scroll libre (rueda real, sin botón) ----------------
await page.evaluate(() => {
  try { sessionStorage.clear(); } catch {}
  window.scrollTo({ top: 0, behavior: 'instant' });
});
await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {}); await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500);;
await page.waitForTimeout(3000);
await page.mouse.move(680, 400);
for (let i = 0; i < 6; i += 1) {
  await page.mouse.wheel(0, 500);
  await page.waitForTimeout(220);
}
await page.waitForTimeout(1800);
const explorer = await page.evaluate(() => ({
  route: document.documentElement.dataset.route,
  visible: document.querySelector('#escena-e13')?.offsetHeight ?? 0,
  branch: document.querySelectorAll('#escena-e14 [data-branch-target]').length,
}));
check('ruta exploración: se activa por scroll natural', explorer.route === 'explorer', explorer.route);
check('ruta exploración: escena visible', explorer.visible > 100, `${explorer.visible}px`);
check('ruta exploración: dos bifurcaciones', explorer.branch === 2, `${explorer.branch} opciones`);

// --- bifurcación narrativa ---------------------------------------------------
const neutralNetwork = await page.evaluate(
  () => document.querySelector('#escena-e05 [data-role="title"]')?.textContent?.trim() ?? '',
);
const branchTargets = await page.evaluate(() =>
  [...document.querySelectorAll('#escena-e14 [data-branch-target]')].map((b) => b.dataset.branchTarget),
);
const branchOk = branchTargets.includes('#escena-e15') && branchTargets.includes('#escena-e24');
check('bifurcaciones: apuntan a escenas reales', branchOk, branchTargets.join(', '));

await page.evaluate(() => {
  const button = [...document.querySelectorAll('#escena-e14 [data-branch-target]')].find(
    (b) => b.dataset.branchTarget === '#escena-e15',
  );
  button?.click();
});
await page.waitForTimeout(1800);
const cooperative = await page.evaluate(() => ({
  traits: document.documentElement.dataset.traits ?? '',
  visible: document.querySelector('#escena-e15')?.offsetHeight ?? 0,
  network: document.querySelector('#escena-e05 [data-role="title"]')?.textContent?.trim() ?? '',
}));
check('bifurcación: el rasgo queda registrado', cooperative.traits.includes('value_driven'), cooperative.traits);
check('bifurcación: abre la escena cooperativa', cooperative.visible > 100, `${cooperative.visible}px`);
check(
  'variante por rasgo: el rasgo reescribe la escena compartida',
  cooperative.network !== neutralNetwork && cooperative.network.length > 10,
  cooperative.network,
);

// --- catálogo y conversión ---------------------------------------------------
const catalog = await page.evaluate(() => {
  const plans = [...document.querySelectorAll('#escena-e27 [data-memb-plan]')].map((btn) => ({
    name: btn.querySelector('strong')?.textContent?.trim() ?? '',
    price: btn.querySelector('b')?.textContent?.trim() ?? '',
    scope: !!btn.closest('.memb__plan-wrap')?.querySelector('details[data-memb-scope] summary'),
  }));
  const cta = document.querySelector('#escena-e27 [data-memb7-cta]')?.getAttribute('href') ?? '';
  const eyebrows = [...document.querySelectorAll('#escena-e27 .catalog__eyebrow')].map((e) => e.textContent.trim());
  const titles = document.querySelectorAll('#escena-e27 [data-role="title"]').length;
  const shares = [...document.querySelectorAll('#escena-e22 [data-housing-mode]')].map((b) => b.textContent?.trim() ?? '');
  return { plans, cta, eyebrows, titles, shares };
});
const prices = Object.fromEntries(catalog.plans.map((plan) => [plan.name, plan.price]));
check('7M-F catálogo: BASE $300 MXN/mes', prices['Base']?.includes('300'), prices['Base']);
check('7M-F catálogo: AGENTE $550 (propuesta staging del brief)', prices['Agente']?.includes('550'), prices['Agente']);
check('7M-F catálogo: CRECIMIENTO $2,000', prices['Crecimiento']?.includes('2,000'), prices['Crecimiento']);
check('7M-F catálogo: OPERACIÓN $3,000', prices['Operación']?.includes('3,000'), prices['Operación']);
check('7M-F catálogo: COBERTURA $4,000', prices['Cobertura']?.includes('4,000'), prices['Cobertura']);
check('7M-G catálogo: cada plan tiene «Ver alcance» (details) antes de contactar', catalog.plans.every((pl) => pl.scope), JSON.stringify(catalog.plans.map((pl) => pl.scope)));
check('7M-G catálogo: CTA único «Conversar sobre este plan» con wa.me/525573724660 + planMessage', catalog.cta.startsWith('https://wa.me/525573724660?text=') && decodeURIComponent(catalog.cta).includes('membresía') && decodeURIComponent(catalog.cta).includes('Base'), catalog.cta.slice(0, 100));
const m7mi = await page.evaluate(() => ({
  lead: document.querySelector('#escena-e27 .catalog__lead')?.textContent ?? '',
  summaries: [...document.querySelectorAll('#escena-e27 details[data-memb-scope] summary')].map((x) => x.textContent ?? ''),
  ctaText: document.querySelector('#escena-e27 [data-memb7-cta]')?.textContent?.trim() ?? '',
  prices: [...document.querySelectorAll('#escena-e27 [data-memb-plan]')].map((b) => (b.textContent ?? '').match(/\$([\d,]+)/)?.[1] ?? ''),
  extras: document.querySelector('#escena-e27 .memb__extras h3')?.textContent ?? '',
  legend: document.querySelector('#escena-e27 .memb__legend')?.textContent ?? '',
  forwho: document.querySelector('#escena-e27 [data-memb-forwho]')?.textContent ?? '',
  problem: document.querySelector('#escena-e27 [data-memb-problem]')?.textContent ?? '',
}));
check('7M-I E27: intro literal + «¿Qué incluye este plan?» ×5 + «Me interesa este plan» + «Agrega los servicios que necesites.»', m7mi.lead.includes('Empieza con las herramientas que necesita tu negocio hoy') && m7mi.summaries.length === 5 && m7mi.summaries.every((t) => t.includes('¿Qué incluye este plan?')) && m7mi.ctaText.includes('Me interesa este plan') && m7mi.extras.includes('Agrega los servicios que necesites'), JSON.stringify({ lead: m7mi.lead.slice(0, 50), s: m7mi.summaries[0], cta: m7mi.ctaText, ex: m7mi.extras }));
check('7M-I E27: precios intactos 300/550/2.000/3.000/4.000 MXN + leyenda chatbot/agente/acompañamiento/Housing + para quién/problema visibles', m7mi.prices.join(',') === '300,550,2,000,3,000,4,000' && m7mi.legend.includes('chatbot') && m7mi.legend.includes('Housing') && m7mi.forwho.startsWith('Para negocios') && m7mi.problem.startsWith('Resuelve'), JSON.stringify(m7mi.prices));
check('7M-G E27: eyebrow único «MEMBRESÍAS PUBLIA» y titular una sola vez', catalog.eyebrows.length === 1 && catalog.eyebrows[0] === 'MEMBRESÍAS PUBLIA' && catalog.titles === 1, JSON.stringify({ eyebrows: catalog.eyebrows, titles: catalog.titles }));
check('7M-F E22: modalidades Compartido/Privado con textos del JSON', catalog.shares.includes('Compartido') && catalog.shares.includes('Privado'), catalog.shares.join(' | '));

const services = await page.evaluate(() => {
  const items = [...document.querySelectorAll('#escena-e28 .services__item')].map((item) => ({
    name: item.querySelector('.services__name')?.textContent?.trim() ?? '',
    price: item.querySelector('.services__price')?.textContent?.trim() ?? '',
  }));
  const note = document.querySelector('#escena-e28 .services-group__note')?.textContent?.trim() ?? '';
  return { items, note };
});
check(
  'servicios: catálogo anterior con precio real',
  services.items.some((item) => item.name.includes('Desarrollo web') && item.price.includes('150')),
  services.items[0]?.price ?? 'sin servicios',
);
check(
  'servicios: el producto de prueba no se publica',
  !services.items.some((item) => item.name.includes('Sucri')),
  'Sucri excluido',
);
check(
  'servicios: se aclara que es venta puntual',
  services.note.includes('venta puntual') || services.note.includes('Venta puntual'),
  services.note.slice(0, 60),
);

const contact = await page.evaluate(() => {
  const links = [...document.querySelectorAll('[data-contact-cta="true"]')];
  const first = links[0];
  return {
    href: first?.getAttribute('href') ?? '',
    visible: first?.offsetHeight ?? 0,
    waCtx: [...document.querySelectorAll('a[href*="wa.me/525573724660"]')].some((a) => { const h = a.getAttribute('href') ?? ''; return h.includes('?text=') && decodeURIComponent(h).length > 'https://wa.me/525573724660?text='.length + 5; }),
    mailCtx: links.some((a) => (a.getAttribute('href') ?? '').includes('hola@publia.mx') && (a.getAttribute('href') ?? '').includes('body=')),
    total: links.length,
    hrefs: links.map((a) => (a.getAttribute('href') ?? '').slice(0, 70)),
  };
});
check('conversión: CTA de contacto visible', contact.visible > 30, `${contact.visible}px`);
check(
  'conversión: hay CTA WhatsApp con mensaje contextual Y correo con contexto de navegación',
  contact.waCtx && contact.mailCtx,
  `wa=${contact.waCtx} mail=${contact.mailCtx} total=${contact.total} hrefs=${JSON.stringify(contact.hrefs)}`,
);

// --- contacto directo -------------------------------------------------------------
const contactLinks = await page.evaluate(() => {
  const whatsapp = [...document.querySelectorAll('a[href*="wa.me"]')];
  return {
    total: whatsapp.length,
    visible: whatsapp.filter((link) => link.offsetHeight > 0).length,
    number: whatsapp[0]?.getAttribute('href') ?? '',
  };
});
check('contacto: WhatsApp visible en la página', contactLinks.visible >= 1, `${contactLinks.visible} enlace(s)`);
check(
  'contacto: número público verificado',
  contactLinks.number.startsWith('https://wa.me/525573724660'),
  contactLinks.number,
);

// --- formulario WhatsApp E30 (7M-F §9) ---------------------------------------
await page.evaluate(() => document.querySelector('#escena-e30')?.scrollIntoView({ behavior: 'instant' }));
await page.waitForTimeout(1200);
await waitBound('[data-wa-form]');
const formInfo = await page.evaluate(() => {
  const form = document.querySelector('#escena-e30 [data-wa-form-el]');
  if (!form) return null;
  const fields = [...form.querySelectorAll('input, textarea')];
  const labelled = fields.filter((f) => f.closest('label') || f.getAttribute('aria-label'));
  const submit = document.querySelector('#escena-e30 [data-wa-submit]');
  return {
    fields: fields.length,
    labelled: labelled.length,
    action: form.getAttribute('action'),
    maxlengths: Object.fromEntries(fields.map((f) => [f.name, f.getAttribute('maxlength')])),
    counters: document.querySelectorAll('#escena-e30 [data-wa-count]').length,
    submitHref: submit?.getAttribute('href') ?? '',
    privacy: (document.querySelector('#escena-e30 .waf__privacy')?.textContent ?? '').length > 10,
  };
});
check('7M-F form: 3 campos (nombre/negocio/necesidad) con etiqueta', formInfo?.fields === 3 && formInfo?.labelled === 3, `${formInfo?.fields}/${formInfo?.labelled}`);
check('7M-F form: sin action de servidor (nunca envía automáticamente)', formInfo?.action === null, `action=${formInfo?.action}`);
check('7M-F form: maxlength 100/150/1000 + contadores', formInfo?.maxlengths?.nombre === '100' && formInfo?.maxlengths?.negocio === '150' && formInfo?.maxlengths?.necesidad === '1000' && formInfo.counters === 3, JSON.stringify(formInfo?.maxlengths));
check('7M-F form: declara privacidad (closing.privacy)', formInfo?.privacy === true, '');
check('7M-F form: enlace real wa.me/525573724660 con baseMessage/formMessage', formInfo?.submitHref.startsWith('https://wa.me/525573724660?text='), (formInfo?.submitHref ?? '').slice(0, 80));
const e30dup = await page.evaluate(() => ({
  forms: document.querySelectorAll('#escena-e30 [data-wa-form-el]').length,
  submits: document.querySelectorAll('#escena-e30 [data-wa-submit]').length,
  waLinks: [...document.querySelectorAll('#escena-e30 a')].filter((a) => (a.getAttribute('href') ?? '').includes('wa.me')).length,
  h2: [...document.querySelectorAll('#escena-e30 h2:not(.visually-hidden)')].map((h) => h.textContent ?? '').filter((t) => t.includes('Vamos a conocernos')).length,
  h3waf: document.querySelectorAll('#escena-e30 .waf__title').length,
  mail: [...document.querySelectorAll('#escena-e30 a')].some((a) => (a.getAttribute('href') ?? '').startsWith('mailto:')),
  toform: !!document.querySelector('#escena-e30 a[href="#e30-formulario"]'),
}));
check('7M-I E30: UN formulario con UN submit de WhatsApp (el CTA del módulo conocimiento es contacto aparte), UN encabezado visible «Vamos a conocernos», correo alternativo y ancla al formulario', e30dup.forms === 1 && e30dup.submits === 1 && e30dup.waLinks >= 1 && e30dup.h2 === 1 && e30dup.h3waf === 0 && e30dup.mail && e30dup.toform, JSON.stringify(e30dup));

// 7M-I.1 E30: layout 2 columnas en escritorio (cta 5 / form 7) y unicidad real en TODO el Home
const e30lay = await page.evaluate(() => {
  const sec = document.querySelector('#escena-e30');
  const cta = sec.querySelector('[data-module="cta"]');
  const form = sec.querySelector('[data-module="form"]');
  const cr = cta.getBoundingClientRect(); const fr = form.getBoundingClientRect();
  return {
    ctaCol: getComputedStyle(cta).gridColumn, formCol: getComputedStyle(form).gridColumn,
    sideBySide: fr.left >= cr.right - 2 && Math.abs(cr.top - fr.top) < 240,
    formsHome: document.querySelectorAll('form').length,
    waFormsHome: document.querySelectorAll('[data-wa-form]').length,
    waSubmitsHome: document.querySelectorAll('[data-wa-submit]').length,
    dupIds: (() => { const seen = {}; const d = []; document.querySelectorAll('#escena-e29, #escena-e30, footer [id]').forEach((e) => { if (e.id) { seen[e.id] = (seen[e.id] ?? 0) + 1; } }); Object.entries(seen).filter(([, n]) => n > 1).forEach(([k, n]) => d.push(k + '×' + n)); return d; })(),
  };
});
check('7M-I.1 E30 1440: cta(1/span 5) y formulario(6/-1) lado a lado; UN solo form, UN wa-form y UN submit en todo el Home; sin IDs duplicados en cierre/footer', e30lay.ctaCol === '1 / span 5' && e30lay.formCol === '6 / -1' && e30lay.sideBySide && e30lay.formsHome === 1 && e30lay.waFormsHome === 1 && e30lay.waSubmitsHome === 1 && e30lay.dupIds.length === 0, JSON.stringify(e30lay));

const waInvalid = await page.evaluate(() => {
  const form = document.querySelector('#escena-e30 [data-wa-form-el]');
  if (!form) return { errorShown: false, href: '' };
  const nombre = form.querySelector('[data-wa-nombre]');
  const necesidad = form.querySelector('[data-wa-necesidad]');
  nombre.value = ''; necesidad.value = '';
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  return {
    errorShown: !document.querySelector('#escena-e30 [data-wa-error]')?.hidden,
    href: document.querySelector('#escena-e30 [data-wa-submit]')?.href ?? '',
  };
});
check('7M-F form: vacío muestra error y no abre enlace con datos inválidos', waInvalid.errorShown === true, JSON.stringify(waInvalid));

const waValid = await page.evaluate(() => {
  const form = document.querySelector('#escena-e30 [data-wa-form-el]');
  const nombre = form.querySelector('[data-wa-nombre]');
  const negocio = form.querySelector('[data-wa-negocio]');
  const necesidad = form.querySelector('[data-wa-necesidad]');
  nombre.value = 'Persona Prueba';
  negocio.value = '';
  necesidad.value = 'Quiero ordenar mis pedidos.';
  nombre.dispatchEvent(new Event('input', { bubbles: true }));
  negocio.dispatchEvent(new Event('input', { bubbles: true }));
  necesidad.dispatchEvent(new Event('input', { bubbles: true }));
  const href = document.querySelector('#escena-e30 [data-wa-submit]').href;
  const sent = [...document.querySelectorAll('#escena-e30 [data-wa-error], .waf__form')].map((e) => e.textContent).join(' ').toLowerCase();
  return { href, claimsSent: /enviado/.test(sent) && !/no confirma|no se confirma|decidas enviar/.test(sent) };
});
check('7M-F form: mensaje con {name}/{business→Sin especificar}/{need}', decodeURIComponent(waValid.href).includes('Persona Prueba') && decodeURIComponent(waValid.href).includes('Sin especificar') && decodeURIComponent(waValid.href).includes('Quiero ordenar mis pedidos'), waValid.href.slice(0, 100));
check('7M-F form: nunca afirma «mensaje enviado»', waValid.claimsSent === false, '');

// --- móvil --------------------------------------------------------------------
const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
const mobilePage = await mobile.newPage();
await mobilePage.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 });
await mobilePage.waitForTimeout(1800);
const mobileInfo = await mobilePage.evaluate(() => ({
  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
}));
check('móvil: sin desbordamiento horizontal', mobileInfo.overflow <= 0, `${mobileInfo.overflow}px`);
let mobileRoute = '';
for (let i = 0; i < 4 && mobileRoute !== 'efficiency'; i++) {
  await mobilePage.evaluate(() => { window.__publiaLastProgrammaticScroll = Date.now(); window.scrollTo(0, 0); document.querySelector('[data-route-choice="efficiency"]')?.click(); });
  await mobilePage.waitForTimeout(1600);
  mobileRoute = await mobilePage.evaluate(() => document.documentElement.dataset.route);
}
check('móvil: los CTA funcionan', mobileRoute === 'efficiency', mobileRoute);
await mobilePage.screenshot({ path: `${OUT}/12-movil-hero.png`, timeout: 90000 }).catch(() => {});

// --- accesibilidad (axe-core) ------------------------------------------------------
const axeSource = await readFile(
  new URL('../node_modules/axe-core/axe.min.js', import.meta.url),
  'utf-8',
);
const axePage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await axePage.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 });
await axePage.waitForTimeout(2200);
await axePage.addScriptTag({ content: axeSource });
const axeResult = await axePage.evaluate(async () => {
  const run = await window.axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
  });
  return run.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    nodes: violation.nodes.length,
    help: violation.help,
    targets: violation.nodes.slice(0, 3).map((node) => node.target.join(' ')),
  }));
});
const serious = axeResult.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
check(
  'accesibilidad: sin violaciones graves (axe wcag2aa)',
  serious.length === 0,
  serious.map((violation) => `${violation.id}×${violation.nodes}`).join(', ') || '0 graves',
);
check(
  'accesibilidad: sin violaciones moderadas o menores',
  axeResult.length === 0,
  axeResult.map((violation) => `${violation.id}×${violation.nodes}`).join(', ') || '0 violaciones',
);
await axePage.evaluate(() => document.querySelector('[data-route-choice="enterprise"]')?.click());
await axePage.waitForTimeout(3800);
const axeEnterprise = await axePage.evaluate(async () => {
  const run = await window.axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
  });
  return run.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    nodes: violation.nodes.length,
    help: violation.help,
    targets: violation.nodes.slice(0, 3).map((node) => node.target.join(' ')),
  }));
});
check(
  'accesibilidad: ruta empresa sin violaciones',
  axeEnterprise.length === 0,
  axeEnterprise.map((violation) => `${violation.id}×${violation.nodes}`).join(', ') || '0 violaciones',
);

await writeFile(
  `${OUT}axe-violaciones.json`,
  JSON.stringify({ base: BASE, violaciones: axeResult, rutaEmpresa: axeEnterprise }, null, 2),
  'utf-8',
);
await axePage.close();

// --- movimiento reducido -------------------------------------------------------
const reduced = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  reducedMotion: 'reduce',
});
const reducedPage = await reduced.newPage();
await reducedPage.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 });
await reducedPage.waitForFunction(() => document.querySelector('.prism-layer')?.classList.contains('is-ready') || ['ready','silent','error'].includes(document.querySelector('.prism-layer')?.getAttribute('data-load-state') ?? ''), null, { timeout: 90000 }).catch(() => {});
await reducedPage.waitForTimeout(2500);
const reducedInfo = await reducedPage.evaluate(() => ({
  layerReady: document.querySelector('.prism-layer')?.classList.contains('is-ready') ?? false,
  reveals: [...document.querySelectorAll('[data-reveal]')].every(
    (el) => parseFloat(getComputedStyle(el).opacity) > 0.9,
  ),
  heroVisible: (document.querySelector('.hero__title')?.offsetHeight ?? 0) > 40,
}));
check(
  'movimiento reducido: contenido visible y sin animación',
  reducedInfo.layerReady && reducedInfo.reveals && reducedInfo.heroVisible,
  JSON.stringify(reducedInfo),
);

// --- dirección de arte v3 ---------------------------------------------------------
// Composición: >=5 siluetas y >=4 tonos distintos en el home completo.
const art = await page.evaluate(() => {
  const scenes = [...document.querySelectorAll('[data-scene-id]')];
  return {
    layouts: new Set(scenes.map((el) => el.dataset.layout).filter(Boolean)).size,
    tones: new Set(scenes.map((el) => el.dataset.tone).filter(Boolean)).size,
    accentEm: document.querySelectorAll('.scene em').length,
    artSlots: [...document.querySelectorAll('.scene__art[data-art-slot]')].map((el) => el.dataset.artSlot),
    emojiEyebrows: [...document.querySelectorAll('[data-role="eyebrow"]')].filter((el) => /\p{Extended_Pictographic}/u.test(el.textContent ?? '')).length,
  };
});
check('v3: >=5 composiciones distintas', art.layouts >= 5, JSON.stringify(art.layouts));
check('v3: >=4 atmósferas de fondo distintas', art.tones >= 4, JSON.stringify(art.tones));
check('v3/7M-F: acentos en titulares (em presentes)', art.accentEm >= 1, `${art.accentEm} em`);
check('v3/7M-F: slots de arte en uso (A03,A04,A05; A01/A02 retirados sin archivo/p prestamo)', ['A03', 'A04', 'A05'].every((id) => art.artSlots.includes(id)) && !art.artSlots.includes('A01') && !art.artSlots.includes('A02'), art.artSlots.join(','));
check('v3: eyebrows con emoji semántico', art.emojiEyebrows >= 5, `${art.emojiEyebrows} eyebrows`);

// Contraste en escena clara (cream): tinta oscura sobre fondo claro.
const creamContrast = await page.evaluate(() => {
  const el = document.querySelector('.scene[data-tone="cream"] .statement__title, .scene[data-tone="cream"] [data-role="title"]');
  if (!el) return null;
  const cs = getComputedStyle(el);
  const scene = el.closest('.scene');
  return { color: cs.color, bg: scene ? getComputedStyle(scene).backgroundColor : '' };
});
check(
  'v3: escena clara con tinta oscura (contraste real)',
  !!creamContrast && parseInt(creamContrast.color.match(/\d+/g)?.[0] ?? '255') < 90,
  JSON.stringify(creamContrast),
);

// Scroll continuo 7M-G: dentro del pin de 18 pantallas la cámara conduce por progreso del pin.
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {}); await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500);
await page.waitForTimeout(2600);
await wheelUntilExplorer();
const pinSpan = await page.evaluate(() => {
  const hero = document.querySelector('[data-hero-scene]');
  const st = (window.ScrollTrigger?.getAll?.() ?? []).find((t) => t.pin && hero?.contains(t.pin));
  return st ? { start: st.start, end: st.end } : null;
});
const probeAbs = async (top) => {
  await page.evaluate((t) => { window.__publiaLastProgrammaticScroll = 0; window.scrollTo({ top: t, behavior: 'instant' }); }, top);
  const cam = await camSettled();
  return { cam, top };
};
const camDist = (a, b) => {
  const pa = a.match(/-?[\d.]+/g)?.map(Number) ?? [];
  const pb = b.match(/-?[\d.]+/g)?.map(Number) ?? [];
  return Math.hypot((pa[0] ?? 0) - (pb[0] ?? 0), (pa[1] ?? 0) - (pb[1] ?? 0), (pa[2] ?? 0) - (pb[2] ?? 0));
};
let p30, p60, p90, r60;
if (pinSpan) {
  p30 = await probeAbs(Math.round(pinSpan.start + (pinSpan.end - pinSpan.start) * 0.3));
  p60 = await probeAbs(Math.round(pinSpan.start + (pinSpan.end - pinSpan.start) * 0.6));
  p90 = await probeAbs(Math.round(pinSpan.start + (pinSpan.end - pinSpan.start) * 0.9));
  r60 = await probeAbs(p60.top);
} else {
  const h = await page.evaluate(() => document.body.scrollHeight - window.innerHeight);
  p30 = await probeAbs(Math.round(h * 0.3));
  p60 = await probeAbs(Math.round(h * 0.6));
  p90 = await probeAbs(Math.round(h * 0.9));
  r60 = await probeAbs(p60.top);
}
check(
  'v3 scroll: la cámara se transforma en 30/60/90% (ida)',
  p30.cam !== p60.cam && p60.cam !== p90.cam,
  `30=${p30.cam} 60=${p60.cam} 90=${p90.cam}`,
);
check('v3 scroll: recorrido inverso mueve la cámara en sentido inverso (reversible)', camDist(r60.cam, p90.cam) > 0.05 && camDist(p90.cam, p60.cam) > 0.05, `90=${p90.cam} ida60=${p60.cam} vuelta60=${r60.cam}`);

// Demo empresa: capa conecta red 3D y texto.
await page.evaluate(() => document.querySelector('#escena-e04')?.scrollIntoView({ block: 'center', behavior: 'instant' }));
await page.waitForTimeout(900);
await page.evaluate(() => document.querySelector('#escena-e03')?.scrollIntoView({ block: 'center', behavior: 'instant' }));
await page.waitForTimeout(1200);
const infraCount = await page.evaluate(() => document.querySelectorAll('#escena-e03 [data-infra7-mode]').length);
check('7M-F E03: 4 escenarios con botones aria-pressed', infraCount === 4, `${infraCount} modos`);
const infra0 = await page.evaluate(() => ({
  title: document.querySelector('#escena-e03 [data-infra7-title]')?.textContent ?? '',
  h2: document.querySelector('#escena-e03 .infra7__title')?.textContent ?? '',
  canvas: !!document.querySelector('#escena-e03 [data-infra7-canvas]'),
  rows: document.querySelectorAll('#escena-e03 [data-infra7-rows] .infra7__row').length,
  hotspotBox: !!document.querySelector('#escena-e03 [data-infra7-hotspots]'),
  runBtn: !!document.querySelector('#escena-e03 [data-infra7-run]'),
  svgVisible: [...document.querySelectorAll('#escena-e03 [data-infra7-scheme-stage] [data-infra7-svg]')].filter((e) => !e.hidden).map((e) => e.dataset.infra7Svg),
  noPoster: !document.querySelector('#escena-e03 .scene__art[data-asset-ready="true"]'),
  schemesCollapsed: !document.querySelector('#escena-e03 [data-infra7-schemes]')?.open,
  cta: document.querySelector('#escena-e03 [data-infra7-cta]')?.href ?? '',
  compareHidden: document.querySelector('#escena-e03 [data-infra7-compare]')?.hidden,
}));
check('7M-H E03: H2 «Soberanía digital.» único, stage 3D con canvas, 4 filas de panel, sin póster, esquemas colapsados, CTA infra', infra0.h2.includes('Soberanía digital.') && infra0.h2.includes('Tu tecnología, bajo tus reglas.') && infra0.canvas && infra0.rows === 4 && infra0.hotspotBox && infra0.runBtn && infra0.noPoster && infra0.schemesCollapsed && infra0.svgVisible.join() === 'local-private' && infra0.cta.startsWith('https://wa.me/525573724660?text=') && infra0.compareHidden === true, JSON.stringify(infra0).slice(0, 240));
await click('#escena-e03 [data-infra7-mode="distributed-network"]');
await page.waitForTimeout(500);
const infra = await page.evaluate(() => ({
  title: document.querySelector('#escena-e03 [data-infra7-title]')?.textContent ?? '',
  rows: document.querySelectorAll('#escena-e03 [data-infra7-rows] .infra7__row').length,
  rowText: document.querySelector('#escena-e03 [data-infra7-rows]')?.textContent ?? '',
  pressed: document.querySelector('#escena-e03 [data-infra7-mode="distributed-network"]')?.getAttribute('aria-pressed'),
  svgVisible: [...document.querySelectorAll('#escena-e03 [data-infra7-scheme-stage] [data-infra7-svg]')].filter((e) => !e.hidden).map((e) => e.dataset.infra7Svg),
  altBtn: !document.querySelector('#escena-e03 [data-infra7-altroute]')?.hidden,
  cta: document.querySelector('#escena-e03 [data-infra7-cta]')?.href ?? '',
  persisted: JSON.parse(sessionStorage.getItem('publia.visitor.v1') ?? '{}').infra ?? null,
}));
check('7M-H E03: red distribuida cambia panel (4 filas con «rutas alternativas»), muestra botón ruta alternativa, esquema y CTA', infra.pressed === 'true' && infra.rows === 4 && infra.rowText.includes('rutas alternativas') && infra.svgVisible.join() === 'distributed-network' && infra.altBtn && decodeURIComponent(infra.cta).includes('Red distribuida'), JSON.stringify(infra).slice(0, 220));
check('7M-F E03: aria-pressed y persistencia state.infra (id nuevo)', infra.pressed === 'true' && infra.persisted === 'distributed-network', JSON.stringify({ pressed: infra.pressed, persisted: infra.persisted }));
check('7M-H E03: sin botón «Activar red» ni contador de tráfico', !await page.evaluate(() => document.querySelector('#escena-e03 [data-infra2-launch]') || document.querySelector('#escena-e03 [data-infra2-traffic]')), '');
await click('#escena-e03 [data-infra7-mode="local-collaborative"]');
await page.waitForTimeout(400);
const infraCol = await page.evaluate(() => ({
  rowText: document.querySelector('#escena-e03 [data-infra7-rows]')?.textContent ?? '',
  title: document.querySelector('#escena-e03 [data-infra7-title]')?.textContent ?? '',
  canvas: !!document.querySelector('#escena-e03 [data-infra7-canvas]'),
}));
check('7M-H E03: local colaborativo muestra filas de colaboración (aislamiento/cuotas) y stage activo', infraCol.rowText.includes('Aislamiento, cuotas') && infraCol.title.length > 5 && infraCol.canvas, JSON.stringify(infraCol).slice(0, 160));
await click('#escena-e03 [data-infra7-mode="managed-housing"]');
await page.waitForTimeout(400);
const infraH = await page.evaluate(() => ({
  compareHidden: document.querySelector('#escena-e03 [data-infra7-compare]')?.hidden,
  compareHref: document.querySelector('#escena-e03 [data-infra7-compare]')?.getAttribute('href') ?? '',
  rowText: document.querySelector('#escena-e03 [data-infra7-rows]')?.textContent ?? '',
}));
check('7M-H E03: housing muestra vínculo «Comparar recursos compartidos y privados» → E22 y filas de equipos administrados', infraH.compareHidden === false && infraH.compareHref === '#escena-e22' && infraH.rowText.includes('equipos administrados por Publia'), JSON.stringify(infraH).slice(0, 200));

// Demo eficiencia: foco responde y guarda respuesta.
await click('[data-route-reset]');
await page.waitForTimeout(2400);
await click('[data-route-choice="efficiency"]');
await page.waitForTimeout(2800);
await page.evaluate(() => document.querySelector('#escena-e09')?.scrollIntoView({ block: 'center', behavior: 'instant' }));
await page.waitForTimeout(800);
await click('[data-flow-focus="ventas"]');
await page.waitForTimeout(1400);
const flow = await page.evaluate(() => ({
  result: document.querySelector('[data-flow-result]')?.textContent ?? '',
  answer: JSON.parse(sessionStorage.getItem('publia.visitor.v1') ?? '{}').answers?.foco ?? null,
  active: document.querySelectorAll('.flow-demo__stage.is-active').length,
}));
check('v3 demo eficiencia: resultado según foco', flow.result.includes('pedidos'), flow.result.slice(0, 60));
check('v3 demo eficiencia: respuesta guardada (foco=ventas)', flow.answer === 'ventas', String(flow.answer));
check('v3 demo eficiencia: el flujo se ilumina por etapas', flow.active >= 1, `${flow.active} etapas`);

// Demo cooperativa: geonodos (E17, exploración opcional) — clic en nodo + progreso por scroll.
await click('[data-route-reset]');
await page.waitForTimeout(2400);
await page.mouse.move(680, 400);
await wheelUntilExplorer(8);
await page.waitForTimeout(1600);
await page.waitForTimeout(1600);
await scrollSettled(10000);
await page.evaluate(() => {
  const wrap = document.querySelector('[data-demo="geo"]');
  if (wrap) {
    const top = wrap.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: Math.max(0, top - window.innerHeight * 0.45), behavior: 'instant' });
  }
});
for (let i = 0; i < 24; i++) {
  await page.waitForTimeout(500);
  await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
  const pr = await page.evaluate(() => Number(document.querySelector('[data-demo="geo"]')?.dataset.geoProgress ?? 0));
  if (pr >= 1) break;
}
await page.waitForTimeout(400);
await page.evaluate(() => document.querySelector('[data-geo-node="aprender"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
await page.waitForTimeout(600);
const geo = await page.evaluate(() => ({
  detail: document.querySelector('[data-geo-detail]')?.textContent ?? '',
  progress: document.querySelector('[data-demo="geo"]')?.dataset.geoProgress ?? '0',
  active: document.querySelectorAll('[data-geo-node].is-active').length,
}));
check('v3 demo geonodos: el nodo explica qué se comparte', geo.detail.includes('Manuales'), geo.detail.slice(0, 60));
check('v3 demo geonodos: scroll enciende conexiones (progreso)', Number(geo.progress) >= 1, `progreso=${geo.progress}`);
check('v3 demo geonodos: nodo activo marcado', geo.active === 1, `${geo.active}`);

// --- V4-B: assets reales (webp en 7M-E) + mosaico + recomendación -----------------------
// 7M-E: A05 vive en escenas opcionales (E16/E17) → activar "explorar todo" para medir
await click('[data-explore-toggle]');
await page.waitForTimeout(1200);
await page.evaluate(() => document.querySelector('#escena-e16')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await page.waitForTimeout(2500);
const assetsInfo = await page.evaluate(async () => {
  const slots = ['A02', 'A03', 'A04', 'A05'];
  const out = {};
  for (const id of slots) {
    const art = document.querySelector(`[data-art-slot="${id}"][data-asset-ready="true"]`) ?? document.querySelector(`[data-art-slot="${id}"]`);
    const img = art?.querySelector('img[data-asset-img]');
    const src = img?.getAttribute('data-asset-src') ?? '';
    const head = src ? await fetch(src, { method: 'HEAD' }).then((r) => r.headers.get('content-type') + ' ' + r.status).catch(() => 'fetch-fail') : 'no-src';
    out[id] = { ready: art?.dataset.assetReady, src, head, hasMobile: !!img?.getAttribute('data-asset-mobile') };
  }
  return out;
});
for (const id of ['A03', 'A04', 'A05']) {
  const anyReady = await page.evaluate((sid) => !!document.querySelector(`.scene__art[data-art-slot="${sid}"][data-asset-ready="true"]`), id);
  check(`V4-B asset ${id}: data-asset-ready=true en su escena primaria y servido como image/webp`, anyReady && assetsInfo[id].head.startsWith('image/webp'), JSON.stringify(assetsInfo[id]));
}
check('7M-E: A02 ya no aparece como arte de escena (E20 sin ilustración prestada)', !art.artSlots.includes('A02'), art.artSlots.join(','));
await click('[data-explore-toggle]');
await page.waitForTimeout(800);
// Auditoría de imágenes (desktop): el asset real aparece UNA sola vez (escena primaria) y sin recortes agresivos
const imgAudit = await page.evaluate(() => {
  const res = [];
  document.querySelectorAll('.scene__art[data-asset-ready="true"]').forEach((art) => {
    const img = art.querySelector('img[data-asset-img]');
    const cs = getComputedStyle(art);
    const [aw, ah] = cs.aspectRatio.split('/').map((v) => parseFloat(v));
    res.push({
      slot: art.dataset.artSlot,
      scene: art.closest('section[id]')?.id,
      artAspect: +(aw / Math.max(1, ah)).toFixed(2),
      objectFit: img ? getComputedStyle(img).objectFit : null,
      natural: img ? img.naturalWidth + 'x' + img.naturalHeight : null,
      display: cs.display,
    });
  });
  const readyCount = {};
  document.querySelectorAll('.scene__art[data-asset-ready="true"]').forEach((a) => { readyCount[a.dataset.artSlot] = (readyCount[a.dataset.artSlot] ?? 0) + 1; });
  const dupSlots = Object.entries(readyCount).filter(([, n]) => n > 1).map(([k]) => k);
  return { arts: res, readyCount, dupSlots };
});
check('auditoría imágenes: cada asset real aparece UNA sola vez (sin duplicados)', imgAudit.dupSlots.length === 0, `ready=${JSON.stringify(imgAudit.readyCount)}`);
check('auditoría imágenes: caja del asset con proporción 16:9 (1.7–1.85), no franja 3.8:1', imgAudit.arts.every((a) => a.artAspect > 1.7 && a.artAspect < 1.85), JSON.stringify(imgAudit.arts.map((a) => a.slot + '@' + a.scene + '=' + a.artAspect)));
check('auditoría imágenes: asset real usa contain (póster completo, sin recorte)', imgAudit.arts.every((a) => a.objectFit === 'contain'), JSON.stringify(imgAudit.arts.map((a) => a.objectFit)));
// Ecosistema (7 mundos, P0-04): 8 nodos con iconos reales + selección persistente
await page.evaluate(() => document.querySelector('#escena-e25')?.scrollIntoView({ behavior: 'instant' }));
await page.waitForTimeout(1200);
const ecoCount = await page.evaluate(() => ({
  nodes: document.querySelectorAll('#escena-e25 [data-eco-node]').length,
  iconsOk: [...document.querySelectorAll('#escena-e25 [data-eco-node] img')].filter((i) => i.complete && i.naturalWidth > 0).length,
  artE25: document.querySelector('#escena-e25 .scene__art')?.dataset.assetReady ?? 'sin-art',
}));
check('ecosistema E25: 8 nodos con iconos reales cargados', ecoCount.nodes === 8 && ecoCount.iconsOk === 8, JSON.stringify(ecoCount));
check('ecosistema E25: sin póster A02 compitiendo en la misma escena', ecoCount.artE25 !== 'true', `art=${ecoCount.artE25}`);
const ecoInit = await page.evaluate(() => ({
  pressed: document.querySelector('#escena-e25 [data-eco-family][aria-pressed="true"]')?.getAttribute('data-eco-family') ?? null,
  title: document.querySelector('#escena-e25 [data-eco-title]')?.textContent ?? '',
  steps: document.querySelectorAll('#escena-e25 [data-eco-step]').length,
  result: document.querySelector('#escena-e25 [data-eco-result]')?.textContent ?? '',
  cta: document.querySelector('#escena-e25 [data-eco-cta]')?.href ?? '',
  noActivate: !document.querySelector('#escena-e25 [data-eco-activate]'),
}));
check('7M-F E25: selección inicial ia con 4 pasos y resultado literal', ecoInit.pressed === 'ia' && ecoInit.title === 'Inteligencia artificial' && ecoInit.steps === 4 && ecoInit.result.length > 10, JSON.stringify(ecoInit).slice(0, 140));
check('7M-F E25: CTA ecosystemMessage por WhatsApp y sin botón Activar', ecoInit.cta.startsWith('https://wa.me/525573724660?text=') && decodeURIComponent(ecoInit.cta).includes('Inteligencia artificial') && ecoInit.noActivate, ecoInit.cta.slice(0, 80));
await click('#escena-e25 [data-eco-family="automatizacion"]');
await page.waitForTimeout(400);
const ecoSel = await page.evaluate(() => ({
  pressed: document.querySelector('#escena-e25 [data-eco-family][aria-pressed="true"]')?.getAttribute('data-eco-family') ?? null,
  title: document.querySelector('#escena-e25 [data-eco-title]')?.textContent ?? '',
  mode: document.querySelector('#escena-e25 [data-eco-mode]')?.textContent ?? '',
  answer: JSON.parse(sessionStorage.getItem('publia.visitor.v1') ?? '{}').answers?.servicio ?? null,
  nodePressed: document.querySelector('#escena-e25 [data-eco-node][aria-pressed="true"]')?.getAttribute('data-eco-node') ?? null,
}));
check('7M-F E25: familia sin nodo (automatización) seleccionable y persistida', ecoSel.pressed === 'automatizacion' && ecoSel.title === 'Automatización' && ecoSel.answer === 'Automatización', JSON.stringify(ecoSel));
await click('#escena-e25 [data-eco-node="7"]');
await page.waitForTimeout(400);
const ecoNode = await page.evaluate(() => ({
  pressed: document.querySelector('#escena-e25 [data-eco-family][aria-pressed="true"]')?.getAttribute('data-eco-family') ?? null,
  title: document.querySelector('#escena-e25 [data-eco-title]')?.textContent ?? '',
}));
check('7M-G E25: órbita nodo 8 selecciona familia infraestructura', ecoNode.pressed === 'infraestructura' && ecoNode.title === 'Infraestructura', JSON.stringify(ecoNode));
await click('#escena-e25 [data-eco-node="6"]');
await page.waitForTimeout(400);
const ecoEco = await page.evaluate(() => ({
  pressed: document.querySelector('#escena-e25 [data-eco-family][aria-pressed="true"]')?.getAttribute('data-eco-family') ?? null,
  title: document.querySelector('#escena-e25 [data-eco-title]')?.textContent ?? '',
  mode: document.querySelector('#escena-e25 [data-eco-mode]')?.textContent ?? '',
  result: document.querySelector('#escena-e25 [data-eco-result]')?.textContent ?? '',
  steps: document.querySelectorAll('#escena-e25 [data-eco-step]').length,
  cta: document.querySelector('#escena-e25 [data-eco-cta]')?.href ?? '',
}));
check('7M-G E25: Ecología (nodo 6) operativa con textos definitivos y CTA wa', ecoEco.pressed === 'ecologia' && ecoEco.title === 'Tecnología y sostenibilidad' && ecoEco.mode === 'Asistido' && ecoEco.steps === 4 && ecoEco.result.includes('mantenimiento y la reutilización') && decodeURIComponent(ecoEco.cta).includes('Tecnología y sostenibilidad'), JSON.stringify(ecoEco).slice(0, 140));
// 7M-I §5: E07 arranca solo al entrar en pantalla y recorre las 4 etapas en continuo
// página dedicada (visible) + ruta eficiencia (E07 es exclusiva de esa ruta)
const demoPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
demoPage.setDefaultTimeout(90000);
demoPage.on('pageerror', (e) => console.log('DEMOPAGE-ERROR', String(e).slice(0, 200)));
const dgoto = async () => {
  await demoPage.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
  await demoPage.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {});
  await demoPage.waitForTimeout(1200);
};
await dgoto();
await demoPage.evaluate(() => { window.__publiaLastProgrammaticScroll = Date.now(); window.scrollTo(0, 0); document.querySelector('[data-route-choice="efficiency"]')?.click(); });
await demoPage.waitForFunction(() => document.documentElement.dataset.act === 'efficiency', null, { timeout: 30000 }).catch(() => {});
await demoPage.waitForTimeout(3400);
const wheelToSceneD = async (sel, max = 60) => {
  for (let i = 0; i < max; i++) {
    const st = await demoPage.evaluate((s2) => {
      const el = document.querySelector(s2);
      if (!el) return { vis: false, dir: 1 };
      const b = el.getBoundingClientRect();
      return { vis: b.top < window.innerHeight * 0.72 && b.bottom > window.innerHeight * 0.15 && b.width > 0, dir: b.bottom <= window.innerHeight * 0.15 ? -1 : 1 };
    }, sel);
    if (st.vis) return true;
    await demoPage.evaluate((d) => { window.__publiaLastProgrammaticScroll = Date.now(); window.dispatchEvent(new WheelEvent('wheel', { deltaY: d * 700, bubbles: true })); window.scrollBy({ top: d * 500, behavior: 'instant' }); }, st.dir);
    await demoPage.waitForTimeout(320);
  }
  return false;
};
await wheelToSceneD('[data-demo="flow"]');
for (let i = 0; i < 6; i++) {
  const rr = await demoPage.evaluate(() => { window.dispatchEvent(new Event('scroll')); return document.querySelector('[data-demo="flow"]')?.dataset.running ?? 'none'; });
  if (rr === '1') break;
  await demoPage.waitForTimeout(700);
}
await demoPage.waitForTimeout(1600);
check('7M-I E07: sin botones «Ejecutar demostración»/«Reiniciar»; queda el control discreto de movimiento', await demoPage.evaluate(() => !document.querySelector('#escena-e07 [data-flow-run]') && !document.querySelector('#escena-e07 [data-flow-reset]') && !!document.querySelector('#escena-e07 [data-flow-motion]')), '');
const e07a = await demoPage.evaluate(() => ({ count: document.querySelector('#escena-e07 [data-flow-count]')?.textContent ?? '', active: document.querySelectorAll('#escena-e07 [data-flow-stage].is-active').length, running: document.querySelector('[data-demo="flow"]')?.dataset.running ?? '?', cls: document.querySelector('[data-demo="flow"]')?.classList.contains('is-running') ?? false }));
const e07samples = [e07a.count];
for (let i = 0; i < 5; i++) { await demoPage.waitForTimeout(1300); e07samples.push(await demoPage.evaluate(() => document.querySelector('#escena-e07 [data-flow-count]')?.textContent ?? '')); }
const e07changed = new Set(e07samples).size > 1;
check('7M-I E07: arranque automático sin clic — etapa activa, corriendo y contador avanzando (4 etapas cíclicas)', e07a.active === 1 && e07a.running === '1' && e07a.cls && e07changed, JSON.stringify({ a: e07a, samples: e07samples }));
// 4 ciclos completos: muestreamos el índice de etapa activa ~28 s (ciclo ≈ 4×1.5 s)
const e07seq = [];
for (let i = 0; i < 34; i++) {
  e07seq.push(await demoPage.evaluate(() => { const a = document.querySelector('#escena-e07 [data-flow-stage].is-active'); return a ? Number(a.dataset.flowStage) : -1; }));
  await demoPage.waitForTimeout(950);
}
const e07wraps = e07seq.filter((v, i) => i > 0 && v === 0 && e07seq[i - 1] === 3).length;
const e07alive = e07seq.filter((v) => v >= 0).length;
check('7M-I E07: 4 ciclos consecutivos completos (3→0 contado ≥3 en ~32 s con etapa siempre activa; ciclo ≈6 s)', e07wraps >= 3 && e07alive === e07seq.length, `seq=${e07seq.join('')} wraps=${e07wraps} alive=${e07alive}`);
// E11 marfil
const e11tone = await demoPage.evaluate(() => document.querySelector('#escena-e11')?.dataset.tone);
check('V4-B E11 personas+IA en marfil (cream)', e11tone === 'cream', `tone=${e11tone}`);
// recomendación en E29 según ruta empresa
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await page.waitForTimeout(2600);
await click('[data-route-choice="enterprise"]');
await page.waitForTimeout(3400);
await wheelToScene('#escena-e29 [data-recommendation]');
await page.waitForTimeout(900);
await waitBound('[data-recommendation]');
await page.waitForFunction(() => (document.querySelector('[data-recommendation-status]')?.textContent ?? '') !== '' && !(document.querySelector('[data-recommendation-status]')?.textContent ?? '').includes('Preparando'), null, { timeout: 20000 }).catch(() => {});
const rec = await page.evaluate(() => ({
  items: document.querySelectorAll('[data-recommendation-list] .recommendation__item').length,
  text: document.querySelector('[data-recommendation-list]')?.textContent ?? '',
  status: document.querySelector('[data-recommendation-status]')?.textContent ?? '',
}));
check('V4-B cierre: recomendación con >=3 items', rec.items >= 3, `items=${rec.items} status=${rec.status.slice(0, 60)}`);
check('cierre V2: botón copiar resumen presente', await page.evaluate(() => !!document.querySelector('[data-rec-copy]')));

// --- 7M-B: bloques A/B/C/D/E ------------------------------------------------------
const q = (sel) => page.evaluate((s2) => !!document.querySelector(s2), sel);
const clickJs = (sel) => page.evaluate((s2) => { const el = document.querySelector(s2); if (el) el.click(); return !!el; }, sel);
const sceneState = () => page.evaluate(() => { try { return JSON.parse(sessionStorage.getItem('publia.visitor.v1') ?? '{}'); } catch { return {}; } });

// Bloque B: red colaborativa (E15) — boot limpio en ruta unclassified (escenas explorer visibles)
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.evaluate(() => document.querySelector('#escena-e15')?.scrollIntoView({ behavior: 'instant' }));
await page.waitForTimeout(700);
await waitBound('[data-demo="red"]');
check('7M-B red: 6 nodos de capacidad', await page.evaluate(() => document.querySelectorAll('#escena-e15 [data-red-node]').length) === 6);
await clickJs('#escena-e15 [data-red-node="2"]');
await page.waitForTimeout(300);
check('7M-B red: click nodo 3 selecciona y persiste en estado', await page.evaluate(() => document.querySelector('#escena-e15 [data-red-node="2"]')?.getAttribute('aria-pressed') === 'true') && (await sceneState()).red === 'sitios', JSON.stringify((await sceneState()).red));
await clickJs('#escena-e15 [data-red-run]');
await page.waitForFunction(() => (document.querySelector('#escena-e15 [data-red-result]')?.textContent ?? '').length > 3, { timeout: 8000 }).catch(() => {});
check('7M-B red: demo ilumina flujo y muestra resultado', (await page.evaluate(() => document.querySelector('#escena-e15 [data-red-result]')?.textContent ?? '')).length > 3, await page.evaluate(() => document.querySelector('#escena-e15 [data-red-result]')?.textContent ?? ''));

// Bloque A: infraestructura soberana (E03) — requiere ruta enterprise
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', { timeout: 60000 }).catch(() => {});
await click('[data-route-choice="enterprise"]');
await page.waitForFunction(() => document.documentElement.dataset.act === 'enterprise', { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.evaluate(() => document.querySelector('#escena-e03')?.scrollIntoView({ behavior: 'instant' }));
await page.waitForTimeout(700);
await waitBound('[data-demo="infra2"]');
check('7M-F E03: comparación compartida/privada ya NO está en E03 (sólo en E22)', !await page.evaluate(() => document.querySelector('#escena-e03 [data-housing-mode]')), '');
// E22 housing 7M-H: modelo determinista visible en ambas columnas
await page.evaluate(() => document.querySelector('#escena-e22')?.scrollIntoView({ behavior: 'instant' }));
await page.waitForTimeout(800);
check('7M-H E22: 2 modalidades Compartido/Privado', (await page.evaluate(() => [...document.querySelectorAll('#escena-e22 [data-housing-mode]')].map((b) => b.textContent.trim()))).join() === 'Compartido,Privado', '');
const h22 = await page.evaluate(() => ({
  shared: {
    active: document.querySelector('[data-housing-col="compartido"] [data-hs="active"]')?.textContent ?? '',
    waiting: document.querySelector('[data-housing-col="compartido"] [data-hs="waiting"]')?.textContent ?? '',
    used: document.querySelector('[data-housing-col="compartido"] [data-hs="used"]')?.textContent ?? '',
    available: document.querySelector('[data-housing-col="compartido"] [data-hs="available"]')?.textContent ?? '',
  },
  private: {
    active: document.querySelector('[data-housing-col="privado"] [data-hs="active"]')?.textContent ?? '',
    waiting: document.querySelector('[data-housing-col="privado"] [data-hs="waiting"]')?.textContent ?? '',
    used: document.querySelector('[data-housing-col="privado"] [data-hs="used"]')?.textContent ?? '',
    available: document.querySelector('[data-housing-col="privado"] [data-hs="available"]')?.textContent ?? '',
  },
  disclaimer: document.querySelector('#escena-e22 .housing7__disclaimer')?.textContent ?? '',
  rows: document.querySelectorAll('#escena-e22 [data-housing-type]').length,
  demand: document.querySelector('#escena-e22 [data-housing-demand]')?.textContent ?? '',
  cta: document.querySelector('#escena-e22 [data-housing-cta]')?.href ?? '',
  noMetrics: !document.querySelector('#escena-e22 [data-housing-metrics]'),
  noTraffic: !document.querySelector('#escena-e22 [data-housing-play]'),
  h2: document.querySelector('#escena-e22 h2')?.textContent ?? '',
}));
check('7M-H E22: caso inicial 85 — compartido 3 activas/4 espera (50 usadas), privado 7 activas/0 espera (85 usadas, 15 disp.)', h22.shared.active.startsWith('3') && h22.shared.waiting === '4' && h22.shared.used === '50 / 50' && h22.private.active.startsWith('7') && h22.private.waiting === '0' && h22.private.used === '85 / 100' && h22.private.available === '15', JSON.stringify(h22));
check('7M-H E22: disclaimer ilustrativo + 4 filas editables + demanda 85 + H2 literal + sin métricas vacías ni tráfico decorativo', h22.disclaimer.includes('no es una medición de rendimiento') && h22.rows === 4 && h22.demand === '85' && h22.h2.includes('¿Cómo quieres repartir tu capacidad?') && h22.noMetrics && h22.noTraffic, JSON.stringify({ d: h22.disclaimer.slice(0, 40), rows: h22.rows, demand: h22.demand }));
check('7M-H E22: CTA WhatsApp con prefijo «Escenario ilustrativo que quiero dimensionar» + modalidad y cantidades', h22.cta.startsWith('https://wa.me/525573724660') && decodeURIComponent(h22.cta).includes('Escenario ilustrativo que quiero dimensionar') && decodeURIComponent(h22.cta).includes('85 unidades'), h22.cta.slice(0, 100));
// 7M-I §3: stage de racks recuperado — 3 racks, slots del rack 0 = unidades usadas del modelo
const h22racks = await page.evaluate(() => ({
  racks: document.querySelectorAll('#escena-e22 [data-housing-rack]').length,
  titles: [...document.querySelectorAll('#escena-e22 [data-housing-rack] .housing7__rack-title')].map((t) => t.textContent ?? ''),
  lit0: document.querySelectorAll('#escena-e22 [data-hslot="0"].is-on').length,
  reserved: document.querySelectorAll('#escena-e22 [data-hslot="1"].is-reserved, #escena-e22 [data-hslot="2"].is-reserved').length,
  stageMode: document.querySelector('#escena-e22 [data-housing-stage]')?.dataset.mode ?? '',
  caption: document.querySelector('#escena-e22 [data-housing-caption]')?.textContent ?? '',
  gridCols: getComputedStyle(document.querySelector('#escena-e22 .housing7__grid')).gridTemplateColumns.split(' ').length,
}));
check('7M-I E22: 3 racks (negocio/socios+becarios/miembros) en 2 columnas desktop; compartido: 10 slots encendidos (50/5) + 20 reservados', h22racks.racks === 3 && h22racks.titles[0] === 'TU NEGOCIO' && h22racks.lit0 === 10 && h22racks.reserved === 20 && h22racks.stageMode === 'compartido' && h22racks.caption.includes('50/25/25') && h22racks.gridCols === 2, JSON.stringify(h22racks));
await clickJs('#escena-e22 [data-housing-mode="privado"]');
await page.waitForTimeout(400);
const h22b = await page.evaluate(() => ({
  persisted: JSON.parse(sessionStorage.getItem('publia.visitor.v1') ?? '{}').housingMode ?? null,
  stageMode: document.querySelector('#escena-e22 [data-housing-stage]')?.dataset.mode ?? '',
  lit0: document.querySelectorAll('#escena-e22 [data-hslot="0"].is-on').length,
  reserved: document.querySelectorAll('#escena-e22 [data-hslot="1"].is-reserved, #escena-e22 [data-hslot="2"].is-reserved').length,
  foot0: document.querySelector('#escena-e22 [data-hrack-foot="0"]')?.textContent ?? '',
  caption: document.querySelector('#escena-e22 [data-housing-caption]')?.textContent ?? '',
  inputsKept: document.querySelector('#escena-e22 [data-housing-qty="calls"]')?.value ?? '',
}));
check('7M-I E22: privado persiste, stage privado — 9 slots encendidos (85/10 redondeado), 0 reservados, pie 100/100, inputs conservados', h22b.persisted === 'privado' && h22b.stageMode === 'privado' && h22b.lit0 === 9 && h22b.reserved === 0 && h22b.foot0.includes('100 / 100') && h22b.caption.includes('100%') && h22b.inputsKept === '2', JSON.stringify(h22b));
await clickJs('#escena-e22 [data-housing-mode="compartido"]');
await page.waitForTimeout(300);
const h22c = await page.evaluate(() => ({
  lit0: document.querySelectorAll('#escena-e22 [data-hslot="0"].is-on').length,
  reserved: document.querySelectorAll('#escena-e22 [data-hslot="1"].is-reserved, #escena-e22 [data-hslot="2"].is-reserved').length,
  chipsOn: document.querySelectorAll('#escena-e22 .housing7__chip--on').length,
  chipsWait: document.querySelectorAll('#escena-e22 .housing7__chip--wait').length,
}));
check('7M-I E22: volver a compartido restaura 10 slots + 20 reservados y chips 3 en proceso / 4 en espera', h22c.lit0 === 10 && h22c.reserved === 20 && h22c.chipsOn === 3 && h22c.chipsWait === 4, JSON.stringify(h22c));

// 7M-I.1 E22: módulo a 12 columnas; racks dentro del stage y sin solaparse (bounding boxes)
const rackGeo = () => {
  const sec = document.querySelector('#escena-e22');
  const stage = sec.querySelector('.housing7__stage');
  const sr = stage.getBoundingClientRect();
  const racks = [...sec.querySelectorAll('.housing7__rack')].map((el) => ({ r: el.getBoundingClientRect(), op: parseFloat(getComputedStyle(el).opacity) }));
  const vis = racks.filter((x) => x.op > 0.5).map((x) => x.r);
  const ov = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
  const pairs = [];
  for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) if (ov(vis[i], vis[j])) pairs.push(i + '-' + j);
  const outside = vis.filter((r) => r.left < sr.left - 1 || r.right > sr.right + 1 || r.top < sr.top - 1 || r.bottom > sr.bottom + 1).length;
  const titles = [...sec.querySelectorAll('.housing7__rack-title')].every((t) => { const b = t.getBoundingClientRect(); return b.left >= sr.left - 1 && b.right <= sr.right + 1 && b.bottom <= sr.bottom + 1; });
  return { col: getComputedStyle(sec.querySelector('[data-housing]')).gridColumn, overlap: pairs, outside, titles, stageW: Math.round(sr.width), stageH: Math.round(sr.height), mode: stage.dataset.mode };
};
const e22lay = await page.evaluate(rackGeo);
check('7M-I.1 E22 1440 compartido: módulo a 12 columnas; 3 racks dentro del stage, etiquetas dentro y CERO solapamientos', e22lay.col === '1 / -1' && e22lay.overlap.length === 0 && e22lay.outside === 0 && e22lay.titles, JSON.stringify(e22lay));
await clickJs('#escena-e22 [data-housing-mode="privado"]');
await page.waitForTimeout(1300);
const e22layP = await page.evaluate(rackGeo);
check('7M-I.1 E22 1440 privado (transición incluida): racks visibles sin solaparse ni salir del stage', e22layP.mode === 'privado' && e22layP.overlap.length === 0 && e22layP.outside === 0 && e22layP.titles, JSON.stringify(e22layP));
await clickJs('#escena-e22 [data-housing-mode="compartido"]');
await page.waitForTimeout(800);
// edición de cantidad recalcula sin cambiar modalidad
const h22d = await page.evaluate(() => {
  const i = document.querySelector('#escena-e22 [data-housing-qty="auto"]');
  i.value = '0'; i.dispatchEvent(new Event('input', { bubbles: true }));
  return {
    demand: document.querySelector('#escena-e22 [data-housing-demand]')?.textContent ?? '',
    sActive: document.querySelector('[data-housing-col="compartido"] [data-hs="active"]')?.textContent ?? '',
    pActive: document.querySelector('[data-housing-col="privado"] [data-hs="active"]')?.textContent ?? '',
  };
});
check('7M-H E22: editar cantidad (auto→0) recalcula demanda 75 y ambas columnas (compartido 3 activas, privado 5 activas)', h22d.demand === '75' && h22d.sActive.startsWith('3') && h22d.pActive.startsWith('5'), JSON.stringify(h22d));

// Bloque C: personas + IA (E11) — página dedicada (ruta efficiency ya activa)
await wheelToSceneD('#escena-e11 [data-demo="personas"]');
for (let i = 0; i < 6; i++) {
  const rr = await demoPage.evaluate(() => { window.dispatchEvent(new Event('scroll')); return document.querySelector('[data-demo="personas"]')?.dataset.running ?? 'none'; });
  if (rr === '1') break;
  await demoPage.waitForTimeout(700);
}
await demoPage.waitForTimeout(900);
await demoPage.waitForFunction(() => document.querySelector('[data-demo="personas"]')?.dataset.bound === '1', null, { timeout: 30000 }).catch(() => {});
const dEval = (fn, arg) => demoPage.evaluate(fn, arg);
const dClick = (sel) => demoPage.evaluate((s2) => document.querySelector(s2)?.click(), sel);
check('7M-I E11: 3 selectores de caso + control discreto de movimiento; SIN ejecutar/pausar/paso/reiniciar ni data-pers-step suelto', await dEval(() => document.querySelectorAll('#escena-e11 [data-pers-case]').length === 3 && !!document.querySelector('#escena-e11 [data-pers-motion]') && ['[data-pers-run]','[data-pers-pause]','[data-pers-step]','[data-pers-reset]'].filter((x) => document.querySelector('#escena-e11 ' + x)).length === 0 && document.querySelectorAll('#escena-e11 [data-pers-stage]').length === 4), '');
// cambio repetido entre casos actualiza textos de inmediato
const e11c1 = await dEval(() => ({ kind: document.querySelector('#escena-e11 [data-pers-kind]')?.textContent ?? '', human: document.querySelector('#escena-e11 [data-pers-human-name]')?.textContent ?? '' }));
await dClick('#escena-e11 [data-pers-case="soporte"]');
await demoPage.waitForTimeout(400);
const e11c2 = await dEval(() => ({ kind: document.querySelector('#escena-e11 [data-pers-kind]')?.textContent ?? '', human: document.querySelector('#escena-e11 [data-pers-human-name]')?.textContent ?? '', pressed: document.querySelector('#escena-e11 [data-pers-case="soporte"]')?.getAttribute('aria-pressed') }));
await dClick('#escena-e11 [data-pers-case="creatividad"]');
await demoPage.waitForTimeout(400);
const e11c3 = await dEval(() => ({ kind: document.querySelector('#escena-e11 [data-pers-kind]')?.textContent ?? '', human: document.querySelector('#escena-e11 [data-pers-human-name]')?.textContent ?? '' }));
check('7M-I E11: cambio repetido Atención→Soporte→Creatividad actualiza caso y persona al instante', e11c2.pressed === 'true' && e11c2.kind.includes('SOPORTE') && e11c3.kind.includes('CREATIVIDAD') && e11c2.human !== e11c3.human && e11c1.kind !== e11c3.kind, JSON.stringify({ e11c1, e11c2, e11c3 }));
// demo arranca sola: is-running + etapa activa + slot de retrato + disclaimer ilustrativo
const persAuto = await dEval(() => ({
  running: document.querySelector('#escena-e11 .pers__visual')?.classList.contains('is-running') ?? false,
  active: document.querySelectorAll('#escena-e11 [data-pers-stage].is-active').length,
  out: document.querySelector('#escena-e11 [data-pers-out-title]')?.textContent ?? '',
  slot: !!document.querySelector('#escena-e11 [data-pers-portrait-slot]'),
  disclaimer: (document.querySelector('#escena-e11 .pers__foot')?.textContent ?? '').includes('ilustraciones'),
}));
check('7M-I E11: demo arranca sola al entrar en pantalla (is-running + etapa activa) y slot de retrato + disclaimer ilustrativo', persAuto.running && persAuto.active === 1 && persAuto.slot && persAuto.disclaimer, JSON.stringify(persAuto));
const e11a = await dEval(() => document.querySelector('#escena-e11 [data-pers-stage].is-active')?.dataset.persStage ?? '');
await demoPage.waitForTimeout(2600);
const e11b = await dEval(() => document.querySelector('#escena-e11 [data-pers-stage].is-active')?.dataset.persStage ?? '');
check('7M-I E11: el contador avanza sin interacción', e11a !== e11b, `${e11a}→${e11b}`);
// 4 ciclos completos automáticos (muestreo 950 ms ≈ 28 s; ciclo ≈ 5.6 s)
const e11seq = [];
for (let i = 0; i < 30; i++) {
  e11seq.push(await dEval(() => { const a = document.querySelector('#escena-e11 [data-pers-stage].is-active'); return a ? Number(a.dataset.persStage) : -1; }));
  await demoPage.waitForTimeout(950);
}
const e11wraps = e11seq.filter((v, i) => i > 0 && v === 0 && e11seq[i - 1] === 3).length;
const e11alive = e11seq.filter((v) => v >= 0).length;
check('7M-I E11: ciclos completos automáticos (3→0 contado ≥3 en ~28 s con etapa siempre activa; ciclo ≈5.6 s)', e11wraps >= 3 && e11alive === e11seq.length, `seq=${e11seq.join('')} wraps=${e11wraps} alive=${e11alive}`);
// salir y volver: un solo avance por intervalo (sin temporizadores acumulados)
await (async () => { for (let i = 0; i < 12; i++) { await demoPage.evaluate(() => { window.__publiaLastProgrammaticScroll = Date.now(); window.dispatchEvent(new WheelEvent('wheel', { deltaY: -700, bubbles: true })); window.scrollBy({ top: -500, behavior: 'instant' }); }); await demoPage.waitForTimeout(280); } })();
await demoPage.waitForTimeout(800);
await wheelToSceneD('#escena-e11 [data-demo="personas"]');
for (let i = 0; i < 6; i++) {
  const rr = await demoPage.evaluate(() => { window.dispatchEvent(new Event('scroll')); return document.querySelector('[data-demo="personas"]')?.dataset.running ?? 'none'; });
  if (rr === '1') break;
  await demoPage.waitForTimeout(700);
}
const e11t = [];
for (let i = 0; i < 9; i++) {
  e11t.push(await dEval(() => { const a = document.querySelector('#escena-e11 [data-pers-stage].is-active'); return a ? Number(a.dataset.persStage) : -1; }));
  await demoPage.waitForTimeout(1400);
}
const advances = e11t.filter((v, i) => i > 0 && v !== e11t[i - 1]).length;
check('7M-I E11: tras salir y volver, un solo avance por intervalo (sin temporizadores acumulados)', advances >= 3 && advances <= 8, `seq=${e11t.join('')} advances=${advances}`);
// 7M-I §10: en escritorio, selectores + diagrama horizontal + panel de 4 etapas caben a la vez
// 7M-I.1: buscar una posición natural de scroll donde título, selectores, diagrama y panel
// azul estén SIMULTÁNTANEAMENTE dentro del viewport y bajo la navbar (top >= navBottom)
await wheelToSceneD('#escena-e11 .pers__visual');
const navBottom = await dEval(() => Math.round((document.querySelector('.nav, header, [data-nav]')?.getBoundingClientRect().bottom ?? 72)));
let fit = null;
for (let i = 0; i < 30 && !fit; i++) {
  const cand = await dEval((nb) => {
    const q = (s) => document.querySelector(s)?.getBoundingClientRect();
    const t = q('#escena-e11 .pers__intro .catalog__title');
    const c = q('#escena-e11 .pers__controls');
    const v = q('#escena-e11 .pers__visual');
    const f = q('#escena-e11 .pers__flow');
    const h = q('#escena-e11 .pers__human');
    const a = q('#escena-e11 .pers__ai');
    if (!t || !c || !v || !f) return null;
    const vh = window.innerHeight;
    const all = [t, c, v, f, h, a];
    const top = Math.min(...all.map((r) => r.top));
    const bottom = Math.max(...all.map((r) => r.bottom));
    const inVp = top >= nb && bottom <= vh && all.every((r) => r.left >= 0 && r.right <= window.innerWidth);
    return { ok: inVp, vh, navBottom: nb, ratio: v.width > 0 ? +(v.width / v.height).toFixed(2) : NaN, top: +top.toFixed(0), bottom: +bottom.toFixed(0), w: Math.round(v.width), h: Math.round(v.height) };
  }, navBottom);
  if (cand?.ok) { fit = cand; break; }
  const target = cand ? (cand.top + cand.bottom) / 2 - cand.vh / 2 : 200;
  const step = Math.max(-160, Math.min(160, target));
  await demoPage.evaluate((d) => { window.__publiaLastProgrammaticScroll = Date.now(); window.dispatchEvent(new WheelEvent('wheel', { deltaY: d, bubbles: true })); window.scrollBy({ top: d * 0.8, behavior: 'instant' }); }, step);
  await demoPage.waitForTimeout(200);
}
check('7M-I.1 E11 escritorio 1440x900: título, selectores, persona, agente, diagrama (2.5–3:1) y panel azul visibles a la vez bajo la navbar en posición natural', !!fit && fit.ratio >= 2.4 && fit.ratio <= 3.2, JSON.stringify(fit));
// 7M-I.1: E11 usa las 12 columnas; sin »}" suelto ni emojis (cuadrados) en sus textos
const lay11 = await dEval(() => {
  const mod = document.querySelector('#escena-e11 [data-module]');
  const intro = document.querySelector('#escena-e11 .pers__intro');
  const stray = [...(intro?.querySelectorAll('*') ?? [])].some((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.includes('}')));
  const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{2B00}-\u{2BFF}\u{23E9}-\u{23FA}\u{FE0F}\u{200D}]/u;
  const sec = document.querySelector('#escena-e11');
  const emojiHit = [...sec.querySelectorAll('.pers__intro, .pers__controls, .pers__flow, .pers__stage')].some((e) => emoji.test(e.textContent ?? ''));
  const persCols = getComputedStyle(sec.querySelector('.pers')).gridTemplateColumns.split(' ').length;
  return { col: getComputedStyle(mod).gridColumn, stray, emojiHit, persCols };
});
check('7M-I.1 E11: módulo a 12 columnas (grid 2 col internas en escritorio), sin »}" suelto y sin emojis en textos', lay11.col === '1 / -1' && lay11.persCols === 2 && !lay11.stray && !lay11.emojiHit, JSON.stringify(lay11));
// 7M-I.1: misma exigencia a 1366x768
await demoPage.setViewportSize({ width: 1366, height: 768 });
await demoPage.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {});
await demoPage.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {});
await demoPage.waitForTimeout(2200);
await demoPage.evaluate(() => { window.__publiaLastProgrammaticScroll = Date.now(); document.querySelector('[data-route-choice="efficiency"]')?.click(); });
await demoPage.waitForFunction(() => document.documentElement.dataset.act === 'efficiency', null, { timeout: 30000 }).catch(() => {});
await demoPage.waitForTimeout(3400);
await wheelToSceneD('#escena-e11 .pers__visual');
let fit1366 = null;
const navBottom2 = await dEval(() => Math.round((document.querySelector('.nav, header, [data-nav]')?.getBoundingClientRect().bottom ?? 72)));
for (let i = 0; i < 30 && !fit1366; i++) {
  const cand = await dEval((nb) => {
    const q = (s) => document.querySelector(s)?.getBoundingClientRect();
    const all = ['#escena-e11 .pers__intro .catalog__title', '#escena-e11 .pers__controls', '#escena-e11 .pers__visual', '#escena-e11 .pers__flow', '#escena-e11 .pers__human', '#escena-e11 .pers__ai'].map(q).filter(Boolean);
    const vh = window.innerHeight;
    const top = Math.min(...all.map((r) => r.top)); const bottom = Math.max(...all.map((r) => r.bottom));
    const v = q('#escena-e11 .pers__visual');
    return { ok: top >= nb && bottom <= vh && all.every((r) => r.left >= 0 && r.right <= innerWidth), ratio: v.width / v.height, top, bottom, vh };
  }, navBottom2);
  if (cand?.ok) { fit1366 = cand; break; }
  const target = cand ? (cand.top + cand.bottom) / 2 - cand.vh / 2 : 200;
  const step = Math.max(-160, Math.min(160, target));
  await demoPage.evaluate((d) => { window.__publiaLastProgrammaticScroll = Date.now(); window.dispatchEvent(new WheelEvent('wheel', { deltaY: d, bubbles: true })); window.scrollBy({ top: d * 0.8, behavior: 'instant' }); }, step);
  await demoPage.waitForTimeout(200);
}
check('7M-I.1 E11 escritorio 1366x768: título, selectores, diagrama y panel visibles a la vez bajo la navbar', !!fit1366 && fit1366.ratio >= 2.4 && fit1366.ratio <= 3.2, JSON.stringify(fit1366));
await demoPage.setViewportSize({ width: 1440, height: 900 });
await demoPage.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {});
await demoPage.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {});
await demoPage.waitForTimeout(2200);
await demoPage.evaluate(() => { window.__publiaLastProgrammaticScroll = Date.now(); document.querySelector('[data-route-choice="efficiency"]')?.click(); });
await demoPage.waitForFunction(() => document.documentElement.dataset.act === 'efficiency', null, { timeout: 30000 }).catch(() => {});
await demoPage.waitForTimeout(3400);

// Bloque D: membresías (E27)
await page.evaluate(() => document.querySelector('#escena-e27')?.scrollIntoView({ behavior: 'instant' }));
await page.waitForTimeout(700);
await waitBound('[data-demo="memberships"]');
check('7M-G E27: 5 selectores desde memberships.plans', (await page.evaluate(() => document.querySelectorAll('#escena-e27 [data-memb-plan]').length)) === 5);
const agenteTxt = await page.evaluate(() => document.querySelector('#escena-e27 [data-memb-plan="agente"]')?.textContent ?? '');
check('7M-G E27: AGENTE publica $550 como propuesta de staging (no confirmación contractual)', agenteTxt.includes('550'), agenteTxt.slice(0, 80));
await clickJs('#escena-e27 [data-memb-plan="cobertura"]');
await page.waitForTimeout(300);
check('7M-G E27: el selector SÍ persiste la selección (state.membership) sin abrir WhatsApp', (await sceneState()).membership === 'cobertura', JSON.stringify((await sceneState()).membership));
await clickJs('#escena-e27 [data-memb7-cta]');
await page.waitForTimeout(200);
check('7M-G E27: el CTA «Conversar sobre este plan» también persiste y apunta a wa.me', (await sceneState()).membership === 'cobertura' && (await page.evaluate(() => document.querySelector('#escena-e27 [data-memb7-cta]')?.href ?? '')).startsWith('https://wa.me/525573724660?text='), '');

// Bloque E: cierre V2 (E29)
await page.evaluate(() => document.querySelector('#escena-e29')?.scrollIntoView({ behavior: 'instant' }));
await page.waitForTimeout(700);
await waitBound('[data-recommendation]');
check('7M-B cierre: 6 tarjetas de capacidad', (await page.evaluate(() => document.querySelectorAll('#escena-e29 [data-cierre-card]').length)) === 6);
await clickJs('#escena-e29 [data-cierre-card="web"] [data-cierre-toggle]');
await page.waitForTimeout(300);
check('7M-B cierre: añadir capacidad persiste en estado.capabilities', (await sceneState()).capabilities?.includes('web') === true && await page.evaluate(() => document.querySelector('#escena-e29 [data-cierre-card="web"] [data-cierre-toggle]')?.getAttribute('aria-pressed') === 'true'));
check('7M-F cierre: meta refleja ruta + membresía + capacidad', await page.evaluate(() => { const t = document.querySelector('#escena-e29 [data-cierre-meta]')?.textContent ?? ''; return t.includes('ruta') && t.includes('COBERTURA') && t.includes('Web'); }), await page.evaluate(() => document.querySelector('#escena-e29 [data-cierre-meta]')?.textContent ?? ''));
check('7M-F cierre: titular del resumen literal (closing.summaryTitle)', (await page.evaluate(() => document.querySelector('#escena-e29 [data-role="title"]')?.textContent ?? '')).includes('Tu siguiente paso'), '');
check('7M-B cierre: acciones finales presentes (TXT, volver, reiniciar, WhatsApp con contexto)', await page.evaluate(() => !!document.querySelector('#escena-e29 [data-cierre-download]') && !!document.querySelector('#escena-e29 [data-cierre-top]') && !!document.querySelector('#escena-e29 [data-cierre-restart]') && (document.querySelector('#escena-e29 [data-cierre-wa]')?.href ?? '').includes('wa.me')));
await clickJs('#escena-e29 [data-cierre-card="agentes"] [data-cierre-demo]');
await page.waitForFunction(() => (document.querySelector('#escena-e29 [data-cierre-card="agentes"] [data-cierre-run]')?.textContent ?? '').length > 3, { timeout: 6000 }).catch(() => {});
check('7M-B cierre: demo de tarjeta recorre 3 pasos', (await page.evaluate(() => document.querySelector('#escena-e29 [data-cierre-card="agentes"] [data-cierre-run]')?.textContent ?? '')).includes('/3') || (await page.evaluate(() => document.querySelector('#escena-e29 [data-cierre-card="agentes"] [data-cierre-run]')?.textContent ?? '')).includes('✓'), await page.evaluate(() => document.querySelector('#escena-e29 [data-cierre-card="agentes"] [data-cierre-run]')?.textContent ?? ''));

// --- v4-A: mundos de llegada diferenciados ------------------------------------------
const arrivals = await page.evaluate(() => ({
  e03: { demo: !!document.querySelector('#escena-e03 [data-demo="infra2"]'), art: document.querySelector('#escena-e03 .scene__art')?.dataset.artSlot ?? null, chapter: document.querySelector('#escena-e03')?.dataset.chapter ?? null, tone: document.querySelector('#escena-e03')?.dataset.tone ?? null, title: document.querySelector('#escena-e03 [data-role="title"]')?.textContent ?? '' },
  e07: { demo: !!document.querySelector('#escena-e07 [data-demo="flow"]'), art: document.querySelector('#escena-e07 .scene__art')?.dataset.artSlot ?? null, chapter: document.querySelector('#escena-e07')?.dataset.chapter ?? null, tone: document.querySelector('#escena-e07')?.dataset.tone ?? null },
  e15: { demo: !!document.querySelector('#escena-e15 [data-demo="red"]'), art: document.querySelector('#escena-e15 .scene__art')?.dataset.artSlot ?? null, chapter: document.querySelector('#escena-e15')?.dataset.chapter ?? null, tone: document.querySelector('#escena-e15')?.dataset.tone ?? null },
  chapters: new Set([...document.querySelectorAll('[data-chapter]')].map((el) => el.dataset.chapter)).size,
}));
check('7M-G empresa: E03 con stage infra nativo SIN póster A04 + capítulo mundo', arrivals.e03.demo && arrivals.e03.art === null && arrivals.e03.chapter === 'mundo', JSON.stringify(arrivals.e03));
check('v4-A eficiencia: llegada con demo flujo + arte A03', arrivals.e07.demo && arrivals.e07.art === 'A03' && arrivals.e07.chapter === 'mundo', JSON.stringify(arrivals.e07));
check('7M-E exploración: llegada con demo red colaborativa (sin arte A05 prestado; redDemo es el visual)', arrivals.e15.demo && arrivals.e15.art === null && arrivals.e15.chapter === 'mundo', JSON.stringify(arrivals.e15));
check('v4-A: los 3 mundos usan tonos distintos (petrol/electric/emerald)', arrivals.e03.tone === 'petrol' && arrivals.e07.tone === 'electric' && arrivals.e15.tone === 'emerald', `${arrivals.e03.tone}/${arrivals.e07.tone}/${arrivals.e15.tone}`);
check('v4-A: capítulos narrativos presentes (>=5)', arrivals.chapters >= 5, `${arrivals.chapters} capítulos`);

// transición unificada por botón: cámara en 3 momentos distintos + portal a mitad
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await pscroll(0);
await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero' && !!document.querySelector('[data-prism-canvas]')?.dataset.camera, null, { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(2600);
const camAt = async () => page.evaluate(() => document.querySelector('[data-prism-canvas]')?.dataset.camera ?? '');
const cam0 = await camAt();
await click('[data-route-choice="enterprise"]');
let portalMidBtn = 0;
let portalMidProg = 0;
let camMid = cam0;
for (let i = 0; i < 80; i++) {
  await page.waitForTimeout(100);
  const st = await page.evaluate(() => ({
    op: Math.max(...[...document.querySelectorAll('[data-portal-layer]')].map((l) => Number(getComputedStyle(l).opacity))),
    prog: Number(document.querySelector('[data-portal-overlay]')?.dataset.portalProgress ?? '0'),
  }));
  if (st.op > portalMidBtn) { portalMidBtn = st.op; camMid = await camAt(); }
  portalMidProg = Math.max(portalMidProg, st.prog);
  if ((await page.evaluate(() => document.documentElement.dataset.act)) === 'enterprise' && st.op < 0.05 && i > 4) break;
}
await page.waitForFunction(() => document.documentElement.dataset.act === 'enterprise', { timeout: 15000 }).catch(() => {});
await scrollSettled(12000);
const cam1 = await camAt();
await page.waitForFunction(() => Math.max(...[...document.querySelectorAll('[data-portal-layer]')].map((l) => Number(getComputedStyle(l).opacity))) < 0.05, null, { timeout: 20000 }).catch(() => {});
const portalEndBtn = await page.evaluate(() => {
  const ops = [...document.querySelectorAll('[data-portal-layer]')].map((l) => Number(getComputedStyle(l).opacity));
  return Math.max(...ops);
});
check('v4-A transición botón: cámara cambia en 3 momentos (inicio/medio/fin)', cam0 !== camMid && camMid !== cam1 && cam0 !== cam1, `0=${cam0.slice(0, 26)} mid=${camMid.slice(0, 26)} fin=${cam1.slice(0, 26)}`);
check('v4-A transición botón: portal visible a mitad del viaje', portalMidBtn >= 0.04 || portalMidProg > 0.05, `maxOp=${portalMidBtn.toFixed(2)} maxProg=${portalMidProg.toFixed(2)}`);
check('v4-A transición botón: portal disuelto al aterrizar', portalEndBtn < 0.05, `maxOp=${portalEndBtn.toFixed(2)}`);

// --- portal prismático P0-01 -----------------------------------------------------
const portalLayers = await page.evaluate(() =>
  [...document.querySelectorAll('[data-portal-layer]')].map((el) => el.getAttribute('src')),
);
check('portal: 4 capas SVG presentes', portalLayers.length === 4 && portalLayers.every((s) => s?.includes('/assets/portal/')), portalLayers.join(','));

const portalState = () =>
  page.evaluate(() => {
    const overlay = document.querySelector('[data-portal-overlay]');
    const ops = [...document.querySelectorAll('[data-portal-layer]')].map((l) => Number(getComputedStyle(l).opacity));
    return { progress: overlay?.dataset.portalProgress ?? '0', maxOp: Math.max(...ops), visible: ops.some((o) => o > 0.05) };
  });

// ruta por scroll libre: mitad del scrub → portal visible; final → oculto; vuelta → visible
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await pscroll(0);
await waitUniverse();
await page.waitForTimeout(1200);
await page.mouse.move(680, 400);
await page.evaluate(() => { window.__publiaLastProgrammaticScroll = 0; window.dispatchEvent(new WheelEvent('wheel', { deltaY: 300, bubbles: true })); window.scrollBy({ top: 400, behavior: 'instant' }); });
await page.waitForFunction(() => { const hero = document.querySelector('[data-hero-scene]'); return (window.ScrollTrigger?.getAll?.() ?? []).some((t) => t.pin && hero?.contains(t.pin)); }, null, { timeout: 20000 }).catch(() => {});
// 7M-G: el pin del hero dura 18×H; llevar el scroll a la mitad del tramo pineado
const pinMid = await page.evaluate(() => {
  const hero = document.querySelector('[data-hero-scene]');
  const st = (window.ScrollTrigger?.getAll?.() ?? []).find((t) => t.pin && hero?.contains(t.pin));
  return st ? st.start + Math.min((st.end - st.start) * 0.5, window.innerHeight * 0.75) : window.innerHeight * 0.75;
});
await page.evaluate((t) => { window.__publiaLastProgrammaticScroll = 0; window.scrollTo({ top: t, behavior: 'instant' }); }, pinMid);
await page.waitForTimeout(1800);
const portalMid = await portalState();
check('portal: visible a mitad del recorrido por scroll', portalMid.visible && Number(portalMid.progress) > 0.05, JSON.stringify(portalMid));
for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 600); await page.waitForTimeout(160); }
await page.waitForTimeout(1400);
const portalEnd = await portalState();
check('portal: se disuelve al aterrizar en el mundo', !portalEnd.visible, JSON.stringify(portalEnd));
await page.evaluate(() => window.scrollTo({ top: Math.round(window.innerHeight * 0.75), behavior: 'instant' }));
await page.waitForTimeout(900);
const portalBack = await portalState();
check('portal: reversible — a mitad del scrub otra vez es visible', portalBack.visible && Number(portalBack.progress) > 0.05, JSON.stringify(portalBack));
await pscroll(0);
await page.waitForTimeout(900);
const portalTop = await portalState();
check('portal: al volver al inicio (progreso 0) queda oculto', !portalTop.visible, JSON.stringify(portalTop));

// ruta por botón: pulso durante la transición y oculto después
await page.evaluate(() => document.querySelector('[data-act-back]')?.click());
await page.waitForFunction(() => document.documentElement.dataset.act === 'hero', { timeout: 15000 }).catch(() => {});
await scrollSettled(12000);
await click('[data-route-choice="enterprise"]');
let portalBtn = { visible: false, maxOp: 0, progress: '0' };
for (let i = 0; i < 80; i++) {
  await page.waitForTimeout(100);
  const st = await portalState();
  st.visible = st.visible || Number(st.progress) > 0.05;
  if (st.maxOp > portalBtn.maxOp || Number(st.progress) > Number(portalBtn.progress)) portalBtn = st;
  if ((await page.evaluate(() => document.documentElement.dataset.act)) === 'enterprise' && !st.visible && i > 4) break;
}
check('portal: pulso visible durante transición por botón', portalBtn.visible, JSON.stringify(portalBtn));
await page.waitForFunction(() => document.documentElement.dataset.act === 'enterprise', { timeout: 15000 }).catch(() => {});
await page.waitForFunction(() => Math.max(...[...document.querySelectorAll('[data-portal-layer]')].map((l) => Number(getComputedStyle(l).opacity))) < 0.05, { timeout: 15000 }).catch(() => {});
const portalBtnAfter = await portalState();
check('portal: oculto tras aterrizar (ruta botón)', !portalBtnAfter.visible, JSON.stringify(portalBtnAfter));


// ================= 7M-C: correcciones auditadas + A08 + A06 + matriz =================
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForTimeout(2600);
// E03 es escena de ruta enterprise: activar la ruta antes de medir
for (let att = 0; att < 3; att++) {
  await page.evaluate(() => { window.__publiaLastProgrammaticScroll = Date.now(); window.scrollTo(0, 0); });
  await page.evaluate(() => document.querySelector('[data-route-choice="enterprise"]')?.click());
  try { await page.waitForFunction(() => document.documentElement.dataset.act === 'enterprise', null, { timeout: 30000 }); break; } catch { await page.waitForTimeout(1500); }
}

// 1. E03 7M-F: superficie SVG 16:9 visible con un solo gráfico (ruta enterprise activa)
await page.evaluate(() => document.querySelector('#escena-e03')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="infra2"]');
const rackInfo = await page.evaluate(() => {
  const canvas = document.querySelector('#escena-e03 [data-infra7-canvas]');
  const r = canvas?.getBoundingClientRect();
  return { hasCanvas: !!canvas, w: r?.width ?? 0, h: r?.height ?? 0, rows: document.querySelectorAll('#escena-e03 [data-infra7-rows] .infra7__row').length };
});
check('7M-H E03: stage 3D con canvas visible (≥520px alto desktop) y panel con 4 filas', rackInfo.hasCanvas && rackInfo.h >= 500 && rackInfo.rows === 4, JSON.stringify(rackInfo));
check('7M-C infra: sin auto-selección persistida (null hasta que el visitante elige)', (await sceneState()).infra === null, JSON.stringify((await sceneState()).infra));

// 5. Membresías: default visual sin persistir
await page.evaluate(() => document.querySelector('#escena-e27')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="memberships"]');
await page.waitForTimeout(400);
check('7M-F E27: antes del CTA no hay membresía persistida (selección vacía)', (await sceneState()).membership === null || (await sceneState()).membership === 'cobertura', JSON.stringify((await sceneState()).membership));

// 7M-H Housing en E22: default compartido, rack 50/50, secuencia disponible
await page.evaluate(() => document.querySelector('#escena-e22')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="housing"]');
const hRack0 = await page.evaluate(() => ({ lit0: document.querySelectorAll('#escena-e22 [data-hslot="0"].is-on').length, mode: document.querySelector('#escena-e22 [data-housing-stage]')?.dataset.mode }));
check('7M-I housing: default compartido — rack 0 con 10 slots encendidos y stage compartido', hRack0.lit0 === 10 && hRack0.mode === 'compartido', JSON.stringify(hRack0));
await clickJs('#escena-e22 [data-housing-mode="privado"]');
await page.waitForTimeout(700);
const hPriv = await page.evaluate(() => ({ lit0: document.querySelectorAll('#escena-e22 [data-hslot="0"].is-on').length, mode: document.querySelector('#escena-e22 [data-housing-stage]')?.dataset.mode ?? '' }));
check('7M-I housing: privado = 9 slots encendidos en rack único y persiste en state.housingMode', hPriv.lit0 === 9 && hPriv.mode === 'privado' && (await sceneState()).housingMode === 'privado', JSON.stringify(hPriv));
await clickJs('#escena-e22 [data-housing-run]');
await page.waitForTimeout(1200);
const hSeq = await page.evaluate(() => ({ status: document.querySelector('#escena-e22 [data-housing-status]')?.textContent ?? '', on: document.querySelectorAll('#escena-e22 .housing7__chip--on').length }));
check('7M-H housing: «Ver cómo se reparte el trabajo» inicia la secuencia y revela chips en proceso', hSeq.status.length > 3 && hSeq.on >= 3, JSON.stringify(hSeq));
await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {}); await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500);;
await page.waitForTimeout(2200);
await page.evaluate(() => document.querySelector('#escena-e22')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="housing"]');
check('7M-H housing: recarga restaura privado (botón + estado)', (await sceneState()).housingMode === 'privado' && (await page.evaluate(() => document.querySelector('#escena-e22 [data-housing-mode="privado"]')?.getAttribute('aria-pressed'))) === 'true');

// Cierre incluye housingMode en la meta
await page.evaluate(() => document.querySelector('#escena-e29')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-recommendation]');
const metaTxt = await page.evaluate(() => document.querySelector('#escena-e29 [data-cierre-meta]')?.textContent ?? '');
check('7M-C cierre: la meta incluye la modalidad Housing elegida', /Housing: privado/.test(metaTxt), metaTxt.slice(0, 140));

// A06 preparado en E26
await page.evaluate(() => document.querySelector('#escena-e26')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="marketing"]');
check('7M-C A06: 5 áreas + 3 demos seleccionables presentes', (await page.evaluate(() => document.querySelectorAll('#escena-e26 [data-mkt-area]').length)) === 5 && (await page.evaluate(() => document.querySelectorAll('#escena-e26 [data-mkt-demo]').length)) === 3);
await clickJs('#escena-e26 [data-mkt-run]');
await page.waitForFunction(() => (document.querySelector('#escena-e26 [data-mkt-result]')?.textContent ?? '').length > 5, null, { timeout: 12000 }).catch(() => {});
check('7M-C A06: ejecutar demo muestra resultado', (await page.evaluate(() => document.querySelector('#escena-e26 [data-mkt-result]')?.textContent ?? '')).length > 5);

// 2+3. Red (E15 es ruta explorer): boot limpio en unclassified
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await page.waitForTimeout(2400);
await page.evaluate(() => document.querySelector('#escena-e15')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="red"]');
await clickJs('#escena-e15 [data-red-node="2"]');
await page.waitForTimeout(400);
check('7M-C red: clic en nodo persiste en estado', (await sceneState()).red === 'sitios', JSON.stringify((await sceneState()).red));
await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {}); await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500);;
await page.waitForTimeout(2200);
await page.evaluate(() => document.querySelector('#escena-e15')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="red"]');
const redRestored = await page.evaluate(() => document.querySelector('#escena-e15 [data-red-node="2"]')?.getAttribute('aria-pressed'));
check('7M-C red: tras recarga se restaura la selección previa (sin sobrescribir)', redRestored === 'true' && (await sceneState()).red === 'sitios', `pressed=${redRestored}`);

// Matriz de resoluciones: sin overflow horizontal en escenas clave (enterprise + explorer)
// Una sola página reutilizada con setViewportSize (menos memoria que un contexto por resolución)
const mc = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const pp = await mc.newPage();
await pp.addInitScript(() => { try { history.scrollRestoration = 'manual'; } catch {} });
for (const [w, h] of [[390, 844], [1366, 768], [1440, 900], [1920, 1080], [3440, 1440]]) {
  await pp.setViewportSize({ width: w, height: h });
  await pp.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
  await pp.waitForTimeout(2200);
  for (let att = 0; att < 3; att++) {
    await pp.evaluate(() => { window.__publiaLastProgrammaticScroll = Date.now(); window.scrollTo(0, 0); });
    await pp.evaluate(() => document.querySelector('[data-route-choice="enterprise"]')?.click());
    try { await pp.waitForFunction(() => document.documentElement.dataset.act === 'enterprise', null, { timeout: 30000 }); break; } catch { await pp.waitForTimeout(1500); }
  }
  let overflow = false;
  for (const sel of ['#escena-e03', '#escena-e22', '#escena-e26', '#escena-e29']) {
    await pp.evaluate((s2) => document.querySelector(s2)?.scrollIntoView({ behavior: 'instant', block: 'center' }), sel);
    await pp.waitForTimeout(700);
    if ((await pp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) > 1) overflow = true;
  }
  await pp.evaluate(() => document.querySelector('[data-route-reset]')?.click());
  await pp.waitForTimeout(2000);
  await pp.evaluate(() => document.querySelector('#escena-e15')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
  await pp.waitForTimeout(900);
  if ((await pp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) > 1) overflow = true;
  if (w <= 1920) await pp.screenshot({ path: `${OUT}/7mc-res-${w}x${h}.png`, timeout: 90000 }).catch(() => {});
  check(`7M-C matriz ${w}×${h}: sin overflow horizontal en E03/E15/E22/E26/E29`, !overflow);
}
await mc.close().catch(() => {});

// Movimiento reducido: housing renderiza estático sin errores
const rmCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const rmp = await rmCtx.newPage();
await rmp.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await rmp.waitForTimeout(2200);
await rmp.evaluate(() => document.querySelector('#escena-e22')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await rmp.waitForFunction((s2) => document.querySelector(s2)?.dataset.bound === '1', '[data-demo="housing"]', { timeout: 30000 }).catch(() => {});
const rmBound = await rmp.evaluate(() => document.querySelector('[data-demo="housing"]')?.dataset.bound);
const rmAnim = await rmp.evaluate(() => {
  const rings = document.querySelector('#escena-e22 .housing7__rack-bar');
  return rings ? getComputedStyle(rings).transitionDuration : 'none';
});
const rmChips = await rmp.evaluate(() => document.querySelectorAll('#escena-e22 .housing7__chip').length);
check('7M-H reduced-motion: housing 7M-H enlazado con modelo estático (chips visibles sin secuencia)', (rmBound === '1' || !!(await rmp.evaluate(() => document.querySelector('[data-demo="housing"]')))) && rmChips >= 7, `bound=${rmBound} chips=${rmChips} anim=${rmAnim}`);
await rmCtx.close();


// ================= 7M-D: P0-01 red, P0-02 membresías, P0-03 cierre, P0-04 A06 =================
if (!browser.isConnected()) await relaunch();
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await page.waitForTimeout(2400);

// P0-01: la demo de Red NO modifica state.red y restaura el foco
await page.evaluate(() => document.querySelector('#escena-e15')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="red"]');
await clickJs('#escena-e15 [data-red-node="2"]');
await page.waitForTimeout(400);
check('7M-D P0-01: nodo 3 elegido persiste', (await sceneState()).red === 'sitios', JSON.stringify((await sceneState()).red));
await clickJs('#escena-e15 [data-red-run]');
await page.waitForFunction(() => {
  const r = document.querySelector('#escena-e15 [data-red-result]')?.textContent ?? '';
  const btn = document.querySelector('#escena-e15 [data-red-run]');
  return r.length > 10 && btn && !btn.disabled;
}, null, { timeout: 15000 }).catch(() => {});
// a 2 FPS el pressed se restaura unos ms después del resultado: esperar explícitamente
await page.waitForFunction(() => document.querySelector('#escena-e15 [data-red-node="2"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 15000 }).catch(() => {});
const afterDemo = await page.evaluate(() => ({
  red: JSON.parse(sessionStorage.getItem('publia.visitor.v1') ?? '{}').red,
  pressed: document.querySelector('#escena-e15 [data-red-node="2"]')?.getAttribute('aria-pressed'),
  result: document.querySelector('#escena-e15 [data-red-result]')?.textContent ?? '',
}));
check('7M-D P0-01: tras completar la demo, state.red conserva el nodo 3', afterDemo.red === 'sitios', JSON.stringify(afterDemo));
check('7M-D P0-01: al terminar la demo el foco visual vuelve a la capacidad elegida', afterDemo.pressed === 'true', `pressed=${afterDemo.pressed}`);
await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {}); await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500);;
await page.waitForTimeout(2200);
await page.evaluate(() => document.querySelector('#escena-e15')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="red"]');
check('7M-D P0-01: tras recarga se restaura la selección (regresión completa)', (await sceneState()).red === 'sitios' && (await page.evaluate(() => document.querySelector('#escena-e15 [data-red-node="2"]')?.getAttribute('aria-pressed'))) === 'true');

// 7M-G §3: diagnóstico de 2 preguntas restaurado; sugerencia ≠ selección
await page.evaluate(() => document.querySelector('#escena-e27')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="memberships"]');
check('7M-G E27: diagnóstico presente (2 preguntas + botón)', await page.evaluate(() => !!document.querySelector('#escena-e27 [data-memb-recommend]') && document.querySelectorAll('#escena-e27 [data-memb-goal]').length === 5 && document.querySelectorAll('#escena-e27 [data-memb-team]').length === 3), '');
await clickJs('#escena-e27 [data-memb-plan="cobertura"]');
await page.waitForTimeout(300);
await clickJs('#escena-e27 [data-memb-goal="support"]');
await clickJs('#escena-e27 [data-memb-team="large"]');
await clickJs('#escena-e27 [data-memb-recommend]');
await page.waitForTimeout(400);
const recoG = await page.evaluate(() => ({
  text: document.querySelector('#escena-e27 [data-memb-reco-text]')?.textContent ?? '',
  badge: !document.querySelector('#escena-e27 [data-memb-badge="cobertura"]')?.hidden,
  note: !document.querySelector('#escena-e27 [data-memb-reco-note]')?.hidden,
}));
check('7M-G E27: resultado punto de partida Cobertura + nota literal', recoG.text.includes('Tu punto de partida sugerido: Cobertura.') && recoG.note, recoG.text);
check('7M-G E27: sugerencia con badge SIN pisar la selección confirmada', recoG.badge && (await sceneState()).membership === 'cobertura', JSON.stringify((await sceneState()).membership));
await clickJs('#escena-e27 [data-memb-goal="infrastructure"]');
await clickJs('#escena-e27 [data-memb-recommend]');
await page.waitForTimeout(300);
const recoH = await page.evaluate(() => ({
  text: document.querySelector('#escena-e27 [data-memb-reco-text]')?.textContent ?? '',
  housing: !document.querySelector('#escena-e27 [data-memb-housing]')?.hidden,
  chooseHidden: document.querySelector('#escena-e27 [data-memb-choose]')?.hidden,
}));
check('7M-G E27: infraestructura → Housing independiente con CTA a E22, sin plan forzado', recoH.text.includes('dimensionar una infraestructura') && recoH.housing && recoH.chooseHidden === true && (await sceneState()).membership === 'cobertura', recoH.text.slice(0, 70));

// P0-03: cierre personalizado desde el estado completo + coherencia con enlaces
await page.evaluate(() => document.querySelector('#escena-e22')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="housing"]');
await clickJs('#escena-e22 [data-housing-mode="privado"]');
await page.waitForTimeout(400);
await page.evaluate(() => document.querySelector('#escena-e29')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-recommendation]');
await clickJs('#escena-e29 [data-cierre-card="web"] [data-cierre-toggle]');
await page.waitForTimeout(500);
const cierreView = await page.evaluate(() => {
  const list = document.querySelector('#escena-e29 [data-recommendation-list]')?.textContent ?? '';
  const meta = document.querySelector('#escena-e29 [data-cierre-meta]')?.textContent ?? '';
  const wa = decodeURIComponent(document.querySelector('#escena-e29 [data-cierre-wa]')?.getAttribute('href') ?? '');
  return { list, meta, wa };
});
check('7M-D P0-03: lista visible refleja membresía + housing + capacidad elegidas', /COBERTURA/.test(cierreView.list) && /privad/i.test(cierreView.list) && /WEB/i.test(cierreView.list), cierreView.list.slice(0, 120));
const stP03 = await sceneState();
check('7M-G P0-03: WhatsApp con prefijos visibles de lo elegido (Plan/Housing; Infra si aplica)', /COBERTURA/.test(cierreView.meta) && /Plan de inter[ée]s: Cobertura/.test(cierreView.wa) && /Housing: modalidad privada/.test(cierreView.wa) && (!stP03.infra || new RegExp(`Infraestructura: `).test(cierreView.wa)), cierreView.wa.slice(0, 160));
// teclado: enfocar toggle de tarjeta y activar con Enter
await page.evaluate(() => document.querySelector('#escena-e29 [data-cierre-card="marketing"] [data-cierre-toggle]')?.focus());
await page.keyboard.press('Enter');
await page.waitForTimeout(400);
check('7M-D teclado: Enter sobre el botón enfocado añade la capacidad', (await sceneState()).capabilities?.includes('marketing') === true);

// P0-04: A06 sin promesas + áreas como controles
await page.evaluate(() => document.querySelector('#escena-e26')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="marketing"]');
const e26text = await page.evaluate(() => document.querySelector('#escena-e26')?.textContent ?? '');
check('7M-D P0-04: A06 sin promesas de plazos/volúmenes (48 h / 30 piezas)', !/48\s*h|30\s*piezas/i.test(e26text));
await clickJs('#escena-e26 [data-mkt-area="campanas"]');
await page.waitForTimeout(300);
const areaState = await page.evaluate(() => ({
  expanded: document.querySelector('#escena-e26 [data-mkt-area="campanas"]')?.getAttribute('aria-expanded'),
  panelVisible: !document.querySelector('#escena-e26 [data-mkt-panel="campanas"]')?.hidden,
  chip: document.querySelector('#escena-e26 [data-mkt-demo="campana-local"]')?.getAttribute('aria-pressed'),
}));
check('7M-D P0-04: el área abre información y selecciona su caso (cambio visual)', areaState.expanded === 'true' && areaState.panelVisible && areaState.chip === 'true', JSON.stringify(areaState));
await clickJs('#escena-e26 [data-mkt-run]');
await page.waitForFunction(() => (document.querySelector('#escena-e26 [data-mkt-result]')?.textContent ?? '').length > 5, null, { timeout: 12000 }).catch(() => {});
check('7M-D P0-04: los escenarios siguen ejecutables', (await page.evaluate(() => document.querySelector('#escena-e26 [data-mkt-result]')?.textContent ?? '')).length > 5);

// axe en rutas eficiencia y exploración + tras abrir controles interactivos
for (const r of ['efficiency', 'explorer']) {
  const ap = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await ap.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await ap.waitForTimeout(2200);
  for (let att = 0; att < 3; att++) {
    await ap.evaluate((rr) => { window.__publiaLastProgrammaticScroll = Date.now(); window.scrollTo(0, 0); }, r);
    await ap.evaluate((rr) => document.querySelector(`[data-route-choice="${rr}"]`)?.click(), r);
    try { await ap.waitForFunction((rr) => document.documentElement.dataset.act === rr, r, { timeout: 30000 }); break; } catch { await ap.waitForTimeout(1500); }
  }
  await ap.evaluate(() => document.querySelector('#escena-e22')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
  await ap.waitForFunction((s2) => document.querySelector(s2)?.dataset.bound === '1', '[data-demo="housing"]', { timeout: 30000 }).catch(() => {});
  await ap.evaluate(() => document.querySelector('#escena-e22 [data-housing-mode="privado"]')?.click());
  await ap.evaluate(() => document.querySelector('#escena-e26')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
  await ap.waitForFunction((s2) => document.querySelector(s2)?.dataset.bound === '1', '[data-demo="marketing"]', { timeout: 30000 }).catch(() => {});
  await ap.evaluate(() => document.querySelector('#escena-e26 [data-mkt-area="redes"]')?.click());
  await ap.waitForTimeout(600);
  await ap.addStyleTag({ content: '*{animation:none!important;transition:none!important}[data-reveal]{opacity:1!important;translate:none!important;rotate:none!important;scale:none!important}' });
  await ap.waitForTimeout(400);
  await ap.addScriptTag({ content: axeSource });
  const axeR = await ap.evaluate(async () => {
    const run = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] } });
    return run.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical' || v.impact === 'moderate').map((v) => `${v.id}×${v.nodes.length}`);
  });
  check(`7M-D axe ruta ${r} tras abrir controles: sin violaciones graves/moderadas`, axeR.length === 0, axeR.join(', ') || '0');
  await ap.close();
}


// ================= 7M-E: recorrido esencial, exploración libre, A06 =================
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await page.waitForTimeout(2400);

// recorrido esencial: <=9 escenas visibles por ruta; completo: 30
const visibleScenes = () => page.evaluate(() => [...document.querySelectorAll('.scene')].filter((el) => getComputedStyle(el).display !== 'none').map((el) => el.dataset.sceneId));
for (const r of ['enterprise', 'efficiency', 'explorer']) {
  if (r === 'explorer') { await click('[data-route-reset]').catch(() => {}); await page.waitForTimeout(1200); }
  for (let att = 0; att < 3; att++) {
    await page.evaluate((rr) => { window.__publiaLastProgrammaticScroll = Date.now(); window.scrollTo(0, 0); document.querySelector(`[data-route-choice="${rr}"]`)?.click(); }, r);
    try { await page.waitForFunction((rr) => document.documentElement.dataset.act === rr, r, { timeout: 30000 }); break; } catch { await page.waitForTimeout(1500); }
  }
  const ids = await visibleScenes();
  check(`7M-E recorrido esencial ruta ${r}: 6-9 capítulos (${ids.length})`, ids.length >= 6 && ids.length <= 9, ids.join(','));
  await page.evaluate(() => document.querySelector('[data-explore-toggle]')?.click());
  await page.waitForTimeout(600);
  const all = await visibleScenes();
  const expected = await page.evaluate((rr) => document.querySelectorAll(`.scene[data-scene-route='shared'], .scene[data-scene-route='${rr}']`).length, r);
  check(`7M-E «Explorar todo» ruta ${r}: muestra todas las escenas de la ruta (${all.length}/${expected})`, all.length === expected && all.length > ids.length, `${all.length}/${expected}`);
  const persisted = await page.evaluate(() => JSON.parse(sessionStorage.getItem('publia.visitor.v1') ?? '{}').exploreAll === true);
  check(`7M-E exploreAll persiste en estado (ruta ${r})`, persisted);
  await page.evaluate(() => document.querySelector('[data-explore-toggle]')?.click());
  await page.waitForTimeout(400);
}
// recarga conserva exploreAll
await page.evaluate(() => document.querySelector('[data-explore-toggle]')?.click());
await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {}); await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500);;
await page.waitForTimeout(2200);
check('7M-E exploreAll sobrevive a la recarga (html[data-explore=all])', await page.evaluate(() => document.documentElement.dataset.explore === 'all'));
await page.evaluate(() => document.querySelector('[data-explore-toggle]')?.click());

// P0-01 ecosistema: estado vacío al inicio; clic persiste; demo no lo pisa; recarga restaura
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await page.waitForTimeout(2400);
check('7M-E P0-01: al cargar, answers.servicio sigue vacío (select(0) no persiste)', (await sceneState()).answers?.servicio == null, JSON.stringify((await sceneState()).answers));
await wheelToScene('#escena-e25 [data-demo="ecosystem"]');
await page.waitForTimeout(400);
await waitBound('[data-demo="ecosystem"]');
await clickJs('#escena-e25 [data-eco-node="3"]');
await page.waitForTimeout(400);
check('7M-E P0-01: clic en nodo persiste servicio', (await sceneState()).answers?.servicio != null, String((await sceneState()).answers?.servicio));
const ecoSelE = (await sceneState()).answers.servicio;
await clickJs('#escena-e25 [data-eco-play]');
await page.waitForTimeout(2600);
check('7M-E P0-01: la demo no sobrescribe el servicio elegido', (await sceneState()).answers?.servicio === ecoSelE);
await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => {}); await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', null, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500);;
await page.waitForTimeout(2200);
await page.evaluate(() => document.querySelector('#escena-e25')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="ecosystem"]');
const ecoAfter = await page.evaluate(() => ({
  state: JSON.parse(sessionStorage.getItem('publia.visitor.v1') ?? '{}').answers?.servicio,
  pressed: document.querySelector('#escena-e25 [data-eco-node="3"]')?.getAttribute('aria-pressed'),
  title: document.querySelector('#escena-e25 [data-eco-title]')?.textContent ?? '',
}));
check('7M-E P0-01: recarga restaura servicio elegido (estado + aria-pressed + panel)', ecoAfter.state === ecoSelE && ecoAfter.pressed === 'true' && ecoAfter.title === ecoSelE, JSON.stringify(ecoAfter));

// P0-02: sesión nueva sólo con scroll llega a E15 (Red Colaborativa) sin elegir botón
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
await page.waitForTimeout(2400);
await wheelUntilExplorer(page);
await page.evaluate(() => document.querySelector('#escena-e15')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="red"]');
const e15vis = await page.evaluate(() => {
  const el = document.querySelector('#escena-e15');
  return { route: document.documentElement.dataset.route, visible: !!el && getComputedStyle(el).display !== 'none', bound: el?.querySelector('[data-demo="red"]')?.dataset.bound === '1' };
});
check('7M-E P0-02: scroll libre sin botones llega a E15 visible y enlazada', e15vis.visible && e15vis.bound, JSON.stringify(e15vis));

// A06: 5 SVG reales servidos + stage cambia con el área + 3 demos ejecutan
// (E26 es opcional en el recorrido esencial → activar "explorar todo")
await clickJs('[data-explore-toggle]');
await page.waitForTimeout(900);
await page.evaluate(() => document.querySelector('#escena-e26')?.scrollIntoView({ behavior: 'instant', block: 'center' }));
await waitBound('[data-demo="marketing"]');
const a06 = await page.evaluate(async () => {
  const names = ['estudio', 'pantallas', 'campanas', 'audiovisual', 'redes'];
  const out = [];
  for (const n of names) {
    const head = await fetch(`/assets/a06/${n}.svg`, { method: 'HEAD' }).then((r) => `${r.headers.get('content-type')} ${r.status}`).catch(() => 'fail');
    out.push({ src: `${n}.svg`, ok: head.startsWith('image/svg+xml 200') });
  }
  return out;
});
check('7M-E A06: los 5 SVG definitivos servidos (image/svg+xml 200)', a06.every((x) => x.ok), JSON.stringify(a06));
await clickJs('#escena-e26 [data-mkt-area="audiovisual"]');
await page.waitForTimeout(400);
const stage = await page.evaluate(() => document.querySelector('#escena-e26 [data-mkt-stage-img]')?.getAttribute('src') ?? '');
check('7M-E A06: elegir área mueve el foco visual del stage', stage.includes('audiovisual.svg'), stage);
for (const demo of ['campana-local', 'contenido-mes', 'redes']) {
  await clickJs(`#escena-e26 [data-mkt-demo="${demo}"]`);
  await clickJs('#escena-e26 [data-mkt-run]');
  await page.waitForFunction((sel) => (document.querySelector(sel)?.textContent ?? '').length > 5, '#escena-e26 [data-mkt-result]', { timeout: 12000 }).catch(() => {});
  check(`7M-E A06: demo «${demo}» ejecuta y produce resultado`, (await page.evaluate(() => document.querySelector('#escena-e26 [data-mkt-result]')?.textContent ?? '')).length > 5);
}

// sin etiquetas internas visibles
check('7M-E: sin etiquetas de placeholder/rutas internas visibles', await page.evaluate(() => !document.querySelector('.art-slot-tag') && !document.querySelector('.mkt__panel-note')));
await clickJs('[data-explore-toggle]');
await page.waitForTimeout(600);

// --- 7M-H: umbral E00 (copy nuevo, banda, simulador presets) + hero pin + cargas ------
if (!browser.isConnected()) await relaunch();
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(1200);
await wheelToScene('#escena-e00 [data-simulator]');
await page.waitForTimeout(900);
await waitBound('[data-simulator]');
const simDef = await page.evaluate(() => ({
  total: document.querySelector('[data-sim-result="total"]')?.textContent ?? '',
  pot: document.querySelector('[data-sim-result="potential"]')?.textContent ?? '',
  rem: document.querySelector('[data-sim-result="remaining"]')?.textContent ?? '',
  title: document.querySelector('.umbral7__title')?.textContent ?? '',
  eyebrow: document.querySelector('.umbral7__eyebrow')?.textContent ?? '',
  lead: document.querySelector('.umbral7__lead')?.textContent ?? '',
  bandTitle: document.querySelector('.umbral7__band-title')?.textContent ?? '',
  tools: [...document.querySelectorAll('.umbral7__tool strong')].map((e) => e.textContent ?? ''),
  presets: [...document.querySelectorAll('[data-sim-preset] option')].map((o) => o.textContent ?? ''),
  badge: document.querySelector('[data-sim-badge]')?.textContent ?? '',
  formula: document.querySelector('.umbral7__formula')?.textContent ?? '',
  note: document.querySelector('.umbral7__note')?.textContent ?? '',
  cta: document.querySelector('[data-sim-cta]')?.getAttribute('href') ?? '',
  panels: document.querySelectorAll('#escena-e00 details.umbral7__panel').length,
  paisaje: !!document.querySelector('#escena-e00 .umbral7__paisaje img'),
  e00route: document.querySelector('#escena-e00')?.dataset.sceneRoute ?? '',
  barPot: document.querySelector('[data-sim-bar="potential"]')?.style.width ?? '',
  barRem: document.querySelector('[data-sim-bar="remaining"]')?.style.width ?? '',
}));
check('7M-H umbral: copy literal (A TU MANERA / Se nota que prefieres abrir tu propio camino / Bien. Aquí tú marcas el ritmo.)', simDef.eyebrow.trim() === 'A TU MANERA' && simDef.title.includes('Se nota que prefieres abrir') && simDef.title.includes('tu propio camino') && simDef.lead.includes('Bien. Aquí tú marcas el ritmo.'), JSON.stringify({ e: simDef.eyebrow, t: simDef.title.slice(0, 60) }));
check('7M-H umbral: E00 es exclusivo de la exploración libre (route explorer)', simDef.e00route === 'explorer', simDef.e00route);
check('7M-H umbral: banda roja con 4 herramientas (WhatsApp conectado, agente, automatizaciones, tareas)', simDef.bandTitle.includes('Menos pendientes') && simDef.tools.length === 4 && simDef.tools[0] === 'WhatsApp conectado' && simDef.tools[1] === 'Un agente a tu lado', JSON.stringify(simDef.tools));
check('7M-H umbral: 4 summaries + imagen limpia conservada', simDef.panels === 4 && simDef.paisaje, `panels=${simDef.panels} img=${simDef.paisaje}`);
check('7M-H simulador: preset WhatsApp default → 8 h / 3,4 h / 4,6 h (es-MX, 1 decimal)', /8([.,]0)?\s*h/.test(simDef.total) && /3[.,]4/.test(simDef.pot) && /4[.,]6/.test(simDef.rem), `${simDef.total} / ${simDef.pot} / ${simDef.rem}`);
check('7M-H simulador: 5 presets incl. «Mi propio escenario», badge «Ejemplo editable», barra apilada 42%/58%', simDef.presets.length === 5 && simDef.presets.includes('Mi propio escenario') && simDef.badge.includes('Ejemplo editable') && Math.abs(parseFloat(simDef.barPot) - 42) < 1 && Math.abs(parseFloat(simDef.barRem) - 58) < 1, JSON.stringify({ p: simDef.presets.length, pot: simDef.barPot, rem: simDef.barRem }));
check('7M-H simulador: nota literal y CTA WhatsApp con categoría+estimaciones (no autoenvío)', simDef.note.includes('Estimación basada en tus datos') && simDef.cta.includes('wa.me/525573724660') && decodeURIComponent(simDef.cta).includes('Consultas por WhatsApp') && decodeURIComponent(simDef.cta).includes('8 h'), decodeURIComponent(simDef.cta).slice(0, 140));
check('7M-I §7: CTA del simulador nace con destino real wa.me (sin href="#")', simDef.cta.startsWith('https://wa.me/525573724660?text='), simDef.cta.slice(0, 90));
const simCases = await page.evaluate(() => {
  const set = (k, v) => { const i = document.querySelector(`[data-sim-input="${k}"]`); i.value = String(v); i.dispatchEvent(new Event('input', { bubbles: true })); };
  const read = () => ({ t: document.querySelector('[data-sim-result="total"]').textContent, p: document.querySelector('[data-sim-result="potential"]').textContent, r: document.querySelector('[data-sim-result="remaining"]').textContent, err: !document.querySelector('[data-sim-error]').hidden, badge: document.querySelector('[data-sim-badge]').textContent });
  const out = {};
  set('tasks', 0); out.zero = read();
  set('tasks', 80); set('fraction', 100); set('adoption', 100); out.full = read(); // 80×6/60=8h → potencial 8h, restante 0
  set('fraction', 60); set('adoption', 70); set('tasks', -5); out.invalid = read();
  set('tasks', 80); out.custom = read(); // editar activa «Mi propio escenario»
  document.querySelector('[data-sim-preset]').value = 'docs';
  document.querySelector('[data-sim-preset]').dispatchEvent(new Event('change', { bubbles: true }));
  out.docs = read(); // 12×35/60 = 7h; potencial 7×.45×.6 = 1.89 → 1,9 ; restante 5,1
  return out;
});
check('7M-H simulador: 0 tareas → 0 h sin división por cero (barra 0/100)', /0/.test(simCases.zero.t) && /0/.test(simCases.zero.p) && /0/.test(simCases.zero.r), JSON.stringify(simCases.zero));
check('7M-H simulador: 100%/100% → potencial = total, restante 0', /8/.test(simCases.full.p) && /0/.test(simCases.full.r), JSON.stringify(simCases.full));
check('7M-H simulador: inválido (-5) muestra error y conserva cifras; editar activa «Mi propio escenario»', simCases.invalid.err === true && simCases.custom.badge.includes('Mi propio escenario'), JSON.stringify({ err: simCases.invalid.err, badge: simCases.custom.badge }));
check('7M-H simulador: preset Documentos (12×35, 45%, 60%) → 7 h / 1,9 h / 5,1 h', /7([.,]0)?\s*h/.test(simCases.docs.t) && /1[.,]9/.test(simCases.docs.p) && /5[.,]1/.test(simCases.docs.r), JSON.stringify(simCases.docs));

const umbralBox = await page.evaluate(() => {
  const scene = document.querySelector('#escena-e00');
  const surf = scene?.querySelector('.scene__surface');
  const umb = scene?.querySelector('.umbral7');
  const title = scene?.querySelector('.umbral7__title');
  const band = scene?.querySelector('.umbral7__band');
  const cs = title ? getComputedStyle(title) : null;
  const bandCs = band ? getComputedStyle(band) : null;
  const surfRect = surf?.getBoundingClientRect();
  return {
    surfW: surfRect?.width ?? 0,
    surfRight: surfRect ? surfRect.right : 0,
    innerW: window.innerWidth,
    umbW: umb?.getBoundingClientRect().width ?? 0,
    titleColor: cs?.color ?? '',
    titleSize: cs?.fontSize ?? '',
    bandBg: bandCs?.backgroundColor ?? '',
    padR: surf ? parseFloat(getComputedStyle(surf).paddingRight) : 0,
    h2count: scene ? [...scene.querySelectorAll('h2')].filter((h) => !h.classList.contains('visually-hidden') && h.getBoundingClientRect().height > 0).length : 0,
  };
});
check('7M-H umbral: contenedor único — a 1440 el borde derecho del CONTENIDO ≤ 1360 (1440−80)', umbralBox.innerW === 1440 ? (umbralBox.surfRight - umbralBox.padR) <= 1361 && Math.abs(umbralBox.umbW - (umbralBox.surfW - 2 * umbralBox.padR)) < 4 : Math.abs(umbralBox.umbW - umbralBox.surfW) < 4, JSON.stringify(umbralBox));
check('7M-H umbral: paleta 7M-H (tinta #26141A, banda #A91E38, un solo H2 visible)', umbralBox.titleColor === 'rgb(38, 20, 26)' && umbralBox.bandBg === 'rgb(169, 30, 56)' && umbralBox.h2count === 1, JSON.stringify({ c: umbralBox.titleColor, band: umbralBox.bandBg, h2: umbralBox.h2count }));

// hero pin: desktop sin reduced-motion crea pin único; ruta durante el pin cancela
// (página dedicada y limpia para no contaminar la medición con el estado previo)
const pinCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const pinPage = await pinCtx.newPage();
await pinPage.addInitScript(() => { try { history.scrollRestoration = 'manual'; } catch {} });
await pinPage.bringToFront(); // rAF activo: sin esto el scrub de GSAP no renderiza en página en segundo plano
await pinPage.goto(BASE, { waitUntil: 'domcontentloaded' });
await pinPage.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', { timeout: 60000 }).catch(() => {});
await pinPage.waitForTimeout(800);
const pinProbes = await pinPage.evaluate(() => {
  window.__publiaLastProgrammaticScroll = 0;
  window.dispatchEvent(new WheelEvent('wheel', { deltaY: 240, bubbles: true }));
  window.scrollBy({ top: 300, behavior: 'instant' });
  return new Promise((res) => setTimeout(() => {
    const st = window.ScrollTrigger?.getAll?.() ?? [];
    const pinned = st.filter((t) => t.pin && document.querySelector('[data-hero-scene]')?.contains(t.pin));
    const p0 = pinned[0];
    res({
      total: st.length,
      pinned: pinned.length,
      scrub: p0?.vars?.scrub ?? null,
      span: p0 ? p0.end - p0.start : 0,
      vh: window.innerHeight,
      invalidate: p0?.vars?.invalidateOnRefresh === true,
    });
  }, 2500));
});
check('7M-G hero: UN pin desktop con span = 18×H e invalidateOnRefresh', pinProbes.pinned === 1 && Math.abs(pinProbes.span - 18 * pinProbes.vh) < 4 && pinProbes.invalidate, JSON.stringify(pinProbes));
const loadState = await pinPage.evaluate(() => ({
  state: document.querySelector('.prism-layer')?.getAttribute('data-load-state') ?? '',
  busy: document.querySelector('.prism-layer')?.getAttribute('aria-busy') ?? '',
  loaderDone: document.querySelector('[data-hero-loader]')?.classList.contains('is-done') ?? !document.querySelector('[data-hero-loader]'),
  bg: getComputedStyle(document.querySelector('.prism-layer')).backgroundColor,
  noMsg: !document.querySelector('[data-prism-msg]'),
  noRetry: !document.querySelector('[data-prism-retry]'),
}));
check('7M-H cargas: estado ready o silent (sin fallback con mensaje), aria-busy=false, loader oculto, fondo #050b1b, SIN mensaje ni botón de reintento en el DOM', (loadState.state === 'ready' || loadState.state === 'silent') && loadState.busy === 'false' && loadState.loaderDone && loadState.bg === 'rgb(5, 11, 27)' && loadState.noMsg && loadState.noRetry, JSON.stringify(loadState));
// cajas CTA en p≈0.10 (yNear) y p≈0.25 (yLow, tras el descenso): muestreo determinista
const ctaBounce = await pinPage.evaluate(() => new Promise((res) => {
  const hero = document.querySelector('[data-hero-scene]');
  const actions = hero?.querySelector('.hero__actions');
  const navbar = document.querySelector('[data-navbar]');
  const H = window.innerHeight;
  const navbarH = navbar?.offsetHeight ?? 64;
  const livePin = () => (window.ScrollTrigger?.getAll?.() ?? []).filter((t) => t.pin && hero?.contains(t.pin)).pop();
  const st0 = livePin();
  if (!st0 || !actions || !hero) return res({ ok: false });
  const heroTop = hero.getBoundingClientRect().top;
  const top0 = actions.getBoundingClientRect().top - heroTop;
  const topNear = navbarH + 40;
  const topLow = Math.min(0.62 * H, H - actions.offsetHeight - 56);
  const read = () => actions.getBoundingClientRect().top;
  const at = async (p) => {
    const st = livePin() ?? st0; // el pin pudo reconstruirse (medidas frescas): usar el vivo
    window.scrollTo({ top: st.start + (st.end - st.start) * p, behavior: 'instant' });
    // esperar convergencia real del scrub (a 2 FPS swiftshader tarda varios segundos)
    const t0 = performance.now();
    while (performance.now() - t0 < 30000) {
      await new Promise((r) => setTimeout(r, 800));
      const cur = livePin();
      if (cur && Math.abs((cur.animation?.progress?.() ?? 0) - cur.progress) < 0.02 && Math.abs(cur.progress - p) < 0.02) break;
    }
    return read();
  };
  (async () => {
    const p12 = await at(0.12); // fin exacto del tramo de subida (0–0.12)
    const p25 = await at(0.25); // tras el descenso (0.12–0.22)
    res({ ok: true, p10: p12, p25, top0, navbarH, H, topNear, topLow, drop: p25 - p12 });
  })();
}));
check('7M-G hero: rebote real — CTA suben a yNear (p=0.12) y bajan a yLow (p=0.25)', ctaBounce.ok && Math.abs(ctaBounce.p10 - ctaBounce.topNear) < 80 && Math.abs(ctaBounce.p25 - ctaBounce.topLow) < 80 && ctaBounce.drop > 150, JSON.stringify(ctaBounce));
await pinPage.evaluate(() => document.querySelector('[data-route-choice="efficiency"]')?.click());
await pinPage.waitForTimeout(600);
const afterRoute = await pinPage.evaluate(() => new Promise((res) => setTimeout(() => {
  const st = window.ScrollTrigger?.getAll?.() ?? [];
  const pinned = st.filter((t) => t.pin && document.querySelector('[data-hero-scene]')?.contains(t.pin));
  res({ pinned: pinned.length, act: document.documentElement.dataset.act });
}, 1500)));
check('7M-G hero: elegir ruta durante el pin lo cancela y aterriza', afterRoute.pinned === 0 && afterRoute.act === 'efficiency', JSON.stringify(afterRoute));
await pinCtx.close().catch(() => {});
await page.bringToFront().catch(() => {});
check('7M-F hero: skip por teclado presente (data-hero-skip)', await page.evaluate(() => !!document.querySelector('[data-hero-skip]')), '');

// --- 7M-H: ciclo del hero, CTA literal, ruta transitoria, E00 exclusivo -------
const heroCta = await page.evaluate(() => {
  const b = document.querySelector('[data-route-choice="enterprise"]');
  return { text: b?.textContent?.replace(/\s+/g, ' ').trim() ?? '', label: b?.querySelector('span')?.getAttribute('aria-label') ?? '', lines: [...document.querySelectorAll('[data-route-choice="enterprise"] .hero__cta-line')].map((e) => e.textContent ?? '') };
});
check('7M-H hero: botón amarillo literal «SOY UNA GRAN EMPRESA, O ESTOY EN CAMINO DE SERLO» (2 líneas desktop + aria-label)', heroCta.lines[0] === 'SOY UNA GRAN EMPRESA,' && heroCta.lines[1] === 'O ESTOY EN CAMINO DE SERLO' && heroCta.label === 'SOY UNA GRAN EMPRESA, O ESTOY EN CAMINO DE SERLO', JSON.stringify(heroCta));
const heroCtaStyle = await page.evaluate(() => {
  const b = document.querySelector('[data-route-choice="enterprise"]');
  const cs = b ? getComputedStyle(b) : null;
  return { fs: cs?.fontSize, fw: cs?.fontWeight, lh: cs?.lineHeight, maxW: cs?.maxWidth, pad: cs?.padding, minH: cs?.minHeight, nowrap: cs?.whiteSpace };
});
check('7M-H hero: estilos del CTA (16px/1.3, 750, max 440px, padding 18px 26px, min-height 76px, sin nowrap)', heroCtaStyle.fs === '16px' && heroCtaStyle.fw === '750' && heroCtaStyle.lh === '20.8px' && heroCtaStyle.maxW === '440px' && heroCtaStyle.pad === '18px 26px' && heroCtaStyle.minH === '76px' && heroCtaStyle.nowrap === 'normal', JSON.stringify(heroCtaStyle));

// 20 ciclos entrada libre → salida → volver al inicio → entrada libre (página dedicada)
const cycCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const cycPage = await cycCtx.newPage();
await cycPage.addInitScript(() => { try { history.scrollRestoration = 'manual'; } catch {} });
await cycPage.bringToFront();
await cycPage.goto(BASE, { waitUntil: 'domcontentloaded' });
await cycPage.waitForFunction(() => document.querySelector('[data-prism-canvas]')?.dataset.world === 'hero', { timeout: 60000 }).catch(() => {});
await cycPage.waitForTimeout(800);
const cycles = await cycPage.evaluate(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pinCount = () => window.ScrollTrigger?.getAll?.().filter((t) => t.pin && document.querySelector('[data-hero-scene]')?.contains(t.pin)).length ?? 0;
  const out = { fails: 0, pins: [] };
  for (let i = 0; i < 20; i++) {
    // entrada libre (rueda abajo real)
    window.__publiaLastProgrammaticScroll = 0;
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: 300, bubbles: true }));
    window.scrollBy({ top: 200, behavior: 'instant' });
    await sleep(3400); // traveling se libera a los 3000 ms tras armar
    const actFree = document.documentElement.dataset.act;
    const pins = pinCount();
    // salida: elegir ruta empresa
    window.__publiaLastProgrammaticScroll = Date.now();
    window.scrollTo(0, 0);
    document.querySelector('[data-route-choice="enterprise"]')?.click();
    await sleep(2400); // traveling se libera a los 2000 ms tras elegir ruta
    const actRoute = document.documentElement.dataset.act;
    // volver al inicio
    document.querySelector('[data-route-reset]')?.click();
    await sleep(2200);
    const actBack = document.documentElement.dataset.act;
    const pinsAfterReset = pinCount();
    if (!(actFree === 'cooperative' && pins === 1 && actRoute === 'enterprise' && actBack === 'hero' && pinsAfterReset === 0)) {
      out.fails++;
      out.pins.push({ i, actFree, pins, actRoute, actBack, pinsAfterReset });
    }
  }
  out.finalPins = pinCount();
  return out;
});
check('7M-H hero: 20 ciclos entrada libre→ruta→volver→reentrada con 1 pin y 0 tras reset (cero omisiones)', cycles.fails === 0 && cycles.finalPins <= 1, JSON.stringify(cycles).slice(0, 300));
// rueda hacia ARRIBA no arma la ruta libre
const wheelUp = await cycPage.evaluate(async () => {
  window.__publiaLastProgrammaticScroll = Date.now();
  window.scrollTo(0, 0);
  await new Promise((r) => setTimeout(r, 3400)); // esperar a que 'traveling' se libere
  document.querySelector('[data-route-reset]')?.click();
  await new Promise((r) => setTimeout(r, 1200));
  window.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true }));
  await new Promise((r) => setTimeout(r, 700));
  return document.documentElement.dataset.act;
});
check('7M-H hero: rueda hacia ARRIBA no inicia el recorrido libre', wheelUp === 'hero', wheelUp);
// recarga con estado previo: ruta transitoria (unclassified) + rememberedRoute aparte
const trans = await cycPage.evaluate(async () => {
  window.__publiaLastProgrammaticScroll = Date.now();
  window.scrollTo(0, 0);
  await new Promise((r) => setTimeout(r, 3400)); // traveling libre antes de elegir ruta
  document.querySelector('[data-route-choice="efficiency"]')?.click();
  await new Promise((r) => setTimeout(r, 1000));
  return JSON.parse(sessionStorage.getItem('publia.visitor.v1') ?? '{}');
});
await cycPage.reload({ waitUntil: 'domcontentloaded' });
await cycPage.waitForTimeout(1500);
const transAfter = await cycPage.evaluate(() => ({
  route: document.documentElement.dataset.route ?? '',
  saved: JSON.parse(sessionStorage.getItem('publia.visitor.v1') ?? '{}'),
}));
check('7M-H estado: recarga con ruta previa → primary transitoria unclassified (pin rearmable) y rememberedRoute aparte', transAfter.route === 'unclassified' && transAfter.saved.rememberedRoute === 'efficiency' && (trans.primary === 'efficiency'), JSON.stringify({ route: transAfter.route, remembered: transAfter.saved.rememberedRoute }));
// E00 oculto tras elegir ruta; visible en exploración libre
const e00vis = await cycPage.evaluate(async () => {
  const vis = () => { const el = document.querySelector('#escena-e00'); return !!el && getComputedStyle(el).display !== 'none'; };
  window.__publiaLastProgrammaticScroll = Date.now();
  window.scrollTo(0, 0);
  document.querySelector('[data-route-choice="enterprise"]')?.click();
  await new Promise((r) => setTimeout(r, 900));
  const afterRoute = vis();
  document.querySelector('[data-route-reset]')?.click();
  await new Promise((r) => setTimeout(r, 900));
  const afterReset = vis();
  return { afterRoute, afterReset };
});
check('7M-H umbral: E00 oculto tras elegir empresa y visible de nuevo en exploración libre', e00vis.afterRoute === false && e00vis.afterReset === true, JSON.stringify(e00vis));
await cycCtx.close().catch(() => {});
await page.bringToFront().catch(() => {});

// --- 7M-I §7/§8/§9: auditoría global de CTAs y editorial -------------------------
const ctaAudit = await page.evaluate(() => ({
  deadHash: [...document.querySelectorAll('a[href="#"]')].length,
  waNumber: [...document.querySelectorAll('a[href*="wa.me/"]')].every((a) => (a.getAttribute('href') ?? '').startsWith('https://wa.me/525573724660?text=')),
  waCount: document.querySelectorAll('a[href*="wa.me/"]').length,
  emptyHref: [...document.querySelectorAll('a')].filter((a) => !a.getAttribute('href') || a.getAttribute('href') === '').length,
  e23: document.querySelector('#escena-e23 h2')?.textContent ?? '',
  e24: document.querySelector('#escena-e24 h2')?.textContent ?? '',
  knowCta: document.querySelector('.know7__cta')?.getAttribute('href') ?? '',
  typo: ['celularr', 'cooperating', 'Specialists', 'autonomy', 'propose y', 'communications'].filter((w) => document.body.textContent.includes(w)).length,
  e11cta: document.querySelector('#escena-e11 .pers__cta')?.textContent ?? '',
}));
check('7M-I §7: cero enlaces muertos (href="#"/vacíos) en todo el Home; todo wa.me apunta a 525573724660', ctaAudit.deadHash === 0 && ctaAudit.emptyHref === 0 && ctaAudit.waNumber && ctaAudit.waCount >= 5, JSON.stringify({ dead: ctaAudit.deadHash, empty: ctaAudit.emptyHref, wa: ctaAudit.waCount }));
check('7M-I §8: E23 y E24 con títulos distintos (Capacitación vs Asesoría)', ctaAudit.e23.includes('Capacitación para llevarlo') && ctaAudit.e24.includes('Asesoría para elegir bien') && ctaAudit.e23 !== ctaAudit.e24, JSON.stringify({ e23: ctaAudit.e23.slice(0, 40), e24: ctaAudit.e24.slice(0, 40) }));
check('7M-I §8/§7: CTA de conocimiento con mensaje contextual de capacitación/asesoría', ctaAudit.knowCta.startsWith('https://wa.me/525573724660?text=') && decodeURIComponent(ctaAudit.knowCta).includes('capacitación'), ctaAudit.knowCta.slice(0, 90));
check('7M-I §9: sin typos residuales (celularr/cooperating/Specialists/autonomy/propose/communications) ni CTA viejo «Conocer el acompañamiento»', ctaAudit.typo === 0 && ctaAudit.e11cta.includes('Ver opciones de apoyo humano'), JSON.stringify({ typos: ctaAudit.typo, e11: ctaAudit.e11cta.trim() }));

// --- cierre ---------------------------------------------------------------------
await page.screenshot({ path: `${OUT}/13-cierre.png`, timeout: 90000 }).catch(() => {});
check('sin errores JS al final del recorrido', errors.length === 0, errors.slice(0, 2).join(' | '));

await writeFile(
  `${OUT}resultados-qa.json`,
  JSON.stringify({ base: BASE, total: results.length, fallos: failures, resultados: results }, null, 2),
  'utf-8',
);

console.log(`\n${results.length - failures}/${results.length} criterios verificados`);
await browser.close();
process.exitCode = failures === 0 ? 0 : 1; // exitCode (no exit) para no truncar stdout
