import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Loader2, LocateFixed, MapPin, Minus, Plus, Search, X } from 'lucide-react';
import { addressService, AreaSearchResult } from '../../services/addressService';
import { getBrowserLocation } from '../../services/geoService';

interface MapPinPickerProps {
  initialLatitude: number;
  initialLongitude: number;
  onConfirm: (result: AreaSearchResult) => void;
}

const INDIA_FALLBACK_COORDS = { latitude: 19.3515, longitude: 72.8525 };

export const MapPinPicker: React.FC<MapPinPickerProps> = ({
  initialLatitude,
  initialLongitude,
  onConfirm,
}) => {
  const startLat = initialLatitude && Math.abs(initialLatitude) > 0.01 ? initialLatitude : INDIA_FALLBACK_COORDS.latitude;
  const startLng = initialLongitude && Math.abs(initialLongitude) > 0.01 ? initialLongitude : INDIA_FALLBACK_COORDS.longitude;

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const reverseTimerRef = useRef<number | null>(null);
  const reqSeqRef = useRef(0);

  const [isDragging, setIsDragging] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [resolved, setResolved] = useState<AreaSearchResult>({
    id: `pin_${startLat.toFixed(4)}_${startLng.toFixed(4)}`,
    area: 'Selected Area',
    fullAddress: `Lat ${startLat.toFixed(5)}, Lng ${startLng.toFixed(5)}`,
    city: '',
    latitude: startLat,
    longitude: startLng,
  });

  // Search box inside map view
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<AreaSearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  const resolveCenter = (lat: number, lng: number) => {
    if (reverseTimerRef.current !== null) {
      window.clearTimeout(reverseTimerRef.current);
    }
    setResolving(true);
    const seq = ++reqSeqRef.current;

    reverseTimerRef.current = window.setTimeout(async () => {
      try {
        const result = await addressService.reverseGeocodeArea(lat, lng);
        if (seq === reqSeqRef.current) {
          setResolved(result);
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setResolving(false);
        }
      }
    }, 350);
  };

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [startLat, startLng],
      zoom: 17,
      zoomControl: false,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      maxZoom: 19,
      subdomains: 'abcd',
      attribution: '&copy; OpenStreetMap &copy; CARTO',
    }).addTo(map);

    map.on('movestart', () => {
      setIsDragging(true);
      setGpsError(null);
    });

    map.on('moveend', () => {
      setIsDragging(false);
      const center = map.getCenter();
      resolveCenter(center.lat, center.lng);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      map.panTo(e.latlng, { animate: true });
    });

    mapRef.current = map;

    // Ensure proper layout inside modal animations
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 180);

    resolveCenter(startLat, startLng);

    return () => {
      window.clearTimeout(resizeTimer);
      if (reverseTimerRef.current !== null) {
        window.clearTimeout(reverseTimerRef.current);
      }
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Debounced area search inside map
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const results = await addressService.searchAreasNominatim(q, controller.signal);
        setSearchResults(results);
      } catch (err: any) {
        if (err?.name !== 'AbortError') setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 320);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const handleJumpToSearchResult = (res: AreaSearchResult) => {
    setSearchQuery('');
    setSearchResults([]);
    setResolved(res);
    if (mapRef.current) {
      mapRef.current.setView([res.latitude, res.longitude], 17, { animate: true });
    }
  };

  const handleLocateMe = async () => {
    setLocatingGps(true);
    setGpsError(null);
    try {
      const coords = await getBrowserLocation();
      if (mapRef.current) {
        mapRef.current.setView([coords.latitude, coords.longitude], 18, { animate: true });
      }
      resolveCenter(coords.latitude, coords.longitude);
    } catch (err: any) {
      setGpsError(err?.message || 'Unable to get GPS location. Drag the map pin manually.');
    } finally {
      setLocatingGps(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* INTERACTIVE MAP STAGE */}
      <div className="relative flex-1 min-h-[300px] sm:min-h-[340px] w-full bg-slate-100 overflow-hidden">
        <div ref={mapContainerRef} className="absolute inset-0 z-0" />

        {/* TOP SEARCH OVERLAY */}
        <div className="absolute top-3 left-3 right-3 z-[400] space-y-1.5">
          <div className="relative">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search street, building or area..."
              className="w-full h-10 pl-9 pr-9 rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200/90 text-xs font-semibold text-slate-900 placeholder:text-slate-400 shadow-md focus:outline-none focus:border-orange-500"
            />
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            {searching ? (
              <Loader2 className="w-4 h-4 text-orange-500 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
            ) : searchQuery ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchResults([]);
                }}
                className="p-1 rounded-full text-slate-400 hover:text-slate-700 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                aria-label="Clear map search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : null}
          </div>

          {searchResults.length > 0 && (
            <div className="bg-white/98 backdrop-blur-md rounded-2xl border border-slate-200 shadow-xl max-h-44 overflow-y-auto divide-y divide-slate-100">
              {searchResults.map((res) => (
                <button
                  key={res.id}
                  type="button"
                  onClick={() => handleJumpToSearchResult(res)}
                  className="w-full px-3 py-2 text-left hover:bg-orange-50 flex items-start gap-2 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5 text-orange-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">{res.area}</p>
                    <p className="text-[11px] text-slate-500 truncate">{res.fullAddress}</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* CENTER PIN OVERLAY */}
        <div
          className="absolute inset-0 pointer-events-none z-[350] flex flex-col items-center justify-center"
          aria-hidden="true"
        >
          <div
            className={`transition-transform duration-150 flex flex-col items-center ${
              isDragging ? '-translate-y-3 scale-105' : 'translate-y-0'
            }`}
          >
            <span className="px-2.5 py-1 rounded-full bg-slate-900/90 text-white text-[10px] font-bold shadow-lg mb-1 whitespace-nowrap">
              {isDragging ? 'Release to drop pin' : 'Move map to place pin'}
            </span>
            <div className="w-9 h-9 rounded-full bg-orange-600 text-white flex items-center justify-center shadow-lg shadow-orange-600/40 ring-4 ring-white">
              <MapPin className="w-5 h-5 stroke-[2.4]" />
            </div>
            <div className="w-0.5 h-3 bg-orange-600 -mt-0.5 rounded-full" />
          </div>
          <span
            className={`rounded-full bg-slate-900/35 blur-[1px] transition-all duration-150 -mt-0.5 ${
              isDragging ? 'w-3 h-1.5 opacity-60' : 'w-2 h-1 opacity-90'
            }`}
          />
        </div>

        {/* MAP CONTROLS (Zoom & Locate Me) */}
        <div className="absolute right-3 bottom-4 z-[400] flex flex-col gap-2">
          <div className="bg-white rounded-xl border border-slate-200 shadow-md overflow-hidden flex flex-col divide-y divide-slate-100">
            <button
              type="button"
              onClick={() => mapRef.current?.zoomIn()}
              className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-50 cursor-pointer"
              aria-label="Zoom in"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => mapRef.current?.zoomOut()}
              className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-50 cursor-pointer"
              aria-label="Zoom out"
            >
              <Minus className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleLocateMe()}
            disabled={locatingGps}
            className="w-9 h-9 rounded-xl bg-white hover:bg-orange-50 text-orange-600 border border-slate-200 shadow-md flex items-center justify-center cursor-pointer disabled:opacity-60"
            title="Use current GPS location"
            aria-label="Locate me on map"
          >
            {locatingGps ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <LocateFixed className="w-4 h-4 stroke-[2.2]" />
            )}
          </button>
        </div>
      </div>

      {/* BOTTOM RESOLVED ADDRESS & CONFIRM CTA */}
      <div className="bg-white border-t border-slate-200/80 p-4 space-y-3 shrink-0">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0 mt-0.5">
            {resolving ? (
              <Loader2 className="w-4.5 h-4.5 animate-spin" />
            ) : (
              <MapPin className="w-4.5 h-4.5 stroke-[2.3]" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-extrabold text-slate-900 truncate">
              {resolving ? 'Finding locality...' : resolved.area}
            </p>
            <p className="text-xs text-slate-500 line-clamp-2 mt-0.5 leading-snug">
              {resolved.fullAddress}
            </p>
            <p className="text-[10px] font-mono text-slate-400 mt-1">
              {resolved.latitude.toFixed(5)}, {resolved.longitude.toFixed(5)}
            </p>
          </div>
        </div>

        {gpsError && (
          <p className="text-[11px] font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-1.5">
            {gpsError}
          </p>
        )}

        <button
          id="confirm-map-pin-btn"
          type="button"
          onClick={() => onConfirm(resolved)}
          disabled={resolving}
          className="w-full h-12 rounded-2xl bg-orange-600 hover:bg-orange-700 active:scale-[0.99] text-white font-extrabold text-sm shadow-md shadow-orange-600/25 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-70"
        >
          {resolving ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Resolving Pin...</span>
            </>
          ) : (
            <span>Confirm Location</span>
          )}
        </button>
      </div>
    </div>
  );
};
