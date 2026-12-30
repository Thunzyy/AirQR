import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearHeaders, saveHeaders, syncFetch } from '@web/services/syncHeaders';
import { fetchServerWithTimeout } from '@web/services/serverFetch';
import { queueScanComplete, queueScanPacket } from '@web/services/scanUploadService';
import { DEFAULT_UPLOAD_CONFIG } from '@web/store/settingsStore';

const origin = 'https://sync.example.test';
const rows = [
  { name: 'CF-Access-Client-Id', value: 'sample-id' },
  { name: 'CF-Access-Client-Secret', value: 'sample-secret' },
];

describe('HTTP gateway headers', () => {
  afterEach(() => {
    clearHeaders();
    vi.unstubAllGlobals();
  });

  it('only adds headers on the configured API origin, and rejects redirects', async () => {
    const send = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({}));
    vi.stubGlobal('fetch', send);
    expect(saveHeaders(origin, rows)).toBe(true);
    await fetchServerWithTimeout(origin + '/api/config/export', {
      headers: { 'X-AirQR-CSRF': '1' },
    });
    const options = send.mock.calls[0][1];
    const headers = new Headers(options?.headers);
    expect(headers.get('X-AirQR-CSRF')).toBe('1');
    expect(headers.get('CF-Access-Client-Secret')).toBe('sample-secret');
    expect(options?.redirect).toBe('error');
    await syncFetch(origin + '/other');
    await syncFetch(origin + '.other.test/api/scan/history');
    clearHeaders();
    await syncFetch(origin + '/api/scan/history');
    for (const [, init] of send.mock.calls.slice(1)) {
      expect(new Headers(init?.headers).has('CF-Access-Client-Secret')).toBe(false);
    }
  });

  it('rejects duplicate, invalid, reserved and insecure headers', () => {
    expect(saveHeaders('http://sync.example.test', rows)).toBe(false);
    for (const name of ['cf-access-client-id', 'X-API-Key', 'Content-Type', 'Invalid name']) {
      expect(saveHeaders(origin, [...rows, { name, value: 'x' }])).toBe(false);
    }
    expect(saveHeaders(origin, [{ name: 'X-Token', value: 'a\nb' }])).toBe(false);
  });

  it('uses the HTTP packet and completion endpoints behind a gateway', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', send);
    expect(saveHeaders(origin, rows)).toBe(true);
    const config = { ...DEFAULT_UPLOAD_CONFIG, enabled: true, url: origin, apiKey: 'example' };
    const sessionId = 'gateway-test';
    queueScanPacket(new Uint8Array([0, 1, 2]), { sessionId, isStreaming: false }, config);
    queueScanComplete(new Uint8Array([0, 1, 2]), { sessionId, filename: 'abc.bin' }, config);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[0][0]).toBe(origin + '/api/scan/packet');
    expect(JSON.parse(String(send.mock.calls[0][1]?.body)).packetBase64).toBe('AAEC');
    expect(String(send.mock.calls[1][0])).toContain('/api/scan/complete?');
    for (const [, init] of send.mock.calls) {
      const headers = new Headers(init?.headers);
      expect(headers.get('X-API-Key')).toBe('example');
      expect(headers.get('CF-Access-Client-Secret')).toBe('sample-secret');
    }
  });
});
