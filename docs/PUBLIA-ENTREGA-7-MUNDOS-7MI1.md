# PUBLIA 6.0 — 7M-I.1 · Corrección visual definitiva de E11, E22 y E30

**Base:** `f7c4edd` (7M-I entregado) · Rama `feature/publia-6-frontend` · Staging uniquement, producción intacta.
**Recuperación:** tag `recovery/pre-7mi1` (= f7c4edd).

## 1. Causa estructural corregida
En `src/styles/global.css`, el layout `split` asignaba `grid-column: 1 / span 7` a todos los módulos. E11, E22 y E30 no tienen ilustración externa que justifique reservar 5 columnas, así que ahora tienen reglas **específicas por escena** (el split genérico de las demás escenas queda intacto):
- `#escena-e11`, `#escena-e22`: módulo a `1 / -1` (12 columnas) en ≥1024px.
- `#escena-e30`: `cta` a `1 / span 5` y `form` a `6 / -1` (fila 1), `knowledge` a ancho completo; en móvil todo apila (regla existente ≤1023px).
Contenedor, padding y breakpoints globales sin cambios.

## 2. E11 — demostración completa en 12 columnas
- **Composición escritorio (≥1024px):** grid interno `2fr/3fr` ≈ 40/60 — izquierda: eyebrow, título, lead, body, CTA «Ver opciones de apoyo humano» y los 3 selectores + control discreto de movimiento; derecha: diagrama horizontal (aspect 2.8/1, dentro de 2.5–3:1) y panel azul de 4 etapas inmediatamente debajo. En ≤1023px columna única con diagrama 16:10 legible.
- **Todo lo de 7M-H + 7M-I conservado:** solicitud entrante, agente Publia, ilustración de persona en `data-pers-portrait-slot` (reemplazable), nombre/función/indicador, conexiones animadas (wires + paquetes), estado del trabajo, panel azul 4 etapas, 3 selectores, ciclo automático 1→2→3→4→1. Sin ejecutar/repetir/paso/reiniciar; el control de detener es discreto (icono + texto pequeño).
- **»​}» suelto eliminado** (había un `}` literal tras el `<h2>` del template de PersonasDemo; verificado en DOM: `stray=false`).
- **Iconos como cuadrados corregido:** los emojis de E11 (🤝 💬 🛠️ 🎨 🧑‍🎨 ⏸ ▶) ahora se renderizan como **iconos SVG inline** (`pers-ic-*` vía `persIcons.ts`, SSR y JS); el texto literal se conserva sin el glifo. QA verifica que no quede ningún pictograma en los textos de E11.
- **QA visual nuevo:** existe posición natural de scroll donde título, selectores, persona, agente, diagrama y panel azul están **simultáneamente dentro del viewport y bajo la navbar**, medido a 1440×900 y 1366×768 (en 1366×768 se compacta el módulo con `max-height: 840px` para que quepa: 617px de alto vs 707px útiles).

## 3. E22 — racks 3D conservados, ahora proporcionales al contenedor
- Módulo a 12 columnas; grid interno `7fr/5fr` (se apila ≤1280px antes de comprometer legibilidad).
- El stage declara `container-type: inline-size` y **todos los tamaños y desplazamientos 3D usan `cqw`** (diseño base 800px): racks 21cqw×37.5cqw, slots 2.1cqw, desplazamientos `translate3d(±cqw, ±cqw, z-px)`, núcleo 13.2cqw, etiquetas con `clamp()` y `white-space: nowrap`. Cero racks fuera del stage y **cero solapamientos entre racks visibles** en compartido y privado (verificado por bounding boxes en QA a 1440×900; también 390/768/1920 en evidencia).
- Núcleo, anillos, plataforma, escudo, links y estaciones inferiores escalan con el stage; tabla con `overflow-x: auto`; transición compartido↔privado animada y verificada.
- `housingModel.ts` intacto: 100 unidades, compartido 50/25/25 (10 lit / 20 reservados), privado 100% (9 lit), caso inicial 85; mismas entradas editables y cálculos; QA de valores iniciales y editados verde.

## 4. E30 — duplicación real descartada y cierre integrado
**Auditoría de DOM en las 3 rutas hasta el footer (antes de tocar nada):** exactamente **1 `form`**, **1 `[data-wa-form]`**, **1 `[data-wa-submit]`**, **1 h2 «Vamos a conocernos»** en todo el Home; el footer sólo tiene enlaces (wa.me con contexto, correo, redes). La «duplicación» percibida era **estructural**: en split, `cta` (encabezado+intro+correo+chips) y `form` se apilaban en las mismas 7 columnas dejando 5 vacías. IDs duplicados detectados fuera del alcance de cierre (SVGs `infra_*.svg` inline repetidos en E03: `title`, `workstation-*`, `private-flow-*`, `local-server`) — documentados, no modificados (activos compartidos de 7M-F).
**Resultado:** un único bloque «Vamos a conocernos»: izquierda (5 col) encabezado + explicación + correo alternativo `mailto:` + chips complementarios; derecha (7 col) el formulario de WhatsApp. En móvil apila. El ancla «Ir al formulario ↓» sólo se muestra en móvil. Validación, contexto de ruta, número `525573724660` y apertura voluntaria de WhatsApp intactos.

## 5. Evidencia visual endurecida (`scripts/evidence-7mi1.mjs`)
Por escena (E11, E22-compartido, E22-privado, E30) × 5 viewports (390×844, 768×1024, 1366×768, 1440×900, 1920×1080):
- **No se acredita un PNG si el componente clave queda fuera del viewport** (top ≥ bottom de la navbar y bottom ≤ vh) tras buscar posición natural con rueda sintética; los errores de captura se registran en `7mi1-errores.json` y salen con exit≠0 (nunca silenciados).
- Cada escena produce: captura del **viewport real**, captura de la **sección completa** (`-seccion.png`), recortes de **cada elemento interactivo** (`-caso1.png`, `-visual.png`, `-stage.png`, `-form.png`…), y sidecar JSON con coordenadas de todos los componentes esenciales respecto al viewport y la navbar, **detección de solapamientos** (pares con intersección >4px), opacidad/display/visibilidad finales y **estado de la interacción acreditada** (etapa activa E11, modo/caption/slots E22, unicidad y columnas E30).
- Videos: `7mi1-e11-continuo`, `7mi1-e22-cambio-escenario` (compartido→privado→compartido), `7mi1-e30-navegacion` en `.tmp-vids/` (1440×900).

## 6. Regresión
- QA E2E completo en solitario: ver línea de abajo (log `.tmp/qa-7mi1c.log`).
- Unitarios 25/25 · `tsc --noEmit` limpio · build OK · una sola corrida de QA a la vez (logs únicos).
- No se tocó: hero, motor de scroll/pins, rutas, E07, precios/membresías, catálogo, producción.

**QA E2E staging (`scripts/qa.mjs`, corrida en solitario sobre árbol final):** **276/276 criterios verificados, EXIT=0** (log `.tmp/qa-7mi1-f4.log`). Incluye los nuevos 7M-I.1: E11 a 12 columnas con simultaneidad título+selectores+diagrama+panel bajo la navbar medida a 1440×900 y 1366×768, sin `}` suelto ni pictogramas en textos; E22 a 12 columnas con racks dentro del stage y cero solapamientos en ambas modalidades; E30 con cta(5)/form(7) lado a lado, 1 form/1 wa-form/1 submit en todo el Home y cero IDs duplicados en cierre/footer.

**Evidencia visual acreditada (`scripts/evidence-7mi1.mjs`, EXIT=0, `7mi1-errores.json` vacío):** 20 escenas (E11, E22-compartido, E22-privado, E30 × 5 viewports 390×844→1920×1080) — cada una con captura de viewport real + sección completa + recortes por elemento interactivo y sidecar JSON con coordenadas respecto a viewport/navbar, cero solapamientos detectados y `keyAllInViewport=true`; ningún PNG se acreditó con el elemento principal fuera de pantalla. Videos: `.tmp-vids/7mi1-e11-continuo/`, `7mi1-e22-cambio-escenario/`, `7mi1-e30-navegacion/` (1440×900).
