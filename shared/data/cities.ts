import type { PunjabCity } from '../types'

/**
 * Single source of truth for the ten administrative divisions of Punjab,
 * Pakistan, tracked by AirGuard Punjab.
 *
 * Each entry stores the division name plus the representative coordinates of
 * its division headquarters city. These coordinates are what the Open-Meteo
 * Air Quality API is queried with — the API returns CAMS **model** output for
 * the grid cell nearest each point. No atmospheric monitoring station is
 * implied; division HQ coordinates are only an anchor for the model grid.
 *
 * Keep this the ONLY place where division names/coordinates are defined.
 */
export const CITIES: PunjabCity[] = [
  {
    id: 'lahore',
    name: 'Lahore',
    division: 'Lahore Division',
    lat: 31.5204,
    lng: 74.3587,
    population: '≈13.5M',
  },
  {
    id: 'rawalpindi',
    name: 'Rawalpindi',
    division: 'Rawalpindi Division',
    lat: 33.5651,
    lng: 73.0169,
    population: '≈2.1M',
  },
  {
    id: 'gujrat',
    name: 'Gujrat',
    division: 'Gujrat Division',
    lat: 32.5742,
    lng: 74.0754,
    population: '≈0.4M',
  },
  {
    id: 'gujranwala',
    name: 'Gujranwala',
    division: 'Gujranwala Division',
    lat: 32.1877,
    lng: 74.1945,
    population: '≈2.4M',
  },
  {
    id: 'faisalabad',
    name: 'Faisalabad',
    division: 'Faisalabad Division',
    lat: 31.4504,
    lng: 73.135,
    population: '≈3.7M',
  },
  {
    id: 'sargodha',
    name: 'Sargodha',
    division: 'Sargodha Division',
    lat: 32.0836,
    lng: 72.6711,
    population: '≈0.7M',
  },
  {
    id: 'multan',
    name: 'Multan',
    division: 'Multan Division',
    lat: 30.1575,
    lng: 71.5249,
    population: '≈2.2M',
  },
  {
    id: 'sahiwal',
    name: 'Sahiwal',
    division: 'Sahiwal Division',
    lat: 30.6682,
    lng: 73.1114,
    population: '≈0.5M',
  },
  {
    id: 'dg-khan',
    name: 'Dera Ghazi Khan',
    division: 'Dera Ghazi Khan Division',
    lat: 30.0561,
    lng: 70.6348,
    population: '≈0.5M',
  },
  {
    id: 'bahawalpur',
    name: 'Bahawalpur',
    division: 'Bahawalpur Division',
    lat: 29.3956,
    lng: 71.6836,
    population: '≈0.9M',
  },
]

export function getCity(id: string): PunjabCity | undefined {
  return CITIES.find((c) => c.id === id)
}

export const DEFAULT_CITY_ID = 'lahore'
