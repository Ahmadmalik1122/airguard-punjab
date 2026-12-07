import type {
  AqiCategoryMeta,
  CategoryKey,
  PollutantKey,
  PollutantMeta,
  Reading,
} from '../types'

/**
 * US EPA AQI helpers. The live data layer converts provider concentrations
 * using the published breakpoint tables so that numbers on screen are
 * internally consistent and correctly labelled as "US AQI".
 *
 * PM2.5 uses the US EPA 2024 breakpoints (9.0 / 35.4 / 55.4 / 125.4 / 225.4 / 325.4 µg/m³),
 * the same table Open-Meteo documents for its `us_aqi` fields, so a locally derived value is on
 * the same scale as the provider's headline AQI.
 *
 * NOTE: the provider applies EPA averaging (24 h for PM, 8 h for O3/CO). When the provider
 * supplies per-pollutant sub-indexes (`Reading.subAqi`) those are preferred via
 * `pollutantSubAqi`; `subIndex` below is the instantaneous-value fallback.
 */

interface BreakpointTable {
  /** Concentration breakpoints [Clow, Chigh] per category, in the pollutant's unit. */
  c: number[][]
  /** AQI breakpoints [Ilow, Ihigh] per category. */
  i: [number, number][]
  /** Truncate (PM) or round (gases) raw concentration first. */
  truncate: boolean
}

const AQI_BOUNDS: [number, number][] = [
  [0, 50],
  [51, 100],
  [101, 150],
  [151, 200],
  [201, 300],
  [301, 500],
]

export const POLLUTANT_BREAKPOINTS: Record<PollutantKey, BreakpointTable> = {
  pm25: {
    c: [
      [0.0, 9.0],
      [9.1, 35.4],
      [35.5, 55.4],
      [55.5, 125.4],
      [125.5, 225.4],
      [225.5, 325.4],
    ],
    i: AQI_BOUNDS,
    truncate: true,
  },
  pm10: {
    c: [
      [0, 55],
      [56, 155],
      [156, 255],
      [256, 355],
      [356, 425],
      [426, 505],
      [506, 604],
    ],
    i: [...AQI_BOUNDS, [501, 500]],
    truncate: true,
  },
  no2: {
    c: [
      [0, 53],
      [54, 100],
      [101, 360],
      [361, 649],
      [650, 1249],
      [1250, 2049],
      [2050, 5000],
    ],
    i: [...AQI_BOUNDS, [501, 500]],
    truncate: false,
  },
  o3: {
    c: [
      [0, 54],
      [55, 70],
      [71, 85],
      [86, 105],
      [106, 200],
      [201, 400],
      [401, 500],
    ],
    i: [...AQI_BOUNDS, [501, 500]],
    truncate: false,
  },
  so2: {
    c: [
      [0, 35],
      [36, 75],
      [76, 185],
      [186, 304],
      [305, 604],
      [605, 1004],
      [1005, 2000],
    ],
    i: [...AQI_BOUNDS, [501, 500]],
    truncate: false,
  },
  co: {
    c: [
      [0.0, 4.4],
      [4.5, 9.4],
      [9.5, 12.4],
      [12.5, 15.4],
      [15.5, 30.4],
      [30.5, 40.4],
      [40.5, 50.4],
    ],
    i: [...AQI_BOUNDS, [501, 500]],
    truncate: false,
  },
}

/** US AQI sub-index for a single pollutant concentration. */
export function subIndex(key: PollutantKey, concentration: number): number {
  const table = POLLUTANT_BREAKPOINTS[key]
  let c = concentration
  if (c < 0 || !Number.isFinite(c)) c = 0
  // EPA precision: PM2.5 is truncated to one decimal, PM10 to the integer.
  c = table.truncate ? (key === 'pm25' ? Math.floor(c * 10) / 10 : Math.floor(c)) : Math.round(c)

  if (c > table.c[table.c.length - 1][1]) return 500

  for (let idx = 0; idx < table.c.length; idx += 1) {
    const [clow, chigh] = table.c[idx]
    // Bands are non-overlapping after rounding, so a simple range check is
    // enough (a value exactly at Clow resolves to this band's Ilow per EPA).
    if (c >= clow && c <= chigh) {
      const [ilow, ihigh] = table.i[idx]
      const span = chigh - clow
      const iSpan = ihigh - ilow
      const value = ilow + ((c - clow) / span) * iSpan
      return Math.round(value)
    }
  }
  return 500
}

/** Provider sub-index for a pollutant when available, otherwise derived from the concentration. */
export function pollutantSubAqi(r: Reading, key: PollutantKey): number {
  const provided = r.subAqi?.[key]
  return typeof provided === 'number' && Number.isFinite(provided) ? provided : subIndex(key, r[key])
}

/** Overall AQI for a full reading — the maximum pollutant sub-index. */
export function overallAqi(r: Omit<Reading, 'aqi' | 't'>): number {
  const aqi = Math.max(
    subIndex('pm25', r.pm25),
    subIndex('pm10', r.pm10),
    subIndex('no2', r.no2),
    subIndex('o3', r.o3),
    subIndex('so2', r.so2),
    subIndex('co', r.co),
  )
  return Math.max(0, Math.min(500, aqi))
}

export const AQI_CATEGORIES: AqiCategoryMeta[] = [
  {
    key: 'good',
    label: 'Good',
    short: 'Good',
    color: 'var(--ag-good)',
    max: 50,
    range: '0–50',
    advice:
      'Air quality is satisfactory and poses little or no risk. A good day to be outdoors.',
  },
  {
    key: 'moderate',
    label: 'Moderate',
    short: 'Moderate',
    color: 'var(--ag-moderate)',
    max: 100,
    range: '51–100',
    advice:
      'Acceptable air quality, though unusually sensitive people should consider limiting long outdoor exertion.',
  },
  {
    key: 'usg',
    label: 'Unhealthy for Sensitive Groups',
    short: 'Sensitive',
    color: 'var(--ag-usg)',
    max: 150,
    range: '101–150',
    advice:
      'Children, older adults, and people with heart or lung disease should reduce prolonged outdoor exertion.',
  },
  {
    key: 'unhealthy',
    label: 'Unhealthy',
    short: 'Unhealthy',
    color: 'var(--ag-unhealthy)',
    max: 200,
    range: '151–200',
    advice:
      'Everyone may begin to feel effects. Limit outdoor activity, keep windows closed, and consider a mask outdoors.',
  },
  {
    key: 'vunhealthy',
    label: 'Very Unhealthy',
    short: 'Very Unhealthy',
    color: 'var(--ag-vunhealthy)',
    max: 300,
    range: '201–300',
    advice:
      'Health alert. Avoid outdoor exertion, run air purifiers indoors, and wear a rated mask if you must go out.',
  },
  {
    key: 'hazardous',
    label: 'Hazardous',
    short: 'Hazardous',
    color: 'var(--ag-hazardous)',
    max: Number.POSITIVE_INFINITY,
    range: '301+',
    advice:
      'Emergency conditions. Stay indoors with filtered air if possible and follow official smog advisories.',
  },
]

export function categoryFor(aqi: number): AqiCategoryMeta {
  const safe = Number.isFinite(aqi) ? Math.max(0, aqi) : 0
  return AQI_CATEGORIES.find((c) => safe <= c.max) ?? AQI_CATEGORIES[AQI_CATEGORIES.length - 1]
}

export function categoryKeyFor(aqi: number): CategoryKey {
  return categoryFor(aqi).key
}

export const POLLUTANTS: PollutantMeta[] = [
  {
    key: 'pm25',
    label: 'PM2.5',
    short: 'PM2.5',
    unit: 'µg/m³',
    description:
      'Fine inhalable particles under 2.5 microns — the dominant driver of winter smog in Punjab.',
  },
  {
    key: 'pm10',
    label: 'PM10',
    short: 'PM10',
    unit: 'µg/m³',
    description:
      'Coarser inhalable particles from dust, construction, and road traffic.',
  },
  {
    key: 'no2',
    label: 'Nitrogen dioxide',
    short: 'NO₂',
    unit: 'ppb',
    description: 'Traffic and industrial combustion gas; irritates airways.',
  },
  {
    key: 'o3',
    label: 'Ground-level ozone',
    short: 'O₃',
    unit: 'ppb',
    description:
      'Secondary pollutant formed in sunlight; peaks on bright afternoons.',
  },
  {
    key: 'so2',
    label: 'Sulfur dioxide',
    short: 'SO₂',
    unit: 'ppb',
    description: 'Emitted by industry and coal/biomass burning.',
  },
  {
    key: 'co',
    label: 'Carbon monoxide',
    short: 'CO',
    unit: 'ppm',
    description: 'Odourless gas from incomplete combustion, mostly vehicles.',
  },
]

export function pollutantMeta(key: PollutantKey): PollutantMeta {
  return POLLUTANTS.find((p) => p.key === key) ?? POLLUTANTS[0]
}

/** Pollutant with the largest share of the overall AQI ("dominant pollutant"). */
export function dominantPollutant(r: Reading): PollutantMeta & { subAqi: number } {
  const entries = POLLUTANTS.map((p) => ({
    meta: p,
    subAqi: pollutantSubAqi(r, p.key),
  }))
  entries.sort((a, b) => b.subAqi - a.subAqi)
  return { ...entries[0].meta, subAqi: entries[0].subAqi }
}

/** Simple quality gate used to clamp generated values. */
export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}
