const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const rules = import("../js/chess-rules.mjs");
const handlerModule = import("../supabase/functions/chess-ai/handler.mjs");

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
    "chess-create", "chess-theme", "chess-concept", "chess-create-button", "chess-setup"].map(id => [id, node()]));
  elements["chess-count"].value = "2";
  elements["chess-host-plays"].type = "checkbox"; elements["chess-host-plays"].checked = true;
  elements["chess-host-choice"].appendChild(elements["chess-host-plays"]);
  elements["chess-theme"].value = "Forest";
  const calls = [];
  const context = {
    document: {createElement: node}, $: id => elements[id], studio: true, busy: false, current: null, userId: "host",
    common: {makeToken: () => "token", hashToken: async () => "hash"},
    localStorage: {setItem() {}, removeItem() {}}, errorMessage(error) { throw error; },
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
  elements["chess-host-plays"].checked = false;
  await elements["chess-create"].events.submit({preventDefault() {}});
  assert.deepEqual(Array.from(calls[1].names), ["Robin", "Sage"]);
  assert.equal(calls[1].hostSlot, null);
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

test("Chess player team cards show five slots per team, preserving order and the active player", async () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const start = source.indexOf("function renderTeams("), end = source.indexOf("function render()", start);
  assert.ok(start >= 0 && end > start);
  function node() {
    return {children: [], className: "", textContent: "",
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); },
      replaceChildren(...children) { this.children = children; },
      setAttribute() {}};
  }
  const container = node();
  const context = {document: {createElement: node}, $: () => container, studio: false,
    current: {slot: 0}, symbols: {w: {p: "W"}, b: {p: "B"}}};
  vm.runInNewContext(source.slice(start, end), context);
  const {createGame, activeSlot, play} = await rules;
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
    }
    state = play(state, activeSlot(state), {type: "move", from: "e2", to: "e4"});
    context.renderTeams(state, activeSlot(state));
    assert.equal(container.children[0].children[1].children.filter(card => card.className.includes("is-current")).length, 0);
    assert.equal(container.children[1].children[1].children.filter(card => card.className.includes("is-current")).length, 1);
    state.phase = "finished";
    context.renderTeams(state, activeSlot(state));
    assert.equal(container.children.flatMap(team => team.children[1].children).filter(card => card.className.includes("is-current")).length, 0);
  }
});

test("Chess invitations use the shared code controls and preserve displayed codes across reloads", async () => {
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
  const storage=new Map([["storybridge.chess.host."+gameId,JSON.stringify([{token:playerToken},{token:connection}])]]);
  const calls=[];
  const context={console,document:{createElement:node},$:()=>container,
    current:{id:gameId,slot:0,state:{phase:"lobby",names:["Host","Fern"]}},
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    common:{makeJoinCode:()=>"ABCDEFGHJK",encryptJoinToken:async()=>({encryptedToken:"encrypted",iv:"iv"}),hashToken:async()=>"hash"},
    rpc:async(name,args)=>calls.push({name,args}),message(){},errorMessage(error){throw error;}};
  vm.runInNewContext(source.slice(start,end),context);
  context.renderInvitations();
  const row=container.children[0], controls=row.children[1];
  assert.equal(controls.children[1].disabled,true);
  await controls.children[2].click();
  assert.equal(calls[0].name,"chess_create_code");
  assert.equal(calls[0].args.p_slot,1);
  assert.equal(controls.children[0].textContent,"ABCDE-FGHJK");
  assert.equal(controls.children[1].disabled,false);
  container=node(); context.renderInvitations();
  assert.equal(container.children[0].children[1].children[0].textContent,"ABCDE-FGHJK");
  assert.equal(container.children[0].children[1].children[1].disabled,false);
});

test("3D picking coordinates and turn angles preserve squares and take the shortest rotation", async () => {
  const {boardPosition,nearestAngle} = await import("../js/chess-scene.mjs");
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

test("AI preparation requests and moderates two images using only the saved theme", async () => {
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
        if(url.endsWith("images/generations")){images++;return Response.json({data:[{b64_json:encoded}]});}
      }
      if(url.endsWith("chess_store_art")){
        const args=JSON.parse(options.body); assert.equal(args.p_base64,encoded);assert.equal(args.p_background,encoded);
        stored=true;return Response.json(null);
      }
      throw new Error("Unexpected request");
    }});
  const result=await handle(request({type:"art",id:gameId}));
  assert.equal(result.status,200);assert.equal(images,2);assert.equal(checks,3);assert.equal(stored,true);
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
  assert.equal((await one("select public.chess_redeem_code($1) as value",[code])).value.status,"ok");
  assert.equal((await one("select public.chess_redeem_code($1) as value",[code])).value.status,"invalid");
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
  await db.query("select public.chess_claim_art($1,$2,$3)",[id,parent,job]);
  await db.query("select public.chess_store_art($1,$2,$3,$4,$4)",[id,parent,job,encoded]);
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  await db.exec("set role anon");
  await assert.rejects(db.query("select public.chess_art($1,$2,$3)",[id,second,connection]),/unavailable/);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[parent]);
  await db.exec("set role authenticated");
  await db.query("select public.chess_approve_art($1,$2)",[id,job]);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  await db.exec("set role anon");
  assert.equal((await one("select public.chess_art($1,$2,$3) as value",[id,second,connection])).value.pieces,encoded);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[parent]);
  await db.exec("set role authenticated");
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
  const cleanup=(await one("select public.chess_host_end_sessions(false) as value")).value;
  assert.deepEqual(cleanup,{story:0,game:0,draw:0,chess:1});
  assert.equal((await one("select public.chess_host_snapshot($1) as value",[activeId])).value.ended,true);
});
