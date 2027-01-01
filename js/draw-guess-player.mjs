import {adoptSnapshot,colours,createBoard,renderScores,renderFeed} from "./draw-guess.mjs?v=2";

const $ = id => document.getElementById(id), common = window.StoryBridge;
let client, token, connection, current = null, connected = false, busy = false, loading = false;
let pendingGuess = null, queue = [], acknowledged = [], sending = false, strokeFailure = false, painted = "";
let chosenColour = colours[0].hex, promptKey = "", revealKey = "";
let studioId = "", studioOwner = "", studioChecked = "", authVersion = 0;
function status(text) { $("guess-status").textContent = text; }
function report(error) { console.error("Draw and Guess player request failed",error); status(common.friendlyError(error.message)); }
async function rpc(name,args) {
  const result = await client.rpc(name,args);
  if (result.error) throw result.error;
  return result.data;
}
function context(round = current?.state.roundId) { return {p_token:token,p_connection:connection,p_round:round}; }
const board = createBoard($("guess-canvas"),stroke => {
  if (!current || !connected || current.state.phase !== "drawing" || current.slot !== current.state.artist) {
    status("The turn changed. This unfinished stroke was not sent."); return;
  }
  queue.push({round:current.state.roundId,stroke}); render(); sendStrokes();
},report);
function clearStudio() {
  studioId = ""; studioOwner = "";
  $("guess-host-studio").classList.add("hidden"); $("guess-host-studio").open = false;
  $("guess-studio-frame").removeAttribute("src"); $("guess-host-controls").classList.add("hidden");
  document.body.classList.remove("guess-studio-expanded");
}
async function verifyStudio() {
  if (!current.state.players[current.slot].host || current.slot !== 0) { clearStudio(); return; }
  if (studioChecked === current.id) return;
  const id = current.id, version = authVersion;
  const auth = await client.auth.getSession();
  if (auth.error) throw auth.error;
  if (!auth.data.session) { studioChecked = id; clearStudio(); return; }
  const result = await client.from("draw_sessions").select("id,parent_id").eq("id",id).maybeSingle();
  if (result.error) throw result.error;
  if (version !== authVersion || current.id !== id) return;
  studioChecked = id;
  if (!result.data) { clearStudio(); return; }
  if (result.data.id !== id || result.data.parent_id !== auth.data.session.user.id) throw new Error("Studio ownership could not be confirmed.");
  studioId = id; studioOwner = result.data.parent_id;
  $("guess-studio-link").href = "draw-guess-host.html?session="+encodeURIComponent(id);
  $("guess-host-studio").classList.remove("hidden");
}
function showPrompt() {
  if (!current?.choices || current.slot !== current.state.artist || current.state.phase !== "choosing") return;
  $("guess-prompt-choices").replaceChildren();
  current.choices.forEach((subject,index) => {
    const button = document.createElement("button");
    button.type = "button"; button.className = "button button-primary"; button.textContent = subject;
    button.addEventListener("click",()=>run(async ()=>{
      await rpc("draw_guess_choose",{...context(),p_index:index});
      $("guess-prompt-dialog").close(); await load(); status("Your subject is private. Draw without letters or numbers.");
    }));
    $("guess-prompt-choices").appendChild(button);
  });
  if (!$("guess-prompt-dialog").open) $("guess-prompt-dialog").showModal();
}
function renderDialogs() {
  const state = current.state;
  const key = current.id+":"+state.roundId;
  if (state.phase === "choosing" && current.slot === state.artist && current.choices && promptKey !== key) {
    promptKey = key; showPrompt();
  } else if (state.phase !== "choosing" && $("guess-prompt-dialog").open) $("guess-prompt-dialog").close();
  if (["reveal","finished"].includes(state.phase)) {
    $("guess-round-title").textContent = state.phase === "finished" ? "Game complete!" : "Round complete!";
    $("guess-round-answer").textContent = state.answer ? "The subject was "+state.answer+"!" : "This turn was skipped before a subject was chosen.";
    if (state.phase === "finished") {
      const best = Math.max(...state.players.map(player=>player.points)), winners = state.players.filter(player=>player.points===best);
      $("guess-round-description").textContent = best ? winners.map(player=>player.name).join(" and ")+" led with "+best+" points. Well played, everyone!" :
        "Everyone had an artist turn. Thanks for playing together!";
    } else $("guess-round-description").textContent = state.lastEvent;
    $("guess-round-next").classList.toggle("hidden",!studioOwner || state.phase !== "reveal");
    $("guess-round-next").textContent = state.roundNumber === state.totalRounds ? "Finish Game" : "Next Round";
    $("guess-round-next").disabled = busy || loading || !connected;
    if (revealKey !== key+":"+state.phase) {
      revealKey = key+":"+state.phase;
      if (!$("guess-round-dialog").open) $("guess-round-dialog").showModal();
    }
  } else if ($("guess-round-dialog").open) $("guess-round-dialog").close();
  $("guess-prompt-choices").querySelectorAll("button").forEach(button=>{ button.disabled = busy || loading || !connected; });
}
function render() {
  if (!current) return;
  const state = current.state, artist = current.slot === state.artist && ["choosing","drawing"].includes(state.phase);
  const correct = state.guesses.some(guess=>guess.slot===current.slot && guess.correct);
  $("guess-round").textContent = state.phase === "lobby" ? "Waiting Room" : "Round "+state.roundNumber+" Of "+state.totalRounds;
  $("guess-own-player").textContent = state.players[current.slot].name+" - "+state.players[current.slot].points+" Points";
  $("guess-turn").textContent = !connected ? "Connection lost. Reconnect to continue." : state.phase === "lobby" ? "Waiting for the host to start..." :
    state.phase === "choosing" ? (artist ? "Your turn! Choose what to draw." : state.players[state.artist].name+" is choosing a secret subject.") :
    state.phase === "drawing" ? (artist ? "You are the artist!" : correct ? "You guessed correctly! Cheer on the others." : state.players[state.artist].name+" is drawing. What could it be?") :
    state.phase === "reveal" ? (state.answer ? "It was "+state.answer+"!" : "The host skipped this round.") : "Game complete! Well played!";
  $("guess-artist-tools").classList.toggle("hidden",!artist);
  $("guess-subject").textContent = artist && current.subject ? "Draw: "+current.subject : "";
  $("guess-waiting").classList.toggle("hidden",artist);
  $("guess-choose-open").classList.toggle("hidden",!artist || state.phase !== "choosing");
  $("guess-choose-open").disabled = busy || loading || !connected;
  const canAct = connected && artist && state.phase === "drawing" && !busy && !strokeFailure;
  const canDraw = canAct && queue.length < 8 && state.strokes.length+queue.length+acknowledged.length < 250;
  board.setEnabled(canDraw);
  const painting = JSON.stringify([current.revision,queue.map(entry=>entry.stroke.id),acknowledged.map(entry=>entry.stroke.id)]);
  if (painted !== painting) { board.render(state.strokes,[...acknowledged,...queue].map(entry=>entry.stroke)); painted = painting; }
  $("guess-stroke-status").textContent = queue.length ? queue.length+" Stroke"+(queue.length===1 ? "" : "s")+" Waiting To Send" :
    acknowledged.length ? "Saved. Syncing Your Strokes..." : state.strokes.length+" / 250 Strokes"+(state.strokes.length===250 ? ". Undo Or Clear To Draw More." : "");
  $("guess-retry-strokes").classList.toggle("hidden",!strokeFailure || !queue.length);
  $("guess-retry-strokes").disabled = busy || sending || !connected;
  $("guess-discard-strokes").classList.toggle("hidden",!strokeFailure || !queue.length);
  $("guess-discard-strokes").disabled = busy || sending;
  $("guess-undo").disabled = $("guess-clear").disabled = !canAct || sending || queue.length > 0 || acknowledged.length > 0 || !state.strokes.length;
  $("guess-width").disabled = busy || !artist;
  $("guess-colours").querySelectorAll("button").forEach(button=>{ button.disabled = busy || !artist; });
  const canGuess = connected && state.phase === "drawing" && !artist && !correct && !busy && !pendingGuess;
  $("guess-input").disabled = $("guess-send").disabled = !canGuess;
  $("guess-retry-guess").classList.toggle("hidden",!pendingGuess);
  $("guess-retry-guess").disabled = busy || !connected;
  $("guess-change-guess").classList.toggle("hidden",!pendingGuess);
  $("guess-change-guess").disabled = busy;
  $("guess-reconnect").disabled = loading || busy;
  $("guess-leave").disabled = busy || sending;
  const host = studioId === current.id && !!studioOwner;
  $("guess-host-controls").classList.toggle("hidden",!host);
  $("guess-start").classList.toggle("hidden",state.phase !== "lobby");
  $("guess-start").disabled = busy || loading || !connected || !current.checkin.every(player=>player.connected) ||
    (state.promptSource === "ai" && state.subjectPreparation !== "ready");
  $("guess-next").classList.toggle("hidden",state.phase !== "reveal");
  $("guess-next").disabled = busy || loading || !connected;
  $("guess-next").textContent = state.roundNumber === state.totalRounds ? "Finish Game" : "Next Round";
  $("guess-reveal").classList.toggle("hidden",!["choosing","drawing"].includes(state.phase));
  $("guess-reveal").disabled = busy || loading || !connected;
  renderScores($("guess-scores"),current); renderFeed($("guess-feed"),state); renderDialogs();
}
function accept(value) {
  const previousRound = current?.state.roundId;
  current = adoptSnapshot(current,value);
  if (previousRound && previousRound !== current.state.roundId) {
    board.cancel(); painted = ""; $("guess-input").value = ""; $("guess-feedback").textContent = "";
    if (queue.length) status("The round ended before those pending strokes could be sent.");
    queue = []; acknowledged = []; strokeFailure = false;
    if (pendingGuess) { pendingGuess = null; status("The round changed. Check the scores for your previous guess."); }
  }
  if (current.state.phase !== "drawing" && queue.length) {
    queue = []; strokeFailure = false; status("The round ended. Unsent strokes were not added to the finished picture.");
  }
  const savedStrokes = new Set(current.state.strokes.map(stroke=>stroke.id));
  acknowledged = acknowledged.filter(entry=>entry.round===current.state.roundId && !savedStrokes.has(entry.stroke.id) && current.state.phase==="drawing");
  if (pendingGuess) {
    const saved = current.state.guesses.find(guess=>guess.id===pendingGuess.requestId);
    if (saved) { feedback(saved.correct ? "correct" : "incorrect",saved.points); pendingGuess = null; $("guess-input").value = ""; }
    else {
      const correct = current.state.guesses.find(guess=>guess.slot===current.slot && guess.correct);
      if (correct) { pendingGuess = null; $("guess-input").value = ""; feedback("correct",correct.points); }
    }
  }
  connected = true;
}
function closed(error) {
  if (!/^(Drawing has ended or expired|Drawing link not found|Drawing is saved and closed)$/.test(error.message)) return false;
  console.info("Draw and Guess game closed",error.message);
  common.clearCodePlayer(token); localStorage.removeItem("storybridge.draw-connection."+token);
  connected = false; token = ""; clearStudio(); location.assign("player.html?join=1"); return true;
}
async function load() {
  const value = await rpc("draw_guess_player_snapshot",{p_token:token,p_connection:connection,p_revision:current?.revision ?? null});
  accept(value);
  common.updateHostIdleNotice(client,"draw",token,connection);
  try { await verifyStudio(); }
  catch (error) { clearStudio(); console.error("Could not verify Draw and Guess studio access",error); status("Studio access could not be verified. You can keep playing; check the host sign-in."); }
  render();
}
async function refresh() {
  if (!token || loading) return;
  loading = true;
  try {
    const wasConnected = connected; await load();
    if (!wasConnected) status("Connected. Sketches and scores are checked by the server.");
  } catch (error) {
    if (error.message === "This is a Colour by Numbers game") { location.assign("draw-player.html"); return; }
    if (closed(error)) return;
    connected = false; report(error);
  } finally { loading = false; render(); }
}
async function run(action) {
  if (busy || loading) { status("Please wait for the current request."); return; }
  busy = true; render();
  try { await action(); } catch (error) { if (!closed(error)) report(error); }
  finally { busy = false; render(); }
}
async function sendStrokes() {
  if (sending || strokeFailure || !connected) return;
  sending = true;
  try {
    while (queue.length && current?.state.phase === "drawing") {
      const entry = queue[0];
      if (entry.round !== current.state.roundId) throw new Error("The round changed before the stroke could be sent.");
      await rpc("draw_guess_stroke",{...context(entry.round),p_stroke:entry.stroke});
      if (queue[0] === entry) {
        queue.shift();
        if (current.state.roundId === entry.round && current.state.phase === "drawing" &&
            !current.state.strokes.some(stroke=>stroke.id===entry.stroke.id)) acknowledged.push(entry);
      }
      render();
    }
  } catch (error) {
    strokeFailure = true; connected = false;
    console.error("Could not send drawing stroke",error);
    status(error.message+" Reconnect, then tap Retry Sending. Your unsent strokes remain visible.");
  } finally { sending = false; render(); }
}
function feedback(result,points) {
  $("guess-feedback").textContent = result === "correct" ? "You got it! +"+points+" points!" :
    result === "incorrect" ? "Not quite! Try the subject's name." :
    result === "blocked" ? "That guess was not shared. Please use kind, safe words." :
    "The round or connection changed before that guess could be accepted. Check the scores.";
}
async function guess() {
  if (!pendingGuess) {
    if (!$("guess-form").reportValidity()) return;
    const text = $("guess-input").value.trim();
    if (!text || Array.from(text).length > 64) throw new Error("Enter a guess of 1 to 64 characters.");
    pendingGuess = {round:current.state.roundId,text,requestId:crypto.randomUUID()};
  }
  const request = pendingGuess;
  $("guess-feedback").textContent = "Checking your guess...";
  const result = await client.functions.invoke("draw-guess",{body:{...request,token,connection}});
  if (result.error) throw new Error(await common.edgeErrorMessage(result.error));
  if (!result.data || !["correct","incorrect","blocked","expired"].includes(result.data.status) ||
      !Number.isInteger(result.data.points) || result.data.points < 0) throw new Error("The guess result could not be confirmed. Retry this guess.");
  if (pendingGuess === request) pendingGuess = null;
  $("guess-input").value = ""; feedback(result.data.status,result.data.points);
  await load();
}
async function edit(type) {
  if (queue.length || sending) throw new Error("Wait for your strokes to finish sending before editing.");
  if (type === "clear" && await common.chooseModeAction("Clear this canvas?","This removes all the current round's strokes for everyone.",
      [{value:"stay",label:"Keep Drawing"},{value:"clear",label:"Clear Canvas",danger:true}]) !== "clear") return;
  await rpc("draw_guess_edit",{...context(),p_action:type}); await load();
}
async function hostAction(type) {
  if (studioId !== current.id || !studioOwner) throw new Error("Sign in as this game's host to use studio controls.");
  const round = current.state.roundId;
  if (type === "reveal" && await common.chooseModeAction("Reveal and skip this round?",
      "Everyone will see the answer. Earned points are kept; unguessed players receive no points.",
      [{value:"stay",label:"Keep Playing"},{value:"reveal",label:"Reveal And Skip",danger:true}]) !== "reveal") return;
  await rpc("draw_guess_host_action",{p_session_id:current.id,p_action:type,p_round:round || null});
  await load(); status(current.state.lastEvent);
}
async function leave() {
  if (current?.state.phase !== "finished" && await common.chooseModeAction("Leave this game?",
      "You will need a new private code to rejoin. The host can skip a stuck turn."+(queue.length ? " Your unsent strokes will be lost." : ""),
      [{value:"stay",label:"Stay"},{value:"leave",label:"Leave Game",danger:true}]) !== "leave") return;
  await rpc("draw_release_connection",{p_token:token,p_connection:connection});
  common.clearCodePlayer(token); localStorage.removeItem("storybridge.draw-connection."+token);
  token = ""; location.assign("player.html?join=1");
}
for (const colour of colours) {
  const button = document.createElement("button"), dot = document.createElement("span");
  button.type = "button"; button.dataset.colour = colour.hex; button.setAttribute("aria-label",colour.name);
  button.setAttribute("aria-pressed",String(colour.hex===chosenColour)); dot.style.background = colour.hex; button.appendChild(dot);
  button.addEventListener("click",()=>{
    try {
      board.setTool(colour.hex,Number($("guess-width").value)); chosenColour = colour.hex;
      $("guess-colours").querySelectorAll("button").forEach(node=>node.setAttribute("aria-pressed",String(node.dataset.colour===chosenColour)));
    } catch (error) { report(error); }
  });
  $("guess-colours").appendChild(button);
}
$("guess-width").addEventListener("change",()=>{ try { board.setTool(chosenColour,Number($("guess-width").value)); } catch (error) { report(error); } });
$("guess-form").addEventListener("submit",event=>{ event.preventDefault(); run(guess); });
$("guess-retry-guess").addEventListener("click",()=>run(guess));
$("guess-change-guess").addEventListener("click",async ()=>{
  await run(async ()=>{
    if (await common.chooseModeAction("Change your guess?","Your earlier guess may still be checked. Check the feed and scores; only one correct guess can earn points.",
        [{value:"stay",label:"Keep My Guess"},{value:"change",label:"Change My Guess",primary:true}]) !== "change") return;
    pendingGuess = null; $("guess-feedback").textContent = "Edit your guess. Your earlier request may still be checked.";
  });
  if (!$("guess-input").disabled) $("guess-input").focus();
});
$("guess-retry-strokes").addEventListener("click",()=>{ strokeFailure = false; sendStrokes(); });
$("guess-discard-strokes").addEventListener("click",()=>run(async ()=>{
  if (await common.chooseModeAction("Discard unsent strokes?","Only strokes waiting to send will be removed. The server's saved canvas is unchanged.",
      [{value:"stay",label:"Keep Strokes"},{value:"discard",label:"Discard Unsent Strokes",danger:true}]) !== "discard") return;
  queue = []; strokeFailure = false; painted = ""; await load(); status("Unsent strokes discarded. The saved canvas is restored.");
}));
$("guess-choose-open").addEventListener("click",showPrompt);
for (const type of ["undo","clear"]) $("guess-"+type).addEventListener("click",()=>run(()=>edit(type)));
for (const type of ["start","next","reveal"]) $("guess-"+type).addEventListener("click",()=>run(()=>hostAction(type)));
$("guess-round-next").addEventListener("click",()=>run(()=>hostAction("next")));
$("guess-reconnect").addEventListener("click",refresh);
$("guess-leave").addEventListener("click",()=>run(leave));
$("guess-prompt-close").addEventListener("click",()=>$("guess-prompt-dialog").close());
$("guess-round-close").addEventListener("click",()=>$("guess-round-dialog").close());
for (const id of ["guess-prompt-dialog","guess-round-dialog"]) $(id).addEventListener("keydown",event=>{
  if (event.key === "Escape") { event.preventDefault(); $(id).close(); }
});
$("guess-host-studio").addEventListener("toggle",()=>{
  const open = $("guess-host-studio").open && studioId === current?.id && !!studioOwner;
  document.body.classList.toggle("guess-studio-expanded",open);
  if (open && !$("guess-studio-frame").getAttribute("src"))
    $("guess-studio-frame").src = "draw-guess-host.html?session="+encodeURIComponent(studioId)+"&embedded=1";
});
async function init() {
  client = common.getClient();
  if (common.rejectPrivatePlayerLink()) { status("Join using a private code, not a token link."); return; }
  const player = common.readCodePlayer(true);
  if (!player || player.mode !== "draw") { location.assign("player.html?join=1"); return; }
  token = player.token;
  connection = localStorage.getItem("storybridge.draw-connection."+token) || common.makeToken();
  localStorage.setItem("storybridge.draw-connection."+token,connection);
  client.auth.onAuthStateChange((_event,session)=>{
    authVersion++; studioChecked = "";
    if (!session || session.user.id !== studioOwner) clearStudio();
  });
  await refresh();
  setInterval(()=>{ if (!document.hidden) refresh(); },1000);
  document.addEventListener("visibilitychange",()=>{ if (!document.hidden) refresh(); });
  common.watchSessionActivity(async ()=>{
    if (!current || !connected || current.state.phase === "finished") return;
    if (studioOwner) localStorage.setItem("storybridge.host-last-active",String(Date.now()));
    await rpc("draw_player_activity",{p_token:token,p_connection:connection});
  },report);
}
init().catch(report);
