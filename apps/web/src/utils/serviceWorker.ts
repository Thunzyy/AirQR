const DEV_SERVICE_WORKER_RELOAD_KEY = 'airqr:service-worker-cleanup-reload';

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

const AIRQR_CACHE = /^airqr-v\d+(?:-[a-f0-9]+)?$/;

type BrowserLocationLike = Pick<Location, 'hostname' | 'port'>;

type ServiceWorkerContainerLike = Pick<ServiceWorkerContainer, 'controller' | 'getRegistrations'>;

type CacheStorageLike = Pick<CacheStorage, 'keys' | 'delete'>;

type StorageLike = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>;

interface CleanupServiceWorkersOptions {
  cacheStorage?: CacheStorageLike;
  reloader?: () => void;
  serviceWorker: ServiceWorkerContainerLike;
  sessionStorage?: StorageLike;
}

export interface CleanupServiceWorkersResult {
  didDeleteAnyCache: boolean;
  didUnregisterAny: boolean;
  reloaded: boolean;
}

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost');
}

export function isIpLiteralHostname(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '');
  if (!normalized) {
    return false;
  }

  if (normalized.includes(':')) {
    return /^[0-9a-f:]+$/i.test(normalized);
  }

  const parts = normalized.split('.');
  if (parts.length !== 4) {
    return false;
  }

  return parts.every((part) => /^\d+$/.test(part) && Number(part) >= 0 && Number(part) <= 255);
}

export function shouldDisableServiceWorkerForLocation(
  location: BrowserLocationLike,
): boolean {
  return (
    isLoopbackHostname(location.hostname) ||
    isIpLiteralHostname(location.hostname) ||
    location.port === '4173' ||
    location.port === '5173'
  );
}

function isAirQrRegistration(registration: ServiceWorkerRegistration): boolean {
  if (registration.scope !== location.origin + '/') return false;
  const workers = [registration.active, registration.waiting, registration.installing];
  return workers.some(Boolean) &&
    workers.every(worker => !worker || worker.scriptURL === location.origin + '/sw.js');
}

async function clearAirQrCaches(cacheStorage?: CacheStorageLike): Promise<boolean> {
  if (!cacheStorage) {
    return false;
  }

  try {
    const keys = (await cacheStorage.keys()).filter(key => AIRQR_CACHE.test(key));
    if (keys.length === 0) {
      return false;
    }

    const deleteResults = await Promise.all(
      keys.map(async (key) => {
        try {
          return await cacheStorage.delete(key);
        } catch {
          return false;
        }
      }),
    );

    return deleteResults.some(Boolean);
  } catch {
    return false;
  }
}

export async function cleanupServiceWorkers({
  cacheStorage,
  reloader,
  serviceWorker,
  sessionStorage,
}: CleanupServiceWorkersOptions): Promise<CleanupServiceWorkersResult> {
  let didUnregisterAny = false;
  let didDeleteAnyCache = false;

  try {
    const registrations = await serviceWorker.getRegistrations();
    const registration = registrations.find(isAirQrRegistration);
    if (registration) didUnregisterAny = await registration.unregister();
  } catch {
    didUnregisterAny = false;
  }

  didDeleteAnyCache = await clearAirQrCaches(cacheStorage);

  const didChangeAnything = didUnregisterAny || didDeleteAnyCache;
  const hasController = serviceWorker.controller?.scriptURL === location.origin + '/sw.js';
  const hasReloadGuard =
    sessionStorage?.getItem(DEV_SERVICE_WORKER_RELOAD_KEY) === '1';

  if (didChangeAnything && hasController && reloader && !hasReloadGuard) {
    sessionStorage?.setItem(DEV_SERVICE_WORKER_RELOAD_KEY, '1');
    reloader();
    return {
      didDeleteAnyCache,
      didUnregisterAny,
      reloaded: true,
    };
  }

  if (!didChangeAnything || !hasController) {
    sessionStorage?.removeItem(DEV_SERVICE_WORKER_RELOAD_KEY);
  }

  return {
    didDeleteAnyCache,
    didUnregisterAny,
    reloaded: false,
  };
}
