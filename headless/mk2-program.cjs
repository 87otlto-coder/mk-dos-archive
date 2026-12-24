'use strict';
/**
 * MK2.EXE as the DOS extender loads it: the two objects of its LE image at their own addresses with every fixup applied.
 * `pointers` holds each data or code place that a fixup fills with an address. It tells real pointers from numbers that look like one.
 */
function loadProgram(exe) {
  const u16 = o => exe.readUInt16LE(o), u32 = o => exe.readUInt32LE(o);
  // The extender stub comes first; the game's own MZ + LE image starts at the MZ header whose LE offset leads to an LE signature.
  let base = -1, le = -1;
  for (let o = exe.indexOf('MZ', 0, 'latin1'); o >= 0; o = exe.indexOf('MZ', o + 1, 'latin1')) {
    if (o + 0x40 > exe.length) break;
    const at = o + u32(o + 0x3c);
    if (at + 0xb0 < exe.length && u16(at) === 0x454c && u16(at + 2) === 0) { base = o; le = at; break; }
  }
  if (le < 0) {                                                    // some builds hide the header offset; take the LE that follows an MZ
    le = exe.indexOf('LE\0\0', 0, 'latin1');
    if (le < 0) throw new Error('no LE image in the program');
    base = exe.lastIndexOf('MZ', le, 'latin1');
  }
  const pages = u32(le + 0x14), pageSize = u32(le + 0x28), lastPage = u32(le + 0x2c), objectTable = le + u32(le + 0x40), count = u32(le + 0x44), data = base + u32(le + 0x80);
  const fixPages = le + u32(le + 0x68), fixRecords = le + u32(le + 0x6c), objects = [];
  for (let i = 0; i < count; i++) { const o = objectTable + 24 * i; objects.push({ size: u32(o), address: u32(o + 4), firstPage: u32(o + 12), pages: u32(o + 16) }); }
  const image = Buffer.alloc(Math.max(...objects.map(o => o.address + o.size)));
  for (const o of objects) {
    const from = data + (o.firstPage - 1) * pageSize, last = o.firstPage - 1 + o.pages === pages;
    o.fileBytes = Math.min(o.size, (o.pages - (last ? 1 : 0)) * pageSize + (last ? lastPage : 0));
    exe.copy(image, o.address, from, from + o.fileBytes);
  }
  const pointers = new Map();
  for (const o of objects) for (let p = 0; p < o.pages; p++) {
    const n = o.firstPage - 1 + p, end = fixRecords + u32(fixPages + 4 * n + 4), page = o.address + p * pageSize;
    for (let q = fixRecords + u32(fixPages + 4 * n); q < end;) {
      const source = exe[q], flags = exe[q + 1], kind = source & 15; q += 2;
      if (flags & 3) throw new Error('the program imports from another module');
      const list = source & 0x20 ? exe[q] : 0, offsets = [];
      if (list) q++; else { offsets.push(exe.readInt16LE(q)); q += 2; }
      const object = flags & 0x40 ? u16(q) : exe[q]; q += flags & 0x40 ? 2 : 1;
      let target = 0;
      if (kind !== 2) { target = flags & 0x10 ? u32(q) : u16(q); q += flags & 0x10 ? 4 : 2; }
      for (let i = 0; i < list; i++, q += 2) offsets.push(exe.readInt16LE(q));
      for (const off of offsets) {
        const at = page + off, value = objects[object - 1].address + target;
        if (kind === 7 && at >= 0 && at + 4 <= image.length) { image.writeUInt32LE(value, at); pointers.set(at, value); }
        else if (kind === 8) image.writeInt32LE(value - at - 4, at);
        else throw new Error(`fixup kind ${kind} is not handled`);
      }
    }
  }
  return { image, objects, pointers, code: { from: objects[0].address, to: objects[0].address + objects[0].fileBytes }, data: { from: objects[1].address, to: objects[1].address + objects[1].fileBytes } };
}
module.exports = { loadProgram };
