import { NextResponse } from 'next/server';

/**
 * 指定日・指定地点の日の入り／薄明終了時刻を返す（sunrise-sunset.org を中継）。
 * 端末保存版では設定は端末内にあるため、緯度・経度は必ずクエリで受け取る。
 * 利用者データは一切受け取らない・保存しない。
 */

const TWILIGHT_TYPES = ['sunset', 'civil', 'nautical', 'astronomical'] as const;
type TwilightType = (typeof TWILIGHT_TYPES)[number];

const MAX_DATES = 62;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function formatToJSTHHMM(isoString: string): string {
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);

  const lat = Number(searchParams.get('lat'));
  const lng = Number(searchParams.get('lng'));
  if (!searchParams.get('lat') || !searchParams.get('lng') || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return badRequest('lat and lng parameters are required');
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return badRequest('lat/lng out of range');
  }

  const twilightParam = searchParams.get('twilightType') || 'civil';
  if (!(TWILIGHT_TYPES as readonly string[]).includes(twilightParam)) {
    return badRequest('invalid twilightType');
  }
  const twilightType = twilightParam as TwilightType;

  const raw = searchParams.get('dates') ?? searchParams.get('date') ?? '';
  const targetDates = Array.from(new Set(raw.split(',').filter(Boolean)));
  if (targetDates.length === 0) {
    return badRequest('date or dates parameter is required');
  }
  if (targetDates.length > MAX_DATES || !targetDates.every((d) => DATE_RE.test(d))) {
    return badRequest('invalid dates parameter');
  }

  const results: Record<string, { sunset: string; civil: string; nautical: string; astronomical: string; selectedTime: string }> = {};

  await Promise.all(
    targetDates.map(async (d) => {
      try {
        const url = new URL('https://api.sunrise-sunset.org/json');
        url.searchParams.set('lat', String(lat));
        url.searchParams.set('lng', String(lng));
        url.searchParams.set('date', d);
        url.searchParams.set('formatted', '0');
        const res = await fetch(url, { next: { revalidate: 86400 } });
        if (!res.ok) return;
        const json = await res.json();
        if (json.status !== 'OK' || !json.results) return;
        const r = json.results;
        const times = {
          sunset: formatToJSTHHMM(r.sunset),
          civil: formatToJSTHHMM(r.civil_twilight_end),
          nautical: formatToJSTHHMM(r.nautical_twilight_end),
          astronomical: formatToJSTHHMM(r.astronomical_twilight_end),
        };
        results[d] = { ...times, selectedTime: times[twilightType] };
      } catch (e) {
        console.error(`Failed to fetch sunset for ${d}:`, e);
      }
    })
  );

  return NextResponse.json({ twilightType, data: results });
}
