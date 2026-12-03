import { NextResponse } from 'next/server';
import { campById, originCoords } from '@/lib/data';

export const runtime = 'nodejs';

/** 지도용 좌표. 좌표가 저장되기 전에 만든 예전 대화도 지도에 찍을 수 있게 숙소 id·출발지 이름으로 좌표를 돌려줘요 */
export async function POST(req: Request) {
  const { ids, origin } = (await req.json().catch(() => ({}))) as { ids?: unknown; origin?: unknown };
  const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string').slice(0, 30) : [];
  const points: Record<string, { lat: number; lng: number }> = {};
  for (const id of list) {
    const c = campById(id);
    const lat = Number(c?.mapY);
    const lng = Number(c?.mapX);
    if (lat && lng) points[id] = { lat, lng };
  }
  const o = typeof origin === 'string' ? originCoords(origin) : undefined;
  return NextResponse.json({ points, origin: o ? { lat: o[0], lng: o[1] } : undefined });
}
