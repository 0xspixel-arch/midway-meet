import {
  Component,
  ChangeDetectionStrategy,
  signal,
  computed,
  effect,
  ViewChild,
  ViewChildren,
  QueryList,
  ElementRef,
  AfterViewInit,
  OnDestroy,
  inject,
  WritableSignal,
} from '@angular/core';
import {
  GoogleMap,
  MapAdvancedMarker,
  MapInfoWindow,
  MapPolyline,
} from '@angular/google-maps';
import { LocationService, Coordinates } from './services/location.service';
import { GeminiService, MidpointInfo } from './services/gemini.service';
import {
  GoogleMaps,
  GMP_ATTRIBUTION_ID,
  NearbySpot,
  DrivingRouteSummary,
  SpotCategory,
} from './services/google-maps';

export interface CityPreset {
  name: string;
  user: Coordinates;
  friend: Coordinates;
}

export interface InfoWindowData {
  title: string;
  subtitle: string;
  detail?: string;
  rating?: number | null;
  userRatingCount?: number | null;
  mapsUrl?: string | null;
  accent: 'sky' | 'rose' | 'emerald' | 'amber';
}

export interface SpotMarkerItem {
  spot: NearbySpot;
  index: number;
  pinEl: HTMLElement;
}

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GoogleMap, MapAdvancedMarker, MapPolyline, MapInfoWindow],
  host: {
    '(window:gmp-quota-exceeded)': 'onQuotaExceeded()',
  },
})
export class AppComponent implements AfterViewInit, OnDestroy {
  private readonly locationService = inject(LocationService);
  private readonly geminiService = inject(GeminiService);
  private readonly googleMaps = inject(GoogleMaps);

  @ViewChild(GoogleMap) googleMapComponent?: GoogleMap;
  @ViewChild('infoWindow') infoWindow?: MapInfoWindow;
  @ViewChild('userAutocompleteHost') userAutocompleteHost?: ElementRef<HTMLDivElement>;
  @ViewChild('friendAutocompleteHost') friendAutocompleteHost?: ElementRef<HTMLDivElement>;
  @ViewChildren('spotMarkerRef') spotMarkerRefs?: QueryList<MapAdvancedMarker>;

  private googleMapInstance: google.maps.Map | null = null;
  private autocompleteMounted = false;
  private mountedAutocompleteCleanups: Array<() => void> = [];

  // Map initial viewport (kept static so user panning/zooming is never overwritten)
  readonly initialCenter: google.maps.LatLngLiteral = { lat: 37.5566, lng: -122.1529 };
  readonly initialZoom = 9;

  // Google Maps Platform readiness & Tier 1/2 quota defense state
  readonly mapsReady = this.googleMaps.isLoaded;
  readonly mapsLoadError = this.googleMaps.loadError;
  readonly quotaExceeded = signal(false);

  // Map view controls
  readonly selectedMapType = signal<'roadmap' | 'satellite' | 'hybrid' | 'terrain'>('roadmap');
  readonly mapTypes: ReadonlyArray<{ id: 'roadmap' | 'satellite' | 'hybrid' | 'terrain'; label: string }> = [
    { id: 'roadmap', label: 'Map' },
    { id: 'hybrid', label: 'Hybrid' },
    { id: 'satellite', label: 'Satellite' },
    { id: 'terrain', label: 'Terrain' },
  ];

  // Location state signals
  readonly userLocation = this.locationService.userLocation;
  readonly isTracking = this.locationService.isTracking;
  readonly locationError = this.locationService.locationError;

  // Manual inputs & resolved place labels
  readonly userManualLat = signal('');
  readonly userManualLng = signal('');
  readonly userPlaceLabel = signal<string | null>(null);
  readonly friendLat = signal('');
  readonly friendLng = signal('');
  readonly friendPlaceLabel = signal<string | null>(null);
  readonly friendLocation: WritableSignal<Coordinates | null> = signal(null);

  // Active map-click target mode: 'none' | 'user' | 'friend'
  readonly mapClickTarget = signal<'none' | 'user' | 'friend'>('none');
  readonly showManualUserInputs = signal(false);
  readonly showManualFriendInputs = signal(false);

  // Validation / status alerts
  readonly validationError = signal<string | null>(null);
  readonly infoMessage = signal<string | null>(null);

  // Places API (New) Nearby Meetup Spots state
  readonly selectedCategory = signal<SpotCategory>('cafe');
  readonly spotCategories: ReadonlyArray<{ id: SpotCategory; label: string }> = [
    { id: 'cafe', label: 'Cafes' },
    { id: 'restaurant', label: 'Dining' },
    { id: 'park', label: 'Parks' },
    { id: 'bar', label: 'Lounges' },
  ];
  readonly nearbySpots = signal<NearbySpot[]>([]);
  readonly isLoadingSpots = signal(false);
  readonly spotsError = signal<string | null>(null);
  readonly spotsSearchedOnce = signal(false);

  // Routes API driving route state
  readonly userRoute = signal<DrivingRouteSummary | null>(null);
  readonly friendRoute = signal<DrivingRouteSummary | null>(null);
  readonly isLoadingRoutes = signal(false);
  readonly routesError = signal<string | null>(null);

  // Gemini AI Area Brief state
  readonly midpointInfo: WritableSignal<MidpointInfo | null> = signal(null);
  readonly isLoadingInfo = signal(false);
  readonly isSpeaking = signal(false);

  // Selected InfoWindow state
  readonly selectedInfo = signal<InfoWindowData | null>(null);

  // Presets for quick demonstration
  readonly presets: ReadonlyArray<CityPreset> = [
    {
      name: 'SF ↔ San Jose',
      user: { lat: 37.7749, lng: -122.4194 },
      friend: { lat: 37.3382, lng: -121.8863 },
    },
    {
      name: 'NYC ↔ Philadelphia',
      user: { lat: 40.7128, lng: -74.006 },
      friend: { lat: 39.9526, lng: -75.1652 },
    },
    {
      name: 'London ↔ Oxford',
      user: { lat: 51.5074, lng: -0.1278 },
      friend: { lat: 51.752, lng: -1.2577 },
    },
    {
      name: 'Tokyo ↔ Yokohama',
      user: { lat: 35.6762, lng: 139.6503 },
      friend: { lat: 35.4437, lng: 139.638 },
    },
  ];

  // Dedicated DOM nodes for AdvancedMarkerElement pins (never shared across markers)
  readonly userPinEl: HTMLElement | null =
    typeof document !== 'undefined'
      ? this.createPinElement('#38bdf8', 'YOU', 'rgba(14, 165, 233, 0.8)')
      : null;
  readonly friendPinEl: HTMLElement | null =
    typeof document !== 'undefined'
      ? this.createPinElement('#fb7185', 'FRN', 'rgba(244, 63, 94, 0.8)')
      : null;
  readonly midpointPinEl: HTMLElement | null =
    typeof document !== 'undefined'
      ? this.createPinElement('#34d399', 'MID', 'rgba(16, 185, 129, 0.85)')
      : null;

  // Computed Google Map options (evaluated once Maps JS API is loaded)
  readonly mapOptions = computed<google.maps.MapOptions>(() => {
    const ready = this.mapsReady();
    if (!ready || typeof google === 'undefined' || !google.maps) {
      return {
        mapId: 'DEMO_MAP_ID',
        gestureHandling: 'greedy',
        mapTypeControl: false,
        fullscreenControl: false,
        internalUsageAttributionIds: [GMP_ATTRIBUTION_ID],
      };
    }

    return {
      mapId: 'DEMO_MAP_ID',
      colorScheme: google.maps.ColorScheme.DARK,
      gestureHandling: 'greedy',
      mapTypeControl: false,
      fullscreenControl: false,
      streetViewControl: true,
      streetViewControlOptions: {
        position: google.maps.ControlPosition.RIGHT_BOTTOM,
      },
      zoomControl: true,
      zoomControlOptions: {
        position: google.maps.ControlPosition.RIGHT_BOTTOM,
      },
      clickableIcons: true,
      internalUsageAttributionIds: [GMP_ATTRIBUTION_ID],
    };
  });

  // Computed geographic midpoint & Haversine metrics
  readonly midpoint = computed<Coordinates | null>(() => {
    const user = this.userLocation();
    const friend = this.friendLocation();
    if (user && friend) {
      return this.locationService.calculateMidpoint(user, friend);
    }
    return null;
  });

  readonly distanceToMidpointKm = computed<number | null>(() => {
    const user = this.userLocation();
    const mid = this.midpoint();
    return user && mid ? this.locationService.calculateDistance(user, mid) : null;
  });

  readonly totalDistanceKm = computed<number | null>(() => {
    const user = this.userLocation();
    const friend = this.friendLocation();
    return user && friend ? this.locationService.calculateDistance(user, friend) : null;
  });

  readonly distanceToMidpointMiles = computed<number | null>(() => {
    const km = this.distanceToMidpointKm();
    return km !== null ? km * 0.621371 : null;
  });

  readonly totalDistanceMiles = computed<number | null>(() => {
    const km = this.totalDistanceKm();
    return km !== null ? km * 0.621371 : null;
  });

  // Geodesic dashed corridor path (used when driving routes are not active)
  readonly geodesicPath = computed<google.maps.LatLngLiteral[]>(() => {
    const user = this.userLocation();
    const friend = this.friendLocation();
    const mid = this.midpoint();
    if (!user || !friend) return [];
    return mid ? [user, mid, friend] : [user, friend];
  });

  readonly geodesicPolylineOptions = computed<google.maps.PolylineOptions>(() => ({
    geodesic: true,
    strokeOpacity: 0,
    icons: [
      {
        icon: {
          path: 'M 0,-1 0,1',
          strokeOpacity: 0.85,
          strokeColor: '#818cf8',
          scale: 3,
        },
        offset: '0',
        repeat: '14px',
      },
    ],
  }));

  readonly userRoutePolylineOptions: google.maps.PolylineOptions = {
    strokeColor: '#38bdf8',
    strokeOpacity: 0.9,
    strokeWeight: 4,
  };

  readonly friendRoutePolylineOptions: google.maps.PolylineOptions = {
    strokeColor: '#fb7185',
    strokeOpacity: 0.9,
    strokeWeight: 4,
  };

  // Freshly created AdvancedMarkerElement DOM nodes for nearby spots
  readonly spotMarkers = computed<SpotMarkerItem[]>(() => {
    const spots = this.nearbySpots();
    if (typeof document === 'undefined') return [];
    return spots.map((spot, index) => ({
      spot,
      index,
      pinEl: this.createSpotPinElement(index + 1, spot.name),
    }));
  });

  readonly hasActiveDrivingRoutes = computed(
    () => Boolean(this.userRoute()?.path.length || this.friendRoute()?.path.length)
  );

  constructor() {
    // Sync user location to manual coordinate inputs
    effect(() => {
      const loc = this.userLocation();
      if (loc) {
        this.userManualLat.set(loc.lat.toFixed(5));
        this.userManualLng.set(loc.lng.toFixed(5));
      }
    });

    // Sync friend location to manual coordinate inputs
    effect(() => {
      const loc = this.friendLocation();
      if (loc) {
        this.friendLat.set(loc.lat.toFixed(5));
        this.friendLng.set(loc.lng.toFixed(5));
      }
    });

    // Fit map bounds automatically when user or friend coordinates update
    effect(() => {
      const user = this.userLocation();
      const friend = this.friendLocation();
      const mid = this.midpoint();
      const ready = this.mapsReady();
      if (ready && this.googleMapInstance && (user || friend || mid)) {
        this.fitMapToPoints([user, friend, mid]);
      }
    });

    // Mount PlaceAutocompleteElement controls once Google Maps Places library is ready
    effect(() => {
      if (this.mapsReady() && !this.autocompleteMounted) {
        queueMicrotask(() => {
          void this.mountPlaceAutocompletes();
        });
      }
    });
  }

  async ngAfterViewInit(): Promise<void> {
    if (!this.userLocation() && !this.friendLocation()) {
      this.loadPreset(this.presets[0], false);
    }

    const loaded = await this.googleMaps.load();
    if (loaded) {
      await this.mountPlaceAutocompletes();
    }
  }

  ngOnDestroy(): void {
    this.stopSpeaking();
    for (const cleanup of this.mountedAutocompleteCleanups) {
      cleanup();
    }
    this.mountedAutocompleteCleanups = [];
  }

  onQuotaExceeded(): void {
    this.quotaExceeded.set(true);
  }

  onMapInitialized(map: google.maps.Map): void {
    this.googleMapInstance = map;
    const user = this.userLocation();
    const friend = this.friendLocation();
    const mid = this.midpoint();
    if (user || friend || mid) {
      this.fitMapToPoints([user, friend, mid]);
    }
  }

  onMapClick(event: google.maps.MapMouseEvent | google.maps.IconMouseEvent): void {
    const target = this.mapClickTarget();
    if (target === 'none' || !event.latLng) return;

    const coords: Coordinates = {
      lat: event.latLng.lat(),
      lng: event.latLng.lng(),
    };

    if (target === 'user') {
      this.locationService.setUserLocation(coords);
      this.userPlaceLabel.set(null);
      this.mapClickTarget.set('none');
      this.resetMidpointDerivedData();
      this.infoMessage.set('Your location set from map click.');
    } else if (target === 'friend') {
      this.friendLocation.set(coords);
      this.friendPlaceLabel.set(null);
      this.mapClickTarget.set('none');
      this.resetMidpointDerivedData();
      this.infoMessage.set("Friend's location set from map click.");
    }
  }

  onUserMarkerDragEnd(event: google.maps.MapMouseEvent, markerRef: MapAdvancedMarker): void {
    const coords = this.extractMarkerCoords(event, markerRef);
    if (!coords) return;
    this.locationService.setUserLocation(coords);
    this.userPlaceLabel.set(null);
    this.resetMidpointDerivedData();
    this.infoMessage.set('Repositioned your pin.');
  }

  onFriendMarkerDragEnd(event: google.maps.MapMouseEvent, markerRef: MapAdvancedMarker): void {
    const coords = this.extractMarkerCoords(event, markerRef);
    if (!coords) return;
    this.friendLocation.set(coords);
    this.friendPlaceLabel.set(null);
    this.resetMidpointDerivedData();
    this.infoMessage.set("Repositioned friend's pin.");
  }

  openCoreMarkerInfo(
    kind: 'user' | 'friend' | 'midpoint',
    markerRef: MapAdvancedMarker
  ): void {
    if (!this.infoWindow) return;

    if (kind === 'user') {
      const loc = this.userLocation();
      this.selectedInfo.set({
        title: 'Your Location',
        subtitle: this.userPlaceLabel() || 'Drag pin to reposition',
        detail: loc ? `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}` : undefined,
        accent: 'sky',
      });
    } else if (kind === 'friend') {
      const loc = this.friendLocation();
      this.selectedInfo.set({
        title: "Friend's Location",
        subtitle: this.friendPlaceLabel() || 'Drag pin to reposition',
        detail: loc ? `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}` : undefined,
        accent: 'rose',
      });
    } else {
      const mid = this.midpoint();
      const km = this.distanceToMidpointKm();
      this.selectedInfo.set({
        title: 'Geographic Midpoint',
        subtitle: km !== null ? `${km.toFixed(1)} km from each traveler` : 'Halfway meeting spot',
        detail: mid ? `${mid.lat.toFixed(6)}, ${mid.lng.toFixed(6)}` : undefined,
        mapsUrl: mid
          ? `https://www.google.com/maps/search/?api=1&query=${mid.lat},${mid.lng}`
          : null,
        accent: 'emerald',
      });
    }

    this.infoWindow.open(markerRef);
  }

  openSpotInfo(spot: NearbySpot, markerRef: MapAdvancedMarker): void {
    if (!this.infoWindow) return;
    this.selectedInfo.set({
      title: spot.name,
      subtitle: spot.address,
      detail: spot.businessStatus === 'OPERATIONAL' ? 'Open / Operational' : undefined,
      rating: spot.rating,
      userRatingCount: spot.userRatingCount,
      mapsUrl:
        spot.googleMapsURI ||
        `https://www.google.com/maps/search/?api=1&query=${spot.location.lat},${spot.location.lng}`,
      accent: 'amber',
    });
    this.infoWindow.open(markerRef);
  }

  focusSpotFromList(spot: NearbySpot, index: number): void {
    if (this.googleMapInstance) {
      this.googleMapInstance.panTo(spot.location);
      const currentZoom = this.googleMapInstance.getZoom() ?? 12;
      if (currentZoom < 14) {
        this.googleMapInstance.setZoom(14);
      }
    }
    const markerRef = this.spotMarkerRefs?.get(index);
    if (markerRef) {
      this.openSpotInfo(spot, markerRef);
    }
  }

  fitCurrentView(): void {
    const points: Array<Coordinates | null> = [
      this.userLocation(),
      this.friendLocation(),
      this.midpoint(),
      ...this.nearbySpots().map((s) => s.location),
    ];
    this.fitMapToPoints(points);
  }

  setMapType(typeId: 'roadmap' | 'satellite' | 'hybrid' | 'terrain'): void {
    this.selectedMapType.set(typeId);
  }

  onUserLatInput(event: Event): void {
    this.userManualLat.set((event.target as HTMLInputElement).value);
  }

  onUserLngInput(event: Event): void {
    this.userManualLng.set((event.target as HTMLInputElement).value);
  }

  onFriendLatInput(event: Event): void {
    this.friendLat.set((event.target as HTMLInputElement).value);
  }

  onFriendLngInput(event: Event): void {
    this.friendLng.set((event.target as HTMLInputElement).value);
  }

  toggleTracking(): void {
    this.validationError.set(null);
    if (this.isTracking()) {
      this.locationService.stopTracking();
      this.infoMessage.set('GPS tracking paused.');
    } else {
      this.locationService.startTracking();
      this.userPlaceLabel.set('Live GPS');
      this.infoMessage.set('Requesting GPS location...');
    }
  }

  applyManualUserLocation(): void {
    this.validationError.set(null);
    const lat = parseFloat(this.userManualLat());
    const lng = parseFloat(this.userManualLng());
    if (this.isValidCoordinate(lat, lng)) {
      this.locationService.setUserLocation({ lat, lng });
      this.userPlaceLabel.set(null);
      this.resetMidpointDerivedData();
      this.infoMessage.set('Updated your location.');
    } else {
      this.validationError.set(
        'Please enter valid coordinates for your location (Latitude -90 to 90, Longitude -180 to 180).'
      );
    }
  }

  setFriendLocation(): void {
    this.validationError.set(null);
    const lat = parseFloat(this.friendLat());
    const lng = parseFloat(this.friendLng());
    if (this.isValidCoordinate(lat, lng)) {
      this.friendLocation.set({ lat, lng });
      this.friendPlaceLabel.set(null);
      this.resetMidpointDerivedData();
      this.infoMessage.set("Updated friend's location.");
    } else {
      this.validationError.set(
        "Please enter valid coordinates for friend's location (Latitude -90 to 90, Longitude -180 to 180)."
      );
    }
  }

  loadPreset(preset: CityPreset, announce = true): void {
    this.validationError.set(null);
    this.locationService.setUserLocation(preset.user);
    this.friendLocation.set(preset.friend);
    const parts = preset.name.split('↔').map((p) => p.trim());
    this.userPlaceLabel.set(parts[0] || null);
    this.friendPlaceLabel.set(parts[1] || null);
    this.resetMidpointDerivedData();
    if (announce) {
      this.infoMessage.set(`Loaded preset: ${preset.name}`);
    }
  }

  setMapClickMode(mode: 'none' | 'user' | 'friend'): void {
    if (this.mapClickTarget() === mode) {
      this.mapClickTarget.set('none');
    } else {
      this.mapClickTarget.set(mode);
      if (mode === 'user') {
        this.infoMessage.set('Click anywhere on the map to set YOUR location.');
      } else if (mode === 'friend') {
        this.infoMessage.set("Click anywhere on the map to set FRIEND'S location.");
      }
    }
  }

  selectSpotCategory(category: SpotCategory): void {
    this.selectedCategory.set(category);
    if (this.spotsSearchedOnce() && this.midpoint()) {
      void this.searchNearbySpots();
    }
  }

  async searchNearbySpots(): Promise<void> {
    const mid = this.midpoint();
    if (!mid) return;

    this.isLoadingSpots.set(true);
    this.spotsError.set(null);
    this.infoWindow?.close();

    // Scale search radius based on corridor length (clamped between 2km and 15km, well under 50km max)
    const corridorKm = this.totalDistanceKm() ?? 20;
    const radiusMeters = Math.min(Math.max(Math.round(corridorKm * 120), 2000), 15000);

    const { spots, error } = await this.googleMaps.searchNearbyMeetupSpots(
      mid,
      this.selectedCategory(),
      radiusMeters
    );

    this.nearbySpots.set(spots);
    this.spotsError.set(error);
    this.spotsSearchedOnce.set(true);
    this.isLoadingSpots.set(false);

    if (spots.length > 0 && this.googleMapInstance) {
      this.fitMapToPoints([mid, ...spots.map((s) => s.location)]);
    }
  }

  async computeDrivingRoutes(): Promise<void> {
    const user = this.userLocation();
    const friend = this.friendLocation();
    const mid = this.midpoint();
    if (!user || !friend || !mid) return;

    this.isLoadingRoutes.set(true);
    this.routesError.set(null);

    const [userRes, friendRes] = await Promise.all([
      this.googleMaps.computeDrivingRoute(user, mid),
      this.googleMaps.computeDrivingRoute(friend, mid),
    ]);

    this.userRoute.set(userRes.route);
    this.friendRoute.set(friendRes.route);

    const combinedError = userRes.error || friendRes.error;
    if (combinedError) {
      this.routesError.set(combinedError);
    } else if (!userRes.route && !friendRes.route) {
      this.routesError.set('No driving road route found between these coordinates.');
    }

    this.isLoadingRoutes.set(false);

    if (userRes.route || friendRes.route) {
      this.fitMapToPoints([user, friend, mid]);
    }
  }

  clearDrivingRoutes(): void {
    this.userRoute.set(null);
    this.friendRoute.set(null);
    this.routesError.set(null);
  }

  dismissLocationError(): void {
    this.locationService.clearError();
  }

  dismissValidationError(): void {
    this.validationError.set(null);
  }

  dismissInfo(): void {
    this.infoMessage.set(null);
  }

  async fetchMidpointInfo(): Promise<void> {
    const mid = this.midpoint();
    if (!mid) return;
    this.isLoadingInfo.set(true);
    this.midpointInfo.set(null);
    const info = await this.geminiService.getInfoForCoordinates(mid);
    this.midpointInfo.set(info);
    this.isLoadingInfo.set(false);
  }

  speak(text: string): void {
    if (!text || this.isSpeaking()) return;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      this.isSpeaking.set(true);
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.onend = () => {
        this.isSpeaking.set(false);
      };
      utterance.onerror = (event) => {
        console.error('SpeechSynthesisUtterance.onerror', event);
        this.isSpeaking.set(false);
      };
      window.speechSynthesis.speak(utterance);
    } else {
      this.infoMessage.set('Text-to-speech is not supported on this browser.');
    }
  }

  stopSpeaking(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      this.isSpeaking.set(false);
    }
  }

  private resetMidpointDerivedData(): void {
    this.midpointInfo.set(null);
    this.nearbySpots.set([]);
    this.spotsError.set(null);
    this.spotsSearchedOnce.set(false);
    this.userRoute.set(null);
    this.friendRoute.set(null);
    this.routesError.set(null);
    this.infoWindow?.close();
  }

  private async mountPlaceAutocompletes(): Promise<void> {
    if (this.autocompleteMounted || !this.mapsReady()) return;
    if (!this.userAutocompleteHost?.nativeElement || !this.friendAutocompleteHost?.nativeElement) {
      return;
    }

    try {
      const placesLib = (await google.maps.importLibrary('places')) as google.maps.PlacesLibrary;
      const PlaceAutocompleteCtor = placesLib?.PlaceAutocompleteElement;
      if (!PlaceAutocompleteCtor) return;

      this.autocompleteMounted = true;

      this.attachAutocompleteWidget(
        PlaceAutocompleteCtor,
        this.userAutocompleteHost.nativeElement,
        'Search your address or city...',
        (coords, label) => {
          this.locationService.setUserLocation(coords);
          this.userPlaceLabel.set(label);
          this.resetMidpointDerivedData();
          this.infoMessage.set(`Your location set to ${label}.`);
        }
      );

      this.attachAutocompleteWidget(
        PlaceAutocompleteCtor,
        this.friendAutocompleteHost.nativeElement,
        "Search friend's address or city...",
        (coords, label) => {
          this.friendLocation.set(coords);
          this.friendPlaceLabel.set(label);
          this.resetMidpointDerivedData();
          this.infoMessage.set(`Friend's location set to ${label}.`);
        }
      );
    } catch (error) {
      console.error('Failed to mount PlaceAutocompleteElement:', error);
      this.googleMaps.checkAndDispatchQuotaError(error);
    }
  }

  private attachAutocompleteWidget(
    PlaceAutocompleteCtor: typeof google.maps.places.PlaceAutocompleteElement,
    hostEl: HTMLElement,
    placeholder: string,
    onResolved: (coords: Coordinates, label: string) => void
  ): void {
    hostEl.replaceChildren();
    const widget = new PlaceAutocompleteCtor({});
    widget.setAttribute('internal-usage-attribution-ids', GMP_ATTRIBUTION_ID);
    widget.setAttribute('placeholder', placeholder);

    const handleSelect = async (rawEvent: Event) => {
      try {
        const selectEvent = rawEvent as unknown as {
          placePrediction?: { toPlace: () => google.maps.places.Place };
        };
        const prediction = selectEvent.placePrediction;
        if (!prediction) return;

        const place = prediction.toPlace();
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location'],
        });

        if (place.location) {
          const coords: Coordinates = {
            lat: place.location.lat(),
            lng: place.location.lng(),
          };
          const label = place.displayName || place.formattedAddress || 'Selected Place';
          onResolved(coords, label);
        }
      } catch (err) {
        console.error('PlaceAutocomplete selection failed:', err);
        this.googleMaps.checkAndDispatchQuotaError(err);
      }
    };

    widget.addEventListener('gmp-select', handleSelect);
    hostEl.appendChild(widget);

    this.mountedAutocompleteCleanups.push(() => {
      widget.removeEventListener('gmp-select', handleSelect);
      widget.remove();
    });
  }

  private fitMapToPoints(points: Array<Coordinates | null | undefined>): void {
    if (!this.googleMapInstance || typeof google === 'undefined' || !google.maps) return;
    const valid = points.filter((p): p is Coordinates => Boolean(p));
    if (valid.length === 0) return;

    if (valid.length === 1) {
      this.googleMapInstance.panTo(valid[0]);
      this.googleMapInstance.setZoom(12);
      return;
    }

    const bounds = new google.maps.LatLngBounds();
    for (const pt of valid) {
      bounds.extend(pt);
    }

    // Add generous left padding on desktop so markers stay clear of the floating glass panel
    const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 768;
    this.googleMapInstance.fitBounds(bounds, {
      top: 72,
      right: 72,
      bottom: 72,
      left: isDesktop ? 470 : 48,
    });
  }

  private extractMarkerCoords(
    event: google.maps.MapMouseEvent,
    markerRef: MapAdvancedMarker
  ): Coordinates | null {
    if (event.latLng) {
      return { lat: event.latLng.lat(), lng: event.latLng.lng() };
    }
    const pos = markerRef.advancedMarker?.position;
    if (!pos) return null;
    if (typeof (pos as google.maps.LatLng).lat === 'function') {
      const ll = pos as google.maps.LatLng;
      return { lat: ll.lat(), lng: ll.lng() };
    }
    const literal = pos as google.maps.LatLngLiteral;
    if (typeof literal.lat === 'number' && typeof literal.lng === 'number') {
      return { lat: literal.lat, lng: literal.lng };
    }
    return null;
  }

  private isValidCoordinate(lat: number, lng: number): boolean {
    return !isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  }

  private createPinElement(color: string, label: string, bgRgba: string): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.style.display = 'flex';
    wrapper.style.flexDirection = 'column';
    wrapper.style.alignItems = 'center';
    wrapper.style.cursor = 'pointer';
    wrapper.style.userSelect = 'none';

    const badge = document.createElement('div');
    badge.textContent = label;
    badge.style.padding = '3px 9px';
    badge.style.borderRadius = '9999px';
    badge.style.fontSize = '10px';
    badge.style.fontWeight = '800';
    badge.style.letterSpacing = '0.08em';
    badge.style.color = '#ffffff';
    badge.style.background = bgRgba;
    badge.style.backdropFilter = 'blur(12px)';
    badge.style.border = '1px solid rgba(255, 255, 255, 0.45)';
    badge.style.boxShadow = `0 8px 20px -4px rgba(0, 0, 0, 0.55), 0 0 12px ${color}66`;

    const dot = document.createElement('div');
    dot.style.width = '10px';
    dot.style.height = '10px';
    dot.style.borderRadius = '9999px';
    dot.style.marginTop = '4px';
    dot.style.backgroundColor = color;
    dot.style.border = '2px solid rgba(255, 255, 255, 0.9)';
    dot.style.boxShadow = `0 0 10px ${color}`;

    wrapper.appendChild(badge);
    wrapper.appendChild(dot);
    return wrapper;
  }

  private createSpotPinElement(index: number, title: string): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.title = title;
    wrapper.style.display = 'flex';
    wrapper.style.alignItems = 'center';
    wrapper.style.justifyContent = 'center';
    wrapper.style.width = '26px';
    wrapper.style.height = '26px';
    wrapper.style.borderRadius = '9999px';
    wrapper.style.background = 'rgba(245, 158, 11, 0.92)';
    wrapper.style.border = '2px solid rgba(255, 255, 255, 0.9)';
    wrapper.style.color = '#0f172a';
    wrapper.style.fontSize = '11px';
    wrapper.style.fontWeight = '800';
    wrapper.style.cursor = 'pointer';
    wrapper.style.boxShadow = '0 6px 16px rgba(0, 0, 0, 0.55), 0 0 10px rgba(245, 158, 11, 0.45)';
    wrapper.textContent = String(index);
    return wrapper;
  }
}
