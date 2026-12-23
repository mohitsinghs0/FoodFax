import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  ImagePlus,
  Loader2,
  LocateFixed,
  MapPin,
  MoreVertical,
  Navigation,
  Pencil,
  PlusSquare,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AuthUser, RecentLocation, SavedAddress } from '../../types';
import { calculateDistanceKm, formatDistance } from '../../services/geoService';
import {
  addressService,
  AreaSearchResult,
  formatAddressSummary,
  isRealSupabaseUser,
} from '../../services/addressService';

const MapPinPicker = React.lazy(() =>
  import('./MapPinPicker').then((m) => ({ default: m.MapPinPicker }))
);

export interface ActiveLocationSelection {
  latitude: number;
  longitude: number;
  area: string;
  city: string;
  fullAddress?: string;
  pincode?: string;
  mode: 'live' | 'locked';
  addressId?: string;
}

interface LocationPickerModalProps {
  isOpen: boolean;
  canClose: boolean;
  currentUser: AuthUser | null;
  activeLocation: {
    latitude: number;
    longitude: number;
    area: string;
    city: string;
    mode?: 'live' | 'locked';
    addressId?: string;
  };
  gpsLoading: boolean;
  gpsMessage: string | null;
  initialView?: 'select' | 'form';
  onClose: () => void;
  onTriggerGps: () => void;
  onSelectLocation: (loc: ActiveLocationSelection) => void;
  onRequireSignIn?: () => void;
  onAddressSaved?: (addresses: SavedAddress[], primary: SavedAddress) => void;
}

const PRESET_LABELS = ['Home', 'Work', 'Other'] as const;

export const LocationPickerModal: React.FC<LocationPickerModalProps> = ({
  isOpen,
  canClose,
  currentUser,
  activeLocation,
  gpsLoading,
  gpsMessage,
  initialView = 'select',
  onClose,
  onTriggerGps,
  onSelectLocation,
  onRequireSignIn,
  onAddressSaved,
}) => {
  const [view, setView] = useState<'select' | 'form' | 'map'>(initialView);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<AreaSearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  // Persisted user location data
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [recentLocations, setRecentLocations] = useState<RecentLocation[]>([]);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // Form state
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [flatNumber, setFlatNumber] = useState('');
  const [buildingStreet, setBuildingStreet] = useState('');
  const [formArea, setFormArea] = useState(activeLocation.area || '');
  const [formFullAddress, setFormFullAddress] = useState(
    [activeLocation.area, activeLocation.city].filter(Boolean).join(', ')
  );
  const [formCity, setFormCity] = useState(activeLocation.city || '');
  const [formPincode, setFormPincode] = useState('');
  const [formCoords, setFormCoords] = useState({
    latitude: activeLocation.latitude,
    longitude: activeLocation.longitude,
  });
  const [useAccountDetails, setUseAccountDetails] = useState(true);
  const [receiverName, setReceiverName] = useState('');
  const [receiverPhone, setReceiverPhone] = useState('');
  const [addressLabel, setAddressLabel] = useState('Home');
  const [isEditingLabel, setIsEditingLabel] = useState(false);
  const [customLabel, setCustomLabel] = useState('');
  const [instructions, setInstructions] = useState('');
  const [showInstructionsInput, setShowInstructionsInput] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(undefined);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [resolvingArea, setResolvingArea] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const isLoggedIn = isRealSupabaseUser(currentUser);
  const hasActiveCoords =
    Boolean(activeLocation.latitude && activeLocation.longitude) &&
    Math.abs(activeLocation.latitude) > 0.01;

  // Reset state when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setView(initialView);
    setFeedback(null);
    setSearchQuery('');
    setSearchResults([]);
    setOpenMenuId(null);
  }, [isOpen, initialView]);

  // Close kebab menu on outside click
  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = () => setOpenMenuId(null);
    document.addEventListener('click', handleOutside);
    return () => document.removeEventListener('click', handleOutside);
  }, [openMenuId]);

  // Load saved addresses & recent locations from Supabase (or guest session recents)
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoadingSaved(true);
    addressService
      .loadUserLocationData(currentUser)
      .then(({ savedAddresses: sa, recentLocations: rl }) => {
        if (!active) return;
        setSavedAddresses(sa);
        setRecentLocations(rl);
      })
      .catch((err) => {
        console.warn('[LocationPickerModal] load failed:', err);
      })
      .finally(() => {
        if (active) setLoadingSaved(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, currentUser?.id]);

  // Debounced OpenStreetMap Nominatim search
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
        if (err?.name !== 'AbortError') {
          setSearchResults([]);
        }
      } finally {
        setSearching(false);
      }
    }, 320);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  if (!isOpen) return null;

  const formatTileDistance = (lat: number, lng: number): string | null => {
    if (!hasActiveCoords || !lat || !lng) return null;
    const km = calculateDistanceKm(activeLocation.latitude, activeLocation.longitude, lat, lng);
    if (!Number.isFinite(km) || km >= 999) return null;
    return formatDistance(km);
  };

  const isSavedAddressSelected = (addr: SavedAddress): boolean => {
    if (activeLocation.addressId && activeLocation.addressId === addr.id) return true;
    if (
      hasActiveCoords &&
      Math.abs(activeLocation.latitude - addr.latitude) < 0.0005 &&
      Math.abs(activeLocation.longitude - addr.longitude) < 0.0005
    ) {
      return true;
    }
    return false;
  };

  const hydrateFormFromActiveLocation = async () => {
    setEditingId(undefined);
    setFlatNumber('');
    setBuildingStreet('');
    setFormArea(activeLocation.area || '');
    setFormCity(activeLocation.city || '');
    setFormFullAddress([activeLocation.area, activeLocation.city].filter(Boolean).join(', '));
    setFormCoords({
      latitude: activeLocation.latitude || 0,
      longitude: activeLocation.longitude || 0,
    });
    setFormPincode('');
    setUseAccountDetails(isLoggedIn);
    setReceiverName(currentUser?.fullName || currentUser?.name || '');
    setReceiverPhone(currentUser?.phone || '');
    setAddressLabel('Home');
    setCustomLabel('');
    setIsEditingLabel(false);
    setInstructions('');
    setShowInstructionsInput(false);
    setPhotoUrl(undefined);
    setFeedback(null);

    if (hasActiveCoords) {
      setResolvingArea(true);
      try {
        const rev = await addressService.reverseGeocodeArea(
          activeLocation.latitude,
          activeLocation.longitude
        );
        if (rev.area && rev.area !== 'Detected Location') setFormArea(rev.area);
        if (rev.city) setFormCity(rev.city);
        if (rev.fullAddress) setFormFullAddress(rev.fullAddress);
        if (rev.pincode) setFormPincode(rev.pincode);
      } finally {
        setResolvingArea(false);
      }
    }
  };

  const openAddNewAddress = () => {
    setOpenMenuId(null);
    setView('form');
    void hydrateFormFromActiveLocation();
  };

  const openEditAddress = (addr: SavedAddress, e: React.MouseEvent) => {
    e.stopPropagation();
    setOpenMenuId(null);
    setEditingId(addr.id);
    setFlatNumber(addr.flatNumber || '');
    setBuildingStreet(addr.buildingStreet || '');
    setFormArea(addr.area || '');
    setFormFullAddress(addr.fullAddress || addr.area || '');
    setFormCity(addr.city || '');
    setFormPincode(addr.pincode || '');
    setFormCoords({ latitude: addr.latitude, longitude: addr.longitude });
    setUseAccountDetails(addr.useAccountDetails !== false);
    setReceiverName(addr.receiverName || currentUser?.fullName || '');
    setReceiverPhone(addr.receiverPhone || currentUser?.phone || '');
    const isPreset = (PRESET_LABELS as readonly string[]).includes(addr.label);
    setAddressLabel(addr.label || 'Home');
    setCustomLabel(isPreset ? '' : addr.label);
    setIsEditingLabel(false);
    setInstructions(addr.instructions || '');
    setShowInstructionsInput(Boolean(addr.instructions));
    setPhotoUrl(addr.photoUrl);
    setFeedback(null);
    setView('form');
  };

  const applyAreaChoice = async (choice: {
    area: string;
    fullAddress: string;
    city: string;
    pincode?: string;
    latitude: number;
    longitude: number;
  }) => {
    const updatedRecents = await addressService.recordRecentLocation(
      currentUser,
      choice,
      recentLocations
    );
    setRecentLocations(updatedRecents);

    onSelectLocation({
      latitude: choice.latitude,
      longitude: choice.longitude,
      area: choice.area,
      city: choice.city,
      fullAddress: choice.fullAddress,
      pincode: choice.pincode,
      mode: 'locked',
    });
  };

  const handleSelectSavedAddress = async (addr: SavedAddress) => {
    setOpenMenuId(null);
    if (isLoggedIn && currentUser) {
      const updated = await addressService.setDefaultAddress(currentUser, addr.id, savedAddresses);
      setSavedAddresses(updated);
    }
    onSelectLocation({
      latitude: addr.latitude,
      longitude: addr.longitude,
      area: addr.area,
      city: addr.city,
      fullAddress: formatAddressSummary(addr),
      pincode: addr.pincode,
      mode: 'locked',
      addressId: addr.id,
    });
  };

  const handleDeleteSavedAddress = async (addrId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setOpenMenuId(null);
    if (!currentUser || !isLoggedIn) return;
    setDeletingId(addrId);
    setFeedback(null);
    try {
      const next = await addressService.deleteAddress(currentUser, addrId, savedAddresses);
      setSavedAddresses(next);
      setFeedback({ type: 'success', text: 'Address removed from your account.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not remove address.' });
    } finally {
      setDeletingId(null);
    }
  };

  const handleMapPinConfirmed = (result: AreaSearchResult) => {
    setFormArea(result.area || 'Selected Location');
    setFormFullAddress(result.fullAddress || [result.area, result.city].filter(Boolean).join(', '));
    setFormCity(result.city || '');
    setFormPincode(result.pincode || '');
    setFormCoords({ latitude: result.latitude, longitude: result.longitude });
    setView('form');
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    if (!currentUser || !isLoggedIn) {
      setFeedback({ type: 'error', text: 'Sign in first to upload a door/building photo.' });
      return;
    }

    setUploadingPhoto(true);
    setFeedback(null);
    try {
      const url = await addressService.uploadAddressPhoto(currentUser, file);
      setPhotoUrl(url);
      setFeedback({ type: 'success', text: 'Door/building photo uploaded.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Photo upload failed.' });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!currentUser || !isLoggedIn) {
      setFeedback({
        type: 'error',
        text: 'Please sign in to save this address securely to your account.',
      });
      return;
    }

    const cleanFlat = flatNumber.trim();
    if (!cleanFlat) {
      setFeedback({ type: 'error', text: 'Please enter Floor / Flat / House Number.' });
      return;
    }

    if (!formCoords.latitude || !formCoords.longitude) {
      setFeedback({
        type: 'error',
        text: 'Please tap Edit on the map to pin your exact location.',
      });
      return;
    }

    const finalName = useAccountDetails
      ? currentUser.fullName || currentUser.name || ''
      : receiverName.trim();
    const finalPhone = (useAccountDetails ? currentUser.phone || '' : receiverPhone).replace(
      /\D/g,
      ''
    );

    if (!finalName || finalPhone.length < 10) {
      setFeedback({
        type: 'error',
        text: 'Enter a valid receiver name and 10-digit mobile number.',
      });
      return;
    }

    const finalLabel = (customLabel.trim() || addressLabel.trim() || 'Home').slice(0, 24);

    setSaving(true);
    try {
      const updated = await addressService.saveAddress(
        currentUser,
        {
          id: editingId,
          label: finalLabel,
          flatNumber: cleanFlat,
          buildingStreet: buildingStreet.trim(),
          area: formArea.trim() || 'Selected Location',
          fullAddress:
            formFullAddress.trim() ||
            [formArea.trim(), formCity.trim()].filter(Boolean).join(', '),
          city: formCity.trim() || 'Local Area',
          pincode: formPincode.trim() || undefined,
          latitude: formCoords.latitude,
          longitude: formCoords.longitude,
          receiverName: finalName,
          receiverPhone: finalPhone,
          useAccountDetails,
          instructions: instructions.trim() || undefined,
          photoUrl,
        },
        savedAddresses
      );

      setSavedAddresses(updated);
      const savedPrimary = updated[0];
      if (savedPrimary) {
        onAddressSaved?.(updated, savedPrimary);
        onSelectLocation({
          latitude: savedPrimary.latitude,
          longitude: savedPrimary.longitude,
          area: savedPrimary.area,
          city: savedPrimary.city,
          fullAddress: formatAddressSummary(savedPrimary),
          pincode: savedPrimary.pincode,
          mode: 'locked',
          addressId: savedPrimary.id,
        });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not save address.' });
    } finally {
      setSaving(false);
    }
  };

  const handleHeaderBack = () => {
    if (view === 'map') {
      setView('form');
      return;
    }
    if (view === 'form') {
      setView('select');
      setFeedback(null);
      return;
    }
    if (canClose) onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={canClose ? onClose : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={
        view === 'map'
          ? 'Pin Your Exact Location'
          : view === 'form'
            ? 'Add New Address'
            : 'Select Your Location'
      }
    >
      <div
        className={`bg-[#F6F6F6] rounded-t-3xl sm:rounded-3xl max-w-md w-full shadow-2xl border border-slate-200/80 animate-in zoom-in-95 duration-150 flex flex-col overflow-hidden ${
          view === 'map' ? 'h-[88vh] sm:h-[82vh]' : 'max-h-[92vh] sm:max-h-[86vh]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* TOP HEADER */}
        <div className="bg-white px-4 py-3.5 flex items-center justify-between border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {(view !== 'select' || canClose) && (
              <button
                type="button"
                onClick={handleHeaderBack}
                className="p-1.5 -ml-1.5 rounded-full text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
                aria-label={view === 'select' ? 'Close location picker' : 'Back'}
              >
                <ArrowLeft className="w-5 h-5 stroke-[2.3]" />
              </button>
            )}
            <h3 className="font-extrabold text-[17px] text-slate-900 tracking-tight truncate">
              {view === 'map'
                ? 'Pin Location on Map'
                : view === 'form'
                  ? formArea || (editingId ? 'Edit Address' : 'Add Address Details')
                  : 'Select Your Location'}
            </h3>
          </div>

          {canClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
              aria-label="Close"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          )}
        </div>

        {/* BODY */}
        {view === 'map' ? (
          <React.Suspense
            fallback={
              <div className="flex-1 flex flex-col items-center justify-center gap-2 bg-slate-50 text-slate-500">
                <Loader2 className="w-6 h-6 text-orange-600 animate-spin" />
                <p className="text-xs font-semibold">Loading interactive map...</p>
              </div>
            }
          >
            <MapPinPicker
              initialLatitude={formCoords.latitude || activeLocation.latitude}
              initialLongitude={formCoords.longitude || activeLocation.longitude}
              onConfirm={handleMapPinConfirmed}
            />
          </React.Suspense>
        ) : view === 'select' ? (
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5 no-scrollbar">
            {/* SEARCH BAR */}
            <div className="relative">
              <input
                id="location-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search an area or address"
                className="w-full h-12 pl-4 pr-11 rounded-2xl bg-white border border-slate-200 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15 shadow-2xs"
              />
              {searching ? (
                <Loader2 className="w-5 h-5 text-orange-500 animate-spin absolute right-3.5 top-1/2 -translate-y-1/2" />
              ) : searchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults([]);
                  }}
                  className="p-1 rounded-full text-slate-400 hover:text-slate-600 absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : (
                <Search className="w-5 h-5 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}
            </div>

            {/* 2 EQUAL QUICK ACTION CARDS (Use Current Location + Add New Address) */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                id="location-use-gps-btn"
                onClick={onTriggerGps}
                disabled={gpsLoading}
                className="bg-white hover:bg-orange-50/40 active:scale-[0.98] rounded-2xl border border-slate-200/80 hover:border-orange-300 p-3.5 text-left flex flex-col items-start justify-between gap-2.5 min-h-[92px] shadow-2xs transition-all cursor-pointer disabled:opacity-60"
              >
                {gpsLoading ? (
                  <Loader2 className="w-5 h-5 text-orange-600 animate-spin" />
                ) : (
                  <LocateFixed className="w-5 h-5 text-orange-600 stroke-[2.2]" />
                )}
                <span className="text-[12.5px] font-bold text-slate-800 leading-tight">
                  Use Current
                  <br />
                  Location
                </span>
              </button>

              <button
                type="button"
                id="location-add-new-btn"
                onClick={openAddNewAddress}
                className="bg-white hover:bg-orange-50/40 active:scale-[0.98] rounded-2xl border border-slate-200/80 hover:border-orange-300 p-3.5 text-left flex flex-col items-start justify-between gap-2.5 min-h-[92px] shadow-2xs transition-all cursor-pointer"
              >
                <PlusSquare className="w-5 h-5 text-orange-600 stroke-[2.2]" />
                <span className="text-[12.5px] font-bold text-slate-800 leading-tight">
                  Add New
                  <br />
                  Address
                </span>
              </button>
            </div>

            {/* Status Feedback */}
            {(gpsMessage || feedback) && (
              <div
                className={`px-3.5 py-2.5 rounded-2xl text-xs font-semibold border ${
                  feedback?.type === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {feedback?.text || gpsMessage}
              </div>
            )}

            {/* LIVE SEARCH RESULTS */}
            {searchQuery.trim().length >= 2 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
                  Search Results
                </p>
                {searchResults.length > 0 ? (
                  <div className="space-y-2">
                    {searchResults.map((res) => (
                      <button
                        key={res.id}
                        type="button"
                        onClick={() => void applyAreaChoice(res)}
                        className="w-full bg-white hover:bg-orange-50/40 rounded-2xl border border-slate-200/80 p-3 flex items-start gap-3 text-left transition-colors shadow-2xs cursor-pointer"
                      >
                        <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                          <MapPin className="w-4.5 h-4.5 text-orange-600" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-extrabold text-slate-900 truncate">
                            {res.area}
                          </p>
                          <p className="text-xs text-slate-500 line-clamp-2 mt-0.5 leading-snug">
                            {res.fullAddress}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : !searching ? (
                  <div className="bg-white rounded-2xl border border-slate-200/80 px-3.5 py-3 text-xs text-slate-500">
                    No matching area found. Try another street, landmark, or pincode.
                  </div>
                ) : null}
              </div>
            )}

            {/* SAVED ADDRESSES (Exact Image 2 style with distance tile & kebab menu) */}
            {!searchQuery.trim() && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Saved Addresses
                  </p>
                  {loadingSaved && <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin" />}
                </div>

                {savedAddresses.length > 0 ? (
                  <div className="space-y-2.5">
                    {savedAddresses.map((addr) => {
                      const distLabel = formatTileDistance(addr.latitude, addr.longitude);
                      const selected = isSavedAddressSelected(addr);
                      const menuOpen = openMenuId === addr.id;

                      return (
                        <div
                          key={addr.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => void handleSelectSavedAddress(addr)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void handleSelectSavedAddress(addr);
                            }
                          }}
                          className="relative w-full bg-white hover:bg-slate-50/70 rounded-2xl border border-slate-200/80 p-3 flex items-start gap-3 text-left transition-colors shadow-2xs cursor-pointer"
                        >
                          {/* Left distance tile */}
                          <div className="w-12 min-h-[52px] rounded-xl bg-slate-100 text-slate-700 flex flex-col items-center justify-center gap-0.5 px-1 shrink-0">
                            <Navigation className="w-4 h-4 stroke-[2] -rotate-12" />
                            {distLabel && (
                              <span className="text-[10px] font-bold text-slate-700 leading-none whitespace-nowrap">
                                {distLabel}
                              </span>
                            )}
                          </div>

                          <div className="min-w-0 flex-1 pr-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[15px] font-extrabold text-slate-900 truncate">
                                {addr.label}
                              </span>
                              {selected && (
                                <span className="text-[10px] font-black tracking-wide uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                                  Selected
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 line-clamp-2 mt-0.5 leading-snug">
                              {formatAddressSummary(addr)}
                            </p>
                          </div>

                          {/* Kebab menu button */}
                          <div className="relative shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenMenuId((prev) => (prev === addr.id ? null : addr.id));
                              }}
                              disabled={deletingId === addr.id}
                              className="p-1.5 -mr-1 rounded-full text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
                              aria-label={`Options for ${addr.label}`}
                            >
                              {deletingId === addr.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <MoreVertical className="w-4 h-4" />
                              )}
                            </button>

                            {menuOpen && (
                              <div
                                className="absolute right-0 mt-1 w-36 rounded-2xl bg-white border border-slate-200 shadow-xl py-1 z-20"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={(e) => openEditAddress(addr, e)}
                                  className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-orange-50 hover:text-orange-700 flex items-center gap-2 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => void handleDeleteSavedAddress(addr.id, e)}
                                  className="w-full px-3 py-2 text-left text-xs font-semibold text-rose-600 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="bg-white rounded-2xl border border-dashed border-slate-300 px-3.5 py-3.5 text-xs text-slate-500 flex items-center justify-between gap-3">
                    <span>
                      {isLoggedIn
                        ? 'No saved delivery addresses yet. Add Home or Work optionally.'
                        : 'Sign in to save delivery addresses inside your account.'}
                    </span>
                    {!isLoggedIn && onRequireSignIn ? (
                      <button
                        type="button"
                        onClick={onRequireSignIn}
                        className="text-orange-600 font-extrabold whitespace-nowrap hover:underline cursor-pointer"
                      >
                        Sign In
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={openAddNewAddress}
                        className="text-orange-600 font-extrabold whitespace-nowrap hover:underline cursor-pointer"
                      >
                        + Add
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* RECENTLY SEARCHED (Exact Image 2 style with Clock + distance tile) */}
            {recentLocations.length > 0 && !searchQuery.trim() && (
              <div className="space-y-2.5 pb-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
                  Recently Searched
                </p>
                <div className="space-y-2">
                  {recentLocations.map((rec) => {
                    const distLabel = formatTileDistance(rec.latitude, rec.longitude);
                    return (
                      <button
                        key={rec.id}
                        type="button"
                        onClick={() => void applyAreaChoice(rec)}
                        className="w-full bg-white hover:bg-slate-50/70 rounded-2xl border border-slate-200/80 p-3 flex items-center gap-3 text-left transition-colors shadow-2xs cursor-pointer"
                      >
                        <div className="w-12 min-h-[52px] rounded-xl bg-slate-100 text-slate-700 flex flex-col items-center justify-center gap-0.5 px-1 shrink-0">
                          <Clock className="w-4 h-4 stroke-[2]" />
                          {distLabel && (
                            <span className="text-[10px] font-bold text-slate-700 leading-none whitespace-nowrap">
                              {distLabel}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[15px] font-extrabold text-slate-900 truncate">
                            {rec.area}
                          </p>
                          <p className="text-xs text-slate-500 line-clamp-2 mt-0.5 leading-snug">
                            {rec.fullAddress}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* ADD / EDIT ADDRESS FORM */
          <form onSubmit={handleSaveAddress} className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5 no-scrollbar">
              {/* ADDRESS FIELDS CARD */}
              <div className="bg-white rounded-3xl border border-slate-200/80 p-4 space-y-4 shadow-2xs">
                <div className="relative">
                  <label
                    htmlFor="addr-flat-input"
                    className="absolute -top-2 left-3 bg-white px-1 text-[11px] font-semibold text-slate-500"
                  >
                    Floor / Flat Number <span className="text-orange-600">*</span>
                  </label>
                  <input
                    id="addr-flat-input"
                    type="text"
                    value={flatNumber}
                    onChange={(e) => setFlatNumber(e.target.value)}
                    placeholder="e.g. A-606"
                    required
                    className="w-full h-12 px-3.5 rounded-2xl border border-slate-200 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                  />
                </div>

                <div className="relative">
                  <label
                    htmlFor="addr-building-input"
                    className="absolute -top-2 left-3 bg-white px-1 text-[11px] font-semibold text-slate-500"
                  >
                    Building / Street (Recommended)
                  </label>
                  <input
                    id="addr-building-input"
                    type="text"
                    value={buildingStreet}
                    onChange={(e) => setBuildingStreet(e.target.value)}
                    placeholder="e.g. Opp Seven Square Academy"
                    className="w-full h-12 px-3.5 rounded-2xl border border-slate-200 text-sm font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                  />
                </div>

                <div className="flex items-stretch gap-3">
                  <div className="relative flex-1 min-w-0">
                    <span className="absolute -top-2 left-3 bg-white px-1 text-[11px] font-semibold text-slate-500">
                      Area/Locality
                    </span>
                    <div className="min-h-[82px] h-full px-3.5 py-3 rounded-2xl border border-slate-200 bg-slate-50/50 text-xs font-medium text-slate-500 leading-relaxed flex items-center">
                      {resolvingArea ? (
                        <span className="inline-flex items-center gap-1.5 text-slate-400">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Detecting locality...
                        </span>
                      ) : (
                        <span className="line-clamp-3">
                          {formFullAddress ||
                            [formArea, formCity].filter(Boolean).join(', ') ||
                            'Tap Edit to pin your exact spot on map'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Interactive Map Pin Edit Tile */}
                  <button
                    type="button"
                    id="open-map-pin-picker-btn"
                    onClick={() => setView('map')}
                    className="w-[88px] shrink-0 rounded-2xl border border-slate-200 bg-[#EEF2F5] hover:border-orange-400 relative overflow-hidden flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer group"
                    title="Open map to pinpoint your address manually"
                  >
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 opacity-60"
                      style={{
                        backgroundImage:
                          'linear-gradient(120deg, transparent 40%, #ffffff 40%, #ffffff 48%, transparent 48%), linear-gradient(25deg, transparent 58%, #ffffff 58%, #ffffff 66%, transparent 66%)',
                      }}
                    />
                    <MapPin className="w-5 h-5 text-orange-600 fill-orange-500/20 relative z-10 stroke-[2.5] group-hover:scale-110 transition-transform" />
                    <span className="text-[11px] font-extrabold text-orange-600 relative z-10">
                      Edit
                    </span>
                  </button>
                </div>
              </div>

              {/* RECEIVER DETAILS */}
              <div className="space-y-2.5">
                <h4 className="text-[15px] font-extrabold text-slate-900 px-0.5">
                  Receiver Details
                </h4>
                <div className="bg-white rounded-3xl border border-slate-200/80 p-4 space-y-3 shadow-2xs">
                  <button
                    type="button"
                    onClick={() => setUseAccountDetails((prev) => !prev)}
                    className="w-full flex items-start gap-2.5 text-left cursor-pointer"
                  >
                    <span
                      className={`mt-0.5 w-4.5 h-4.5 rounded-md flex items-center justify-center border transition-colors shrink-0 ${
                        useAccountDetails
                          ? 'bg-orange-600 border-orange-600 text-white'
                          : 'bg-white border-slate-300 text-transparent'
                      }`}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-slate-900 leading-tight">
                        Use my account details
                      </p>
                      <p className="text-xs font-medium text-slate-500 mt-0.5 truncate">
                        {isLoggedIn
                          ? `${currentUser?.fullName || 'Customer'}${currentUser?.phone ? `, ${currentUser.phone}` : ''}`
                          : 'Sign in to auto-fill your name & mobile number'}
                      </p>
                    </div>
                  </button>

                  {!useAccountDetails && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      <input
                        type="text"
                        value={receiverName}
                        onChange={(e) => setReceiverName(e.target.value)}
                        placeholder="Receiver full name *"
                        className="h-10 px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:border-orange-500"
                      />
                      <input
                        type="tel"
                        value={receiverPhone}
                        onChange={(e) => setReceiverPhone(e.target.value)}
                        placeholder="10-digit mobile number *"
                        maxLength={14}
                        className="h-10 px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:border-orange-500"
                      />
                    </div>
                  )}

                  {/* Save address as * */}
                  <div className="relative pt-1">
                    <span className="absolute -top-1 left-3 bg-white px-1 text-[11px] font-semibold text-slate-500">
                      Save address as <span className="text-orange-600">*</span>
                    </span>
                    <div className="rounded-2xl border border-slate-200 px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900 truncate">
                        {customLabel.trim() || addressLabel}
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsEditingLabel((prev) => !prev)}
                        className="text-xs font-extrabold text-orange-600 hover:text-orange-700 cursor-pointer shrink-0"
                      >
                        {isEditingLabel ? 'Done' : 'Edit'}
                      </button>
                    </div>

                    {isEditingLabel && (
                      <div className="mt-2 space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          {PRESET_LABELS.map((lbl) => {
                            const selected = !customLabel.trim() && addressLabel === lbl;
                            return (
                              <button
                                key={lbl}
                                type="button"
                                onClick={() => {
                                  setAddressLabel(lbl);
                                  setCustomLabel('');
                                }}
                                className={`px-3 py-1 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-orange-600 border-orange-600 text-white'
                                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-orange-50'
                                }`}
                              >
                                {lbl}
                              </button>
                            );
                          })}
                        </div>
                        <input
                          type="text"
                          value={customLabel}
                          onChange={(e) => setCustomLabel(e.target.value)}
                          placeholder="Or type custom label (e.g. Hostel, Mom's House)"
                          maxLength={24}
                          className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:border-orange-500"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* PHOTOS AND INSTRUCTIONS */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 px-0.5">
                  <h4 className="text-[15px] font-extrabold text-slate-900">
                    Photos and Instructions
                  </h4>
                  <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-orange-50 text-orange-600 border border-orange-100">
                    Recommended
                  </span>
                </div>

                {/* Upload door/building photo */}
                <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 flex items-center justify-between gap-3 shadow-2xs">
                  <p className="text-xs font-medium text-slate-600 leading-relaxed flex-1">
                    Upload door/building photos to help us deliver faster
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                  {photoUrl ? (
                    <div className="relative w-14 h-14 rounded-xl overflow-hidden border border-slate-200 shrink-0">
                      <img
                        src={photoUrl}
                        alt="Building preview"
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setPhotoUrl(undefined)}
                        className="absolute top-0.5 right-0.5 w-4.5 h-4.5 rounded-full bg-slate-900/80 text-white flex items-center justify-center cursor-pointer"
                        aria-label="Remove photo"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploadingPhoto}
                      className="w-14 h-14 rounded-xl border-2 border-dashed border-orange-400 bg-orange-50/40 hover:bg-orange-50 text-orange-600 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-60"
                      aria-label="Upload door or building photo"
                    >
                      {uploadingPhoto ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <ImagePlus className="w-5 h-5" />
                      )}
                    </button>
                  )}
                </div>

                {/* Instructions to reach location */}
                <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 space-y-2 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-600">
                      Instructions to reach location
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowInstructionsInput((prev) => !prev)}
                      className="text-xs font-extrabold text-orange-600 hover:text-orange-700 cursor-pointer shrink-0"
                    >
                      {showInstructionsInput ? 'Hide' : instructions ? 'Edit' : 'Add'}
                    </button>
                  </div>
                  {(showInstructionsInput || instructions) && (
                    <textarea
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                      rows={2}
                      maxLength={220}
                      placeholder="e.g. Ring bell twice, near main gate..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 resize-none"
                    />
                  )}
                </div>
              </div>

              {feedback && (
                <div
                  className={`px-3.5 py-2.5 rounded-2xl text-xs font-semibold border flex items-center justify-between gap-2 ${
                    feedback.type === 'error'
                      ? 'bg-rose-50 border-rose-200 text-rose-700'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  <span>{feedback.text}</span>
                  {!isLoggedIn && onRequireSignIn && (
                    <button
                      type="button"
                      onClick={onRequireSignIn}
                      className="text-orange-700 font-black underline whitespace-nowrap cursor-pointer"
                    >
                      Sign In
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* STICKY SAVE ADDRESS FOOTER */}
            <div className="bg-white border-t border-slate-100 p-4 shrink-0">
              <button
                id="save-address-submit-btn"
                type="submit"
                disabled={saving || uploadingPhoto}
                className="w-full h-12 rounded-2xl bg-orange-600 hover:bg-orange-700 active:scale-[0.99] text-white font-extrabold text-sm shadow-md shadow-orange-600/25 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving Address...</span>
                  </>
                ) : (
                  <span>{editingId ? 'Update Address' : 'Save Address'}</span>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
