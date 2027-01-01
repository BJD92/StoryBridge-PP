import {adoptSnapshot,createBoard,renderScores,renderFeed} from "./draw-guess.mjs?v=2";

const $ = id => document.getElementById(id);
const common = window.StoryBridge;
const draftKey = "storybridge.draw-guess-draft", activityKey = "storybridge.host-last-active";
const embedded = window.parent !== window && new URLSearchParams(location.search).get("embedded") === "1";
let client, user, current = null, busy = false, loading = false, connected = false, signingOut = false;
let invitationKey = "", paintedRevision = -1, lastTouch = 0, sessions = [];
const board = createBoard($("guess-canvas"),null,error => message(error.message));
const navigate = page => (embedded ? window.parent : window).location.assign(page);
function message(text) { $("guess-status").textContent = text; }
function report(error) { console.error("Draw and Guess studio request failed",error); message(common.friendlyError(error.message)); }
async function rpc(name,args) {
  const result = await client.rpc(name,args);
  if (result.error) throw result.error;
  return result.data;
}
function records(id) {
  const players = JSON.parse(localStorage.getItem("storybridge.draw-players."+id) || "[]");
  if (!Array.isArray(players) || players.some((player,slot) => !player || player.slot !== slot ||
      !/^[a-f0-9]{64}$/i.test(player.token) || typeof player.host !== "boolean"))
    throw new Error("Stored player credentials are invalid. Use the creating browser or end this game.");
  return players;
}
function store(id,players) { localStorage.setItem("storybridge.draw-players."+id,JSON.stringify(players)); }
function playerCode(player) {
  return player && /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/.test(player.joinCode || "") ? player.joinCode : "";
}
function playerFields() {
  const count = Number($("guess-player-count").value);
  if (!Number.isInteger(count) || count < 2 || count > 10) { message("Choose 2 to 10 players."); return; }
  const previous = Array.from($("guess-player-fields").querySelectorAll('input[type="text"]')).map(input => input.value);
  const hostChoice = $("guess-host-plays"), hostSelected = hostChoice ? hostChoice.checked : true;
  $("guess-player-fields").replaceChildren();
  for (let slot=0; slot<count; slot++) {
    const row = document.createElement("div"), field = document.createElement("div"),
      label = document.createElement("label"), input = document.createElement("input");
    row.className = "field-grid participant-entry"; field.className = "field-grid-full";
    input.id = "guess-name-"+slot; input.type = "text"; input.maxLength = 32; input.required = true;
    input.value = previous[slot] || ""; input.placeholder = "Enter a name"; input.autocomplete = "off";
    label.className = "field-label"; label.htmlFor = input.id; label.textContent = "Player "+(slot+1)+" name";
    field.append(label,input); row.appendChild(field);
    if (slot === 0) {
      const hostLabel = document.createElement("label"), checkbox = document.createElement("input");
      hostLabel.className = "game-host-player-choice"; checkbox.type = "checkbox";
      checkbox.id = "guess-host-plays"; checkbox.checked = hostSelected;
      hostLabel.append(checkbox,document.createTextNode("Player 1 is the Draw Master and will play too"));
      row.appendChild(hostLabel);
    }
    $("guess-player-fields").appendChild(row);
  }
}
function pendingDraft() {
  const raw = localStorage.getItem(draftKey);
  if (!raw) return null;
  const draft = JSON.parse(raw);
  if (!draft || !/^[a-f0-9-]{36}$/i.test(draft.id) || !["children","adult"].includes(draft.audience) ||
      !Array.isArray(draft.players) || draft.players.length < 2 || draft.players.length > 10 ||
      draft.players.some((player,slot) => player.slot !== slot || typeof player.name !== "string" ||
        !player.name.trim() || player.name.length > 32 || !/^[a-f0-9]{64}$/.test(player.token) ||
        typeof player.host !== "boolean" || (slot !== 0 && player.host)) ||
      (draft.promptSource !== undefined && !["builtin","ai"].includes(draft.promptSource)))
    throw new Error("Pending creation details are invalid. Discard them before creating a game.");
  return draft;
}
function render() {
  $("guess-create").disabled = busy || loading || !user || !!current || sessions.some(session=>!session.saved_until);
  for (const id of ["guess-recover","guess-discard","guess-reset-fields"]) $(id).disabled = busy || loading || !user;
  $("guess-sessions").querySelectorAll("button").forEach(button => { button.disabled = busy || loading || !user; });
  $("guess-management").classList.toggle("hidden",!current);
  if (!current) {
    $("guess-invitations").dataset.invitationsOpen = "false"; $("guess-copy-all").disabled = true;
    return;
  }
  const state = current.state, players = records(current.id), ready = current.checkin.every(player => player.connected),
    subjectsReady = state.promptSource !== "ai" || state.subjectPreparation === "ready";
  $("guess-round").textContent = state.phase === "lobby" ? "Waiting Room" : "Round "+state.roundNumber+" Of "+state.totalRounds;
  $("guess-next-step").textContent = !connected ? "Connection lost. Reconnect before continuing." :
    state.phase === "lobby" ? (!subjectsReady ? "Prepare AI subjects before starting. Explicit retries may add charges." :
      ready ? "Everyone is connected. Start the game!" : "Share codes and wait for every player to connect.") :
    state.phase === "choosing" ? state.players[state.artist].name+" is choosing a secret subject." :
    state.phase === "drawing" ? state.players[state.artist].name+" is drawing. Wait for every other player to guess, or reveal and skip." :
    state.phase === "reveal" ? (state.answer ? "The subject was "+state.answer+"." : "This round was skipped before a subject was chosen.") :
    "Game complete! Check the scores, then end the game when everyone is ready.";
  $("guess-subject").textContent = current.subject ? "Spectator Only: "+current.subject+". Only the artist also sees this subject." :
    state.answer ? "Revealed Subject: "+state.answer : "Spoiler-free preview. Choices are private to the artist; answers appear here only after reveal when you play.";
  $("guess-prepare-subjects").classList.toggle("hidden",state.phase !== "lobby" || subjectsReady);
  $("guess-prepare-subjects").disabled = busy || loading || !connected;
  $("guess-start").classList.toggle("hidden",state.phase !== "lobby");
  $("guess-start").disabled = busy || loading || !connected || !ready || !subjectsReady;
  $("guess-next").classList.toggle("hidden",state.phase !== "reveal");
  $("guess-next").textContent = state.roundNumber === state.totalRounds ? "Finish Game" : "Next Round";
  $("guess-next").disabled = busy || loading || !connected;
  $("guess-reveal").classList.toggle("hidden",!["choosing","drawing"].includes(state.phase));
  $("guess-reveal").disabled = busy || loading || !connected;
  $("guess-play").classList.toggle("hidden",embedded || !players[0]?.host || state.phase === "finished");
  $("guess-play").textContent = "Play As "+state.players[0].name;
  $("guess-play").disabled = busy || loading || !connected || !players[0]?.host || state.phase === "finished";
  $("guess-refresh").disabled = $("guess-end").disabled = busy || loading;
  if (paintedRevision !== current.revision) { board.render(state.strokes); paintedRevision = current.revision; }
  renderScores($("guess-scores"),current); renderFeed($("guess-feed"),state);
  const invitationsOpen = !busy && !loading && connected && state.phase !== "finished";
  $("guess-invitations").dataset.invitationsOpen = String(invitationsOpen);
  $("guess-invitations").dataset.expectedCount = String(state.players.length);
  $("guess-copy-all").disabled = !invitationsOpen;
  const key = JSON.stringify([current.id,state.players.map(player=>player.name),players.map(player=>player.joinCode)]);
  if (invitationKey !== key) {
    invitationKey = key; $("guess-invitations").replaceChildren(); $("guess-share-status").textContent = "";
    state.players.forEach((player,slot) => {
      const row = document.createElement("div"), name = document.createElement("strong"), code = document.createElement("span"),
        presence = document.createElement("small"), codeRow = document.createElement("div");
      row.className = "draw-invitation"; name.textContent = player.name; code.className = "join-code-value";
      code.textContent = playerCode(players[slot]) || (players[slot] ? "No code shown" : "Use the creating browser to generate a code.");
      presence.dataset.slot = String(slot); codeRow.className = "join-code-row"; codeRow.appendChild(code);
      for (const [label,action] of [["Copy Code",()=>copyCode(slot)],["New Code",()=>createCode(slot)]]) {
        const button = document.createElement("button");
        button.type = "button"; button.className = "button button-outline"; button.textContent = label;
        button.dataset.slot = String(slot); button.dataset.copy = String(label === "Copy Code");
        button.setAttribute("aria-label",label+" For "+player.name); button.addEventListener("click",()=>run(action));
        codeRow.appendChild(button);
      }
      row.append(name,presence,codeRow); $("guess-invitations").appendChild(row);
    });
  }
  $("guess-invitations").querySelectorAll("small[data-slot]").forEach(node => {
    node.textContent = current.checkin[Number(node.dataset.slot)].connected ? "Connected" : "Not Connected";
  });
  $("guess-invitations").querySelectorAll("button[data-slot]").forEach(button => {
    const player = players[Number(button.dataset.slot)];
    button.disabled = busy || loading || !connected || state.phase === "finished" || !player ||
      (button.dataset.copy === "true" && !playerCode(player));
  });
}
async function run(action) {
  if (busy || loading) { message("Please wait for the current request."); return; }
  busy = true; render();
  try { await action(); } catch (error) { report(error); }
  finally { busy = false; render(); }
}
async function load(id) {
  const changed = current?.id !== id;
  const value = await rpc("draw_guess_host_snapshot",{p_session_id:id});
  current = adoptSnapshot(current?.id === id ? current : null,value,"host");
  connected = true; render();
  if (changed) $("guess-setup").open = false;
  const query = new URLSearchParams(location.search);
  if (query.get("session") === id) {
    query.delete("session");
    window.history.replaceState(null,"",location.pathname+(query.toString() ? "?"+query.toString() : "")+(location.hash || ""));
  }
}
async function refresh() {
  if (!current || busy || loading || document.hidden) return;
  loading = true;
  try {
    const value = await rpc("draw_guess_host_snapshot",{p_session_id:current.id,p_revision:current.revision});
    const wasConnected = connected;
    current = adoptSnapshot(current,value,"host"); connected = true;
    if (!wasConnected) message("Reconnected. The server's scores and canvas are restored.");
  } catch (error) { connected = false; report(error); }
  finally { loading = false; render(); }
}
async function list() {
  const result = await client.from("draw_sessions").select("id,state,saved_until,expires_at").eq("ended",false).order("created_at",{ascending:false});
  if (result.error) throw result.error;
  $("guess-sessions").replaceChildren();
  sessions = result.data.filter(item => Date.parse(item.saved_until || item.expires_at) > Date.now())
    .sort((a,b)=>Number(Boolean(a.saved_until))-Number(Boolean(b.saved_until)));
  if (!sessions.length) {
    const empty = document.createElement("li"); empty.className = "tiny-note";
    empty.textContent = "No active or saved Draw games."; $("guess-sessions").appendChild(empty);
  }
  for (const session of sessions) {
    const row = document.createElement("li"), info = document.createElement("div"), title = document.createElement("strong"),
      meta = document.createElement("span"), actions = document.createElement("div"), open = document.createElement("button");
    row.className = "active-session-item"; info.className = "draw-session-info"; actions.className = "active-session-actions";
    title.textContent = session.state.title;
    meta.textContent = session.saved_until ? "Saved until "+new Date(session.saved_until).toLocaleDateString() : "Active";
    info.append(title,meta); open.type = "button"; open.className = "button button-outline"; open.textContent = "Open";
    open.addEventListener("click",()=>run(()=>session.state.game === "guess" ? load(session.id) :
      navigate("draw-host.html?session="+encodeURIComponent(session.id))));
    actions.appendChild(open);
    if (session.state.game === "guess") {
      const endButton = document.createElement("button");
      endButton.type = "button"; endButton.className = "button button-outline"; endButton.textContent = "End";
      endButton.addEventListener("click",()=>run(()=>end(session.id))); actions.appendChild(endButton);
    }
    row.append(info,actions); $("guess-sessions").appendChild(row);
  }
}
async function create() {
  let draft = pendingDraft();
  const retry = !!draft;
  if (!draft) {
    if (!$("guess-create-form").reportValidity()) return;
    const count = Number($("guess-player-count").value);
    if (!Number.isInteger(count) || count < 2 || count > 10) throw new Error("Choose 2 to 10 players.");
    const promptSource = $("guess-subject-source").value;
    if (!["builtin","ai"].includes(promptSource)) throw new Error("Choose a subject source.");
    draft = {id:crypto.randomUUID(),audience:$("guess-audience").value,promptSource,players:
      Array.from($("guess-player-fields").querySelectorAll('input[type="text"]')).map((input,slot)=>({
        slot,name:input.value.trim() || "Player "+(slot+1),host:slot===0 && $("guess-host-plays").checked,token:common.makeToken(),
      }))};
    if (draft.players.length !== count) throw new Error("Check the player count and names before creating.");
    localStorage.setItem(draftKey,JSON.stringify(draft));
  }
  store(draft.id,draft.players);
  $("guess-recover").classList.remove("hidden"); $("guess-discard").classList.remove("hidden");
  const players = await Promise.all(draft.players.map(async player => ({name:player.name,host:player.host,token_hash:await common.hashToken(player.token)})));
  const ai = draft.promptSource === "ai";
  const id = await rpc(ai ? "draw_guess_create_with_prompts" : "draw_guess_create",{
    p_session_id:draft.id,p_audience:draft.audience,p_players:players,p_notice:ai ? "draw-guess-ai-1" : "draw-guess-1",
    ...(ai ? {p_source:"ai"} : {}),
  });
  if (id !== draft.id) throw new Error("The created game could not be confirmed. Retry this creation.");
  if (ai) await prepareSubjects(id,retry);
  await load(id);
  localStorage.removeItem(draftKey); $("guess-recover").classList.add("hidden"); $("guess-discard").classList.add("hidden");
  $("guess-setup").open = false;
  await list();
  for (let slot=0; slot<draft.players.length; slot++) await createCode(slot);
  message("Game created. Share each private code; players can connect before you start.");
}
async function prepareSubjects(id,retry) {
  message("Preparing private AI subjects. Please wait; do not start another request. Explicit retries may add charges.");
  const result = await client.functions.invoke("draw-guess",{body:{action:"prepare-subjects",session:id,retry}});
  if (result.error) {
    let text = "AI subjects could not be confirmed. Reconnect or recover creation before retrying; retries may add charges.";
    if (result.error.context instanceof Response) {
      const details = await result.error.context.json();
      if (typeof details.error === "string") text = details.error;
    }
    throw new Error(text);
  }
  if (result.data?.status !== "ready") throw new Error("AI subjects could not be confirmed. Reconnect before retrying.");
}
async function createCode(slot) {
  const players = records(current.id), player = players[slot];
  if (!player) throw new Error("Use the browser that created this game to issue codes.");
  const code = common.makeJoinCode(), encrypted = await common.encryptJoinToken(code,player.token);
  await rpc("draw_create_join_code",{p_session_id:current.id,p_slot:slot,p_token_hash:await common.hashToken(player.token),
    p_code_hash:await common.hashToken(code),p_encrypted_token:encrypted.encryptedToken,p_token_iv:encrypted.iv});
  player.joinCode = code.slice(0,5)+"-"+code.slice(5); store(current.id,players); invitationKey = ""; render();
  message("Code created. Share it privately with "+current.state.players[slot].name+".");
}
async function copyCode(slot) {
  const code = playerCode(records(current.id)[slot]);
  if (!code) throw new Error("Create a code before copying it.");
  try { await navigator.clipboard.writeText(code); }
  catch (error) { console.error("Could not copy Draw and Guess code",error); throw new Error("Copy is unavailable. Select and copy the displayed code."); }
  message("Code copied. Share it privately.");
}
async function action(type) {
  const id = current.id, round = current.state.roundId;
  if (type === "reveal" && await common.chooseModeAction("Reveal and skip this round?",
    "The answer will be shown to everyone. Earned points are kept; unguessed players receive no points.",
    [{value:"stay",label:"Keep Playing"},{value:"reveal",label:"Reveal And Skip",danger:true}]) !== "reveal") return;
  await rpc("draw_guess_host_action",{p_session_id:id,p_action:type,p_round:round || null});
  await load(id); message(current.state.lastEvent);
}
async function end(sessionId = current.id) {
  if (await common.chooseModeAction("End this game?","This disconnects all players and deletes the sketches and guesses. Scores cannot be recovered.",
      [{value:"stay",label:"Keep Playing"},{value:"end",label:"End Game",danger:true}]) !== "end") return;
  const id = sessionId, players = records(id), wasCurrent = current?.id === id;
  await rpc("draw_guess_host_action",{p_session_id:id,p_action:"end"});
  if (wasCurrent) { current = null; connected = false; paintedRevision = -1; invitationKey = ""; }
  for (const player of players) common.clearCodePlayer(player.token);
  localStorage.removeItem("storybridge.draw-players."+id); await list();
  if (!current) $("guess-setup").open = true;
  message(current ? "Game ended. Your open game is unchanged." : "Game ended. You can create another game.");
  if (embedded && wasCurrent) navigate("draw-games.html");
}
async function play() {
  const player = records(current.id)[0];
  if (!player?.host) throw new Error("This game was created with the host spectating.");
  const playerTab = common.openHostPlayerTab();
  try {
    const saved = common.readCodePlayer(true) || common.readCodePlayer(false);
    if (saved?.mode === "draw" && saved.token === player.token) {
      common.activateCodePlayer(saved); playerTab.navigate("draw-guess-player.html"); return;
    }
    await createCode(0);
    const code = common.normalizeJoinCode(records(current.id)[0].joinCode);
    const joined = await rpc("redeem_storybridge_join_code",{p_code:code});
    if (!joined || joined.status !== "ok" || joined.mode !== "draw") throw new Error("The host code could not be redeemed. Try opening the host player again.");
    const token = await common.decryptJoinToken(code,joined.encrypted_token,joined.token_iv);
    if (token !== player.token) throw new Error("The host player credentials did not match.");
    common.activateCodePlayer({mode:"draw",token});
    playerTab.navigate("draw-guess-player.html");
  } catch (error) { playerTab.close(); throw error; }
}
function touch() {
  if (Date.now()-lastTouch < 15000) return;
  try { localStorage.setItem(activityKey,String(Date.now())); lastTouch = Date.now(); }
  catch (error) { report(error); }
}
async function signOut(idle = false) {
  if (signingOut) return;
  signingOut = true;
  try {
    if (!await common.signOutHost(client,idle ? ()=>Date.now()-Number(localStorage.getItem(activityKey)) > 15*60*1000 : null)) return;
    navigate("host.html");
  } finally { signingOut = false; }
}
async function switchMode() {
  const active = await common.activeModeSessions(client,"draw",user.id);
  if (active.length) {
    const choice = await common.chooseModeAction("Switch modes?",
      "This ends active Draw games and disconnects their players. Draw and Guess cannot be saved. To save a Colour by Numbers picture, open its studio first.",
      [{value:"stay",label:"Stay"},{value:"end",label:"End And Switch",danger:true}]);
    if (choice !== "end") return;
    for (const session of active) await rpc("draw_host_action",{p_session_id:session.id,p_action:"end"});
    if ((await common.activeModeSessions(client,"draw",user.id)).length) throw new Error("Another Draw game is active. Check it before switching modes.");
  }
  navigate("host.html");
}
$("guess-create-form").addEventListener("submit",event => { event.preventDefault(); run(create); });
$("guess-player-count").addEventListener("change",playerFields);
$("guess-reset-fields").addEventListener("click",()=>run(()=>{
  if (pendingDraft()) throw new Error("Recover or discard the pending creation before clearing setup text.");
  $("guess-player-fields").querySelectorAll('input[type="text"]').forEach(input=>{ input.value = ""; });
  message("Player names cleared. Audience, player count and host-player settings are unchanged.");
}));
$("guess-recover").addEventListener("click",()=>run(create));
$("guess-discard").addEventListener("click",()=>run(async ()=>{
  if (await common.chooseModeAction("Discard pending creation?","A game might already have been created. Check Your Draw Games before creating another.",
      [{value:"stay",label:"Keep Details"},{value:"discard",label:"Discard Details",danger:true}]) !== "discard") return;
  localStorage.removeItem(draftKey); $("guess-recover").classList.add("hidden"); $("guess-discard").classList.add("hidden");
  await list(); message("Pending creation details discarded.");
}));
for (const type of ["start","next","reveal"]) $("guess-"+type).addEventListener("click",()=>run(()=>action(type)));
$("guess-refresh").addEventListener("click",()=>run(()=>load(current.id)));
$("guess-prepare-subjects").addEventListener("click",()=>run(async ()=>{
  await prepareSubjects(current.id,true); await load(current.id); message("Private AI subjects are ready. Start when everyone is connected.");
}));
$("guess-play").addEventListener("click",()=>run(play));
$("guess-end").addEventListener("click",()=>run(end));
$("guess-return").addEventListener("click",()=>run(switchMode));
$("draw-sign-out").addEventListener("click",()=>run(async ()=>{ if (common.confirmHostSignOut()) await signOut(); }));
async function init() {
  if (embedded) document.body.classList.add("draw-embedded-studio");
  playerFields(); client = common.getClient();
  const auth = await client.auth.getSession();
  if (auth.error) throw auth.error;
  if (!auth.data.session) { navigate("host.html"); return; }
  user = auth.data.session.user;
  client.auth.onAuthStateChange((_event,session)=>{ if (!session || session.user.id !== user.id) navigate("host.html"); });
  if (pendingDraft()) { $("guess-recover").classList.remove("hidden"); $("guess-discard").classList.remove("hidden"); }
  await list();
  const requested = new URLSearchParams(location.search).get("session") || sessions.find(session=>session.state.game==="guess" && !session.saved_until)?.id;
  if (requested) { await load(requested); $("guess-setup").open = false; }
  touch(); render(); message(current ? "Your active game is open. Share codes or continue the round." :
    sessions.some(session=>!session.saved_until) ? "Open your active Colour by Numbers game and save or end it before creating Draw and Guess." :
    "Choose your players, create a game, then share their private codes.");
  document.addEventListener("pointerdown",touch,{passive:true}); document.addEventListener("keydown",touch);
  common.watchSessionActivity(async ()=>{ if (current && connected) await rpc("draw_host_activity",{p_session_id:current.id}); },report);
  setInterval(refresh,1000);
  setInterval(()=>{
    if (!busy && !loading && !signingOut && Date.now()-Number(localStorage.getItem(activityKey)) > 15*60*1000) run(()=>signOut(true));
  },30000);
}
init().catch(report);
