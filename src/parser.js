/**
 * parser.js — Módulo de Parseo de CSV para Diagrama Tiempo-Camino
 * Transforma archivos .csv al formato interno de datos de la aplicación.
 * Sin dependencias externas.
 */

'use strict';

/**
 * @typedef {Object} Hito
 * @property {number} orden   - Número de orden del hito (1, 2, 3...)
 * @property {number} prog    - Progresiva en metros (ej. 10000)
 * @property {Date}   fecha   - Objeto Date JavaScript del hito
 * @property {number} ts      - Timestamp Unix en ms (para cálculos)
 */

/**
 * @typedef {Object} Actividad
 * @property {string}  nombre - Nombre de la actividad
 * @property {string}  color  - Color hex asignado automáticamente
 * @property {Hito[]}  hitos  - Array de hitos ordenado ascendentemente
 * @property {boolean} visible - Si la actividad es visible en el gráfico
 */

// Paleta de colores predefinida de alta calidad para asignación automática
const PALETA_COLORES = [
  '#3B82F6', // Azul (primary)
  '#10B981', // Esmeralda (arte/estructuras)
  '#F59E0B', // Ámbar (subbase)
  '#EF4444', // Rojo (base)
  '#8B5CF6', // Violeta (asfalto)
  '#EC4899', // Rosa (señalización)
  '#06B6D4', // Cían
  '#14B8A6', // Turquesa
  '#F43F5E', // Rosa Fuerte
  '#6366F1', // Índigo
  '#84CC16', // Lima
  '#A855F7', // Púrpura
];

/**
 * Parsea una línea CSV respetando campos entre comillas.
 * Soporta separador coma (,).
 * @param {string} line
 * @returns {string[]}
 */
function parseCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        // Comilla escapada ("")
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

/**
 * Valida que una cadena sea un color hex válido.
 * @param {string} str
 * @returns {boolean}
 */
export function isValidHexColor(str) {
  return /^#([0-9A-Fa-f]{3}){1,2}$/.test(str);
}

/**
 * Parsea el texto de un archivo CSV y devuelve las actividades y filas planas.
 * Soporta archivos CSV de 4 COLUMNAS sin títulos (o con títulos si se detectan).
 * Formato del CSV esperado: Actividad, Hito_Orden, Progresiva, Fecha
 * @param {string} csvText - Contenido crudo del archivo .csv
 * @returns {{ actividades: Actividad[], rows: Object[], errors: string[], warnings: string[] }}
 */
export function parseCsv(csvText) {
  const errors = [];
  const warnings = [];
  const actividades = new Map(); // nombre → Actividad
  const rows = []; // Filas planas procesadas para la hoja de datos

  // Normalizar saltos de línea y dividir en líneas
  const lines = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  if (lines.length === 0 || (lines.length === 1 && !lines[0].trim())) {
    errors.push('El archivo CSV está vacío o no tiene datos.');
    return { actividades: [], rows: [], errors, warnings };
  }

  // Detectar si la primera línea contiene cabeceras (como "Actividad", "Progresiva", etc.)
  const firstLine = lines[0].replace(/^\uFEFF/, '').trim();
  const firstLineFields = parseCsvLine(firstLine).map((f) => f.replace(/"/g, '').trim());

  const hasHeader = firstLineFields.some((field) => {
    const f = field.toLowerCase();
    return f === 'actividad' || f === 'hito_orden' || f === 'progresiva' || f === 'fecha';
  });

  const startLineIdx = hasHeader ? 1 : 0;

  if (lines.length <= startLineIdx) {
    errors.push('El archivo CSV no contiene filas de datos.');
    return { actividades: [], rows: [], errors, warnings };
  }

  // ─── Filas de Datos ──────────────────────────────────────────────────────
  for (let i = startLineIdx; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue; // Ignorar líneas vacías

    const fields = parseCsvLine(rawLine);
    if (fields.length < 4) {
      warnings.push(`Fila ${i + 1}: Tiene menos de 4 columnas. Fila ignorada.`);
      continue;
    }

    // Mapeado estricto de 4 columnas:
    // 0: Actividad
    // 1: Hito_Orden
    // 2: Progresiva
    // 3: Fecha
    const nombre   = (fields[0] || '').replace(/"/g, '').trim();
    const ordenRaw = (fields[1] || '').replace(/"/g, '').trim();
    const progRaw  = (fields[2] || '').replace(/"/g, '').trim();
    const fechaRaw = (fields[3] || '').replace(/"/g, '').trim();

    // Guardar en la estructura de filas planas para la hoja de datos
    rows.push({
      actividad: nombre,
      hitoOrden: ordenRaw,
      progresiva: progRaw,
      fechaStr: fechaRaw,
    });

    // Validaciones para el gráfico
    if (!nombre) {
      warnings.push(`Fila ${i + 1}: Campo "Actividad" vacío. Fila ignorada en el gráfico.`);
      continue;
    }
    const orden = parseInt(ordenRaw, 10);
    if (isNaN(orden) || orden < 1) {
      warnings.push(`Fila ${i + 1}: Hito_Orden inválido "${ordenRaw}" para "${nombre}". Fila ignorada.`);
      continue;
    }
    const prog = parseInt(progRaw, 10);
    if (isNaN(prog)) {
      warnings.push(`Fila ${i + 1}: Progresiva inválida "${progRaw}" para "${nombre}". Fila ignorada.`);
      continue;
    }
    const fecha = new Date(fechaRaw + 'T00:00:00'); // Forzar interpretación local
    if (isNaN(fecha.getTime())) {
      warnings.push(`Fila ${i + 1}: Fecha inválida "${fechaRaw}" para "${nombre}". Fila ignorada.`);
      continue;
    }

    // Agregar o actualizar Actividad (el color se asigna al final secuencialmente)
    if (!actividades.has(nombre)) {
      actividades.set(nombre, {
        nombre,
        color: '#888888', // Temporal
        hitos: [],
        visible: true,
      });
    }

    const act = actividades.get(nombre);
    act.hitos.push({
      orden,
      prog,
      fecha,
      ts: fecha.getTime(),
    });
  }

  // ─── Asignar Colores y Ordenar Hitos ─────────────────────────────────────
  const result = [];
  let colorIndex = 0;
  for (const [nombre, act] of actividades) {
    // Asignación automática secuencial del color
    act.color = PALETA_COLORES[colorIndex % PALETA_COLORES.length];
    colorIndex++;

    act.hitos.sort((a, b) => a.orden - b.orden);
    if (act.hitos.length < 2) {
      warnings.push(`Actividad "${nombre}" tiene menos de 2 hitos. Se necesitan al menos 2 para dibujar un segmento.`);
    }
    result.push(act);
  }

  if (result.length === 0) {
    errors.push('No se encontraron actividades válidas en el CSV.');
  }

  return { actividades: result, rows, errors, warnings };
}

/**
 * Calcula el rendimiento promedio de un tramo entre dos hitos.
 * @param {Hito} h1 - Hito inicial
 * @param {Hito} h2 - Hito final
 * @returns {{ rendimiento: number, dias: number, distancia: number }}
 */
export function calcularRendimiento(h1, h2) {
  const distancia = Math.abs(h2.prog - h1.prog); // metros
  const dias = Math.abs(h2.ts - h1.ts) / (1000 * 60 * 60 * 24); // días
  const rendimiento = dias > 0 ? distancia / dias : 0; // m/día
  return { rendimiento, dias, distancia };
}

/**
 * Formatea una progresiva en metros al estilo "KM 10+000".
 * @param {number} metros
 * @returns {string}
 */
export function formatProgresiva(metros) {
  const km = Math.floor(metros / 1000);
  const m = metros % 1000;
  return `KM ${km}+${String(m).padStart(3, '0')}`;
}

/**
 * Datos de demostración incorporados en la aplicación (SIN cabecera y SIN color).
 * Formato: Actividad, Hito_Orden, Progresiva, Fecha
 */
export const DEMO_CSV = `"Excavación de Explanaciones",1,10000,2026-06-01
"Excavación de Explanaciones",2,13000,2026-06-18
"Excavación de Explanaciones",3,14500,2026-07-10
"Excavación de Explanaciones",4,17000,2026-07-22
"Excavación de Explanaciones",5,20000,2026-08-05
"Obras de Arte - Alcantarillas",1,11000,2026-06-05
"Obras de Arte - Alcantarillas",2,11050,2026-06-15
"Obras de Arte - Alcantarillas",3,13800,2026-07-08
"Obras de Arte - Alcantarillas",4,13850,2026-07-18
"Obras de Arte - Alcantarillas",5,16500,2026-08-01
"Obras de Arte - Alcantarillas",6,16550,2026-08-10
"Colocación de Subbase Granular",1,10000,2026-06-20
"Colocación de Subbase Granular",2,12500,2026-07-05
"Colocación de Subbase Granular",3,14000,2026-07-20
"Colocación de Subbase Granular",4,16000,2026-08-02
"Colocación de Subbase Granular",5,18500,2026-08-15
"Colocación de Base Granular",1,10000,2026-07-10
"Colocación de Base Granular",2,11500,2026-07-20
"Colocación de Base Granular",3,14000,2026-08-01
"Colocación de Base Granular",4,17000,2026-08-15
"Colocación de Base Granular",5,20000,2026-08-28
"Imprimación Asfáltica",1,10000,2026-07-22
"Imprimación Asfáltica",2,13000,2026-08-05
"Imprimación Asfáltica",3,16000,2026-08-18
"Imprimación Asfáltica",4,20000,2026-09-02
"Carpeta Asfáltica",1,10000,2026-08-10
"Carpeta Asfáltica",2,12000,2026-08-22
"Carpeta Asfáltica",3,15000,2026-09-05
"Carpeta Asfáltica",4,18000,2026-09-18
"Carpeta Asfáltica",5,20000,2026-09-28
`;
