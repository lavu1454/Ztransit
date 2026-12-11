import dotenv from 'dotenv';

dotenv.config({ override: true });

export function getReclaimApiBase(): string {
  const val = (process.env.RECLAIM_API_BASE || '').trim().replace(/\/+$/, '');
  if (!val || val.includes('reclaim.ai')) {
    return 'https://api.reclaim.city';
  }
  return val;
}

export function getReclaimMapsBase(): string {
  const val = (process.env.RECLAIM_MAPS_BASE || '').trim().replace(/\/+$/, '');
  if (!val || val.includes('reclaim.ai')) {
    return 'https://maps.reclaim.city';
  }
  return val;
}

export function getReclaimMetroBase(): string {
  const val = (process.env.RECLAIM_METRO_RT_BASE || '').trim().replace(/\/+$/, '');
  if (!val || val.includes('reclaim.ai') || val === 'https://api.reclaim.city') {
    return 'https://metro.reclaim.city';
  }
  return val;
}
