export const colours = [
  {hex:"#222222",name:"Black"},{hex:"#e53935",name:"Red"},{hex:"#fb8c00",name:"Orange"},
  {hex:"#fdd835",name:"Yellow"},{hex:"#43a047",name:"Green"},{hex:"#1e88e5",name:"Blue"},
  {hex:"#8e24aa",name:"Purple"},{hex:"#ec407a",name:"Pink"},{hex:"#ffffff",name:"Eraser"},
];
export const widths = [3,6,12,24];
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const text = value => typeof value === "string" && value.length > 0 && value.length <= 64;

export function validStroke(stroke) {
  return Boolean(stroke && uuid(stroke.id) && colours.some(colour => colour.hex === stroke.colour) &&
    widths.includes(stroke.width) && Array.isArray(stroke.points) && stroke.points.length >= 1 &&
    stroke.points.length <= 200 && stroke.points.every(point => Array.isArray(point) && point.length === 2 &&
      Number.isInteger(point[0]) && point[0] >= 0 && point[0] <= 1000 &&
      Number.isInteger(point[1]) && point[1] >= 0 && point[1] <= 650));
}

export function validSnapshot(value, role = "player") {
  const state = value && value.state;
  if (!value || !uuid(value.id) || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      !Number.isFinite(Date.parse(value.serverTime)) || !state || state.game !== "guess" ||
      !["lobby","choosing","drawing","reveal","finished"].includes(state.phase) ||
      !Array.isArray(state.players) || state.players.length < 2 || state.players.length > 10 ||
      !state.players.every(player => player && text(player.name) && player.name.length <= 32 &&
        typeof player.host === "boolean" && Number.isSafeInteger(player.points) && player.points >= 0) ||
      state.totalRounds !== state.players.length || !Number.isInteger(state.roundNumber) ||
      state.roundNumber < 0 || state.roundNumber > state.totalRounds ||
      (role === "host" ? value.slot !== -1 : !Number.isInteger(value.slot) || value.slot < 0 || value.slot >= state.players.length) ||
      !Array.isArray(state.strokes) || state.strokes.length > 250 || !state.strokes.every(validStroke) ||
      !Array.isArray(value.checkin) || value.checkin.length !== state.players.length ||
      !value.checkin.every((player, slot) => player.slot === slot && typeof player.connected === "boolean") ||
      !Array.isArray(state.guesses) || state.guesses.length > 400 ||
      !state.guesses.every(guess => guess && uuid(guess.id) && Number.isInteger(guess.slot) &&
        guess.slot >= 0 && guess.slot < state.players.length && typeof guess.correct === "boolean" &&
        Number.isInteger(guess.points) && guess.points >= 0 &&
        (guess.correct && state.phase === "drawing" ? guess.text === null : text(guess.text)))) return false;
  if (state.phase !== "lobby" && (!uuid(state.roundId) || !Number.isInteger(state.artist) ||
      state.artist < 0 || state.artist >= state.players.length || state.roundNumber < 1)) return false;
  if (state.phase === "drawing" && !Number.isFinite(Date.parse(state.startedAt))) return false;
  if (["lobby","choosing","drawing"].includes(state.phase) && state.answer !== undefined) return false;
  if (state.answer !== undefined && state.answer !== null && !text(state.answer)) return false;
  if (value.choices !== undefined && (value.slot !== state.artist || state.phase !== "choosing" ||
      !Array.isArray(value.choices) || value.choices.length !== 3 || !value.choices.every(text))) return false;
  if (value.subject !== undefined && (!text(value.subject) || state.phase !== "drawing" ||
      (role === "host" ? state.players[0].host : value.slot !== state.artist))) return false;
  return true;
}

export function adoptSnapshot(previous, value, role = "player") {
  if (value && value.unchanged === true) {
    if (!previous || value.id !== previous.id || value.slot !== previous.slot || value.revision !== previous.revision ||
        !Number.isFinite(Date.parse(value.serverTime)) || !Array.isArray(value.checkin) ||
        value.checkin.length !== previous.state.players.length ||
        !value.checkin.every((player, slot) => player.slot === slot && typeof player.connected === "boolean"))
      throw new Error("The drawing server returned invalid connection data.");
    return {...previous, checkin:value.checkin, serverTime:value.serverTime};
  }
  if (!validSnapshot(value, role) || (previous && (value.id !== previous.id || value.slot !== previous.slot)))
    throw new Error("The drawing server returned invalid game data.");
  return previous && value.revision < previous.revision ? previous : value;
}

export function createPoller(refresh, phase, onProblem) {
  let timer = null, running = false, stopped = true, pending = false, failures = 0;
  function clear() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }
  function schedule() {
    if (stopped || document.hidden || running) return;
    const delay = failures ? Math.min(10000,3000 * 2 ** (failures-1)) :
      ["choosing","drawing"].includes(phase()) ? 1000 : 3000;
    timer = setTimeout(tick,delay);
  }
  async function tick() {
    clear();
    if (stopped || document.hidden || running) return;
    running = true;
    try {
      const result = await refresh();
      if (result === true) failures = 0;
      else if (result === false) failures = Math.min(3,failures+1);
    } catch (error) {
      failures = Math.min(3,failures+1); onProblem(error);
    } finally {
      running = false;
      if (pending && !stopped && !document.hidden) { pending = false; tick(); }
      else schedule();
    }
  }
  function wake() {
    clear(); failures = 0;
    if (stopped || document.hidden) { pending = false; return; }
    if (running) pending = true;
    else tick();
  }
  return {
    start() {
      if (!stopped) return;
      stopped = false;
      document.addEventListener("visibilitychange",wake);
      window.addEventListener("online",wake);
      schedule();
    },
    stop() {
      stopped = true; pending = false; clear();
      document.removeEventListener("visibilitychange",wake);
      window.removeEventListener("online",wake);
    },
    wake,
  };
}

export function samplePoints(points, limit = 200) {
  if (points.length <= limit) return points.map(point => point.slice());
  return Array.from({length:limit}, (_, index) => points[Math.floor(index * (points.length - 1) / (limit - 1))].slice());
}

export function drawingRect(bounds) {
  if (!bounds.width || !bounds.height) throw new Error("The drawing canvas is not visible.");
  const scale = Math.min(bounds.width/1000,bounds.height/650), width = 1000*scale, height = 650*scale;
  return {left:bounds.left+(bounds.width-width)/2,top:bounds.top+(bounds.height-height)/2,width,height};
}

export function createBoard(canvas, onStroke, onProblem = error => { throw error; }) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser could not open the drawing canvas.");
  canvas.width = 1000; canvas.height = 650;
  let enabled = false, pointer = null, draft = [], strokes = [], pending = [], colour = colours[0].hex, width = 6;
  let drawingKey = JSON.stringify([strokes,pending]);
  function paintStroke(stroke) {
    ctx.strokeStyle = ctx.fillStyle = stroke.colour;
    ctx.lineWidth = stroke.width; ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(...stroke.points[0]);
    for (const point of stroke.points.slice(1)) ctx.lineTo(...point);
    if (stroke.points.length === 1) {
      ctx.arc(stroke.points[0][0],stroke.points[0][1],stroke.width/2,0,Math.PI*2); ctx.fill();
    } else ctx.stroke();
  }
  function paint() {
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0,0,1000,650);
    strokes.forEach(paintStroke);
    const saved = new Set(strokes.map(stroke => stroke.id));
    pending.filter(stroke => !saved.has(stroke.id)).forEach(paintStroke);
    if (draft.length) paintStroke({colour,width,points:draft});
  }
  function point(event, clip = true) {
    const rect = drawingRect(canvas.getBoundingClientRect());
    if (!clip && (event.clientX < rect.left || event.clientX > rect.left+rect.width ||
        event.clientY < rect.top || event.clientY > rect.top+rect.height)) return null;
    return [Math.max(0,Math.min(1000,Math.round((event.clientX-rect.left)*1000/rect.width))),
      Math.max(0,Math.min(650,Math.round((event.clientY-rect.top)*650/rect.height)))];
  }
  function addPoint(event) {
    const next = point(event), last = draft[draft.length-1];
    if (!last || Math.hypot(next[0]-last[0],next[1]-last[1]) >= 2) {
      if (draft.length >= 400) draft = samplePoints(draft);
      draft.push(next);
    }
  }
  function cancel() {
    if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    pointer = null; draft = []; paint();
  }
  function finish(event) {
    if (event.pointerId !== pointer) return;
    try {
      addPoint(event);
      const stroke = {id:crypto.randomUUID(),colour,width,points:samplePoints(draft)};
      cancel();
      onStroke(stroke);
    } catch (error) { cancel(); onProblem(error); }
  }
  canvas.addEventListener("pointerdown", event => {
    if (!enabled || pointer !== null || event.isPrimary === false || event.button !== 0) return;
    event.preventDefault();
    try {
      const start = point(event,false);
      if (!start) return;
      pointer = event.pointerId; draft = [start]; canvas.setPointerCapture(pointer); paint();
    }
    catch (error) { cancel(); onProblem(error); }
  });
  canvas.addEventListener("pointermove", event => {
    if (event.pointerId !== pointer) return;
    event.preventDefault();
    try { addPoint(event); paint(); } catch (error) { cancel(); onProblem(error); }
  });
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", finish);
  canvas.addEventListener("lostpointercapture", event => { if (event.pointerId === pointer) cancel(); });
  paint();
  return {
    render(next, unsent = []) {
      const key = JSON.stringify([next,unsent]);
      if (drawingKey === key) return;
      drawingKey = key; strokes = next; pending = unsent; paint();
    },
    setEnabled(value) {
      if (enabled === value) return;
      enabled = value; canvas.classList.toggle("guess-can-draw",enabled); if (!enabled) cancel();
    },
    setTool(nextColour, nextWidth) {
      if (!colours.some(value => value.hex === nextColour) || !widths.includes(nextWidth))
        throw new Error("Choose a valid pen colour and size.");
      if (pointer !== null) throw new Error("Finish your stroke before changing the pen.");
      colour = nextColour; width = nextWidth;
    },
    cancel,
  };
}

export function renderScores(container, snapshot) {
  const state = snapshot.state;
  const key = JSON.stringify([snapshot.id,snapshot.slot,state.phase,state.artist,
    state.players.map((player,slot) => [player.name,player.points,
      state.guesses.some(guess => guess.slot === slot && guess.correct),snapshot.checkin[slot].connected])]);
  if (container.dataset.scoresKey === key) return;
  container.dataset.scoresKey = key;
  container.replaceChildren();
  state.players.forEach((player, slot) => {
    const item = document.createElement("li");
    const artist = state.phase !== "lobby" && state.phase !== "finished" && state.artist === slot;
    const guessed = state.guesses.some(guess => guess.slot === slot && guess.correct);
    item.textContent = `${player.name}: ${player.points} points${artist ? " - Artist" : guessed ? " - Correct!" : ""}`;
    item.classList.toggle("guess-own",slot === snapshot.slot);
    const connection = document.createElement("small");
    connection.textContent = snapshot.checkin[slot].connected ? "Connected" : "Not Connected";
    item.appendChild(connection); container.appendChild(item);
  });
}

export function renderFeed(container, state) {
  const key = JSON.stringify([state.phase,state.players.map(player=>player.name),state.guesses]);
  if (container.dataset.feedKey === key) return;
  container.dataset.feedKey = key;
  container.replaceChildren();
  for (const guess of state.guesses) {
    const item = document.createElement("li");
    item.className = guess.correct ? "guess-correct" : "";
    item.textContent = guess.correct ? `${state.players[guess.slot].name} guessed correctly! (+${guess.points})` :
      `${state.players[guess.slot].name}: ${guess.text === "[guess hidden]" ? "A close guess was hidden to keep the subject secret." : guess.text}`;
    container.appendChild(item);
  }
  if (!state.guesses.length) {
    const item = document.createElement("li");
    item.textContent = "Guesses will appear here. Correct answers stay hidden until the round ends.";
    container.appendChild(item);
  }
  container.scrollTop = container.scrollHeight;
}
