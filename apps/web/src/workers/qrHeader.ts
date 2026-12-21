// Length before the four-byte RaptorQ packet ID. GIF mode 2 also carries
// session, chunk, offset and packet count, which must match across planes.
export function qrHeaderLength(data: Uint8Array) {
  if (data[0] === 0 && data.length >= 10 && data.length === 10 + data[4] * 256 + data[5]) return 6;
  if (data[0] === 2 && data.length >= 35 && data.length === 35 + data[25] * 256 + data[26]) return 31;
  return 0;
}

export function sameQrHeader(first: Uint8Array, other: Uint8Array) {
  const size = qrHeaderLength(first);
  return size > 0 && other.length === first.length &&
    first.subarray(0, size).every((byte, i) => other[i] === byte);
}
