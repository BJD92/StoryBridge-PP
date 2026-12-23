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
  function extend(next, owner) {
    if (!owners[next]) { owners[next] = owner; queue[tail++] = next; }
  }
  // Extend each region across outline pixels to find shared borders, regardless of line thickness.
  for (let head = 0; head < tail; head++) {
    const pixel = queue[head], x = pixel % art.width;
    const owner = owners[pixel];
    if (x) extend(pixel - 1, owner);
    if (x < art.width - 1) extend(pixel + 1, owner);
    if (pixel >= art.width) extend(pixel - art.width, owner);
    if (pixel < owners.length - art.width) extend(pixel + art.width, owner);
  }
  function connect(owner, other) {
    if (owner !== other) {
      neighbours[owner - 1].add(other - 1);
      neighbours[other - 1].add(owner - 1);
    }
  }
  for (let pixel = 0; pixel < owners.length; pixel++) {
    const owner = owners[pixel];
    if (pixel % art.width < art.width - 1) connect(owner, owners[pixel + 1]);
    if (pixel < owners.length - art.width) connect(owner, owners[pixel + art.width]);
  }
  return neighbours;
}

export function assignColours(art, count, palette, targets) {
  if (!Number.isInteger(count) || count < 4 || count > 30 || art.regions.length < count) {
    throw new Error("Choose 4 to 30 colours, with at least one enclosed area per colour.");
  }
  const neighbours = regionNeighbours(art), colours = new Int16Array(neighbours.length).fill(-1);
  const usage = new Uint16Array(count);
  let scores = null, areas = null;
  if (palette !== undefined || targets !== undefined) {
    if (!Array.isArray(palette) || palette.length !== count || !Array.isArray(targets) ||
        targets.length !== art.regions.length ||
        [...palette, ...targets].some(value => typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value))) {
      throw new Error("The AI colour plan does not match the picture.");
    }
    const rgb = hex => [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
    const shades = palette.map(rgb);
    scores = targets.map(target => {
      const channels = rgb(target);
      return shades.map(shade => 2 * (channels[0] - shade[0]) ** 2 +
        4 * (channels[1] - shade[1]) ** 2 + 3 * (channels[2] - shade[2]) ** 2);
    });
    areas = art.regions.map(region => region.runs.reduce((sum, run) => sum + run[2], 0));
  }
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
      .sort((a, b) => (scores ? scores[selected][a] - scores[selected][b] : 0) || usage[a] - usage[b] || a - b);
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
    let region = colours.findIndex(value => usage[value] > 1);
    if (scores) {
      let best = Infinity;
      for (let index = 0; index < colours.length; index++) {
        if (usage[colours[index]] <= 1) continue;
        const cost = (scores[index][colour] - scores[index][colours[index]]) * Math.sqrt(areas[index]);
        if (cost < best) { best = cost; region = index; }
      }
    }
    usage[colours[region]]--; colours[region] = colour; usage[colour]++;
  }
  art.regions.forEach((region, index) => { region.colour = colours[index] + 1; });
  return art;
}
