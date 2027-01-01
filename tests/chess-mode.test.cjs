const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const rules = import("../js/chess-rules.mjs");
const handlerModule = import("../supabase/functions/chess-ai/handler.mjs");

test("Chess mode switching requires an explicit decision and successful server cleanup", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("async function switchChessMode("), end = source.indexOf("function savedPlayers()", start);
  for (const scenario of ["stay", "save", "end", "failed", "empty", "lobby", "busy", "remaining"]) {
    const calls = [], removed = [], errors = [];
    let snapshotCount = 0, navigated = false, canSave;
    const context = {
      busy: scenario === "busy", codeBusy: false, syncing: false,
      message(text) { errors.push(text); }, errorMessage(error) { errors.push(error.message); },
      refresh: async () => {}, localStorage: { removeItem(key) { removed.push(key); } },
      common: { async chooseModeSwitch(mode, count, eligible) {
        assert.equal(mode, "Chess"); assert.equal(count, 1); canSave = eligible;
        return scenario === "stay" || scenario === "lobby" ? "stay" : scenario === "end" ? "end" : "save";
      } },
      window: { location: { assign(url) { assert.equal(url, "host.html"); navigated = true; } } },
      async rpc(name) {
        calls.push(name);
        if (name === "chess_host_snapshot") {
          snapshotCount++;
          return scenario === "empty" || (snapshotCount > 1 && scenario !== "remaining") ? null :
            { id: "game", ended: false, state: { phase: scenario === "lobby" ? "lobby" : "playing" } };
        }
        if (scenario === "failed") throw new Error("Save failed");
        return {};
      },
    };
    vm.runInNewContext(source.slice(start, end) + "\nthis.switchMode = switchChessMode;", context);
    await context.switchMode({ preventDefault() {} });
    assert.equal(navigated, ["save", "end", "empty"].includes(scenario), scenario);
    assert.equal(removed.length, ["save", "end", "remaining"].includes(scenario) ? 1 : 0, scenario);
    if (scenario === "lobby") assert.equal(canSave, false);
    if (scenario === "failed") assert.match(errors[0], /Save failed/);
    if (scenario === "remaining") assert.match(errors[0], /Another Chess game/);
    if (scenario === "busy") assert.deepEqual(calls, []);
    if (scenario === "save") assert.deepEqual(calls, ["chess_host_snapshot", "chess_save_close", "chess_host_snapshot"]);
    if (scenario === "end") assert.deepEqual(calls, ["chess_host_snapshot", "chess_end", "chess_host_snapshot"]);
  }
});

test("Chess player setup preserves names and host choice without submitting the checkbox as a player", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("function namesForm()"), end = source.indexOf('  $("chess-start").addEventListener', start);
  assert.ok(start >= 0 && end > start);
  function node() {
    return {
      children: [], events: {}, value: "", parent: null,
      append(...children) { for (const child of children) this.appendChild(child); },
      appendChild(child) {
        if (child.parent) child.parent.children = child.parent.children.filter(item => item !== child);
        child.parent = this; this.children.push(child);
      },
      replaceChildren(...children) {
        for (const child of this.children) child.parent = null;
        this.children = []; this.append(...children);
      },
      querySelectorAll(selector) {
        assert.equal(selector, 'input[type="text"]');
        return this.children.flatMap(child => [
          ...(child.type === "text" ? [child] : []), ...child.querySelectorAll(selector)
        ]);
      },
      addEventListener(name, handler) { this.events[name] = handler; }
    };
  }
  const elements = Object.fromEntries(["chess-count", "chess-names", "chess-host-choice", "chess-host-plays",
    "chess-create", "chess-theme", "chess-custom-theme", "chess-concept", "chess-generate-codes",
    "chess-create-button", "chess-setup", "chess-reset-fields"].map(id => [id, node()]));
  elements["chess-count"].value = "2";
  elements["chess-host-plays"].type = "checkbox"; elements["chess-host-plays"].checked = true;
  elements["chess-host-choice"].appendChild(elements["chess-host-plays"]);
  elements["chess-theme"].value = "Forest";
  elements["chess-concept"].value = "Old custom idea";
  const calls = [];
  const context = {
    document: {createElement: node}, $: id => elements[id], studio: true, busy: false, current: null, userId: "host",
    common: {makeToken: () => "token", hashToken: async () => "hash"},
    localStorage: {setItem() {}, removeItem() {}}, message() {}, errorMessage(error) { throw error; },
    async perform(action) { await action(); }, async invoke(body) { calls.push(body); return {id: "game"}; }
  };
  vm.runInNewContext(source.slice(start, end) + "\n}", context);
  const names = () => elements["chess-names"].querySelectorAll('input[type="text"]');
  names()[0].value = "  Robin  "; names()[1].value = "Sage";
  elements["chess-count"].value = "4"; elements["chess-count"].events.change();
  assert.equal(names().length, 4);
  assert.equal(names()[0].value, "  Robin  "); assert.equal(names()[1].value, "Sage");
  assert.equal(elements["chess-host-choice"].parent, elements["chess-names"].children[0]);
  assert.equal(elements["chess-host-plays"].checked, true);
  elements["chess-count"].value = "2"; elements["chess-count"].events.change();
  await elements["chess-create"].events.submit({preventDefault() {}});
  assert.deepEqual(Array.from(calls[0].names), ["Robin", "Sage"]);
  assert.equal(calls[0].hostSlot, 0);
  assert.equal(calls[0].theme, "Forest");
  elements["chess-host-plays"].checked = false;
  await elements["chess-create"].events.submit({preventDefault() {}});
  assert.deepEqual(Array.from(calls[1].names), ["Robin", "Sage"]);
  assert.equal(calls[1].hostSlot, null);
  elements["chess-theme"].value = "custom"; elements["chess-theme"].events.change();
  assert.equal(elements["chess-custom-theme"].hidden, false);
  assert.equal(elements["chess-concept"].required, true);
  await elements["chess-create"].events.submit({preventDefault() {}});
  assert.equal(calls[2].theme, "Old custom idea");
  elements["chess-reset-fields"].events.click();
  assert.deepEqual(names().map(input => input.value), ["", ""]);
  assert.equal(elements["chess-concept"].value, "");
  assert.equal(elements["chess-theme"].value, "custom");
  assert.equal(elements["chess-host-plays"].checked, false);
  names()[0].value = "Robin";
  elements["chess-concept"].value = "Draft idea";
  context.current = {ended:false};
  elements["chess-reset-fields"].events.click();
  assert.equal(names()[0].value, "Robin");
  assert.equal(elements["chess-concept"].value, "");
  elements["chess-concept"].value = "Busy idea";
  context.busy = true;
  elements["chess-reset-fields"].events.click();
  assert.equal(elements["chess-concept"].value, "Busy idea");
});

test("the separate Chess host-player screen requires host sign-in and handles no active game", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const initStart = source.indexOf("async function initialize()"), initEnd = source.indexOf('window.addEventListener("pagehide"', initStart);
  const refreshStart = source.indexOf("async function refresh()"), refreshEnd = source.indexOf("function canMove()", refreshStart);
  const statusStart = source.indexOf("function placePlayerStatus("), statusEnd = source.indexOf("function errorMessage(", statusStart);
  assert.ok(initStart >= 0 && initEnd > initStart && refreshStart >= 0 && refreshEnd > refreshStart && statusStart >= 0 && statusEnd > statusStart);
  const elements = Object.fromEntries(["chess-join-another", "chess-return-studio", "chess-retry", "chess-game",
    "chess-status", "chess-game-status", "chess-connection-status"].map(id =>
    [id, {classList: {add() {}, remove() {}}}]));
  for (const id of ["chess-game-status", "chess-connection-status"]) {
    elements[id].appendChild = child => { child.parentElement = elements[id]; };
  }
  const messages = [], calls = [];
  let signedIn = true;
  const client = {
    auth: {async getUser() { return {data: {user: signedIn ? {id: "host"} : null}}; }},
    async rpc(name, args) { calls.push({name, args}); return {data: null}; }
  };
  const context = {
    $: id => { assert.ok(elements[id], `Unexpected studio element: ${id}`); return elements[id]; },
    studio: false, hostPlayer: true, host: true, common: {getClient: () => client, updateConnectionStatus() {}},
    client: null, current: null, userId: "", credentials: null, syncing: false, busy: false, scene: null,
    document: {hidden: false}, window: {setInterval() {}}, message: text => messages.push(text),
    async rpc(name, args) { return (await client.rpc(name, args)).data; },
    async initializeScene() {}, errorMessage(error) { throw error; }
  };
  vm.runInNewContext(source.slice(statusStart, statusEnd) + source.slice(refreshStart, refreshEnd) + source.slice(initStart, initEnd), context);
  context.placePlayerStatus(true);
  assert.equal(elements["chess-status"].parentElement, elements["chess-game-status"]);
  await context.initialize();
  assert.equal(context.userId, "host");
  assert.equal(calls[0].name, "chess_host_snapshot");
  assert.equal(messages.at(-1), "No active Chess game. Return to Chess Studio to create one.");
  assert.equal(elements["chess-status"].parentElement, elements["chess-connection-status"]);
  calls.length = 0; signedIn = false;
  await context.initialize();
  assert.equal(calls.length, 0);
  assert.equal(messages.at(-1), "Sign in through mode selection to use Chess Studio.");
});

test("the Chess host opens player view in a new tab and keeps its studio return link", () => {
  const host = fs.readFileSync(path.join(__dirname, "..", "chess-host.html"), "utf8");
  const player = fs.readFileSync(path.join(__dirname, "..", "chess-player.html"), "utf8");
  const link = host.match(/<a\b[^>]*href="chess-player\.html\?host=1"[^>]*>/);
  assert.ok(link);
  assert.match(link[0], /target="_blank"/);
  assert.match(link[0], /rel="noopener"/);
  assert.match(player, /<a id="chess-return-studio"[^>]*href="chess-host\.html"/);
});

test("in-game Chess status appears directly below the board-view guidance", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "chess-player.html"), "utf8");
  assert.match(html, /id="chess-view-status"[^>]*>[^<]*<\/p>\s*<div id="chess-game-status"><\/div>/);
});

test("team next players follow each side's fixed rotation", async () => {
  const {createGame, activeSlot, nextTeamSlot, play} = await rules;
  let state = createGame(["A", "B", "C", "D"], max => max - 1);
  state.phase = "playing";
  assert.equal(nextTeamSlot(state, "w"), state.teams.w[1]);
  assert.equal(nextTeamSlot(state, "b"), state.teams.b[0]);
  state = play(state, activeSlot(state), {type:"move",from:"e2",to:"e4"});
  assert.equal(nextTeamSlot(state, "w"), state.teams.w[1]);
  assert.equal(nextTeamSlot(state, "b"), state.teams.b[1]);
  state = play(state, activeSlot(state), {type:"move",from:"e7",to:"e5"});
  assert.equal(nextTeamSlot(state, "w"), state.teams.w[0]);
  assert.equal(nextTeamSlot(state, "b"), state.teams.b[1]);
});

test("finished-game replay reconstructs positions without changing the game", async () => {
  const {createGame, activeSlot, play, replayEngine} = await rules;
  let state = createGame(["A", "B"], max => max - 1);
  state.phase = "playing";
  state = play(state, activeSlot(state), {type: "move", from: "e2", to: "e4"});
  const afterWhite = state.fen;
  state = play(state, activeSlot(state), {type: "move", from: "e7", to: "e5"});
  state.phase = "finished";
  const original = JSON.stringify(state);
  assert.equal(replayEngine(state, 1).fen(), afterWhite);
  assert.equal(replayEngine(state, 2).fen(), state.fen);
  assert.equal(replayEngine(state, 0).history().length, 0);
  assert.throws(() => replayEngine(state, -1), /Invalid replay/);
  assert.throws(() => replayEngine(state, 3), /Invalid replay/);
  assert.equal(JSON.stringify(state), original);
});

test("Chess turn announcements occur on turns, not repeated snapshots", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("function updateTurnAnnouncement("), end = source.indexOf("function playerConnection(", start);
  const {createGame, activeSlot, play} = await rules;
  const classes = new Set(["hidden"]), timers = [];
  const nodes = {
    "chess-turn-announcement": {classList: {add: value => classes.add(value), remove: value => classes.delete(value)}},
    "chess-turn-announcement-text": {textContent: ""}
  };
  const context = {$: id => nodes[id], activeSlot, turnAnnouncement: 0, window: {setTimeout: fn => timers.push(fn)}};
  vm.runInNewContext(source.slice(start, end), context);
  let state = createGame(["A", "B"], max => max - 1);
  state.phase = "playing";
  const first = {id: "game", state};
  context.updateTurnAnnouncement(null, first);
  assert.equal(nodes["chess-turn-announcement-text"].textContent, "A's Turn");
  context.updateTurnAnnouncement(first, first);
  assert.equal(timers.length, 1);
  state = play(state, activeSlot(state), {type: "move", from: "e2", to: "e4"});
  const second = {id: "game", state};
  context.updateTurnAnnouncement(first, second);
  assert.equal(nodes["chess-turn-announcement-text"].textContent, "B's Turn");
  timers[0]();
  assert.equal(classes.has("hidden"), false);
  timers[1]();
  assert.equal(classes.has("hidden"), true);
});

test("rematches retain connections and atomically reset only a finished game", {
  skip: !process.env.PGLITE_DIR && "Set PGLITE_DIR"
}, async t => {
  const {PGlite} = require(path.join(process.env.PGLITE_DIR, "dist", "index.cjs"));
  const {pgcrypto} = require(path.join(process.env.PGLITE_DIR, "dist", "contrib", "pgcrypto.cjs"));
  const db = new PGlite({extensions:{pgcrypto}});
  t.after(() => db.close());
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema auth;create schema extensions;create extension pgcrypto with schema extensions;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function public.host_is_banned(uuid) returns boolean language sql as $$select false$$;`);
  for (const name of ["chess-mode.sql", "chess-rematch.sql", "chess-rematch.sql"]) {
    await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", name), "utf8"));
  }
  const {createGame, activeSlot, play} = await rules;
  const owner = crypto.randomUUID(), other = crypto.randomUUID();
  await db.query("insert into auth.users values($1),($2)", [owner, other]);
  let state = createGame(["A", "B"], max => max - 1);
  state.phase = "playing";
  state = play(state, activeSlot(state), {type: "move", from:"e2", to:"e4"});
  state.phase = "finished"; state.result = "Black wins by resignation.";
  const id = (await db.query("insert into public.chess_sessions(parent_id,state,host_slot,theme) values($1,$2,0,'Forest') returning id", [owner, state])).rows[0].id;
  await db.query(`insert into public.chess_players(session_id,slot,token_hash,connection_hash,connection_until)
    values($1,1,$2,$3,clock_timestamp()+interval '2 minutes')`, [id, "a".repeat(64), "b".repeat(64)]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [other]);
  await db.exec("set role authenticated");
  await assert.rejects(db.query("select public.chess_rematch($1,0,true)", [id]), /changed/);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
  await db.exec("set role authenticated");
  await assert.rejects(db.query("select public.chess_rematch($1,1,true)", [id]), /changed/);
  await db.query("select public.chess_rematch($1,0,true)", [id]);
  await assert.rejects(db.query("select public.chess_rematch($1,0,true)", [id]), /changed/);
  await db.exec("reset role");
  const updated = (await db.query("select state,revision from public.chess_sessions where id=$1", [id])).rows[0];
  assert.equal(updated.state.phase, "lobby");
  assert.deepEqual(updated.state.teams, {w:[1], b:[0]});
  assert.deepEqual(updated.state.moves, []);
  assert.equal(updated.state.fen, createGame(["A", "B"], max => max - 1).fen);
  assert.equal(updated.revision, 1);
  const player = (await db.query("select connection_hash,connection_until from public.chess_players where session_id=$1", [id])).rows[0];
  assert.equal(player.connection_hash, "b".repeat(64));
  assert.ok(player.connection_until);
  await db.query("update public.chess_sessions set state=jsonb_set(state,'{phase}','\"finished\"') where id=$1", [id]);
  await db.exec("set role authenticated");
  await db.query("select public.chess_rematch($1,1,false)", [id]);
  await db.exec("reset role");
  assert.deepEqual((await db.query("select state->'teams' as teams from public.chess_sessions where id=$1", [id])).rows[0].teams,
    {w:[1], b:[0]});
  await db.exec("set role anon");
  await assert.rejects(db.query("select public.chess_rematch($1,2,false)", [id]), /permission denied/);
});

test("each guided lesson has a legal solution and independent boards", async () => {
  const {LESSONS, practiceEngine} = await import("../js/chess-practice.mjs");
  assert.equal(Object.keys(LESSONS).length, 6);
  for (const [key, lesson] of Object.entries(LESSONS)) {
    const first = practiceEngine(key), second = practiceEngine(key);
    const before = second.fen();
    assert.ok(first.move({from: lesson.from, to: lesson.to}), key);
    assert.equal(second.fen(), before, key);
    assert.notEqual(first.fen(), before, key);
  }
  assert.throws(() => practiceEngine("unknown"), /Unknown/);
});

test("shared practice pauses server commits without changing the game position", {
  skip: !process.env.PGLITE_DIR && "Set PGLITE_DIR"
}, async t => {
  const {PGlite} = require(path.join(process.env.PGLITE_DIR, "dist", "index.cjs"));
  const {pgcrypto} = require(path.join(process.env.PGLITE_DIR, "dist", "contrib", "pgcrypto.cjs"));
  const db = new PGlite({extensions:{pgcrypto}});
  t.after(() => db.close());
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema auth;create schema extensions;create extension pgcrypto with schema extensions;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function public.host_is_banned(uuid) returns boolean language sql as $$select false$$;`);
  for (const name of ["chess-mode.sql", "chess-practice.sql", "chess-practice.sql"]) {
    await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", name), "utf8"));
  }
  const {createGame, play} = await rules;
  const owner = crypto.randomUUID(), other = crypto.randomUUID();
  await db.query("insert into auth.users values($1),($2)", [owner, other]);
  const state = createGame(["A", "B"], max => max - 1); state.phase = "playing";
  const moved = play(state, 0, {type:"move", from:"e2", to:"e4"});
  const id = (await db.query("insert into public.chess_sessions(parent_id,state,host_slot,theme) values($1,$2,0,'Forest') returning id", [owner, state])).rows[0].id;
  const token = "c".repeat(64), connection = "d".repeat(64);
  const hash = value => crypto.createHash("sha256").update(value).digest("hex");
  await db.query("insert into public.chess_players(session_id,slot,token_hash) values($1,1,$2)", [id, hash(token)]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [other]);
  await db.exec("set role authenticated");
  await assert.rejects(db.query("select public.chess_set_practice($1,0,'pawn')", [id]), /changed/);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
  await db.exec("set role authenticated");
  await assert.rejects(db.query("select public.chess_set_practice($1,0,'invalid')", [id]), /Invalid/);
  await db.query("select public.chess_set_practice($1,0,'pawn')", [id]);
  await assert.rejects(db.query("select public.chess_set_practice($1,0,null)", [id]), /changed/);
  await db.exec("reset role");
  const during = (await db.query("select state,revision from public.chess_sessions where id=$1", [id])).rows[0];
  assert.equal(during.state.practice.lesson, "pawn");
  assert.equal(during.state.fen, state.fen);
  assert.deepEqual(during.state.moves, state.moves);
  await db.exec("set role anon");
  const playerSnapshot = (await db.query("select public.chess_player_snapshot($1,$2) as value", [token, connection])).rows[0].value;
  assert.deepEqual(playerSnapshot.state.practice, during.state.practice);
  await db.exec("reset role");
  await assert.rejects(db.query("select public.chess_commit($1,1,$2,$3,null,null)", [id, moved, owner]), /Finish Chess practice/);
  await db.exec("set role authenticated");
  await db.query("select public.chess_set_practice($1,1,null)", [id]);
  await db.exec("reset role");
  const resumed = (await db.query("select state,revision from public.chess_sessions where id=$1", [id])).rows[0];
  assert.equal(resumed.state.practice, null);
  assert.equal(resumed.state.fen, state.fen);
  assert.equal((await db.query("select public.chess_commit($1,2,$2,$3,null,null) as revision", [id, moved, owner])).rows[0].revision, 3);
  await db.exec("set role anon");
  await assert.rejects(db.query("select public.chess_set_practice($1,3,'pawn')", [id]), /permission denied/);
});

test("move confirmation cancels or rejects stale moves before invoking the server", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("async function selectSquare("), end = source.indexOf("async function perform(", start);
  const {createGame, engineFor} = await rules;
  const state = createGame(["A", "B"], max => max - 1);
  state.phase = "playing";
  const calls = [], messages = [];
  let decision = "cancel";
  const context = {
    $: () => ({open:false}), current:{id:"game",revision:1,state}, selected:"e2", host:true,
    credentials:null, engineFor, canMove:()=>true, render(){}, message:text=>messages.push(text),
    async confirmMove() {
      if (decision === "stale") context.current.revision++;
      return decision !== "cancel";
    },
    async perform(action) { await action(); }, async invoke(body) { calls.push(body); }
  };
  vm.runInNewContext(source.slice(start, end), context);
  await context.selectSquare("e4");
  assert.equal(calls.length, 0);
  decision = "stale";
  await context.selectSquare("e4");
  assert.equal(calls.length, 0);
  assert.match(messages.at(-1), /game changed/i);
  decision = "confirm";
  await context.selectSquare("e4");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action.from, "e2");
  assert.equal(calls[0].action.to, "e4");
});

test("move confirmation defaults on but can be disabled or used without dialog support", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("function confirmMove("), end = source.indexOf("async function selectSquare(", start);
  const controls = {"chess-confirm-moves":{checked:false}, "chess-move-confirm":{},
    "chess-move-confirm-message":{}};
  let confirms = 0;
  const context = {$:id=>controls[id], pieceNames:{p:"pawn"}, window:{confirm(){confirms++;return false;}}};
  vm.runInNewContext(source.slice(start,end), context);
  const move = {piece:"p",from:"e2",to:"e4"};
  assert.equal(await context.confirmMove(move),true);
  assert.equal(confirms,0);
  controls["chess-confirm-moves"].checked=true;
  assert.equal(await context.confirmMove(move),false);
  assert.equal(confirms,1);
  assert.equal(controls["chess-move-confirm-message"].textContent, "Move pawn from E2 to E4?");
  for (const page of ["chess-host.html","chess-player.html"]) {
    const html = fs.readFileSync(path.join(__dirname,"..",page),"utf8");
    assert.match(html,/id="chess-confirm-moves" type="checkbox" checked/);
  }
});

test("Chess artwork defaults on for each game and keeps the player's choice during refreshes", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  for (const page of ["chess-host.html", "chess-player.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    assert.match(html, /<input id="chess-themed" type="checkbox" checked disabled/);
  }
  const start = source.indexOf("async function refresh()"), end = source.indexOf("function canMove()", start);
  const controls = {"chess-themed": {checked:false}, "chess-retry": {classList:{add(){}, remove(){}}}};
  let next = {id:"game-1", revision:1, state:{fen:"", phase:"lobby"}, hasArt:false};
  const context = {$: id => controls[id], host:true, studio:false, credentials:null, current:null, busy:false, syncing:false,
    disconnected:false, flipped:false, artUrl:"", backgroundUrl:"", artKey:"", selected:"", userId:"",
    URL:{revokeObjectURL(){}}, async rpc(){return next;}, validateSnapshot:value=>value,
    window: {},
    replayIndex:null, practiceId:"", updateTurnAnnouncement(){},
    render(){}, message(){}, errorMessage(error){throw error;}};
  vm.runInNewContext(source.slice(start, end), context);
  await context.refresh();
  assert.equal(controls["chess-themed"].checked,true);
  controls["chess-themed"].checked = false;
  await context.refresh();
  assert.equal(controls["chess-themed"].checked,false);
  next = {...next, id:"game-2"};
  await context.refresh();
  assert.equal(controls["chess-themed"].checked,true);
});

test("loading or replacing a Chess background preserves the player's display choice", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("async function loadArt()"), end = source.indexOf("function promote()", start);
  const checkbox = {checked:true};
  const preview = {classList:{remove(){}}};
  let created = 0, renders = 0;
  const context = {current:{id:"game-1", artVersion:"v1", artApproved:false}, host:true, studio:true,
    artKey:"", artLoading:false, backgroundUrl:"", credentials:null,
    $:id=>id==="chess-themed"?checkbox:preview, Uint8Array, Blob, atob:()=>"x",
    URL:{createObjectURL:()=>"blob:"+(++created), revokeObjectURL(){}},
    Image:class {constructor(){this.width=1536;this.height=1024;} async decode(){}},
    async rpc(){return {background:"eA=="};}, render(){renders++;},
    errorMessage(error){throw error;}};
  vm.runInNewContext(source.slice(start, end), context);
  await context.loadArt();
  assert.equal(checkbox.checked,true);
  context.current.artApproved = true;
  await context.loadArt();
  assert.equal(checkbox.checked,true);
  checkbox.checked = false;
  context.current.artVersion = "v2";
  await context.loadArt();
  assert.equal(checkbox.checked,false);
  assert.equal(renders,2);
});

test("a stale background cannot replace the background awaiting review", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("async function loadArt()"), end = source.indexOf("function promote()", start);
  let finishDecode, renders=0;
  const revoked=[];
  const context = {current:{id:"game-1", artVersion:"v1", artApproved:false}, host:true, studio:true,
    artKey:"game-1:old", artLoading:false, backgroundUrl:"blob:old", credentials:null,
    $:()=>({classList:{remove(){}}}), Uint8Array, Blob, atob:()=>"x",
    URL:{createObjectURL:()=>"blob:stale", revokeObjectURL:url=>revoked.push(url)},
    Image:class {decode(){return new Promise(resolve=>{finishDecode=resolve;});}},
    async rpc(){return {background:"eA=="};}, render(){renders++;},
    errorMessage(error){throw error;}};
  vm.runInNewContext(source.slice(start, end), context);
  const loading=context.loadArt();
  await new Promise(resolve=>setImmediate(resolve));
  context.current.artVersion="v2";
  finishDecode();
  await loading;
  assert.equal(context.backgroundUrl,"blob:old");
  assert.equal(context.artKey,"game-1:old");
  assert.deepEqual(revoked,["blob:stale"]);
  assert.equal(renders,0);
});

test("Chess player team cards show five slots per team, preserving order and the active player", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("function playerConnection("), end = source.indexOf("function render()", start);
  assert.ok(start >= 0 && end > start);
  function node() {
    return {children: [], className: "", textContent: "",
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); },
      replaceChildren(...children) { this.children = children; },
      setAttribute() {}};
  }
  const container = node();
  const {createGame, activeSlot, nextTeamSlot, play} = await rules;
  const context = {document: {createElement: node}, $: () => container, studio: false, hostPlayer: false, disconnected: false,
    current: {slot: 0}, nextTeamSlot, symbols: {w: {p: "W"}, b: {p: "B"}}};
  vm.runInNewContext(source.slice(start, end), context);
  for (const count of [2, 4, 6, 8, 10]) {
    let state = createGame(Array.from({length: count}, (_, index) => "Player " + index), max => max - 1);
    state.phase = "playing";
    context.renderTeams(state, activeSlot(state));
    for (const [team, color] of ["w", "b"].entries()) {
      const [heading, list] = container.children[team].children;
      assert.match(heading.textContent, new RegExp("^Team " + (team + 1)));
      assert.equal(list.children.length, 5);
      assert.deepEqual(list.children.slice(0, count / 2).map(card => card.children[1].textContent),
        state.teams[color].map(index => state.names[index] + (index === 0 ? " (you)" : "")));
      assert.equal(list.children.filter(card => card.className.includes("is-empty")).length, 5 - count / 2);
      assert.equal(list.children.filter(card => card.className.includes("is-current")).length, team === 0 ? 1 : 0);
      assert.equal(container.children[team].children[2].textContent,
        "Next for " + (color === "w" ? "White: " : "Black: ") + state.names[nextTeamSlot(state, color)]);
    }
    state = play(state, activeSlot(state), {type: "move", from: "e2", to: "e4"});
    context.renderTeams(state, activeSlot(state));
    assert.equal(container.children[0].children[1].children.filter(card => card.className.includes("is-current")).length, 0);
    assert.equal(container.children[1].children[1].children.filter(card => card.className.includes("is-current")).length, 1);
    state.practice = {lesson: "pawn", id: "practice"};
    context.renderTeams(state, activeSlot(state));
    assert.equal(container.children.flatMap(team => team.children[1].children).filter(card => card.className.includes("is-current")).length, 0);
    delete state.practice;
    state.phase = "finished";
    context.renderTeams(state, activeSlot(state));
    assert.equal(container.children.flatMap(team => team.children[1].children).filter(card => card.className.includes("is-current")).length, 0);
  }
  const state = createGame(["Host", "Player"], max => max - 1);
  context.hostPlayer = true;
  context.current.connected = [{slot:1,connected:false}, {slot:0,connected:false}];
  context.renderTeams(state, activeSlot(state));
  assert.equal(container.children[0].children[1].children[0].children[2].textContent, "Connected");
  assert.equal(container.children[1].children[1].children[0].children[2].textContent, "Waiting");
  context.disconnected = true;
  context.renderTeams(state, activeSlot(state));
  assert.equal(container.children[1].children[1].children[0].children[2].textContent, "Unknown");
});

test("host player start requires every other player and hides outside the lobby", () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("function playerConnection("), end = source.indexOf("function renderTeams(", start);
  const button = {hidden:true, disabled:true, classList:{toggle(name, value) {
    assert.equal(name,"hidden"); button.hidden=value;
  }}};
  const context = {$:()=>button, busy:false, disconnected:false,
    current:{slot:0, ended:false, generating:false, state:{phase:"lobby",names:["Host","Player"]},
      connected:[{slot:1,connected:false},{slot:0,connected:false}]}};
  vm.runInNewContext(source.slice(start,end),context);
  context.renderHostPlayerStart();
  assert.equal(button.hidden,true);
  assert.equal(button.disabled,true);
  context.current.connected[0].connected=true;
  context.renderHostPlayerStart();
  assert.equal(button.hidden,false);
  assert.equal(button.disabled,false);
  context.current.generating=true;
  context.renderHostPlayerStart();
  assert.equal(button.disabled,true);
  context.current.generating=false;
  context.disconnected=true;
  context.renderHostPlayerStart();
  assert.equal(button.hidden,true);
  context.disconnected=false;
  context.current.connected=[];
  context.renderHostPlayerStart();
  assert.equal(button.hidden,true);
  context.current.connected=[{slot:1,connected:true}];
  context.current.slot=null;
  context.renderHostPlayerStart();
  assert.equal(button.hidden,true);
  context.current.connected.push({slot:0,connected:true});
  context.renderHostPlayerStart();
  assert.equal(button.disabled,false);
  context.current.state.phase="playing";
  context.renderHostPlayerStart();
  assert.equal(button.hidden,true);
});

test("captured pieces survive a restored game, including en passant and promoted pieces", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("const pieceShapes ="), end = source.indexOf("function render()", start);
  assert.ok(start >= 0 && end > start);
  function node() {
    return {children: [], attributes: {}, style: {}, textContent: "",
      appendChild(child) { this.children.push(child); },
      replaceChildren(...children) { this.children = children; },
      setAttribute(name, value) { this.attributes[name] = value; }};
  }
  const elements = {"chess-captured-white": node(), "chess-captured-black": node()};
  const context = {document: {createElement: node, createElementNS: node}, $: id => elements[id], artUrl: "blob:art",
    pieceNames: {k:"king", q:"queen", r:"rook", b:"bishop", n:"knight", p:"pawn"},
    symbols: {w:{p:"white pawn", r:"white rook"}, b:{p:"black pawn", r:"black rook", q:"black queen"}}};
  vm.runInNewContext(source.slice(start, end), context);
  const {Chess} = await import("../js/vendor/chess/chess.mjs");
  const {engineFor} = await rules;
  const engine = new Chess();
  for (const move of ["e4", "a6", "e5", "d5", "exd6"]) engine.move(move);
  context.renderCaptured(engine, false);
  assert.deepEqual(elements["chess-captured-black"].children.map(item => item.attributes["aria-label"]), ["Black pawn"]);
  assert.equal(elements["chess-captured-black"].children[0].children[0].attributes.class, "chess-piece-icon black");
  assert.equal(elements["chess-captured-white"].children.length, 0);
  const promotion = new Chess();
  for (const move of ["a4", "h5", "a5", "h4", "a6", "h3", "axb7", "hxg2", "bxa8=Q", "gxh1=Q", "Qxh1"]) promotion.move(move);
  const restored = engineFor({moves: promotion.history(), fen: promotion.fen()});
  context.renderCaptured(restored);
  assert.deepEqual(elements["chess-captured-white"].children.map(item => item.attributes["aria-label"]), ["White pawn", "White rook"]);
  assert.deepEqual(elements["chess-captured-black"].children.map(item => item.attributes["aria-label"]), ["Black pawn", "Black rook", "Black queen"]);
  const queen = elements["chess-captured-black"].children[2].children[0];
  assert.equal(queen.attributes.class, "chess-piece-icon black");
  context.renderCaptured(new Chess(), false);
  assert.equal(elements["chess-captured-white"].children.length, 0);
  assert.equal(elements["chess-captured-black"].children.length, 0);
});

test("classic 2D pieces have six distinct shapes in both colours", () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("const pieceShapes ="), end = source.indexOf("function renderCaptured(", start);
  function node() {
    return {children: [], attributes: {}, setAttribute(name, value) { this.attributes[name] = value; },
      appendChild(child) { this.children.push(child); }};
  }
  const context = {document: {createElementNS: node}};
  vm.runInNewContext(source.slice(start, end), context);
  for (const [color, label] of [["w", "white"], ["b", "black"]]) {
    const pieces = [..."kqrbnp"].map(type => context.pieceVisual({type, color}, false));
    assert.equal(new Set(pieces.map(piece => piece.children[0].attributes.d)).size, 6);
    assert.ok(pieces.every(piece => piece.attributes.class === "chess-piece-icon " + label &&
      piece.attributes.viewBox === "0 0 64 64" && piece.attributes["aria-hidden"] === "true"));
  }
});

test("king badges show a crown and knight badges show K on both boards", () => {
  const vm = require("node:vm");
  const mode = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = mode.indexOf("  const squares = [];"), end = mode.indexOf("  const focused =", start);
  assert.ok(start >= 0 && end > start);
  function node() {
    return {children: [], attributes: {}, append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); }, setAttribute(key, value) { this.attributes[key] = value; },
      addEventListener() {}};
  }
  const context = {
    document: {createElement: node}, files: "eg", ranks: "81", selected: "", legal: [], lastMove: [],
    engine: {get(square) { return {type: square[0] === "e" ? "k" : "n", color: square[1] === "8" ? "b" : "w"}; }},
    pieceNames: {k: "king", n: "knight"}, pieceVisual: node,
    $: () => ({checked: false})
  };
  vm.runInNewContext(mode.slice(start, end) + "\nthis.squares = squares;", context);
  assert.deepEqual(Array.from(context.squares, square => [square.attributes["aria-label"], square.children[1].textContent]), [
    ["E8: Black king", "👑"], ["G8: Black knight", "K"],
    ["E1: White king", "👑"], ["G1: White knight", "K"]
  ]);
  assert.ok(context.squares.every(square => square.children[1].attributes["aria-hidden"] === "true"));

  const scene = fs.readFileSync(path.join(__dirname, "..", "js", "chess-scene.mjs"), "utf8");
  const badgeStart = scene.indexOf("  function badgeMaterial("), badgeEnd = scene.indexOf("  function piece(", badgeStart);
  assert.ok(badgeStart >= 0 && badgeEnd > badgeStart);
  const labels = [];
  const canvasContext = {beginPath() {}, arc() {}, fill() {}, stroke() {}, fillText(text) { labels.push(text); }};
  const sceneContext = {document: {createElement: () => ({getContext: () => canvasContext})},
    THREE: {CanvasTexture: class {}, SpriteMaterial: class {}, SRGBColorSpace: "srgb"},
    badgeMaterials: new Map(), labelTextures: new Set(), materials: new Set()};
  vm.runInNewContext(scene.slice(badgeStart, badgeEnd), sceneContext);
  for (const color of ["w", "b"]) for (const type of ["k", "n"]) sceneContext.badgeMaterial(type, color);
  assert.deepEqual(labels, ["👑", "K", "👑", "K"]);
});

test("Chess generates missing codes for every player, including the host, and preserves them across reloads", async () => {
  const vm = require("node:vm");
  const source=fs.readFileSync(path.join(__dirname,"..","js","chess-mode.mjs"),"utf8");
  const start=source.indexOf("function savedPlayers()"), end=source.indexOf("function namesForm()");
  function node() {
    return {children:[],dataset:{},attributes:{},textContent:"",disabled:false,
      append(...children){this.children.push(...children);},appendChild(child){this.children.push(child);},
      replaceChildren(...children){this.children=children;},
      setAttribute(key,value){this.attributes[key]=value;},
      addEventListener(name,handler){this[name]=handler;}};
  }
  let container=node();
  const generateButton=node(), saveButton=node(), startButton=node();
  const storage=new Map([["storybridge.chess.host."+gameId,JSON.stringify([{token:playerToken},{token:connection}])]]);
  const calls=[], messages=[], codes=["ABCDEFGHJK","MNPQRSTUVW","XYZ2345678","ABCDEFGHJK"];
  let failSecond=true;
  const context={console:{error(){}},document:{createElement:node},$:id=>id==="chess-invitations"?container:
    id==="chess-save"?saveButton:id==="chess-start"?startButton:generateButton,
    current:{id:gameId,slot:0,state:{phase:"lobby",names:["Host","Fern"]}},
    invitationCreators:[],codeBusy:false,busy:false,
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    common:{makeJoinCode:()=>codes.shift(),encryptJoinToken:async()=>({encryptedToken:"encrypted",iv:"iv"}),hashToken:async()=>"hash"},
    rpc:async(name,args)=>{calls.push({name,args});if(args.p_slot===1&&failSecond)throw new Error("Offline");},
    message(text){messages.push(text);},errorMessage(error){throw error;}};
  vm.runInNewContext(source.slice(start,end),context);
  context.renderInvitations();
  assert.equal(container.children.length,2);
  assert.equal(container.dataset.expectedCount,"2");
  assert.equal(container.children[0].children[0].textContent,"Host (Chess Master)");
  await context.generateCodes(context.invitationCreators,true);
  assert.equal(calls[0].name,"chess_create_code");
  assert.equal(calls[0].args.p_slot,0);
  assert.equal(calls[1].args.p_slot,1);
  assert.match(messages.at(-1),/could not be created/);
  assert.equal(container.children[0].children[1].children[0].textContent,"ABCDE-FGHJK");
  assert.equal(container.children[1].children[1].children[1].disabled,true);
  failSecond=false;
  await context.generateCodes(context.invitationCreators,true);
  assert.equal(calls.length,3);
  assert.equal(calls[2].args.p_slot,1);
  assert.equal(container.children[1].children[1].children[0].textContent,"XYZ23-45678");
  await context.generateCodes(context.invitationCreators,true);
  assert.equal(calls.length,3);
  container=node(); context.renderInvitations();
  assert.equal(container.children[0].children[1].children[0].textContent,"ABCDE-FGHJK");
  assert.equal(container.children[0].children[1].children[1].disabled,false);
  assert.equal(container.children[1].children[1].children[0].textContent,"XYZ23-45678");
  await container.children[1].children[1].children[2].click();
  assert.equal(calls.length,4);
  assert.equal(calls[3].args.p_slot,1);
  const manyPlayers = Array.from({length:10}, (_, index) => ({token:index.toString(16).repeat(64)}));
  storage.set("storybridge.chess.host."+gameId,JSON.stringify(manyPlayers));
  context.current.state.names = manyPlayers.map((_, index) => "Player "+index);
  let next = 0;
  context.common.makeJoinCode = () => "ABCDE2345" + "23456789AB"[next++];
  container=node(); context.renderInvitations();
  await context.generateCodes(context.invitationCreators,true);
  assert.equal(container.children.length,10);
  assert.equal(calls.length,14);
  assert.equal(container.children.filter(row=>!row.children[1].children[1].disabled).length,10);
  context.errorMessage = error => messages.push(error.message);
  storage.set("storybridge.chess.host."+gameId,JSON.stringify(Array(10).fill(null)));
  container=node(); context.renderInvitations();
  assert.equal(generateButton.disabled,true);
  assert.match(messages.at(-1),/Saved Chess invitations are invalid/);
  context.renderInvitations();
  assert.equal(generateButton.disabled,true);
});

test("3D picking and visible coordinate edges follow each view", async () => {
  const {boardPosition,nearestAngle,coordinateEdges} = await import("../js/chess-scene.mjs");
  assert.deepEqual(coordinateEdges("w"),{filesZ:4.15,ranksX:-4.15});
  assert.deepEqual(coordinateEdges("b"),{filesZ:-4.15,ranksX:4.15});
  assert.throws(() => coordinateEdges("invalid"),/Invalid chess view/);
  assert.deepEqual(boardPosition("a1"),{x:-3.5,z:3.5});
  assert.deepEqual(boardPosition("h8"),{x:3.5,z:-3.5});
  assert.throws(()=>boardPosition("i9"),/Invalid/);
  const angle = Math.PI * 6 + 0.1;
  assert.ok(Math.abs(nearestAngle(angle,"b")-angle)<=Math.PI);
  assert.ok(Math.abs(Math.cos(nearestAngle(angle,"b"))+1)<1e-10);
  assert.ok(Math.abs(Math.cos(nearestAngle(angle,"w"))-1)<1e-10);
});

test("shared Chess joining retains other modes, collision protection, one-use consumption and one rate limit", {
  skip: !process.env.PGLITE_DIR && "Set PGLITE_DIR"
}, async t => {
  const {PGlite} = require(path.join(process.env.PGLITE_DIR,"dist","index.cjs"));
  const {pgcrypto} = require(path.join(process.env.PGLITE_DIR,"dist","contrib","pgcrypto.cjs"));
  const db = new PGlite({extensions:{pgcrypto}});
  t.after(()=>db.close());
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema auth;create schema extensions;create extension pgcrypto with schema extensions;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function public.host_is_banned(uuid) returns boolean language sql as $$select false$$;
    create table public.game_join_attempt_limit(id boolean primary key,window_started_at timestamptz,attempts integer);
    create table public.adventure_sessions(id uuid primary key,ended boolean default false,ended_by_parent boolean default false,last_activity_at timestamptz default clock_timestamp());
    create table public.adventure_participants(id uuid primary key,session_id uuid);
    create table public.adventure_join_codes(participant_id uuid,code_hash text,encrypted_token text,token_iv text,expires_at timestamptz);
    create table public.game_sessions(id uuid primary key,ended boolean default false,saved_until timestamptz,expires_at timestamptz,state jsonb,last_activity_at timestamptz);
    create table public.game_players(id uuid primary key,session_id uuid);
    create table public.game_join_codes(player_id uuid,code_hash text,encrypted_token text,token_iv text,expires_at timestamptz);
    create table public.draw_sessions(id uuid primary key,ended boolean default false,saved_until timestamptz,expires_at timestamptz,state jsonb,last_activity_at timestamptz);
    create table public.draw_players(id uuid primary key,session_id uuid);
    create table public.draw_join_codes(player_id uuid,code_hash text,encrypted_token text,token_iv text,expires_at timestamptz);`);
  const sql = file => fs.readFileSync(path.join(__dirname,"..","supabase",file),"utf8").replace(/\r\n/g,"\n");
  const lifecycle=sql("session-lifecycle-upgrade.sql"), draw=sql("draw-mode.sql");
  const functionStart=lifecycle.indexOf("create or replace function public.redeem_storybridge_join_code(");
  await db.exec(lifecycle.slice(functionStart,lifecycle.indexOf("$$;",functionStart)+3));
  const drawStart=draw.indexOf("do $$ begin\n  if to_regprocedure('public.redeem_storybridge_base_join_code");
  assert.ok(functionStart>=0 && drawStart>=0);
  await db.exec(draw.slice(drawStart,draw.indexOf("create or replace function public.draw_player_snapshot",drawStart)));
  await db.exec(sql("chess-mode.sql"));
  await db.exec(sql("chess-shared-join.sql")); await db.exec(sql("chess-shared-join.sql"));
  const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
  const {createGame}=await rules;
  await db.query("insert into auth.users values($1)",[parent]);
  const one=async(query,args=[])=>(await db.query(query,args)).rows[0];
  const id=(await one("select public.chess_create($1,$2,$3,0,'Forest') as id",
    [parent,createGame(["A","B"],max=>max-1),[hash(playerToken),hash(connection)]])).id;
  const code="ABCDEFGHJK";
  const redeem=async value=>(await one("select public.redeem_storybridge_join_code($1) as value",[value])).value;
  for(const mode of ["story","game","draw"]) {
    const prefix=mode==="story"?"adventure":mode, session=crypto.randomUUID(), player=crypto.randomUUID();
    if(mode==="story") {
      await db.query("insert into public.adventure_sessions(id) values($1)",[session]);
      await db.query("insert into public.adventure_participants values($1,$2)",[player,session]);
    } else {
      await db.query(`insert into public.${prefix}_sessions(id,expires_at,state) values($1,clock_timestamp()+interval '1 hour',$2)`,
        [session,{phase:mode==="game"?"roll":"colour"}]);
      await db.query(`insert into public.${prefix}_players values($1,$2)`,[player,session]);
    }
    await db.query(`insert into public.${prefix}_join_codes values($1,$2,'other-token','other-iv',clock_timestamp()+interval '1 hour')`,[player,hash(code)]);
    await db.query("insert into public.chess_codes values($1,1,$2,repeat('d',160),repeat('e',24),clock_timestamp()+interval '1 hour')",[id,hash(code)]);
    await db.exec("set role anon");
    assert.equal((await redeem(code)).status,"ambiguous",mode);
    await db.exec("reset role");
    assert.equal((await one("select count(*)::int as count from public.chess_codes")).count,1);
    await db.exec(`delete from public.${prefix}_join_codes`);
    await db.exec("set role anon");
    assert.deepEqual(await redeem(code),{status:"ok",mode:"chess",encrypted_token:"d".repeat(160),token_iv:"e".repeat(24)});
    assert.equal((await redeem(code)).status,"invalid");
    await assert.rejects(db.query("select public.chess_redeem_code($1)",[code]),/permission denied/);
    await db.exec("reset role");
    await db.query(`insert into public.${prefix}_join_codes values($1,$2,'other-token','other-iv',clock_timestamp()+interval '1 hour')`,[player,hash(code)]);
    await db.exec("set role anon");
    const other=await redeem(code); assert.equal(other.status,"ok"); assert.equal(other.mode,mode);
    await db.exec("reset role");
  }
  await db.query("insert into public.chess_codes values($1,1,$2,repeat('d',160),repeat('e',24),clock_timestamp()+interval '1 hour')",[id,hash(code)]);
  await db.exec("update public.game_join_attempt_limit set attempts=60,window_started_at=clock_timestamp();set role anon");
  assert.equal((await redeem(code)).status,"busy");
  await db.exec("reset role;update public.game_join_attempt_limit set attempts=0");
  await db.exec("update public.chess_codes set expires_at=clock_timestamp()-interval '1 second';set role anon");
  assert.equal((await redeem(code)).status,"invalid");
});

test("even player counts produce balanced unique teams and fixed rotating turns", async () => {
  const {createGame, activeSlot, play} = await rules;
  for (const count of [2,4,6,8,10]) {
    const state = createGame(Array.from({length:count}, (_, i) => "Player " + i), max => max - 1);
    assert.deepEqual(state.teams.w, Array.from({length:count / 2}, (_, i) => i));
    assert.equal(new Set([...state.teams.w, ...state.teams.b]).size, count);
  }
  let state = createGame(["A","B","C","D","E","F"], max => max - 1);
  state.phase = "playing";
  for (const [slot, from, to] of [[0,"e2","e4"],[3,"e7","e5"],[1,"g1","f3"],[4,"b8","c6"],[2,"f1","c4"],[5,"g8","f6"]]) {
    assert.equal(activeSlot(state), slot);
    assert.throws(() => play(state, (slot + 1) % 6, {type:"move",from,to}), /not your turn/);
    state = play(state, slot, {type:"move",from,to});
  }
  assert.equal(activeSlot(state), 0);
  assert.deepEqual(state.teams, {w:[0,1,2],b:[3,4,5]});
  for (const count of [1,3,5,7,9,11]) assert.throws(() => createGame(Array(count).fill("A"), max => max - 1), /Choose/);
});

test("legal moves include castling and en passant; illegal moves and finished play are rejected", async () => {
  const {createGame, play} = await rules;
  const initial = () => ({...createGame(["A","B"], max => max - 1), phase:"playing"});
  let state = initial();
  assert.throws(() => play(state,0,{type:"move",from:"e2",to:"e5"}), /not legal/);
  for (const [from,to] of [["e2","e4"],["e7","e5"],["g1","f3"],["b8","c6"],["f1","c4"],["g8","f6"],["e1","g1"]]) {
    state = play(state,state.moves.length % 2,{type:"move",from,to});
  }
  assert.equal(state.moves.at(-1),"O-O");
  state = initial();
  for (const [from,to] of [["e2","e4"],["a7","a6"],["e4","e5"],["d7","d5"],["e5","d6"]]) {
    state = play(state,state.moves.length % 2,{type:"move",from,to});
  }
  assert.equal(state.moves.at(-1),"exd6");
  state = initial();
  for (const [from,to] of [["f2","f3"],["e7","e5"],["g2","g4"],["d8","h4"]]) {
    state = play(state,state.moves.length % 2,{type:"move",from,to});
  }
  assert.equal(state.result,"Black wins by checkmate.");
  assert.equal(state.phase,"finished");
  assert.throws(() => play(state,0,{type:"resign"}), /not in progress/);
});

test("draw claims require actual repetition and full move history is preserved", async () => {
  const {createGame, play} = await rules;
  let state = {...createGame(["A","B"], max => max - 1), phase:"playing"};
  assert.throws(() => play(state,0,{type:"claim_draw"}), /cannot be claimed/);
  for (let i=0;i<2;i++) for (const [from,to] of [["g1","f3"],["g8","f6"],["f3","g1"],["f6","g8"]]) {
    state = play(state,state.moves.length % 2,{type:"move",from,to});
  }
  assert.equal(state.phase,"playing");
  state = play(state,0,{type:"claim_draw"});
  assert.equal(state.phase,"finished");
});

test("promotion choices and automatic fivefold draws use standard rules", async () => {
  const {createGame,play} = await rules;
  let state = {...createGame(["A","B"],max=>max-1),phase:"playing"};
  for (const [from,to,promotion] of [["a2","a4"],["h7","h5"],["a4","a5"],["h5","h4"],["a5","a6"],["h4","h3"],
    ["a6","b7"],["h3","g2"],["b7","a8","n"],["g2","h1","q"]]) {
    state = play(state,state.moves.length%2,{type:"move",from,to,promotion});
  }
  assert.match(state.moves[8],/=N/);
  assert.match(state.moves[9],/=Q/);
  state = {...createGame(["A","B"],max=>max-1),phase:"playing"};
  for (let i=0;i<4;i++) for (const [from,to] of [["g1","f3"],["g8","f6"],["f3","g1"],["f6","g8"]]) {
    state = play(state,state.moves.length%2,{type:"move",from,to});
  }
  assert.equal(state.result,"Draw by fivefold repetition.");
});

test("draw offers do not skip turns and opposing teams can accept or decline", async () => {
  const {createGame,play,activeSlot} = await rules;
  let state={...createGame(["A","B"],max=>max-1),phase:"playing"};
  state=play(state,0,{type:"offer_draw"});
  assert.equal(activeSlot(state),0);
  assert.throws(()=>play(state,0,{type:"accept_draw"}),/no opposing/);
  state=play(state,0,{type:"move",from:"e2",to:"e4"});
  assert.equal(state.drawOffer,"w");
  const accepted=play(state,1,{type:"accept_draw"});
  assert.equal(accepted.result,"Draw by agreement.");
  state=play(state,1,{type:"decline_draw"});
  assert.equal(state.drawOffer,null);
  assert.equal(activeSlot(state),1);
});

test("fifty-move claims and automatic seventy-five-move draws use exact half-move thresholds", async () => {
  const {createGame,play,engineFor} = await rules;
  let state={...createGame(["A","B"],max=>max-1),phase:"playing"};
  for(const [from,to] of [["e2","e4"],["e7","e5"]]) state=play(state,state.moves.length%2,{type:"move",from,to});
  const positions=new Map();
  while(Number(state.fen.split(" ")[4])<150) {
    const engine=engineFor(state);
    const choices=engine.moves({verbose:true}).filter(move=>move.piece!=="p"&&!move.captured&&!/[+#]/.test(move.san));
    const chosen=choices.find(move=>{
      engine.move(move); const key=engine.fen().split(" ").slice(0,4).join(" "); engine.undo();
      return (positions.get(key)||0)<3;
    });
    assert.ok(chosen,"A quiet move must remain available");
    state=play(state,state.moves.length%2,{type:"move",from:chosen.from,to:chosen.to});
    const key=state.fen.split(" ").slice(0,4).join(" ");
    positions.set(key,(positions.get(key)||0)+1);
    const halfMoves=Number(state.fen.split(" ")[4]);
    if(halfMoves===99)assert.throws(()=>play(state,state.moves.length%2,{type:"claim_draw"}),/cannot be claimed/);
    if(halfMoves===100)assert.equal(play(state,state.moves.length%2,{type:"claim_draw"}).phase,"finished");
    if(halfMoves<150)assert.equal(state.phase,"playing");
  }
  assert.equal(state.result,"Draw by the seventy-five-move rule.");
});

const parent = "11111111-1111-4111-8111-111111111111";
const gameId = "22222222-2222-4222-8222-222222222222";
const playerToken = "a".repeat(64), connection = "b".repeat(64);
function request(body) {
  return new Request("https://chess.invalid", {method:"POST", headers:{"Content-Type":"application/json",Authorization:"Bearer test"}, body:JSON.stringify(body)});
}
test("Edge actions validate host identities, active slots and stale revisions without paid calls", async () => {
  const {createHandler} = await handlerModule;
  const {createGame} = await rules;
  const state = {...createGame(["A","B"], max => max - 1),phase:"playing"};
  const calls = [];
  let slot = 0;
  const handle = createHandler({url:"https://database.invalid",anonKey:"public",serviceKey:"test",
    fetchImpl: async (url, options) => {
      assert.ok(!url.startsWith("https://api.openai.com"));
      calls.push(url);
      if (url.endsWith("/auth/v1/user")) return Response.json({id:parent});
      const body = JSON.parse(options.body);
      if (url.endsWith("chess_context")) return Response.json({id:gameId,state,slot,revision:0});
      if (url.endsWith("chess_commit")) { assert.equal(body.p_state.moves[0],"e4"); return Response.json(1); }
      throw new Error("Unexpected request");
    }});
  const body = {type:"play",id:gameId,revision:0,token:playerToken,connection,action:{type:"move",from:"e2",to:"e4"}};
  assert.equal((await handle(request(body))).status,200);
  assert.equal((await handle(request({...body,revision:1}))).status,409);
  slot = 1;
  assert.match((await (await handle(request(body))).json()).error,/not your turn/);
  assert.equal(calls.filter(url=>url.endsWith("chess_commit")).length,1);
  slot = null;
  assert.equal((await handle(request({...body,asHost:true}))).status,409);
  assert.equal((await handle(request({...body,token:"invalid"}))).status,403);
});

test("AI artwork is blocked on failed moderation and claims are released", async () => {
  const {createHandler} = await handlerModule;
  let generated = 0, released = 0;
  const handle = createHandler({url:"https://database.invalid",anonKey:"public",serviceKey:"test",openAIKey:"test",
    newId:()=>gameId, fetchImpl: async url => {
      if (url.endsWith("/auth/v1/user")) return Response.json({id:parent});
      if (url.endsWith("chess_claim_art")) return Response.json("A fictional forest");
      if (url.endsWith("moderations")) return Response.json({results:[{flagged:true}]});
      if (url.endsWith("chess_release_art")) { released++; return Response.json(null); }
      if (url.endsWith("images/generations")) generated++;
      throw new Error("Unexpected request");
    }});
  assert.equal((await handle(request({type:"art",id:gameId}))).status,422);
  assert.equal(generated,0); assert.equal(released,1);
});

test("AI preparation requests and moderates one background using only the saved theme", async () => {
  const {createHandler}=await handlerModule;
  let images=0,checks=0,stored=false;
  const encoded=Buffer.from([255,216,255,217]).toString("base64");
  const handle=createHandler({url:"https://database.invalid",anonKey:"public",serviceKey:"test",openAIKey:"test",
    newId:()=>gameId,fetchImpl:async(url,options)=>{
      if(url.endsWith("/auth/v1/user"))return Response.json({id:parent});
      if(url.endsWith("chess_claim_art"))return Response.json("An original cosmic garden");
      if(url.startsWith("https://api.openai.com")) {
        assert.doesNotMatch(options.body,/11111111|22222222|PLAYER SECRET/);
        if(url.endsWith("moderations")){checks++;return Response.json({results:[{flagged:false}]});}
        if(url.endsWith("images/generations")){
          const imageRequest=JSON.parse(options.body);
          assert.equal(imageRequest.model,"gpt-image-2.5-flare");
          assert.match(imageRequest.prompt,/background/);
          assert.match(imageRequest.prompt,/An original cosmic garden/);
          assert.doesNotMatch(imageRequest.prompt,/sprite sheet/);
          images++;return Response.json({data:[{b64_json:encoded}]});
        }
      }
      if(url.endsWith("chess_store_art")){
        const args=JSON.parse(options.body); assert.equal(args.p_base64,encoded);assert.equal(args.p_background,null);
        stored=true;return Response.json(null);
      }
      throw new Error("Unexpected request");
    }});
  const result=await handle(request({type:"art",id:gameId}));
  assert.equal(result.status,200);assert.equal(images,1);assert.equal(checks,2);assert.equal(stored,true);
});

test("an unsafe generated Chess background is never stored", async () => {
  const {createHandler}=await handlerModule;
  let checks=0, stored=false, released=false;
  const encoded=Buffer.from([255,216,255,217]).toString("base64");
  const handle=createHandler({url:"https://database.invalid",anonKey:"public",serviceKey:"test",openAIKey:"test",
    newId:()=>gameId,fetchImpl:async url=>{
      if(url.endsWith("/auth/v1/user"))return Response.json({id:parent});
      if(url.endsWith("chess_claim_art"))return Response.json("Forest");
      if(url.endsWith("moderations"))return Response.json({results:[{flagged:++checks===2}]});
      if(url.endsWith("images/generations"))return Response.json({data:[{b64_json:encoded}]});
      if(url.endsWith("chess_store_art")){stored=true;return Response.json(null);}
      if(url.endsWith("chess_release_art")){released=true;return Response.json(null);}
      throw new Error("Unexpected request");
    }});
  assert.equal((await handle(request({type:"art",id:gameId}))).status,422);
  assert.equal(stored,false);
  assert.equal(released,true);
});

test("Chess artwork reports provider rejection categories and releases the generation job", async () => {
  const {createHandler} = await handlerModule;
  for (const [provider, expected] of [
    [{code:"insufficient_quota"}, /billing or usage limits/],
    [{message:"Your organization must be verified"}, /organisation verification/],
    [{code:"invalid_request_error"}, /rejected the Chess image request/]
  ]) {
    let released = 0;
    const handle = createHandler({url:"https://database.invalid",anonKey:"public",serviceKey:"test",openAIKey:"test",
      newId:()=>gameId,fetchImpl:async url=>{
        if(url.endsWith("/auth/v1/user"))return Response.json({id:parent});
        if(url.endsWith("chess_claim_art"))return Response.json("Forest");
        if(url.endsWith("moderations"))return Response.json({results:[{flagged:false}]});
        if(url.endsWith("images/generations"))return Response.json({error:provider},{status:400});
        if(url.endsWith("chess_release_art")){released++;return Response.json(null);}
        throw new Error("Unexpected request");
      }});
    const result = await handle(request({type:"art",id:gameId}));
    assert.equal(result.status,502);
    assert.match((await result.json()).error,expected);
    assert.equal(released,1);
  }
});

test("Chess database enforces ownership, private codes, connection locks, approval and compare-and-swap", {
  skip: !process.env.PGLITE_DIR && "Set PGLITE_DIR"
}, async t => {
  const {PGlite} = require(path.join(process.env.PGLITE_DIR,"dist","index.cjs"));
  const {pgcrypto} = require(path.join(process.env.PGLITE_DIR,"dist","contrib","pgcrypto.cjs"));
  const db = new PGlite({extensions:{pgcrypto}});
  t.after(()=>db.close());
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema auth;create schema extensions;create extension pgcrypto with schema extensions;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function public.host_is_banned(uuid) returns boolean language sql as $$select false$$;`);
  const migration = fs.readFileSync(path.join(__dirname,"..","supabase","chess-mode.sql"),"utf8");
  await db.exec(migration); await db.exec(migration);
  const hash = value => crypto.createHash("sha256").update(value).digest("hex");
  const {createGame,play} = await rules;
  const state = createGame(["A","B"], max=>max-1);
  const second = "c".repeat(64);
  await db.query("insert into auth.users values($1)",[parent]);
  const one = async (sql,args=[]) => (await db.query(sql,args)).rows[0];
  const id = (await one("select public.chess_create($1,$2,$3,0,'Forest') as id",
    [parent,state,[hash(playerToken),hash(second)]])).id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[parent]);
  await db.exec("set role authenticated");
  const snapshot = (await one("select public.chess_host_snapshot($1) as value",[id])).value;
  assert.deepEqual(snapshot.state.teams,{w:[0],b:[1]});
  await assert.rejects(db.query("select * from public.chess_players"),/permission denied/);
  await assert.rejects(db.query("select public.chess_commit($1,0,$2,$3,null,null)",[id,state,parent]),/permission denied/);
  await assert.rejects(db.query("select public.chess_start($1)",[id]),/every player/);
  const code = "ABCDEFGHJK";
  await db.query("select public.chess_create_code($1,1,$2,$3,$4,$5)",
    [id,hash(second),hash(code),"d".repeat(160),"e".repeat(24)]);
  await db.exec("reset role;set role anon");
  await assert.rejects(db.query("select public.chess_redeem_code($1)",[code]),/permission denied/);
  await db.exec("reset role");
  assert.equal((await one("select public.chess_redeem_code($1) as value",[code])).value.status,"ok");
  assert.equal((await one("select public.chess_redeem_code($1) as value",[code])).value.status,"invalid");
  await db.exec("set role anon");
  assert.equal((await one("select public.chess_player_snapshot($1,$2) as value",[second,connection])).value.slot,1);
  await assert.rejects(db.query("select public.chess_player_snapshot($1,$2)",[second,"f".repeat(64)]),/already connected/);
  await db.exec("reset role;set role authenticated");
  await db.query("select public.chess_start($1)",[id]);
  await db.exec("reset role");
  const started = (await one("select public.chess_host_snapshot($1) as value",[id])).value.state;
  const next = play(started,0,{type:"move",from:"e2",to:"e4"});
  assert.equal((await one("select public.chess_commit($1,1,$2,$3,null,null) as revision",[id,next,parent])).revision,2);
  await assert.rejects(db.query("select public.chess_commit($1,1,$2,$3,null,null)",[id,next,parent]),/changed/);
  const other = "33333333-3333-4333-8333-333333333333";
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[other]);
  await db.exec("set role authenticated");
  assert.equal((await one("select public.chess_host_snapshot($1) as value",[id])).value,null);
  await assert.rejects(db.query("select public.chess_end($1)",[id]),/not found/);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[parent]);
  await db.query("update public.chess_sessions set state=$2 where id=$1",[id,state]);
  const job = crypto.randomUUID(), encoded=Buffer.from([255,216,255,217]).toString("base64");
  const legacyBackground=Buffer.from([255,216,255,0,217]).toString("base64");
  await db.query("select public.chess_claim_art($1,$2,$3)",[id,parent,job]);
  await db.query("select public.chess_store_art($1,$2,$3,$4,$5)",[id,parent,job,encoded,legacyBackground]);
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  await db.exec("set role anon");
  await assert.rejects(db.query("select public.chess_art($1,$2,$3)",[id,second,connection]),/unavailable/);
  const unapproved = (await one("select public.chess_player_snapshot($1,$2) as value",[second,connection])).value;
  assert.equal(unapproved.hasArt,false);
  assert.equal(unapproved.artVersion,null);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[parent]);
  await db.exec("set role authenticated");
  await db.query("select public.chess_approve_art($1,$2)",[id,job]);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  await db.exec("set role anon");
  const legacyArt = (await one("select public.chess_art($1,$2,$3) as value",[id,second,connection])).value;
  assert.equal(legacyArt.pieces,encoded);
  assert.equal(legacyArt.background,legacyBackground);
  const approved = (await one("select public.chess_player_snapshot($1,$2) as value",[second,connection])).value;
  assert.equal(approved.hasArt,true);
  assert.equal(approved.artVersion,job);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[parent]);
  const backgroundJob = crypto.randomUUID();
  await db.query("select public.chess_claim_art($1,$2,$3)",[id,parent,backgroundJob]);
  await db.query("select public.chess_store_art($1,$2,$3,$4,null)",[id,parent,backgroundJob,encoded]);
  assert.equal((await one("select backdrop is null as single_image from public.chess_sessions where id=$1",[id])).single_image,true);
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  await db.exec("set role anon");
  await assert.rejects(db.query("select public.chess_art($1,$2,$3)",[id,second,connection]),/unavailable/);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[parent]);
  await db.exec("set role authenticated");
  await db.query("select public.chess_approve_art($1,$2)",[id,backgroundJob]);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  await db.exec("set role anon");
  const backgroundArt = (await one("select public.chess_art($1,$2,$3) as value",[id,second,connection])).value;
  assert.equal(backgroundArt.background,encoded);
  assert.equal(backgroundArt.pieces,null);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[parent]);
  await db.query("update public.chess_sessions set state=$2 where id=$1",[id,next]);
  await db.exec("set role authenticated");
  await db.query("select public.chess_create_code($1,1,$2,$3,$4,$5)",
    [id,hash(second),hash(code),"d".repeat(160),"e".repeat(24)]);
  await db.query("select public.chess_save_close($1)",[id]);
  const savedGames = (await one("select public.chess_saved_games() as value")).value;
  assert.equal(savedGames.length,1);
  assert.equal(savedGames[0].id,id);
  assert.equal(savedGames[0].player_count,2);
  const savedHours=(Date.parse(savedGames[0].saved_until)-Date.now())/3600000;
  assert.ok(savedHours>191.9 && savedHours<=192.01);
  assert.equal((await one("select public.chess_host_snapshot(null) as value")).value,null);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[other]);
  await db.exec("set role authenticated");
  assert.equal((await one("select public.chess_saved_games() as value")).value.length,0);
  await assert.rejects(db.query("select public.chess_reactivate($1,$2)",[id,[hash("f".repeat(64)),hash("1".repeat(64))]]),/not found or expired/);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  await db.exec("set role anon");
  await assert.rejects(db.query("select public.chess_player_snapshot($1,$2)",[second,connection]),/saved/);
  await db.exec("reset role");
  assert.equal((await one("select public.chess_redeem_code($1) as value",[code])).value.status,"invalid");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[parent]);
  const extraId=(await one("select public.chess_create($1,$2,$3,0,'Space') as id",
    [parent,state,[hash("d".repeat(64)),hash("e".repeat(64))]])).id;
  await db.exec("set role authenticated");
  const fresh = ["f".repeat(64),"1".repeat(64)];
  await assert.rejects(db.query("select public.chess_reactivate($1,$2)",[id,fresh.map(hash)]),/active Chess game/);
  await db.query("select public.chess_end($1)",[extraId]);
  await assert.rejects(db.query("select public.chess_reactivate($1,$2)",[id,[hash(playerToken),hash(second)]]),/must be new/);
  await db.query("select public.chess_reactivate($1,$2)",[id,fresh.map(hash)]);
  const resumed=(await one("select public.chess_host_snapshot($1) as value",[id])).value;
  assert.deepEqual(resumed.state,next);
  assert.equal(resumed.invitationVersion,1);
  assert.equal(resumed.artApproved,true);
  assert.equal((await one("select public.chess_saved_games() as value")).value.length,0);
  await db.exec("reset role;set role anon");
  await assert.rejects(db.query("select public.chess_player_snapshot($1,$2)",[second,connection]),/not found/);
  assert.deepEqual((await one("select public.chess_player_snapshot($1,$2) as value",[fresh[1],connection])).value.state,next);
  await db.exec("reset role;set role authenticated");
  await db.query("select public.chess_end($1)",[id]);
  await db.exec("reset role");
  assert.equal((await one("select count(*)::integer as n from public.chess_codes where session_id=$1",[id])).n,0);
  await db.query("select public.purge_expired_chess()");
  assert.equal((await one("select count(*)::integer as n from public.chess_sessions")).n,0);
  await db.exec(`create function public.host_end_active_sessions() returns jsonb language sql as $$
    select '{"story":0,"game":0,"draw":0}'::jsonb$$;
    create function public.host_end_inactive_sessions() returns jsonb language sql as $$
    select '{"story":0,"game":0,"draw":0}'::jsonb$$;`);
  await db.exec(fs.readFileSync(path.join(__dirname,"..","supabase","chess-sign-out.sql"),"utf8"));
  const activeId=(await one("select public.chess_create($1,$2,$3,0,'Forest') as id",
    [parent,{...state,phase:"playing"},[hash(playerToken),hash(second)]])).id;
  await db.exec("set role authenticated");
  assert.equal((await one("select public.chess_host_end_sessions(true) as value")).value,false);
  await db.query("select public.chess_save_close($1)",[activeId]);
  const newActive=(await one("select public.chess_saved_games() as value")).value;
  assert.equal(newActive[0].id,activeId);
  await db.exec("reset role");
  const otherActive=(await one("select public.chess_create($1,$2,$3,0,'Ocean') as id",
    [parent,{...state,phase:"playing"},[hash("2".repeat(64)),hash("3".repeat(64))]])).id;
  await db.exec("set role authenticated");
  const cleanup=(await one("select public.chess_host_end_sessions(false) as value")).value;
  assert.deepEqual(cleanup,{story:0,game:0,draw:0,chess:1});
  assert.equal((await one("select public.chess_host_snapshot($1) as value",[otherActive])).value.ended,true);
  assert.equal((await one("select public.chess_saved_games() as value")).value[0].id,activeId);
  await db.exec("reset role");
  await db.query("update public.chess_sessions set saved_until=clock_timestamp()-interval '1 second', expires_at=clock_timestamp()-interval '1 second' where id=$1",[activeId]);
  await db.exec("set role authenticated");
  assert.equal((await one("select public.chess_saved_games() as value")).value.length,0);
  await assert.rejects(db.query("select public.chess_reactivate($1,$2)",[activeId,["4".repeat(64),"5".repeat(64)].map(hash)]),/not found or expired/);
  await db.exec("reset role");
  await db.query("select public.purge_expired_chess()");
  assert.equal((await one("select count(*)::integer as n from public.chess_sessions")).n,0);
});
