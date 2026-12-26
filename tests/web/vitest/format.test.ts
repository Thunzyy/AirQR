import { describe, expect, it } from 'vitest';

import { formatSize } from '@web/utils/format';

describe('formatSize', () => {
  it.each([
    [0, '0 B'],
    [0.125, '0.13 B'],
    [1023, '1023 B'],
    [1024, '1 KB'],
    [1536, '1.5 KB'],
    [1024 ** 2, '1 MB'],
    [1024 ** 3, '1 GB'],
    [1024 ** 4 - 1, '1024 GB'],
    [1024 ** 4, '1 TB'],
    [2.25 * 1024 ** 4, '2.25 TB'],
    [1024 ** 5 - 1, '1024 TB'],
    [1024 ** 5, '1 PB'],
    [Number.MAX_SAFE_INTEGER, '8 PB'],
  ] as const)('formats %s bytes as %s', (bytes, expected) => {
    expect(formatSize(bytes)).toBe(expected);
  });
});
