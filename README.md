<p align="center">
  <img src="./public/icons/icon128.png" alt="LinkedIn Clean Feed" width="96" height="96" />
</p>

<h1 align="center">LinkedIn Clean Feed</h1>

<p align="center">
  Extensión de navegador <strong>Manifest V3</strong> para <strong>Microsoft Edge</strong> y <strong>Google Chrome</strong> que limpia el feed de LinkedIn en tiempo real utilizando <strong>Jev de TypeSafe AI</strong> como motor de clasificación semántica.
</p>

---

## ¿De qué va el proyecto?

El feed de LinkedIn suele llenarse de *engagement bait* ("comentá QUIERO y te paso el PDF"), motivación genérica, autobombo y contenido repetitivo generado por IA, dificultando encontrar oportunidades laborales reales.

**LinkedIn Clean Feed** transforma el feed en un espacio enfocado en oportunidades profesionales:

- Detecta publicaciones visibles a medida que navegás o hacés scroll infinito.
- Clasifica cada publicación en **11 categorías** y evalúa señales clave (si hay búsqueda activa, si es recruiter, modalidad remota/híbrida/presencial, skills, engagement bait y valor profesional).
- Oculta el ruido colapsándolo en una **barra mínima oscura** desde la cual podés expandir cualquier publicación (**Mostrar**), volver a colapsarla (**Ocultar de nuevo**) o enviar manualmente **No me interesa** a LinkedIn para entrenar tu feed.
- Conserva y etiqueta las oportunidades laborales y el contenido de valor para que sepas de un vistazo por qué se mantuvo visible.
- Incluye un **mini dashboard de consumo** en la pestaña **Consumo** del popup con tokens reales consumidos en Jev, costo estimado en USD (total y del día), latencia media y porcentaje de ahorro por caché local.

---

## El modelo: Jev de TypeSafe AI

A diferencia de los LLMs generativos tradicionales (*System Two*) que producen texto token por token y requieren parsear JSON, este proyecto utiliza **Jev** (`jev-latest` / `jev-1.14.0`) mediante el SDK oficial **`@typesafe-ai/sdk`**.

**Jev** es un modelo de decisión **System One** no autorregresivo diseñado específicamente para clasificación y evaluación estructurada:

- **Evaluación paralela en una sola pasada:** Por cada publicación enviamos el contexto (`state`) y un conjunto de preguntas tipadas (`questions`) a `client.systemOne(...)`, que se resuelven en paralelo en ~70–150 ms y sin costo de tokens de salida.
- **Primitivas tipadas utilizadas:**
  - `choice`: selecciona la categoría principal entre las 11 clases (`JOB_OFFER`, `RECRUITER_SEARCH`, `FREELANCE`, `REMOTE_JOB`, `CAREER_ADVICE`, `TECHNICAL_CONTENT`, `ENGAGEMENT_BAIT`, `MOTIVATIONAL`, `SELF_PROMOTION`, `AI_GENERATED_SPAM`, `OTHER`) y la modalidad de trabajo (`REMOTE`, `HYBRID`, `ONSITE`, `UNSPECIFIED`).
  - `noul`: devuelve probabilidades calibradas (`0` a `1`) para preguntas binarias (`has_active_job_search`, `is_recruiter`, `is_job`, `has_location`, `has_skills`, `is_engagement_bait`).
  - `score`: puntúa el valor profesional en una rúbrica ordenada de 4 niveles (`none`, `low`, `medium`, `high`).
- **Adaptador desacoplado:** Toda la integración vive detrás de la interfaz `ClassifierAdapter` (`backend/src/services/classifier-adapter.ts`), permitiendo cambiar de modelo o proveedor en el futuro sin modificar la extensión.

### Categorías de clasificación

| Categoría | Descripción |
| --- | --- |
| `JOB_OFFER` | Oferta laboral concreta (cualquier puesto o industria con una vacante abierta real). |
| `RECRUITER_SEARCH` | Recruiter o *talent acquisition* buscando perfiles o CVs activamente. |
| `FREELANCE` | Proyecto freelance, consultoría o oportunidad *contractor*. |
| `REMOTE_JOB` | Oportunidad laboral explícitamente 100 % remota. |
| `CAREER_ADVICE` | Consejos profesionales accionables (CV, entrevistas, salario, carrera). |
| `TECHNICAL_CONTENT` | Contenido técnico o educativo (arquitectura, código, benchmarks, herramientas). |
| `ENGAGEMENT_BAIT` | Posts diseñados para forzar likes o comentarios ("comentá QUIERO", *ragebait*, encuestas vacías). |
| `MOTIVATIONAL` | Frases motivacionales genéricas o anécdotas clichés sin aporte práctico. |
| `SELF_PROMOTION` | Autobombo, ventas de cursos/agencias o anuncios promocionales personales. |
| `AI_GENERATED_SPAM` | Texto genérico y repetitivo generado por IA lleno de *buzzwords* y emojis. |
| `OTHER` | Noticias generales, publicaciones personales o contenido fuera de las categorías anteriores. |

---

## ¿Qué es la confianza (`confidence`)?

Cuando Jev responde a la pregunta `choice` de las 11 categorías, devuelve:

1. La categoría ganadora (`choice`).
2. La distribución completa de probabilidades entre las 11 categorías (`probabilities`, que suman `1.0`).
3. Un valor estadístico de **confianza (`confidence`, entre `0` y `1`)** que mide cuán concentrada está la distribución en esa única categoría ganadora:
   - **Confianza cercana a `1.0` (ej. `0.94`):** casi toda la probabilidad cayó en una sola categoría.
   - **Confianza baja (ej. `0.35`):** la probabilidad quedó repartida entre dos o más categorías.

La extensión usa un umbral configurable (`minConfidence = 0.45`) como red de seguridad para evitar falsos positivos que oculten una oferta laboral legítima.

---

## ¿Cómo se resuelve el ocultamiento de un post?

Cada publicación sigue un pipeline diseñado para **no bloquear el scroll**, **no parpadear** y **nunca perder una oportunidad por error**:

```mermaid
flowchart TD
    A["Post visible en LinkedIn"] --> B["Extracción DOM (solo texto visible) + Hash"]
    B --> C{"¿En caché local o en memoria?"}
    C -- "Sí (Cache Hit)" --> E["Evaluar reglas de filtrado"]
    C -- "No (Cache Miss)" --> D["Batch hacia Backend → TypeSafe Jev"]
    D -- "Error / Timeout" --> F["Fail-open: conservar visible"]
    D -- "OK" --> G["Guardar en caché (7 días / LRU)"] --> E
    E --> H{"¿Confianza < 0.45?"}
    H -- "Sí, y es ambiguo con empleo/técnico" --> I["Conservar visible con badge 'Revisión'"]
    H -- "Sí, pero ruido combinado ≥ 55% (sin señal laboral)" --> J["Ocultar en barra mínima oscura"]
    H -- "No (alta confianza)" --> K{"¿Permitido según el modo activo?"}
    K -- "Sí" --> L["Mostrar con badge de motivo"]
    K -- "No" --> J
    J <--> M["Botón 'Mostrar' / 'Ocultar de nuevo'"]
```

### Reglas por modo de filtrado

| Modo | Muestra | Oculta |
| --- | --- | --- |
| **Estricto** | `JOB_OFFER`, `RECRUITER_SEARCH`, `FREELANCE`, `REMOTE_JOB` | Todo lo demás |
| **Profesional** | Oportunidades laborales + `TECHNICAL_CONTENT` y `CAREER_ADVICE` con valor real (sin *engagement bait*) | `ENGAGEMENT_BAIT`, `MOTIVATIONAL`, `SELF_PROMOTION`, `AI_GENERATED_SPAM`, `OTHER` |
| **Personalizado** | Las categorías que el usuario habilite individualmente | Las categorías desactivadas |

### Manejo de casos límite y seguridad visual
- **Ruido repartido entre categorías:** Si un post mezcla por ejemplo 38 % `SELF_PROMOTION` + 34 % `ENGAGEMENT_BAIT` (72 % ruido) y no tiene señales de oferta ni recruiter (`< 35 %`), el motor reconoce que es ruido aunque la confianza individual sea menor a `0.45` y lo oculta igual.
- **Ambigüedad real (`· Revisión`):** Si la baja confianza involucra una posible oferta laboral o contenido técnico, se conserva visible con la etiqueta `· Revisión`.
- **Fail-open:** Mientras el post se analiza permanece visible, y si el backend o Jev fallan, se conserva visible por seguridad.
- **Recuperación bidireccional y "No me interesa" manual:** Cualquier post ocultado se colapsa en una barra oscura de una línea con botones **Mostrar** y **No me interesa** (este último es 100 % manual bajo tu clic —nunca automático— y acciona la opción nativa de LinkedIn para ayudarte a entrenar el algoritmo). Al expandirlo, muestra un botón **Ocultar de nuevo** en la cabecera y también puede gestionarse desde la pestaña **Ocultadas** del popup.
- **Deduplicación en 3 capas:** Memoria de pestaña (`PostManager`) $\rightarrow$ caché persistente en `chrome.storage.local` (hasta 1.000 hashes durante 7 días) $\rightarrow$ caché en memoria del backend por SHA-256 (30 minutos). Si reaparece una publicación sin cambios, no se vuelve a llamar a Jev.

---

## Arquitectura del proyecto

```text
clean-feed/
├── public/
│   ├── manifest.json             # Chrome / Edge Extension Manifest V3
│   └── icons/                    # Iconos 16, 32, 48 y 128 px
├── src/
│   ├── background/
│   │   └── service-worker.ts     # Cola de lotes, caché, métricas e historial
│   ├── content/
│   │   ├── index.ts              # Bootstrap del content script
│   │   ├── observer.ts           # MutationObserver en body + scroll pasivo + SPA
│   │   ├── extractor.ts          # Extracción resiliente (LinkedIn SDUI + legado)
│   │   ├── post-manager.ts       # Deduplicación, nodos reciclados y batching
│   │   ├── feed-filter.ts        # Badges, barra oscura y recuperación
│   │   └── styles.css            # Estilos inyectados (modo oscuro)
│   ├── services/
│   │   ├── cache.ts              # Hash normalizado + LRU/TTL en chrome.storage
│   │   ├── classifier.ts         # Motor puro de reglas de filtrado
│   │   └── jev-client.ts         # Cliente HTTP con rate limit y backoff
│   ├── popup/                    # Interfaz de configuración en React + TypeScript
│   └── types/                    # Esquemas Zod y tipos compartidos
├── backend/
│   └── src/
│       ├── server.ts             # Express + Helmet + CORS + Rate Limit
│       ├── routes/classify.ts    # /api/health, /api/classify, /api/classify/batch
│       ├── services/
│       │   ├── classifier-adapter.ts
│       │   ├── jev.ts            # Integración real con @typesafe-ai/sdk
│       │   └── batch-processor.ts
│       ├── dataset/              # 110 publicaciones etiquetadas (ES/EN)
│       └── scripts/eval-dataset.ts
└── tests/                        # Pruebas unitarias (Vitest)
```

---

## Seguridad y privacidad

- `TYPESAFE_API_KEY` vive únicamente en `backend/.env` y nunca se incluye en la extensión.
- La extensión lee solo el texto visible en el DOM del feed; no realiza scraping masivo, no accede a endpoints privados de LinkedIn ni envía cookies o credenciales al backend.
- El backend valida todas las solicitudes con **Zod**, restringe orígenes por CORS y no registra el contenido de las publicaciones en disco.

---

## Requisitos previos

- **Node.js 22+** (requerido por `@typesafe-ai/sdk`).
- **pnpm 10+**.
- Una **API key de TypeSafe AI** (obtenible en `https://console.typesafe.ai`).

---

## Instalación y uso

1. **Instalar dependencias:**
   ```bash
   pnpm install
   ```

2. **Configurar credenciales en el backend:**
   Copiá `backend/.env.example` a `backend/.env` y agregá tu clave:
   ```bash
   cp backend/.env.example backend/.env
   ```
   ```env
   PORT=3001
   TYPESAFE_API_KEY=tu_api_key_de_typesafe
   TYPESAFE_MODEL=jev-latest
   JEV_CONCURRENCY=4
   ```

3. **Iniciar el backend local:**
   ```bash
   pnpm backend:dev
   ```
   Podés comprobar el estado de conexión con Jev en `http://localhost:3001/api/health`.

4. **Compilar la extensión:**
   ```bash
   pnpm build
   ```

---

## Cargar la extensión en Microsoft Edge (o Chrome)

1. Abrí `edge://extensions` (o `chrome://extensions`).
2. Activá **Modo de desarrollador**.
3. Hacé clic en **Cargar desempaquetada** (*Load unpacked*).
4. Seleccioná la carpeta `dist/` generada en la raíz del proyecto.
5. Abrí `https://www.linkedin.com/feed/` (o recargá la pestaña si ya estaba abierta) y verificá desde el popup que el indicador muestre **Jev conectado**.

---

## Testing y evaluación del dataset

- **Pruebas unitarias (extensión + backend):**
  ```bash
  pnpm test:all
  ```
- **Verificación de tipos:**
  ```bash
  pnpm typecheck
  pnpm --filter linkedin-clean-feed-backend typecheck
  ```
- **Evaluación sobre el dataset de 110 publicaciones con Jev real:**
  ```bash
  pnpm eval:dataset
  ```
  *(Opcional: `pnpm --filter linkedin-clean-feed-backend eval:dataset -- --limit=20` para evaluar una muestra rápida.)*
