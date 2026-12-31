// Keep access tokens out of settings, history, logs and URLs. Only the current
// tab can use them, and only on the exact API origin the user confirmed.
export type HeaderRow = { name: string; value: string };
let active: { origin: string; rows: HeaderRow[] } | undefined;

export function headersFor(origin: string) {
  return active?.origin === origin ? active.rows : undefined;
}

export function clearHeaders() {
  active = undefined;
}

export function saveHeaders(origin: string, rows: HeaderRow[]) {
  if (!URL.canParse(origin)) return false;
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    return false;
  const names = new Set<string>();
  const clean = rows.map(({ name, value }) => ({ name: name.trim(), value: value.trim() }));
  if (
    !rows.length ||
    rows.length > 8 ||
    rows.some((row) => /[\r\n]/.test(row.name + row.value))
  )
    return false;
  for (const { name, value } of clean) {
    const key = name.toLowerCase();
    if (
      !/^[a-z][a-z0-9_-]{0,63}$/i.test(name) ||
      !/^[ -~]{1,4096}$/.test(value) ||
      /^(?:host$|origin$|referer$|cookie|set-cookie|connection$|content-|accept$|authorization$|proxy-|sec-|access-control-|transfer-encoding$|x-api-key$|x-lumi-|x-airqr-|x-forwarded-|forwarded$|if-|range$|upgrade$|user-agent$)/.test(
        key,
      ) ||
      names.has(key)
    )
      return false;
    names.add(key);
  }
  active = { origin, rows: clean };
  return true;
}

export function syncFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  if (!active) return fetch(input, init);
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== active.origin || !url.pathname.startsWith('/api/'))
    return fetch(input, init);
  const headers = new Headers(
    init.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  for (const { name, value } of active.rows) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return fetch(input, { ...init, headers, redirect: 'error' });
}
