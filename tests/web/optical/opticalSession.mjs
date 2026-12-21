/** Experimental single-session optical transport. Each QR plane carries a
 * batch of ordinary RaptorQ symbols. A session is established by luma only. */
export const SYMBOL = 568;
const PREFIX = 14; // format, random 64-bit session identifier, payload length
const STRIDE = 4 + SYMBOL;
const MAGIC = 0xA701;

export function sessionHeader(total, nonce) {
  if (!Number.isInteger(total) || total < 5 || total >= 2 ** 24 ||
      !(nonce instanceof Uint8Array) || nonce.length !== 8) throw new RangeError("Invalid session");
  const prefix = new Uint8Array(PREFIX);
  const view = new DataView(prefix.buffer);
  view.setUint16(0, MAGIC);
  prefix.set(nonce, 2);
  view.setUint32(10, total);
  return prefix;
}

export function packPlane(prefix, { packetIds, packetData }, start, count) {
  if ((count !== 1 && count !== 5) || !Number.isInteger(start) || start < 0 ||
      prefix.length !== PREFIX || packetIds.length < (start + count) * 4 ||
      packetData.length < (start + count) * SYMBOL) throw new RangeError("Invalid batch");
  const bytes = new Uint8Array(PREFIX + count * STRIDE);
  bytes.set(prefix);
  for (let i = 0; i < count; i++) {
    const index = start + i;
    const pos = PREFIX + i * STRIDE;
    bytes.set(packetIds.subarray(index * 4, (index + 1) * 4), pos);
    bytes.set(packetData.subarray(index * SYMBOL, (index + 1) * SYMBOL), pos + 4);
  }
  return bytes;
}

export class OpticalSession {
  #prefix;
  #ids = new Set();

  get unique() { return this.#ids.size; }

  unpack(bytes, main) {
    if (!(bytes instanceof Uint8Array) || bytes.length !== PREFIX + (main ? 5 : 1) * STRIDE) return [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const total = view.getUint32(10);
    if (view.getUint16(0) !== MAGIC || total < 5 || total >= 2 ** 24) return [];
    if (!this.#prefix && main) this.#prefix = Uint8Array.from(bytes.subarray(0, PREFIX));
    if (!this.#prefix?.every((byte, i) => byte === bytes[i])) return [];
    const packets = [];
    for (let pos = PREFIX; pos < bytes.length; pos += STRIDE) {
      const id = view.getUint32(pos);
      if (this.#ids.has(id)) continue;
      this.#ids.add(id);
      const packet = new Uint8Array(6 + STRIDE);
      const header = new DataView(packet.buffer);
      header.setUint32(0, total);
      header.setUint16(4, SYMBOL);
      packet.set(bytes.subarray(pos, pos + STRIDE), 6);
      packets.push(packet);
    }
    return packets;
  }
}
