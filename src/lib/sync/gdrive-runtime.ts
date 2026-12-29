/**
 * Lazy dynamic loader for Google Drive runtime modules so unlinked boots
 * never bundle or parse Drive auth, API, sync, or deletion code.
 */
export interface DriveRuntime {
  auth: typeof import('./gdrive-auth');
  api: typeof import('./gdrive-api');
  connect: typeof import('./gdrive-connect');
  runner: typeof import('./gdrive-runner');
  lock: typeof import('./gdrive-lock');
  del: typeof import('./gdrive-delete');
}

let loadedAuth: typeof import('./gdrive-auth') | null = null;
let runtimePromise: Promise<DriveRuntime> | null = null;

export function getLoadedDriveAuth(): typeof import('./gdrive-auth') | null {
  return loadedAuth;
}

export function loadDriveRuntime(): Promise<DriveRuntime> {
  runtimePromise ??= Promise.all([
    import('./gdrive-auth'),
    import('./gdrive-api'),
    import('./gdrive-connect'),
    import('./gdrive-runner'),
    import('./gdrive-lock'),
    import('./gdrive-delete'),
  ])
    .then(([auth, api, connect, runner, lock, del]) => {
      loadedAuth = auth;
      return { auth, api, connect, runner, lock, del };
    })
    .catch((err) => {
      runtimePromise = null;
      throw err;
    });
  return runtimePromise;
}
