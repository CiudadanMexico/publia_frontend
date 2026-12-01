/**
 * Evidencia 7M-I.1 (E11, E22, E30) — acreditación visual estricta:
 *  - NO se acredita un PNG si el elemento principal no está dentro del viewport
 *    (top bajo la navbar y bottom dentro del alto útil) tras buscar posición natural.
 *  - Por escena y viewport: captura del viewport real + captura de la sección
 *    completa + capturas recortadas de cada elemento interactivo clave.
 *  - Sidecar JSON con coordenadas de componentes esenciales respecto al viewport
 *    y la navbar, comprobación de solapamientos, opacidad/visibilidad final,
 *    estado de la interacción acreditada y errores de captura (nunca silenciados).
 */
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const require = createRequire('/home/dsh-dany/workspace/publia-frontend/package.json');
const { chromium } = require('/home/dsh-dany/workspace/.qa-tools/node_modules/playwright/index.mjs');

const BASE = process.env.QA_BASE ?? 'https://dam-boulevard-explaining-alaska.trycloudflare.com';
const OUT = '/home/dsh-dany/workspace/publia-frontend/docs/audit/7mundos';
const VIDS = '/home/dsh-dany/workspace/publia-frontend/.tmp-vids';
await mkdir(OUT, { recursive: true });
await mkdir(VIDS, { recursive: true });

const browser = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader'] });
const VIEWPORTS = process.env.EV_VPS ? JSON.parse(process.env.EV_VPS) : [[390, 844], [768, 1024], [1366, 768], [1440, 900], [1920, 1080]];
const errors = [];

const newPage = async (w, h, videoDir) => {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    recordVideo: videoDir ? { dir: videoDir, size: { width: w, height: h } } : undefined,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(90000);
  await page.addInitScript(() => { try { history.scrollRestoration = 'manual'; } catch {} });
  await page.bringToFront();
  return { ctx, page };
};

const waitReady = (page) => page.waitForFunction(
  () => ['ready', 'silent', 'error'].includes(document.querySelector('.prism-layer')?.getAttribute('data-load-state') ?? ''),
  null, { timeout: 60000 },
).catch(() => {});

/** Rueda sintética hasta que `sel` quede centrado; devuelve true si quedó dentro del área útil. */
const wheelTo = async (page, sel) => {
  for (let i = 0; i < 50; i++) {
    const st = await page.evaluate((s2) => {
      const el = document.querySelector(s2);
      if (!el) return { found: false, dir: 1 };
      const b = el.getBoundingClientRect();
      const navB = document.querySelector('.nav, header, [data-nav]')?.getBoundingClientRect().bottom ?? 0;
      const inVp = b.top >= navB - 2 && b.bottom <= window.innerHeight + 2 && b.left >= -1 && b.right <= window.innerWidth + 1;
      const centered = Math.abs((b.top + b.bottom) / 2 - window.innerHeight / 2) < window.innerHeight * 0.3;
      return { found: true, inVp, centered, dir: b.top + b.height / 2 > window.innerHeight / 2 ? 1 : -1 };
    }, sel);
    if (st.found && st.inVp && st.centered) return true;
    if (!st.found) return false;
    await page.evaluate((d) => {
      window.__publiaLastProgrammaticScroll = Date.now();
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: d * 700, bubbles: true }));
      window.scrollBy({ top: d * 480, behavior: 'instant' });
    }, st.dir);
    await page.waitForTimeout(260);
  }
  return false;
};

/** Busca posición natural con todos los `sels` dentro del viewport (top ≥ navBottom). */
const wheelToFit = async (page, sels) => {
  for (let i = 0; i < 40; i++) {
    const st = await page.evaluate((ss) => {
      const navB = document.querySelector('.nav, header, [data-nav]')?.getBoundingClientRect().bottom ?? 0;
      const rs = ss.map((sel) => document.querySelector(sel)?.getBoundingClientRect()).filter(Boolean);
      if (!rs.length) return { ok: false, target: 300 };
      const top = Math.min(...rs.map((r) => r.top));
      const bottom = Math.max(...rs.map((r) => r.bottom));
      const ok = top >= navB - 2 && bottom <= innerHeight && rs.every((r) => r.left >= -1 && r.right <= innerWidth + 1);
      return { ok, target: (top + bottom) / 2 - innerHeight / 2, vh: innerHeight };
    }, sels);
    if (st.ok) return true;
    const step = Math.max(-200, Math.min(200, st.target ?? 200));
    await page.evaluate((d) => {
      window.__publiaLastProgrammaticScroll = Date.now();
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: d, bubbles: true }));
      window.scrollBy({ top: d * 0.8, behavior: 'instant' });
    }, step);
    await page.waitForTimeout(240);
  }
  return false;
};

const rectOf = (el) => {
  const b = el.getBoundingClientRect();
  return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), top: +b.top.toFixed(1), bottom: +b.bottom.toFixed(1), left: +b.left.toFixed(1), right: +b.right.toFixed(1) };
};

/**
 * Captura una escena con acreditación estricta.
 * keySels: selectores de los componentes esenciales (deben quedar dentro del viewport).
 * interactSels: elementos interactivos a capturar recortados individualmente.
 */
const shoot = async (page, w, h, id, sceneSel, keySels, interactSels = [], extraMeta = {}, requireKeys = null) => {
  const req0 = requireKeys ?? (w >= 1024 ? Object.keys(keySels) : [Object.keys(keySels)[0]]);
  const reqSels = req0.map((k) => keySels[k]).filter(Boolean);
  const targetSel = reqSels[0] ?? sceneSel; // el componente principal es el objetivo de scroll
  let placed = await wheelTo(page, targetSel);
  if (reqSels.length > 1) placed = (await wheelToFit(page, reqSels)) || placed; // todos los esenciales a la vez cuando cabe
  await page.waitForTimeout(2600); // demos auto-cíclicas avanzan; modo housing asienta
  const meta = await page.evaluate(({ sceneSel, keySels, interactSels }) => {
    const nav = document.querySelector('.nav, header, [data-nav]');
    const navRect = nav ? nav.getBoundingClientRect() : null;
    const scene = document.querySelector(sceneSel);
    if (!scene) return { found: false };
    const r = scene.getBoundingClientRect();
    const cs = getComputedStyle(scene);
    const key = {};
    for (const [k, sel] of Object.entries(keySels)) {
      const el = scene.querySelector(sel) ?? document.querySelector(sel);
      if (!el) { key[k] = { found: false }; continue; }
      const b = el.getBoundingClientRect();
      const c = getComputedStyle(el);
      key[k] = {
        found: true,
        rect: { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) },
        top: +b.top.toFixed(1), bottom: +b.bottom.toFixed(1), left: +b.left.toFixed(1), right: +b.right.toFixed(1),
        inViewport: b.top >= (navRect?.bottom ?? 0) - 2 && b.bottom <= innerHeight && b.left >= -1 && b.right <= innerWidth + 1,
        opacity: c.opacity, display: c.display, visibility: c.visibility,
        text: (el.textContent ?? '').trim().slice(0, 80),
      };
    }
    // solapamientos entre componentes esenciales (intersección > 4px en ambos ejes)
    const names = Object.keys(key).filter((k) => key[k].found);
    const els = Object.fromEntries(names.map((k) => [k, (scene.querySelector(keySels[k]) ?? document.querySelector(keySels[k]))]));
    const overlaps = [];
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const ea = els[names[i]], eb = els[names[j]];
        if (!ea || !eb || ea.contains(eb) || eb.contains(ea)) continue; // anidamiento no es solape
        const a = key[names[i]].rect, b = key[names[j]].rect;
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (ox > 4 && oy > 4) overlaps.push(`${names[i]}×${names[j]} (${Math.round(ox)}x${Math.round(oy)}px)`);
      }
    }
    const inter = {};
    for (const [k, sel] of Object.entries(interactSels)) {
      const el = scene.querySelector(sel) ?? document.querySelector(sel);
      inter[k] = el ? { found: true, rect: { x: +el.getBoundingClientRect().x.toFixed(1), y: +el.getBoundingClientRect().y.toFixed(1), w: +el.getBoundingClientRect().width.toFixed(1), h: +el.getBoundingClientRect().height.toFixed(1) } } : { found: false };
    }
    return {
      found: true,
      visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
      opacity: cs.opacity,
      sceneRect: { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) },
      navBottom: navRect ? +navRect.bottom.toFixed(1) : 0,
      vh: innerHeight, vw: innerWidth,
      key, overlaps, interact: inter,
      loadState: document.querySelector('.prism-layer')?.getAttribute('data-load-state') ?? '',
      route: document.documentElement.dataset.route ?? '',
      act: document.documentElement.dataset.act ?? '',
    };
  }, { sceneSel, keySels, interactSels });

  const name = `7mi1-${w}x${h}-${id}.png`;
  const sidecar = { viewport: [w, h], scene: id, placed, ...extraMeta, ...meta };
  if (!meta.found || !meta.visible) {
    errors.push(`${name}: escena no encontrada/oculta — NO acreditada`);
    console.log('FAIL (no acreditada)', name, JSON.stringify(meta).slice(0, 140));
    await writeFile(`${OUT}/${name}.json`, JSON.stringify(sidecar, null, 2));
    return sidecar;
  }
  // requireKeys: subconjunto que DEBE estar simultáneamente en el viewport.
  // Por defecto (E11 en escritorio) todos los esenciales; en móvil/tablet y en escenas
  // altas basta con que el componente principal quede dentro del área útil.
  const req = requireKeys ?? (w >= 1024 ? Object.keys(keySels) : [Object.keys(keySels)[0]]);
  const keyInVp = req.every((k) => meta.key[k]?.found && meta.key[k].inViewport);
  sidecar.requiredKeys = req;
  sidecar.keyAllInViewport = keyInVp;
  sidecar.captureError = null;
  if (!keyInVp) {
    errors.push(`${name}: componentes clave fuera del viewport (${Object.entries(meta.key).filter(([, v]) => v.found && !v.inViewport).map(([k]) => k).join(',')}) — NO acreditada`);
    console.log('FAIL (fuera de viewport)', name, JSON.stringify(Object.fromEntries(Object.entries(meta.key).filter(([, v]) => v.found && !v.inViewport).map(([k, v]) => [k, v.rect]))));
  }
  // 1) viewport real de navegación
  try {
    await page.screenshot({ path: `${OUT}/${name}`, timeout: 90000 });
  } catch (e) { sidecar.captureError = `viewport: ${e.message}`; errors.push(`${name}: ${sidecar.captureError}`); }
  // 2) sección completa (element screenshot)
  try {
    await page.locator(sceneSel).screenshot({ path: `${OUT}/${name.replace('.png', '-seccion.png')}`, timeout: 90000 });
  } catch (e) { sidecar.captureError = `${sidecar.captureError ?? ''} seccion: ${e.message}`; errors.push(`${name}: seccion ${e.message}`); }
  // 3) recortes de elementos interactivos
  for (const [k, sel] of Object.entries(interactSels)) {
    try {
      await wheelTo(page, sel);
      await page.waitForTimeout(350);
      const loc = page.locator(sel).first();
      if (await loc.count()) await loc.screenshot({ path: `${OUT}/${name.replace('.png', `-${k}.png`)}`, timeout: 90000 });
    } catch (e) { errors.push(`${name} clip ${k}: ${e.message}`); }
  }
  await writeFile(`${OUT}/${name}.json`, JSON.stringify(sidecar, null, 2));
  console.log(keyInVp ? 'shot' : 'shot(PENDIENTE viewport)', name, `overlaps=${meta.overlaps.length} keyInVp=${keyInVp}`);
  return sidecar;
};

for (const [w, h] of VIEWPORTS) {
  const { ctx, page } = await newPage(w, h);
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await waitReady(page);
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__publiaLastProgrammaticScroll = Date.now(); window.scrollTo(0, 0); document.querySelector('[data-route-choice="efficiency"]')?.click(); });
  await page.waitForFunction(() => document.documentElement.dataset.act === 'efficiency', null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1200);

  // E11 — estado de interacción: etapa activa del ciclo automático
  const e11state = await page.evaluate(() => ({
    running: document.querySelector('#escena-e11 [data-demo="personas"]')?.dataset.running ?? 'none',
    activeStage: document.querySelector('#escena-e11 [data-pers-stage].is-active')?.dataset.persStage ?? '',
    kind: document.querySelector('#escena-e11 [data-pers-kind-label]')?.textContent ?? '',
  }));
  await shoot(page, w, h, 'E11', '#escena-e11',
    {
      title: '.pers__intro .catalog__title', eyebrow: '.pers__intro .catalog__eyebrow', lead: '.pers__intro .catalog__lead',
      cta: '.pers__cta', controls: '.pers__controls', cases: '.pers__cases', motion: '.pers__motion',
      visual: '.pers__visual', source: '.pers__source', ai: '.pers__ai', human: '.pers__human', portrait: '[data-pers-portrait-slot]', work: '.pers__work',
      flow: '.pers__flow', steps: '.pers__steps', output: '.pers__output',
    },
    { caso1: '[data-pers-case="cliente"]', caso2: '[data-pers-case="creatividad"]', caso3: '[data-pers-case="soporte"]', motion: '[data-pers-motion]', visual: '.pers__visual', panel: '.pers__flow' },
    { expectedTitle: 'Persona real', interaction: e11state, note: 'auto-ciclo 1→2→3→4→1, 12 columnas, iconos SVG' },
    w >= 1024 ? ['title', 'controls', 'visual', 'flow', 'human', 'ai'] : ['visual']);

  // E22 compartido
  await page.evaluate(() => document.querySelector('#escena-e22 [data-housing-mode="compartido"]')?.click());
  await page.waitForTimeout(300);
  const e22state = await page.evaluate(() => ({
    mode: document.querySelector('#escena-e22 [data-housing-stage]')?.dataset.mode ?? '',
    caption: document.querySelector('#escena-e22 [data-housing-caption]')?.textContent ?? '',
    lit0: document.querySelectorAll('#escena-e22 [data-hslot="0"].is-on').length,
    reserved: document.querySelectorAll('#escena-e22 [data-hslot="1"].is-reserved, #escena-e22 [data-hslot="2"].is-reserved').length,
  }));
  await shoot(page, w, h, 'E22-compartido', '#escena-e22',
    { title: '.housing7__title', grid: '.housing7__grid', left: '.housing7__left', table: '.housing7__table', cols: '.housing7__cols', right: '.housing7__right', stage: '.housing7__stage', rack0: '[data-housing-rack="0"]', rack1: '[data-housing-rack="1"]', rack2: '[data-housing-rack="2"]', caption: '[data-housing-caption]', office: '.housing7__office' },
    { modoCompartido: '[data-housing-mode="compartido"]', modoPrivado: '[data-housing-mode="privado"]', stage: '.housing7__stage', tabla: '.housing7__table', cta: '[data-housing-cta]' },
    { expectedTitle: '¿Cómo quieres repartir tu capacidad?', interaction: e22state, housing: 'compartido 50/25/25' },
    ['stage', 'rack0', 'rack1', 'rack2', 'caption']);

  // E22 privado (transición incluida)
  await page.evaluate(() => document.querySelector('#escena-e22 [data-housing-mode="privado"]')?.click());
  await page.waitForTimeout(1300);
  const e22stateP = await page.evaluate(() => ({
    mode: document.querySelector('#escena-e22 [data-housing-stage]')?.dataset.mode ?? '',
    caption: document.querySelector('#escena-e22 [data-housing-caption]')?.textContent ?? '',
    lit0: document.querySelectorAll('#escena-e22 [data-hslot="0"].is-on').length,
  }));
  await shoot(page, w, h, 'E22-privado', '#escena-e22',
    { title: '.housing7__title', stage: '.housing7__stage', rack0: '[data-housing-rack="0"]', caption: '[data-housing-caption]', cols: '.housing7__cols' },
    { stage: '.housing7__stage', modoPrivado: '[data-housing-mode="privado"]' },
    { expectedTitle: '¿Cómo quieres repartir tu capacidad?', interaction: e22stateP, housing: 'privado 100%' },
    ['stage', 'rack0', 'caption']);

  // E30 — unicidad y layout
  const e30state = await page.evaluate(() => ({
    formsHome: document.querySelectorAll('form').length,
    waFormsHome: document.querySelectorAll('[data-wa-form]').length,
    waSubmitsHome: document.querySelectorAll('[data-wa-submit]').length,
    h2: [...document.querySelectorAll('#escena-e30 h2:not(.visually-hidden)')].map((x) => x.textContent.trim()),
    ctaCol: getComputedStyle(document.querySelector('#escena-e30 [data-module="cta"]')).gridColumn,
    formCol: getComputedStyle(document.querySelector('#escena-e30 [data-module="form"]')).gridColumn,
  }));
  await shoot(page, w, h, 'E30', '#escena-e30',
    { cta: '#escena-e30 [data-module="cta"]', intro: '.conversion__intro', mail: '.conversion__mail', cards: '.conversion__more', form: '#escena-e30 [data-module="form"]', nombre: '[data-wa-nombre]', necesidad: '[data-wa-necesidad]', submit: '[data-wa-submit]', knowledge: '#escena-e30 [data-module="knowledge"]' },
    { form: '#e30-formulario', submit: '[data-wa-submit]', mail: '.conversion__mail', nombre: '[data-wa-nombre]' },
    { expectedTitle: 'Vamos a conocernos', interaction: e30state, note: 'único bloque de cierre; 2 col en escritorio' },
    w >= 1024 ? ['intro', 'form', 'submit'] : ['form', 'submit']);

  await ctx.close();
}

// --- videos: navegación natural entre E07→E11 y cambio de escenario E22 ---
const recordDemo = async (name, route, sceneSel, w, h, extra = null) => {
  const dir = `${VIDS}/7mi1-${name}`;
  await mkdir(dir, { recursive: true });
  const { ctx, page } = await newPage(w, h, dir);
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await waitReady(page);
  await page.evaluate((r) => { window.__publiaLastProgrammaticScroll = Date.now(); window.scrollTo(0, 0); document.querySelector(`[data-route-choice="${r}"]`)?.click(); }, route);
  await page.waitForFunction((r) => document.documentElement.dataset.act === r, route, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(3400);
  await wheelTo(page, sceneSel);
  if (extra) await extra(page);
  await page.waitForTimeout(24000);
  await ctx.close();
  console.log('video', name);
};
await recordDemo('e11-continuo', 'efficiency', '#escena-e11', 1440, 900);
await recordDemo('e22-cambio-escenario', 'enterprise', '#escena-e22', 1440, 900, async (page) => {
  await page.evaluate(() => document.querySelector('#escena-e22 [data-housing-mode="privado"]')?.click());
  await page.waitForTimeout(6000);
  await page.evaluate(() => document.querySelector('#escena-e22 [data-housing-mode="compartido"]')?.click());
});
await recordDemo('e30-navegacion', 'explorer', '#escena-e30', 1440, 900);

await browser.close();
await writeFile(`${OUT}/7mi1-errores.json`, JSON.stringify({ generatedAt: new Date().toISOString(), errors }, null, 2));
if (errors.length) {
  console.log(`EVIDENCIA 7M-I.1 CON ${errors.length} ERRORES (no silenciados):`);
  errors.forEach((e) => console.log(' -', e));
  process.exitCode = 1;
} else {
  console.log('EVIDENCIA 7M-I.1 LISTA, sin errores de captura');
}
