
import { Injectable, signal, WritableSignal } from '@angular/core';

export interface Coordinates {
  lat: number;
  lng: number;
}

@Injectable({
  providedIn: 'root',
})
export class LocationService {
  userLocation: WritableSignal<Coordinates | null> = signal(null);
  isTracking = signal(false);
  locationError: WritableSignal<string | null> = signal(null);
  private watchId: number | null = null;

  startTracking() {
    this.locationError.set(null);
    if (!navigator.geolocation) {
      this.locationError.set('Geolocation is not supported by your browser or environment.');
      return;
    }

    if (this.watchId === null) {
      this.isTracking.set(true);

      // First try single getCurrentPosition with high accuracy and fallback
      navigator.geolocation.getCurrentPosition(
        (position) => {
          this.userLocation.set({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          });
          this.locationError.set(null);
        },
        (error) => {
          this.handleGeolocationError(error);
        },
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 10000,
        }
      );

      // Also watch position for live movement updates
      this.watchId = navigator.geolocation.watchPosition(
        (position) => {
          this.userLocation.set({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          });
          this.locationError.set(null);
        },
        (error) => {
          this.handleGeolocationError(error);
        },
        {
          enableHighAccuracy: false,
          timeout: 15000,
          maximumAge: 30000,
        }
      );
    }
  }

  private handleGeolocationError(error: GeolocationPositionError) {
    let message = 'Unable to get location.';
    if (error) {
      switch (error.code) {
        case 1: // PERMISSION_DENIED
          message = 'Location permission was denied. You can enter your coordinates manually or click the map.';
          break;
        case 2: // POSITION_UNAVAILABLE
          message = 'GPS location is unavailable. You can enter coordinates manually or click the map.';
          break;
        case 3: // TIMEOUT
          message = 'Location request timed out. Try again or enter coordinates manually.';
          break;
        default:
          message = error.message || 'Error obtaining GPS location.';
      }
    }
    console.warn('Geolocation notice:', message);
    this.locationError.set(message);
    this.stopTracking();
  }

  setUserLocation(coords: Coordinates | null) {
    this.userLocation.set(coords);
    if (coords) {
      this.locationError.set(null);
    }
  }

  clearError() {
    this.locationError.set(null);
  }

  stopTracking() {
    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
      this.isTracking.set(false);
    }
  }

  private toRadians(degrees: number): number {
    return degrees * (Math.PI / 180);
  }

  private toDegrees(radians: number): number {
    return radians * (180 / Math.PI);
  }

  calculateMidpoint(pos1: Coordinates, pos2: Coordinates): Coordinates {
    const lat1 = this.toRadians(pos1.lat);
    const lon1 = this.toRadians(pos1.lng);
    const lat2 = this.toRadians(pos2.lat);
    const dLon = this.toRadians(pos2.lng - pos1.lng);

    const Bx = Math.cos(lat2) * Math.cos(dLon);
    const By = Math.cos(lat2) * Math.sin(dLon);

    const latMid = Math.atan2(
      Math.sin(lat1) + Math.sin(lat2),
      Math.sqrt((Math.cos(lat1) + Bx) * (Math.cos(lat1) + Bx) + By * By)
    );
    const lonMid = lon1 + Math.atan2(By, Math.cos(lat1) + Bx);

    return {
      lat: this.toDegrees(latMid),
      lng: this.toDegrees(lonMid),
    };
  }

  calculateDistance(pos1: Coordinates, pos2: Coordinates): number {
    const R = 6371; // Radius of the Earth in km
    const dLat = this.toRadians(pos2.lat - pos1.lat);
    const dLon = this.toRadians(pos2.lng - pos1.lng);
    const lat1 = this.toRadians(pos1.lat);
    const lat2 = this.toRadians(pos2.lat);

    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c; // Distance in km
  }
}
