// A minimal MP4 (ISO BMFF) writer for one H.264 video track, no audio, with the index (moov)
// before the data (faststart), so a player can start before the whole file arrives. Enough for
// the link preview's flyover clip (course-renderer/outputs.mjs): the samples come from WebCodecs' VideoEncoder in
// "avc" format (length-prefixed NAL units) with its avcC record, in display order (Baseline:
// no B-frames, so no ctts), all at one frame rate.
//   mux({ width, height, fps, avcC: Buffer, samples: [{ key: bool, data: Buffer }] }) -> Buffer

const u8 = n => Buffer.from([n & 255]);
const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const box = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(8 + body.length), Buffer.from(type, 'latin1'), body]); };
const full = (type, version, flags, ...parts) => box(type, u8(version), u8(flags >> 16), u16(flags & 0xffff), ...parts);
const zeros = n => Buffer.alloc(n);
// The identity transform (16.16 and 2.30 fixed point).
const MATRIX = Buffer.concat([0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].map(u32));

export function mux({ width, height, fps, avcC, samples }) {
  if (!samples.length) throw new Error('mp4: no samples');
  if (!samples[0].key) throw new Error('mp4: the first sample must be a key frame');
  const TS = 90000, delta = Math.round(TS / fps), dur = delta * samples.length, ms = Math.round(dur * 1000 / TS);
  const ftyp = box('ftyp', Buffer.from('isom', 'latin1'), u32(0x200), Buffer.from('isomiso2avc1mp41', 'latin1'));
  const moov = chunkOffset => box('moov',
    full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(ms), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2)),
    box('trak',
      full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(ms), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16)),
      box('mdia',
        full('mdhd', 0, 0, u32(0), u32(0), u32(TS), u32(dur), u16(0x55c4), u16(0)),   // language "und"
        full('hdlr', 0, 0, u32(0), Buffer.from('vide', 'latin1'), zeros(12), Buffer.from('VideoHandler\0', 'latin1')),
        box('minf',
          full('vmhd', 0, 1, zeros(8)),
          box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
          box('stbl',
            full('stsd', 0, 0, u32(1), box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x00480000), u32(0x00480000), u32(0), u16(1), zeros(32), u16(0x18), u16(0xffff),
              box('avcC', avcC))),
            full('stts', 0, 0, u32(1), u32(samples.length), u32(delta)),
            full('stss', 0, 0, u32(samples.filter(s => s.key).length), ...samples.flatMap((s, i) => s.key ? [u32(i + 1)] : [])),
            full('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1)),   // one chunk holds every sample
            full('stsz', 0, 0, u32(0), u32(samples.length), ...samples.map(s => u32(s.data.length))),
            full('stco', 0, 0, u32(1), u32(chunkOffset)))))));
  // The chunk offset doesn't change the moov's size, so measure once, then write it for real.
  const head = ftyp.length + moov(0).length + 8;
  const data = Buffer.concat(samples.map(s => s.data));
  return Buffer.concat([ftyp, moov(head), u32(8 + data.length), Buffer.from('mdat', 'latin1'), data]);
}

// The boxes of an mp4, for checks: [{ type, start, size, depth }] (containers walked).
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl']);
export function boxes(buf, start = 0, end = buf.length, depth = 0, out = []) {
  for (let p = start; p < end;) {
    const size = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8);
    if (size < 8 || p + size > end) throw new Error(`mp4: bad box ${type} at ${p}`);
    out.push({ type, start: p, size, depth });
    if (CONTAINERS.has(type)) boxes(buf, p + 8, p + size, depth + 1, out);
    p += size;
  }
  return out;
}
