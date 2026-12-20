const digits = [
  "01110 10001 10011 10101 11001 10001 01110", "00100 01100 00100 00100 00100 00100 01110",
  "01110 10001 00001 00010 00100 01000 11111", "11110 00001 00001 01110 00001 00001 11110",
  "00010 00110 01010 10010 11111 00010 00010", "11111 10000 10000 11110 00001 00001 11110",
  "01110 10000 10000 11110 10001 10001 01110", "11111 00001 00010 00100 01000 01000 01000",
  "01110 10001 10001 01110 10001 10001 01110", "01110 10001 10001 01111 00001 00001 01110",
].map(value => value.replace(/ /g, ""));
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function chunk(type, data) {
  const bytes = new Uint8Array(data.length + 12), view = new DataView(bytes.buffer);
  view.setUint32(0, data.length); bytes.set(new TextEncoder().encode(type), 4); bytes.set(data, 8);
  let crc = 0xffffffff;
  for (let index = 4; index < bytes.length - 4; index++) crc = crcTable[(crc ^ bytes[index]) & 255] ^ (crc >>> 8);
  view.setUint32(bytes.length - 4, (crc ^ 0xffffffff) >>> 0);
  return bytes;
}

// Render only trusted geometry and numeric IDs, never another caller-supplied image.
export async function regionMap(art) {
  const { width, height, regions } = art, owners = new Uint16Array(width * height);
  for (const region of regions) for (const [y, x, length] of region.runs) owners.fill(region.id, y * width + x, y * width + x + length);
  const pixels = new Uint8Array(width * height * 4).fill(255);
  function dot(x, y, colour) {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    pixels.set(colour, (y * width + x) * 4);
  }
  for (let index = 0; index < owners.length; index++) {
    const id = owners[index], x = index % width, y = Math.floor(index / width);
    if (id && (!x || x === width - 1 || !y || y === height - 1 ||
        owners[index - 1] !== id || owners[index + 1] !== id ||
        owners[index - width] !== id || owners[index + width] !== id)) dot(x, y, [0, 0, 0, 255]);
  }
  const marks = [];
  for (const region of regions) {
    const label = String(region.id), scale = Math.max(1, Math.min(2, Math.floor((region.labelSize || 14) / 7)));
    const left = Math.round(region.label[0] - (label.length * 6 - 1) * scale / 2), top = Math.round(region.label[1] - 7 * scale / 2);
    for (let digit = 0; digit < label.length; digit++) for (let cell = 0; cell < 35; cell++) {
      if (digits[Number(label[digit])][cell] !== "1") continue;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        marks.push([left + (digit * 6 + cell % 5) * scale + dx, top + Math.floor(cell / 5) * scale + dy]);
      }
    }
  }
  for (const [x, y] of marks) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) dot(x + dx, y + dy, [255, 255, 255, 255]);
  for (const [x, y] of marks) dot(x, y, [0, 56, 160, 255]);
  const rowLength = width * 4 + 1, raw = new Uint8Array(rowLength * height);
  for (let row = 0; row < height; row++) raw.set(pixels.subarray(row * width * 4, (row + 1) * width * 4), row * rowLength + 1);
  const compressed = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, width); view.setUint32(4, height); header[8] = 8; header[9] = 6;
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", header), chunk("IDAT", compressed), chunk("IEND", new Uint8Array())];
  const png = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) { png.set(part, offset); offset += part.length; }
  const strings = [];
  for (let index = 0; index < png.length; index += 8192) strings.push(String.fromCharCode(...png.subarray(index, index + 8192)));
  return btoa(strings.join(""));
}
