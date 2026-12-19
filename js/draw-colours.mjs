export function regionNeighbours(art) {
  const owners = new Uint16Array(art.width * art.height), queue = new Uint32Array(owners.length);
  const neighbours = art.regions.map(() => new Set());
  for (const region of art.regions) {
    for (const [y, x, length] of region.runs) {
      owners.fill(region.id, y * art.width + x, y * art.width + x + length);
    }
  }
  let tail = 0;
  for (let pixel = 0; pixel < owners.length; pixel++) if (owners[pixel]) queue[tail++] = pixel;
  // Extend each region across outline pixels to find shared borders, regardless of line thickness.
  for (let head = 0; head < tail; head++) {
    const pixel = queue[head], x = pixel % art.width;
    for (const next of [x ? pixel - 1 : -1, x < art.width - 1 ? pixel + 1 : -1,
      pixel >= art.width ? pixel - art.width : -1, pixel < owners.length - art.width ? pixel + art.width : -1]) {
      if (next >= 0 && !owners[next]) {
        owners[next] = owners[pixel]; queue[tail++] = next;
      }
    }
  }
  for (let pixel = 0; pixel < owners.length; pixel++) {
    const owner = owners[pixel] - 1;
    for (const next of [pixel % art.width < art.width - 1 ? pixel + 1 : -1,
      pixel < owners.length - art.width ? pixel + art.width : -1]) {
      if (next >= 0 && owners[next] !== owners[pixel]) {
        const other = owners[next] - 1;
        neighbours[owner].add(other); neighbours[other].add(owner);
      }
    }
  }
  return neighbours;
}

export function assignColours(art, count) {
  if (!Number.isInteger(count) || count < 4 || count > 30 || art.regions.length < count) {
    throw new Error("Choose 4 to 30 colours, with at least one enclosed area per colour.");
  }
  const neighbours = regionNeighbours(art), colours = new Int16Array(neighbours.length).fill(-1);
  const usage = new Uint16Array(count);
  let attempts = 0;
  function colourNext(remaining) {
    if (!remaining) return true;
    if (++attempts > 20000) return false;
    let selected = -1, saturation = -1;
    for (let region = 0; region < colours.length; region++) {
      if (colours[region] >= 0) continue;
      const used = new Set([...neighbours[region]].map(index => colours[index]).filter(colour => colour >= 0));
      if (used.size > saturation || (used.size === saturation &&
        neighbours[region].size > neighbours[selected].size)) {
        selected = region; saturation = used.size;
      }
    }
    const forbidden = new Set([...neighbours[selected]].map(index => colours[index]));
    const available = Array.from({ length: count }, (_, colour) => colour).filter(colour => !forbidden.has(colour))
      .sort((a, b) => usage[a] - usage[b] || a - b);
    for (const colour of available) {
      colours[selected] = colour; usage[colour]++;
      if (colourNext(remaining - 1)) return true;
      usage[colour]--; colours[selected] = -1;
      if (attempts > 20000) break;
    }
    return false;
  }
  if (!colourNext(colours.length)) {
    throw new Error("This picture could not be coloured without matching neighbours. Prepare again or choose more colours.");
  }
  for (let colour = 0; colour < count; colour++) {
    if (usage[colour]) continue;
    const region = colours.findIndex(value => usage[value] > 1);
    usage[colours[region]]--; colours[region] = colour; usage[colour]++;
  }
  art.regions.forEach((region, index) => { region.colour = colours[index] + 1; });
  return art;
}
