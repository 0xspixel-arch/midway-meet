import { Injectable, signal } from '@angular/core';
import type { Coordinates } from './location.service';

export const GMP_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

export interface NearbySpot {
  id: string;
  name: string;
  address: string;
  location: Coordinates;
  rating?: number | null;
  userRatingCount?: number | null;
  googleMapsURI?: string | null;
  businessStatus?: string | null;
  category: string;
}

export interface DrivingRouteSummary {
  distanceText: string;
  durationText: string;
  distanceMeters: number;
  durationMillis: number;
  path: Coordinates[];
}

export type SpotCategory = 'cafe' | 'restaurant' | 'park' | 'bar';

interface MetaEnv {
  VITE_GOOGLE_MAPS_API_KEY?: string;
  GOOGLE_MAPS_API_KEY?: string;
  NG_APP_MAPS_API_KEY?: string;
}

@Injectable({
  providedIn: 'root',
})
export class GoogleMaps {
  readonly isLoaded = signal(false);
  readonly loadError = signal<string | null>(null);
  private loadPromise: Promise<boolean> | null = null;

  /**
   * Resolves the Google Maps Platform API key from environment variables without hardcoding.
   */
  resolveApiKey(): string {
    if (typeof GOOGLE_MAPS_API_KEY !== 'undefined' && GOOGLE_MAPS_API_KEY) {
      return GOOGLE_MAPS_API_KEY;
    }
    if (typeof VITE_GOOGLE_MAPS_API_KEY !== 'undefined' && VITE_GOOGLE_MAPS_API_KEY) {
      return VITE_GOOGLE_MAPS_API_KEY;
    }
    if (typeof NG_APP_MAPS_API_KEY !== 'undefined' && NG_APP_MAPS_API_KEY) {
      return NG_APP_MAPS_API_KEY;
    }

    if (typeof process !== 'undefined' && process.env) {
      const envKey =
        process.env.GOOGLE_MAPS_API_KEY ||
        process.env.VITE_GOOGLE_MAPS_API_KEY ||
        process.env.NG_APP_MAPS_API_KEY;
      if (envKey) return envKey;
    }

    const meta = import.meta as unknown as { env?: MetaEnv };
    if (meta.env) {
      const viteKey =
        meta.env.VITE_GOOGLE_MAPS_API_KEY ||
        meta.env.GOOGLE_MAPS_API_KEY ||
        meta.env.NG_APP_MAPS_API_KEY;
      if (viteKey) return viteKey;
    }

    const globalObj = globalThis as unknown as Record<string, unknown>;
    if (typeof globalObj['GOOGLE_MAPS_API_KEY'] === 'string' && globalObj['GOOGLE_MAPS_API_KEY']) {
      return globalObj['GOOGLE_MAPS_API_KEY'];
    }

    return '';
  }

  /**
   * Loads the Maps JavaScript API using the official dynamic library import bootstrap.
   * Ref: https://developers.google.com/maps/documentation/javascript/load-maps-js-api?utm_campaign=gmp_mcp_codeassist_v1_aistudio
   */
  load(): Promise<boolean> {
    if (this.isLoaded()) {
      return Promise.resolve(true);
    }
    if (this.loadPromise) {
      return this.loadPromise;
    }

    this.loadPromise = this.bootstrapMapsApi();
    return this.loadPromise;
  }

  private async bootstrapMapsApi(): Promise<boolean> {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return false;
    }

    const apiKey = this.resolveApiKey();
    if (!apiKey) {
      this.loadError.set(
        'Google Maps API key was not found in the environment. Configure GOOGLE_MAPS_API_KEY to enable the interactive map.'
      );
      return false;
    }

    try {
      this.installDynamicBootstrapLoader(apiKey);

      await Promise.all([
        google.maps.importLibrary('maps'),
        google.maps.importLibrary('marker'),
        google.maps.importLibrary('places'),
        google.maps.importLibrary('core'),
      ]);

      this.isLoaded.set(true);
      this.loadError.set(null);
      return true;
    } catch (error) {
      console.error('Failed to load Google Maps JavaScript API:', error);
      this.checkAndDispatchQuotaError(error);
      this.loadError.set(
        'Unable to initialize Google Maps JavaScript API. Please check your connection or API configuration.'
      );
      this.loadPromise = null;
      return false;
    }
  }

  private installDynamicBootstrapLoader(apiKey: string): void {
    const win = window as unknown as {
      google?: { maps?: { importLibrary?: (lib: string) => Promise<unknown> } };
    };

    if (win.google?.maps?.importLibrary) {
      return;
    }

    // Official Google Maps JavaScript API dynamic library import bootstrap
    const params: Record<string, string> = {
      key: apiKey,
      v: 'weekly',
      language: 'en',
      region: 'US',
    };

    ((g: Record<string, string>) => {
      let h: Promise<void> | undefined;
      let a: HTMLScriptElement;
      const p = 'The Google Maps JavaScript API';
      const c = 'google';
      const l = 'importLibrary';
      const q = '__ib__';
      const m = document;
      const b = window as unknown as Record<string, Record<string, unknown>>;
      const ns = (b[c] = b[c] || {});
      const d = (ns['maps'] = (ns['maps'] as Record<string, unknown>) || {});
      const r = new Set<string>();
      const e = new URLSearchParams();
      const u = () =>
        h ||
        (h = new Promise<void>((resolve, reject) => {
          a = m.createElement('script');
          e.set('libraries', [...r].join(','));
          for (const k in g) {
            e.set(
              k.replace(/[A-Z]/g, (t) => '_' + t[0].toLowerCase()),
              g[k]
            );
          }
          e.set('callback', c + '.maps.' + q);
          a.src = `https://maps.${c}apis.com/maps/api/js?` + e.toString();
          a.async = true;
          d[q] = () => resolve();
          a.onerror = () => {
            h = undefined;
            reject(new Error(p + ' could not load.'));
          };
          a.nonce = (m.querySelector('script[nonce]') as HTMLScriptElement | null)?.nonce || '';
          m.head.append(a);
        }));

      if (!d[l]) {
        d[l] = (f: string, ...n: unknown[]) => {
          r.add(f);
          return u().then(() => (d[l] as (lib: string, ...args: unknown[]) => unknown)(f, ...n));
        };
      }
    })(params);
  }

  /**
   * Searches for nearby meetup places around the midpoint using Places API (New) Place.searchNearby().
   * Ref: https://developers.google.com/maps/documentation/javascript/nearby-search?utm_campaign=gmp_mcp_codeassist_v1_aistudio
   */
  async searchNearbyMeetupSpots(
    center: Coordinates,
    category: SpotCategory,
    radiusMeters = 2500
  ): Promise<{ spots: NearbySpot[]; error: string | null }> {
    try {
      const ready = await this.load();
      if (!ready) {
        return { spots: [], error: this.loadError() || 'Google Maps is not loaded yet.' };
      }

      const { Place, SearchNearbyRankPreference } = (await google.maps.importLibrary(
        'places'
      )) as google.maps.PlacesLibrary;

      const clampedRadius = Math.min(Math.max(radiusMeters, 500), 50000);

      const request: google.maps.places.SearchNearbyRequest & {
        internalUsageAttributionIds?: string[];
      } = {
        fields: [
          'displayName',
          'location',
          'formattedAddress',
          'rating',
          'userRatingCount',
          'googleMapsURI',
          'businessStatus',
        ],
        locationRestriction: {
          center,
          radius: clampedRadius,
        },
        includedPrimaryTypes: [category],
        maxResultCount: 8,
        rankPreference: SearchNearbyRankPreference.POPULARITY,
        language: 'en-US',
        region: 'us',
        internalUsageAttributionIds: [GMP_ATTRIBUTION_ID],
      };

      const response = await Place.searchNearby(request);
      const places = response?.places ?? [];

      const spots: NearbySpot[] = places
        .filter((place) => Boolean(place?.location))
        .map((place, index) => ({
          id: place.id || `${category}-${index}`,
          name: place.displayName || 'Unnamed Spot',
          address: place.formattedAddress || 'Address unavailable',
          location: {
            lat: place.location!.lat(),
            lng: place.location!.lng(),
          },
          rating: place.rating ?? null,
          userRatingCount: place.userRatingCount ?? null,
          googleMapsURI: place.googleMapsURI ?? null,
          businessStatus: place.businessStatus ?? null,
          category,
        }));

      return { spots, error: null };
    } catch (error) {
      console.error('Places Nearby Search error:', error);
      if (this.checkAndDispatchQuotaError(error)) {
        return {
          spots: [],
          error: 'Google Maps Platform quota reached while searching nearby spots.',
        };
      }
      return {
        spots: [],
        error: 'Unable to fetch nearby spots for this midpoint right now.',
      };
    }
  }

  /**
   * Computes a driving route between two points using the modern Routes API JS SDK (Route.computeRoutes).
   * Ref: https://developers.google.com/maps/documentation/javascript/routes?utm_campaign=gmp_mcp_codeassist_v1_aistudio
   */
  async computeDrivingRoute(
    origin: Coordinates,
    destination: Coordinates
  ): Promise<{ route: DrivingRouteSummary | null; error: string | null }> {
    try {
      const ready = await this.load();
      if (!ready) {
        return { route: null, error: this.loadError() || 'Google Maps is not loaded yet.' };
      }

      const routesLib = (await google.maps.importLibrary('routes')) as google.maps.RoutesLibrary;
      const RouteClass = routesLib?.Route;
      if (!RouteClass || typeof RouteClass.computeRoutes !== 'function') {
        return { route: null, error: 'Routes library is unavailable in this environment.' };
      }

      const response = await RouteClass.computeRoutes({
        origin,
        destination,
        travelMode: 'DRIVING',
        fields: ['durationMillis', 'distanceMeters', 'localizedValues', 'path'],
        language: 'en-US',
        internalUsageAttributionIds: [GMP_ATTRIBUTION_ID],
      });

      const primaryRoute = response?.routes?.[0];
      if (!primaryRoute) {
        return { route: null, error: null };
      }

      const rawPath = primaryRoute.path ?? [];
      const path: Coordinates[] = rawPath.map((pt) => ({
        lat: pt.lat,
        lng: pt.lng,
      }));

      const distanceMeters = primaryRoute.distanceMeters ?? 0;
      const durationMillis = primaryRoute.durationMillis ?? 0;

      const distanceText =
        primaryRoute.localizedValues?.distance || `${(distanceMeters / 1000).toFixed(1)} km`;
      const durationText =
        primaryRoute.localizedValues?.duration || this.formatDuration(durationMillis);

      return {
        route: {
          distanceText,
          durationText,
          distanceMeters,
          durationMillis,
          path,
        },
        error: null,
      };
    } catch (error) {
      console.error('Routes API computeRoutes error:', error);
      if (this.checkAndDispatchQuotaError(error)) {
        return {
          route: null,
          error: 'Google Maps Platform quota reached while computing driving routes.',
        };
      }
      return {
        route: null,
        error: 'Unable to calculate a driving route between these coordinates.',
      };
    }
  }

  /**
   * Tier 2 Quota Defense: inspects SDK/REST errors for quota exhaustion without false positives on empty results.
   */
  checkAndDispatchQuotaError(error: unknown): boolean {
    if (!error) return false;
    const errObj = error as { status?: number | string; code?: number | string; message?: string };
    const combined = `${errObj.status ?? ''} ${errObj.code ?? ''} ${errObj.message ?? ''} ${String(error)}`;
    const isQuota =
      errObj.status === 429 ||
      errObj.code === 429 ||
      combined.includes('RESOURCE_EXHAUSTED') ||
      combined.includes('OVER_QUERY_LIMIT') ||
      combined.includes('OverQuotaMapError') ||
      combined.includes('QuotaExceededError') ||
      combined.includes('429');

    if (isQuota && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
    return isQuota;
  }

  private formatDuration(millis: number): string {
    const totalMinutes = Math.max(1, Math.round(millis / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours > 0) {
      return `${hours} hr ${minutes} min`;
    }
    return `${minutes} min`;
  }
}
