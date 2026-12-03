'use client';

import { useEffect, useRef, useState } from 'react';
import type { Row } from '@/lib/types';

// 카카오 지도 JavaScript SDK. 키는 브라우저에 보이는 키라 NEXT_PUBLIC_로 넣고, 등록한 도메인에서만 동작해요.
const KEY = process.env.NEXT_PUBLIC_KAKAO_JS_KEY;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Kakao = any;
declare global {
  interface Window {
    kakao?: Kakao;
  }
}

let loading: Promise<Kakao> | null = null;
function loadKakao(): Promise<Kakao> {
  if (window.kakao?.maps?.LatLng) return Promise.resolve(window.kakao);
  if (!loading) {
    loading = new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${KEY}&autoload=false`;
      s.onload = () => (window.kakao?.maps ? window.kakao.maps.load(() => ok(window.kakao)) : fail(new Error('no maps')));
      s.onerror = () => {
        loading = null;
        fail(new Error('load'));
      };
      document.head.appendChild(s);
    });
  }
  return loading;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** 핀을 눌렀을 때 뜨는 간단 정보 (사진·이름·지역·유형·이동 시간·평점 + 자세히 보기) */
function popupHtml(r: Row) {
  const time = r.route?.minutes ?? r.minutes;
  const timeText = time !== undefined ? `${r.route ? '길찾기' : '약'} ${fmt(time)}${r.route?.over ? ' · 조건보다 오래 걸려요' : ''}` : '';
  const rating = r.google?.rating ? `★ ${r.google.rating}${r.google.reviews ? ` (${r.google.reviews})` : ''}` : '';
  return `<div class="w-64 overflow-hidden rounded-xl border border-stone-200 bg-white text-left shadow-xl">
    ${r.image ? `<img src="${esc(r.image)}" alt="" class="h-24 w-full object-cover" />` : ''}
    <div class="space-y-1 p-3">
      <div class="flex items-start justify-between gap-2">
        <p class="text-sm font-semibold leading-snug text-stone-900"><span class="mr-1 text-brand-600">${r.rank}</span>${esc(r.name)}</p>
        <button type="button" data-close aria-label="닫기" class="-mr-1 -mt-1 shrink-0 rounded px-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700">✕</button>
      </div>
      <p class="text-xs text-stone-500">${esc(r.area)} · ${esc(r.type)}</p>
      ${timeText || rating ? `<p class="text-xs text-stone-600">${[timeText, rating].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
      <button type="button" data-detail class="mt-2 w-full rounded-lg bg-brand-600 py-1.5 text-xs font-semibold text-white hover:bg-brand-700">자세히 보기</button>
    </div>
  </div>`;
}

const fmt = (n: number) => (n >= 60 ? `${Math.floor(n / 60)}시간${n % 60 ? ` ${n % 60}분` : ''}` : `${n}분`);

/** 추천 후보를 번호 핀으로, 출발지를 따로 찍은 지도. 핀이나 아래 목록을 누르면 상세를 열어요. */
export function ResultMap({
  rows: given,
  origin: givenOrigin,
  originName,
  originCoords,
  onAsk,
}: {
  rows: Row[];
  origin?: { name: string; lat: number; lng: number };
  originName?: string;
  originCoords?: [number, number];
  onAsk: (t: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // 좌표 없이 저장된 예전 대화는 서버에서 좌표를 받아 채워요
  const [filled, setFilled] = useState<{ points: Record<string, { lat: number; lng: number }>; origin?: { lat: number; lng: number } } | null>(null);
  const missing = given.some((r) => !r.lat || !r.lng) || (!givenOrigin && !!originName);
  useEffect(() => {
    if (!missing) return;
    let alive = true;
    fetch('/api/coords', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: given.map((r) => r.id), origin: originCoords ? undefined : originName }) })
      .then((r) => r.json())
      .then((d) => alive && setFilled(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, given.map((r) => r.id).join(), originName]);
  const rows = given.map((r) => (r.lat && r.lng ? r : { ...r, ...(filled?.points[r.id] ?? {}) }));
  const origin =
    givenOrigin ??
    (originName && originCoords
      ? { name: originName, lat: originCoords[0], lng: originCoords[1] }
      : originName && filled?.origin
        ? { name: originName, ...filled.origin }
        : undefined);
  const ask = useRef(onAsk);
  ask.current = onAsk;
  // 핀이나 아래 목록을 누르면 그 숙소의 간단 정보를 지도 위에 띄워요
  const openRef = useRef<(id: string) => void>(() => {});
  const [err, setErr] = useState<'nokey' | 'load' | null>(KEY ? null : 'nokey');
  const pts = rows.filter((r) => r.lat && r.lng);
  const sig = `${pts.map((r) => `${r.id}:${r.rank}:${r.route?.over ? 1 : 0}`).join()}|${origin?.lat},${origin?.lng}`;

  useEffect(() => {
    if (!KEY || !box.current) return;
    let alive = true;
    let ro: ResizeObserver | undefined;
    const overlays: Kakao[] = [];
    loadKakao()
      .then((kakao) => {
        if (!alive || !box.current) return;
        box.current.innerHTML = '';
        const map = new kakao.maps.Map(box.current, { center: new kakao.maps.LatLng(36.5, 127.8), level: 12 });
        map.addControl(new kakao.maps.ZoomControl(), kakao.maps.ControlPosition.RIGHT);
        const bounds = new kakao.maps.LatLngBounds();
        const add = (lat: number, lng: number, el: HTMLElement, z: number) => {
          const pos = new kakao.maps.LatLng(lat, lng);
          const o = new kakao.maps.CustomOverlay({ position: pos, content: el, yAnchor: 1, clickable: true, zIndex: z });
          o.setMap(map);
          overlays.push(o);
          bounds.extend(pos);
          return o;
        };
        // 순위가 높은 핀이 위에 오게 거꾸로 찍어요
        for (const r of [...pts].reverse()) {
          const el = document.createElement('button');
          el.type = 'button';
          const time = r.route?.minutes ?? r.minutes;
          // 이름은 핀 아래 라벨로 보여 줘요 (라벨은 핀 크기에 영향을 주지 않게 겹쳐 띄워서 핀이 움직이지 않아요)
          el.setAttribute('aria-label', `${r.rank}. ${r.name}${time !== undefined ? ` · ${fmt(time)}` : ''}`);
          el.className = 'group relative flex flex-col items-center';
          el.innerHTML = `<span class="flex h-8 min-w-8 items-center justify-center rounded-full border-2 border-white px-1.5 text-sm font-bold text-white shadow-md ${
            r.route?.over ? 'bg-stone-400' : r.rank <= 3 ? 'bg-brand-600' : 'bg-brand-500/90'
          }">${r.rank}</span><span class="-mt-0.5 h-2 w-2 rotate-45 bg-white shadow"></span><span class="pointer-events-none absolute left-1/2 top-full mt-1 hidden max-w-40 -translate-x-1/2 truncate whitespace-nowrap rounded bg-stone-900/85 px-1.5 py-0.5 text-[11px] text-white group-hover:block"></span>`;
          (el.lastElementChild as HTMLElement).textContent = r.name;
          el.onclick = () => open(r.id);
          const o = add(Number(r.lat), Number(r.lng), el, 100 - r.rank);
          // 핀이 겹쳐 있어도 마우스를 올린 핀과 이름 라벨이 맨 앞에 오게 해요 (정보 창보다는 아래)
          el.onmouseenter = () => o.setZIndex(250);
          el.onmouseleave = () => o.setZIndex(100 - r.rank);
        }
        if (origin) {
          const el = document.createElement('div');
          el.className = 'flex flex-col items-center';
          el.innerHTML = `<span class="rounded-full border-2 border-white bg-amber-500 px-2 py-1 text-xs font-bold text-white shadow-md">출발</span><span class="-mt-0.5 h-2 w-2 rotate-45 bg-white shadow"></span>`;
          el.title = origin.name;
          add(origin.lat, origin.lng, el, 200);
        }
        // 간단 정보 창 (한 번에 하나)
        const byId = new Map(pts.map((r) => [r.id, r]));
        let popup: Kakao = null;
        const closePopup = () => {
          popup?.setMap(null);
          popup = null;
        };
        function open(id: string) {
          const r = byId.get(id);
          if (!r) return;
          closePopup();
          const wrap = document.createElement('div');
          wrap.className = 'pb-12';
          wrap.innerHTML = popupHtml(r);
          wrap.querySelector('[data-close]')?.addEventListener('click', closePopup);
          wrap.querySelector('[data-detail]')?.addEventListener('click', () => {
            closePopup();
            ask.current(`${r.rank}번 자세히 보기`);
          });
          // 지도를 끌거나 누를 때 창 안 클릭이 지도로 넘어가지 않게 해요
          wrap.addEventListener('mousedown', (e) => e.stopPropagation());
          const pos = new kakao.maps.LatLng(Number(r.lat), Number(r.lng));
          popup = new kakao.maps.CustomOverlay({ position: pos, content: wrap, yAnchor: 1, clickable: true, zIndex: 300 });
          popup.setMap(map);
          // 정보 창이 핀 위로 뜨니까, 핀보다 조금 위쪽을 가운데로 옮겨서 창이 잘리지 않게 해요
          const proj = map.getProjection();
          const p = proj.pointFromCoords(pos);
          map.panTo(proj.coordsFromPoint(new kakao.maps.Point(p.x, p.y - 110)));
        }
        openRef.current = open;
        kakao.maps.event.addListener(map, 'click', closePopup);
        overlays.push({ setMap: () => closePopup() });
        const fit = () => {
          map.relayout();
          if (!bounds.isEmpty()) map.setBounds(bounds, 48, 48, 48, 48);
        };
        fit();
        // 패널 폭이 바뀌면 지도 크기를 다시 맞춰요
        ro = new ResizeObserver(fit);
        ro.observe(box.current);
      })
      .catch(() => alive && setErr('load'));
    return () => {
      alive = false;
      ro?.disconnect();
      overlays.forEach((o) => o.setMap(null));
    };
    // 같은 결과면 다시 그리지 않아요 (sig에 순위·좌표가 들어 있어요)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  if (err) {
    return (
      <div className="m-3 rounded-xl border border-stone-200 bg-white p-6 text-sm text-stone-600">
        {err === 'nokey' ? (
          <>
            지도를 보려면 카카오 JavaScript 키가 필요해요. <code className="rounded bg-stone-100 px-1">.env</code>에 <code className="rounded bg-stone-100 px-1">NEXT_PUBLIC_KAKAO_JS_KEY</code>를 넣고 서버를 다시 켜 주세요.
          </>
        ) : (
          <>카카오 지도를 불러오지 못했어요. 카카오 개발자 콘솔에 이 사이트 주소(예: http://localhost:3000)가 등록돼 있는지, 카카오맵 사용이 켜져 있는지 확인해 주세요.</>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={box} className="min-h-[320px] flex-1 bg-stone-100" />
      <ol className="max-h-48 shrink-0 overflow-y-auto border-t border-stone-200 bg-white px-3 py-2 text-sm">
        {origin && (
          <li className="flex items-center gap-2 py-1 text-stone-500">
            <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white">출발</span>
            {origin.name}
          </li>
        )}
        {pts.map((r) => {
          const time = r.route?.minutes ?? r.minutes;
          return (
            <li key={r.id}>
              <button onClick={() => openRef.current(r.id)} className="flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-stone-50">
                <span className={`flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold text-white ${r.route?.over ? 'bg-stone-400' : 'bg-brand-600'}`}>{r.rank}</span>
                <span className="truncate text-stone-800">{r.name}</span>
                <span className="shrink-0 text-xs text-stone-500">{r.area}</span>
                {time !== undefined && (
                  <span className="ml-auto shrink-0 text-xs text-stone-500">
                    {r.route ? '길찾기 ' : '약 '}
                    {fmt(time)}
                  </span>
                )}
              </button>
            </li>
          );
        })}
        {pts.length < rows.length && <li className="py-1 text-xs text-stone-400">좌표가 없는 {rows.length - pts.length}곳은 지도에 표시하지 못했어요.</li>}
      </ol>
    </div>
  );
}
