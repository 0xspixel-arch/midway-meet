
import { Component, ChangeDetectionStrategy, signal, computed, effect, ViewChild, ElementRef, AfterViewInit, inject, WritableSignal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LocationService, Coordinates } from './services/location.service';
import { GeminiService, MidpointInfo } from './services/gemini.service';

// Leaflet global declaration
declare var L: any;

export interface CityPreset {
  name: string;
  user: Coordinates;
  friend: Coordinates;
}

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule]
})
export class AppComponent implements AfterViewInit {
  locationService = inject(LocationService);
  geminiService = inject(GeminiService);

  @ViewChild('map') mapContainer!: ElementRef;
  private map: any;
  private userMarker: any;
  private friendMarker: any;
  private midpointMarker: any;
  private connectionLine: any;

  // State signals
  userLocation = this.locationService.userLocation;
  isTracking = this.locationService.isTracking;
  locationError = this.locationService.locationError;

  // Manual inputs
  userManualLat = signal('');
  userManualLng = signal('');
  friendLat = signal('');
  friendLng = signal('');
  friendLocation: WritableSignal<Coordinates | null> = signal(null);

  // Active map-click target mode: 'none' | 'user' | 'friend'
  mapClickTarget = signal<'none' | 'user' | 'friend'>('none');
  showManualUserInputs = signal(false);

  // Validation / status alerts
  validationError = signal<string | null>(null);
  infoMessage = signal<string | null>(null);

  midpointInfo: WritableSignal<MidpointInfo | null> = signal(null);
  isLoadingInfo = signal(false);
  isSpeaking = signal(false);

  // Presets for quick demonstration
  presets: CityPreset[] = [
    {
      name: 'SF ↔ San Jose',
      user: { lat: 37.7749, lng: -122.4194 },
      friend: { lat: 37.3382, lng: -121.8863 }
    },
    {
      name: 'NYC ↔ Philadelphia',
      user: { lat: 40.7128, lng: -74.0060 },
      friend: { lat: 39.9526, lng: -75.1652 }
    },
    {
      name: 'London ↔ Oxford',
      user: { lat: 51.5074, lng: -0.1278 },
      friend: { lat: 51.7520, lng: -1.2577 }
    },
    {
      name: 'Tokyo ↔ Yokohama',
      user: { lat: 35.6762, lng: 139.6503 },
      friend: { lat: 35.4437, lng: 139.6380 }
    }
  ];

  // Computed signals
  midpoint = computed(() => {
    const user = this.userLocation();
    const friend = this.friendLocation();
    if (user && friend) {
      return this.locationService.calculateMidpoint(user, friend);
    }
    return null;
  });

  distanceToMidpointKm = computed(() => {
    const user = this.userLocation();
    const mid = this.midpoint();
    if (user && mid) {
      return this.locationService.calculateDistance(user, mid);
    }
    return null;
  });

  totalDistanceKm = computed(() => {
    const user = this.userLocation();
    const friend = this.friendLocation();
    if (user && friend) {
      return this.locationService.calculateDistance(user, friend);
    }
    return null;
  });

  distanceToMidpointMiles = computed(() => {
    const km = this.distanceToMidpointKm();
    return km !== null ? km * 0.621371 : null;
  });

  totalDistanceMiles = computed(() => {
    const km = this.totalDistanceKm();
    return km !== null ? km * 0.621371 : null;
  });

  constructor() {
    effect(() => {
      this.updateMapMarkers();
    });

    // Sync user location to manual input fields when location changes
    effect(() => {
      const loc = this.userLocation();
      if (loc) {
        this.userManualLat.set(loc.lat.toFixed(5));
        this.userManualLng.set(loc.lng.toFixed(5));
      }
    });

    // Sync friend location to input fields
    effect(() => {
      const loc = this.friendLocation();
      if (loc) {
        this.friendLat.set(loc.lat.toFixed(5));
        this.friendLng.set(loc.lng.toFixed(5));
      }
    });
  }

  ngAfterViewInit() {
    this.initMap();
  }

  toggleTracking() {
    this.validationError.set(null);
    if (this.isTracking()) {
      this.locationService.stopTracking();
      this.infoMessage.set('GPS tracking paused.');
    } else {
      this.locationService.startTracking();
      this.infoMessage.set('Requesting GPS location...');
    }
  }

  applyManualUserLocation() {
    this.validationError.set(null);
    const lat = parseFloat(this.userManualLat());
    const lng = parseFloat(this.userManualLng());
    if (this.isValidCoordinate(lat, lng)) {
      this.locationService.setUserLocation({ lat, lng });
      this.infoMessage.set('Updated your location.');
    } else {
      this.validationError.set('Please enter valid coordinates for your location (Latitude -90 to 90, Longitude -180 to 180).');
    }
  }

  setFriendLocation() {
    this.validationError.set(null);
    const lat = parseFloat(this.friendLat());
    const lng = parseFloat(this.friendLng());
    if (this.isValidCoordinate(lat, lng)) {
      this.friendLocation.set({ lat, lng });
      this.infoMessage.set("Updated friend's location.");
    } else {
      this.validationError.set("Please enter valid coordinates for friend's location (Latitude -90 to 90, Longitude -180 to 180).");
    }
  }

  loadPreset(preset: CityPreset) {
    this.validationError.set(null);
    this.locationService.setUserLocation(preset.user);
    this.friendLocation.set(preset.friend);
    this.infoMessage.set(`Loaded preset: ${preset.name}`);
    this.midpointInfo.set(null);
  }

  setMapClickMode(mode: 'none' | 'user' | 'friend') {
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

  dismissLocationError() {
    this.locationService.clearError();
  }

  dismissValidationError() {
    this.validationError.set(null);
  }

  dismissInfo() {
    this.infoMessage.set(null);
  }

  async fetchMidpointInfo() {
    const mid = this.midpoint();
    if (!mid) return;
    this.isLoadingInfo.set(true);
    this.midpointInfo.set(null);
    const info = await this.geminiService.getInfoForCoordinates(mid);
    this.midpointInfo.set(info);
    this.isLoadingInfo.set(false);
  }
  
  speak(text: string) {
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

  stopSpeaking() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      this.isSpeaking.set(false);
    }
  }

  private isValidCoordinate(lat: number, lng: number): boolean {
    return !isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  }

  private initMap() {
    if (typeof L === 'undefined' || !this.mapContainer) return;

    this.map = L.map(this.mapContainer.nativeElement, {
      zoomControl: true,
    }).setView([37.7749, -122.4194], 5);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(this.map);

    // Map click handler for interactive positioning
    this.map.on('click', (e: any) => {
      const target = this.mapClickTarget();
      if (target === 'user') {
        this.locationService.setUserLocation({ lat: e.latlng.lat, lng: e.latlng.lng });
        this.mapClickTarget.set('none');
        this.infoMessage.set('Your location set from map click.');
      } else if (target === 'friend') {
        this.friendLocation.set({ lat: e.latlng.lat, lng: e.latlng.lng });
        this.mapClickTarget.set('none');
        this.infoMessage.set("Friend's location set from map click.");
      }
    });

    // Invalidate map size after DOM settles
    setTimeout(() => {
      this.map.invalidateSize();
      // If default locations are not set, load SF-SJ preset as helpful initial view
      if (!this.userLocation() && !this.friendLocation()) {
        this.loadPreset(this.presets[0]);
      }
    }, 250);
  }

  private createMarkerIcon(color: string, label: string, bgRgba: string) {
    const iconHtml = `
      <div class="relative flex flex-col items-center justify-center cursor-pointer group transition-transform duration-200 hover:scale-110">
        <div class="px-2 py-0.5 rounded-full text-[10px] font-black tracking-wider uppercase flex items-center justify-center text-white" 
             style="background: ${bgRgba}; backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid rgba(255,255,255,0.4); box-shadow: 0 8px 20px -4px rgba(0,0,0,0.5), 0 0 12px ${color}66;">
          ${label}
        </div>
        <div class="w-2.5 h-2.5 rounded-full mt-1" style="background-color: ${color}; border: 1.5px solid rgba(255,255,255,0.8); box-shadow: 0 0 8px ${color};"></div>
      </div>
    `;
    return L.divIcon({
      html: iconHtml,
      className: 'custom-map-pin',
      iconSize: [44, 44],
      iconAnchor: [22, 34],
      popupAnchor: [0, -34]
    });
  }

  private updateMapMarkers() {
    if (!this.map) return;
    
    const user = this.userLocation();
    const friend = this.friendLocation();
    const mid = this.midpoint();

    // User marker
    if (user) {
      if (!this.userMarker) {
        this.userMarker = L.marker([user.lat, user.lng], { 
          icon: this.createMarkerIcon('#38bdf8', 'YOU', 'rgba(14, 165, 233, 0.7)'),
          draggable: true 
        }).addTo(this.map);
        this.userMarker.bindPopup("<b>Your Location</b><br><span class='text-xs opacity-75'>Drag to reposition</span>");
        this.userMarker.on('dragend', (e: any) => {
          const pos = e.target.getLatLng();
          this.locationService.setUserLocation({ lat: pos.lat, lng: pos.lng });
        });
      } else {
        this.userMarker.setLatLng([user.lat, user.lng]);
      }
    } else if (this.userMarker) {
      this.userMarker.remove();
      this.userMarker = null;
    }

    // Friend marker
    if (friend) {
      if (!this.friendMarker) {
        this.friendMarker = L.marker([friend.lat, friend.lng], { 
          icon: this.createMarkerIcon('#fb7185', 'FRN', 'rgba(244, 63, 94, 0.7)'),
          draggable: true
        }).addTo(this.map);
        this.friendMarker.bindPopup("<b>Friend's Location</b><br><span class='text-xs opacity-75'>Drag to reposition</span>");
        this.friendMarker.on('dragend', (e: any) => {
          const pos = e.target.getLatLng();
          this.friendLocation.set({ lat: pos.lat, lng: pos.lng });
        });
      } else {
        this.friendMarker.setLatLng([friend.lat, friend.lng]);
      }
    } else if (this.friendMarker) {
      this.friendMarker.remove();
      this.friendMarker = null;
    }

    // Midpoint marker
    if (mid) {
      if (!this.midpointMarker) {
        this.midpointMarker = L.marker([mid.lat, mid.lng], { 
          icon: this.createMarkerIcon('#34d399', 'MID', 'rgba(16, 185, 129, 0.75)')
        }).addTo(this.map);
        this.midpointMarker.bindPopup("<b>Midway Meeting Spot!</b>");
      } else {
        this.midpointMarker.setLatLng([mid.lat, mid.lng]);
      }
    } else if (this.midpointMarker) {
      this.midpointMarker.remove();
      this.midpointMarker = null;
    }

    // Polyline connecting points with soft glass aesthetic
    if (user && friend) {
      const latlngs = [
        [user.lat, user.lng],
        ...(mid ? [[mid.lat, mid.lng]] : []),
        [friend.lat, friend.lng]
      ];
      if (!this.connectionLine) {
        this.connectionLine = L.polyline(latlngs, {
          color: '#818cf8',
          weight: 2.5,
          dashArray: '5, 8',
          opacity: 0.8
        }).addTo(this.map);
      } else {
        this.connectionLine.setLatLngs(latlngs);
      }
    } else if (this.connectionLine) {
      this.connectionLine.remove();
      this.connectionLine = null;
    }

    // Adjust map view bounding box
    const bounds: any[] = [];
    if (user) bounds.push([user.lat, user.lng]);
    if (friend) bounds.push([friend.lat, friend.lng]);
    if (mid) bounds.push([mid.lat, mid.lng]);

    if (bounds.length > 0) {
      this.map.fitBounds(bounds, { padding: [60, 60], maxZoom: 13 });
    }
  }
}
