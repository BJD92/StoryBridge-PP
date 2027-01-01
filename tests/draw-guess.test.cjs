const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const vm = require("node:vm");

function studio() {
  class Element {
    constructor(tag = "div") {
      this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.events = {};
      this.value = ""; this.className = ""; this.disabled = false; this.text = "";
      this.classList = {toggle:() => {},add:() => {},remove:() => {}};
    }
    set textContent(value) { this.text = value; this.children = []; }
    get textContent() { return this.text + this.children.map(child=>child.textContent).join(""); }
    append(...children) { children.forEach(child=>this.appendChild(child)); }
    appendChild(child) { child.parentNode = this; this.children.push(child); }
    replaceChildren(...children) { this.children = []; this.append(...children); }
    addEventListener(name,callback) { this.events[name] = callback; }
    setAttribute(name,value) { this[name] = value; }
    reportValidity() { return this.querySelectorAll('input[type="text"]').every(input=>input.value.trim()); }
    querySelectorAll(selectors) {
      const matches = (node,selector) => {
        if (selector.includes(" ")) {
          const [parent,child] = selector.split(" ");
          return matches(node,child) && node.parentNode && matches(node.parentNode,parent);
        }
        if (selector.startsWith(".")) return node.className.split(" ").includes(selector.slice(1));
        if (selector === 'input[type="text"]') return node.tagName === "INPUT" && node.type === "text";
        if (selector.endsWith("[data-slot]")) return node.tagName === selector.split("[")[0].toUpperCase() && node.dataset.slot !== undefined;
        return node.tagName === selector.toUpperCase();
      };
      const descendants = node => node.children.flatMap(child=>[child,...descendants(child)]);
      return descendants(this).filter(node=>selectors.split(",").some(selector=>matches(node,selector.trim())));
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }
  const roots = new Map(), storage = new Map(), copied = [], calls = [], games = [], history = [], preparations = [];
  let failPreparation = false;
  function $(id) {
    for (const root of roots.values()) {
      const find = node => node.id === id ? node : node.children.map(find).find(Boolean);
      const found = find(root); if (found) return found;
    }
    if (id === "guess-host-plays") return null;
    if (!roots.has(id)) { const node = new Element(); node.id = id; roots.set(id,node); }
    return roots.get(id);
  }
  const doc = {getElementById:$,createElement:tag=>new Element(tag),createTextNode:text=>{
    const node = new Element("#text"); node.textContent = text; return node;
  },querySelectorAll:()=>[$("guess-copy-all")]};
  $("guess-player-count").value = "2"; $("guess-audience").value = "children";
  $("guess-subject-source").value = "builtin";
  $("guess-create-form").reportValidity = ()=>$("guess-player-fields").querySelectorAll('input[type="text"]').every(input=>input.value.trim());
  $("guess-copy-all").dataset = {invitationList:"guess-invitations",invitationStatus:"guess-share-status"};
  const common = {
    makeToken:()=>crypto.randomBytes(32).toString("hex"),
    makeJoinCode:()=>["ABCDEFGHJK","LMNPQRSTUV"][calls.filter(call=>call.name==="draw_create_join_code").length % 2],
    hashToken:async token=>crypto.createHash("sha256").update(token).digest("hex"),
    encryptJoinToken:async ()=>({encryptedToken:"ab",iv:"cd"}),friendlyError:text=>text,
  };
  const client = {rpc:async(name,args)=>{
    calls.push({name,args});
    if (["draw_guess_create","draw_guess_create_with_prompts"].includes(name)) {
      if (!games.some(game=>game.id===args.p_session_id)) games.push({id:args.p_session_id,saved_until:null,expires_at:new Date(Date.now()+3600000).toISOString(),
        state:{game:"guess",title:"Draw and Guess",phase:"lobby",players:args.p_players,strokes:[],guesses:[],roundNumber:0,totalRounds:args.p_players.length,
          promptSource:args.p_source || "builtin",subjectPreparation:args.p_source === "ai" ? "needed" : "ready"}});
      return {data:args.p_session_id};
    }
    if (name === "draw_guess_host_snapshot") {
      const game = games.find(game=>game.id===args.p_session_id);
      return {data:{...game,revision:0,checkin:game.state.players.map((_,slot)=>({slot,connected:!!game.connected}))}};
    }
    return {data:null};
  },functions:{invoke:async (_name,{body})=>{
    preparations.push(body);
    if (failPreparation) { failPreparation = false; return {error:{context:Response.json({error:"Subjects unavailable. Recover Last Creation; retries may add charges."})}}; }
    games.find(game=>game.id===body.session).state.subjectPreparation = "ready";
    return {data:{status:"ready"}};
  }},from:()=>({select(){return this;},eq(){return this;},async order(){return {data:games};}})};
  const context = {
    window:{StoryBridge:common,location:{href:"https://example.test/draw-guess-host.html"},history:{replaceState:(_state,_title,url)=>history.push(url)}},
    location:{search:"",pathname:"/draw-guess-host.html",hash:"#codes"},document:doc,localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    navigator:{clipboard:{writeText:async text=>copied.push(text)}},crypto:crypto.webcrypto,URL,URLSearchParams,Response,console,
    adoptSnapshot:(_old,value)=>value,createBoard:()=>({render(){}}),renderScores(){},renderFeed(){},
  };
  context.window.parent = context.window;
  const source = fs.readFileSync(path.join(__dirname,"..","js","draw-guess-host.mjs"),"utf8");
  vm.runInNewContext(source.replace(/^import[^\n]+\n/,"").replace("init().catch(report);","")+
    "\nuser={id:'fixture-host'};client=fixtureClient;globalThis.controls={playerFields,create,render,list,load};",
    Object.assign(context,{fixtureClient:client}));
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"..","js","invitation-share.js"),"utf8"),context);
  return {$,storage,copied,calls,games,history,preparations,failAI:()=>{failPreparation = true;},location:context.location,...context.controls};
}

test("Draw and Guess opens the host tab before redeeming a code and closes it on failure", async () => {
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-guess-host.mjs"),"utf8"),token="ab".repeat(32);
  for(const saved of [null,{mode:"draw",token}]) {
    const tabs=[],activated=[],calls=[],player={host:true,token},context={
      current:{id:"game"},records:()=>[player],
      common:{
        openHostPlayerTab(){const tab={navigate(page){this.destination=page;},close(){this.closed=true;}};tabs.push(tab);return tab;},
        readCodePlayer:()=>saved,activateCodePlayer:player=>activated.push(player),
        normalizeJoinCode:code=>code.replace(/-/g,""),decryptJoinToken:async()=>token
      },
      async createCode(slot){assert.equal(tabs.length,1);assert.equal(slot,0);player.joinCode="ABCDE-FGHJK";},
      async rpc(name,args){calls.push({name,args});return {status:"ok",mode:"draw",encrypted_token:"ab",token_iv:"cd"};},
      navigate(){throw new Error("The studio must not navigate");}
    };
    vm.runInNewContext(source.slice(source.indexOf("async function play()"),source.indexOf("function touch()")),context);
    await context.play();
    assert.equal(tabs[0].destination,"draw-guess-player.html");
    assert.equal(activated[0].token,token);assert.equal(calls.length,saved?0:1);
    if(!saved) assert.equal(calls[0].args.p_code,"ABCDEFGHJK");
    context.common.readCodePlayer=()=>null;
    context.createCode=async()=>{throw new Error("Code unavailable");};
    await assert.rejects(context.play(),/Code unavailable/);
    assert.equal(tabs[1].closed,true);assert.equal(tabs[1].destination,undefined);
  }
});

test("AI creation keeps its private draft on failure and recovers without changing source or issuing early codes", async () => {
  const app = studio(); app.playerFields();
  app.$("guess-name-0").value = "Ada"; app.$("guess-name-1").value = "Pip";
  app.$("guess-subject-source").value = "ai"; app.failAI();
  await assert.rejects(app.create(),/Recover Last Creation; retries may add charges/);
  assert.equal(app.preparations.length,1); assert.equal(app.preparations[0].retry,false);
  assert.equal(app.calls.some(call=>call.name==="draw_create_join_code"),false);
  app.games[0].connected = true; await app.load(app.games[0].id);
  assert.equal(app.$("guess-start").disabled,true);
  app.$("guess-subject-source").value = "builtin";
  await app.create();
  assert.equal(app.games.length,1); assert.equal(app.preparations.length,2); assert.equal(app.preparations[1].retry,true);
  assert.equal(app.preparations[1].session,app.preparations[0].session);
  assert.ok(app.calls.filter(call=>call.name.includes("create_with_prompts")).every(call=>call.args.p_notice==="draw-guess-ai-1"));
  assert.equal(app.storage.has("storybridge.draw-guess-draft"),false);
  assert.equal(app.calls.filter(call=>call.name==="draw_create_join_code").length,2);
  assert.equal(app.$("guess-start").disabled,false);
});

test("Draw and Guess preserves names and the Draw Master choice when the player dropdown changes", () => {
  const app = studio(); app.playerFields();
  app.$("guess-name-0").value = "Ada"; app.$("guess-name-1").value = "Pip";
  app.$("guess-host-plays").checked = false;
  app.$("guess-player-count").value = "3"; app.playerFields();
  assert.equal(app.$("guess-name-0").value,"Ada"); assert.equal(app.$("guess-name-1").value,"Pip");
  assert.equal(app.$("guess-name-2").value,""); assert.equal(app.$("guess-host-plays").checked,false);
  app.$("guess-player-count").value = "2"; app.playerFields();
  assert.equal(app.$("guess-player-fields").querySelectorAll('input[type="text"]').length,2);
  assert.ok(app.$("guess-player-fields").querySelectorAll('input[type="text"]').every(input=>input.required));
  assert.equal(app.$("guess-host-plays").checked,false);
});

test("creating Draw and Guess excludes the host checkbox from names and shares standard player-entry invitations", async () => {
  for (const host of [false,true]) {
    const app = studio(); app.playerFields();
    await app.create(); assert.equal(app.calls.length,0);
    app.$("guess-name-0").value = "Ada"; app.$("guess-name-1").value = "Pip"; app.$("guess-host-plays").checked = host;
    await app.create();
    const created = app.calls.find(call=>call.name==="draw_guess_create").args;
    assert.deepEqual(Array.from(created.p_players,player=>player.name),["Ada","Pip"]);
    assert.deepEqual(Array.from(created.p_players,player=>player.host),[host,false]);
    assert.equal(app.calls.filter(call=>call.name==="draw_create_join_code").length,2);
    assert.equal(app.$("guess-invitations").querySelectorAll(".draw-invitation").length,2);
    assert.equal(app.$("guess-invitations").dataset.expectedCount,"2");
    assert.equal(app.$("guess-invitations").dataset.invitationsOpen,"true");
    await app.$("guess-copy-all").events.click();
    assert.match(app.copied[0],/https:\/\/example\.test\/player\.html\?join=1/);
    assert.match(app.copied[0],/Ada: ABCDE-FGHJK\nPip: LMNPQ-RSTUV/);
    assert.match(app.copied[0],/trusted group/);
    if (host) assert.equal(app.$("guess-play").textContent,"Play As Ada");
    app.location.search = "?session="+app.games[0].id+"&embedded=1";
    await app.load(app.games[0].id);
    assert.deepEqual(app.history,["/draw-guess-host.html?embedded=1#codes"]);
  }
});

test("Draw and Guess keeps prompts private and authoritatively manages strokes, scoring and rounds", {
  skip:!process.env.PGLITE_DIR && "Set PGLITE_DIR to a PGlite package directory",
}, async t => {
  const {PGlite} = require(path.join(process.env.PGLITE_DIR,"dist","index.cjs"));
  const {pgcrypto} = require(path.join(process.env.PGLITE_DIR,"dist","contrib","pgcrypto.cjs"));
  const db = new PGlite({extensions:{pgcrypto}}); t.after(() => db.close());
  const {validSnapshot} = await import("../js/draw-guess.mjs");
  await db.exec(`
    create schema extensions; create schema auth; create schema storage;
    create role anon; create role authenticated; create role service_role bypassrls;
    create extension pgcrypto with schema extensions;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select 'authenticated'::text $$;
    create table auth.users(id uuid primary key default gen_random_uuid(),email text,raw_user_meta_data jsonb);
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
    alter table storage.objects enable row level security;
    grant usage on schema public,extensions,auth to anon,authenticated,service_role;
    create function public.host_is_banned(uuid) returns boolean language sql as $$ select false $$;
    create table public.chess_sessions(id uuid primary key,ended boolean,saved_until timestamptz,expires_at timestamptz);
    create table public.chess_codes(session_id uuid,code_hash text,expires_at timestamptz);
  `);
  for (const name of ["schema","ai","join-codes","finish-adventure","pacing","story-twists","teamwork-challenges",
    "characters","cleanup-sessions","scheduled-cleanup","game-multiplayer","game-setup-upgrade","game-single-active-upgrade",
    "game-long-board-upgrade","game-themed-pieces-upgrade","game-characters-upgrade","game-fixed-tokens-upgrade",
    "game-card-reveal-upgrade","game-code-expiry-upgrade","session-lifecycle-upgrade","draw-mode",
    "personal-idea-length-upgrade","game-preservation","draw-preservation-upgrade","draw-picture-review-upgrade",
    "draw-preparation-recovery-upgrade","draw-guess","draw-guess","draw-guess-ai-subjects","draw-guess-ai-subjects"])
    await db.exec(fs.readFileSync(path.join(__dirname,"..","supabase",name+".sql"),"utf8"));
  const owner = crypto.randomUUID(), other = crypto.randomUUID(), id = crypto.randomUUID();
  const tokens = Array.from({length:3}, () => crypto.randomBytes(32).toString("hex"));
  const connections = tokens.map(() => crypto.randomBytes(32).toString("hex"));
  const hash = value => crypto.createHash("sha256").update(value).digest("hex");
  const players = tokens.map((token, slot) => ({name:`Player ${slot+1}`,host:slot===0,token_hash:hash(token)}));
  const one = async (sql, args = []) => (await db.query(sql,args)).rows[0];
  async function identity(role, user = "") {
    await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
    await db.exec(`set role ${role}`);
  }
  await one("insert into auth.users(id) values($1),($2)",[owner,other]);
  await identity("authenticated",owner);
  await assert.rejects(one("select public.draw_guess_create($1,'children',$2::jsonb,null)",[id,JSON.stringify(players)]),/safety and privacy notice/);
  await one("select public.draw_guess_create($1,'children',$2::jsonb,'draw-guess-1')",[id,JSON.stringify(players)]);
  await one("select public.draw_guess_create($1,'children',$2::jsonb,'draw-guess-1')",[id,JSON.stringify(players)]);
  await assert.rejects(one("select public.draw_guess_create($1,'adult',$2::jsonb,'draw-guess-1')",[id,JSON.stringify(players)]),/do not match/);
  await assert.rejects(one("select public.draw_guess_host_action($1,'start')",[id]),/every player is connected/);
  await assert.rejects(one("select public.draw_save_close($1)",[id]),/cannot be saved/);
  await one("select public.draw_create_join_code($1,1,$2,$3,$4,$5)",
    [id,hash(tokens[1]),hash("ABCDEFGHJK"),"ab".repeat(80),"cd".repeat(12)]);
  await identity("authenticated",other);
  await assert.rejects(one("select public.draw_guess_host_snapshot($1)",[id]),/not found/);
  assert.equal((await db.query("select id from public.draw_sessions where id=$1",[id])).rows.length,0);
  await identity("anon");
  const joined = (await one("select public.redeem_storybridge_join_code('ABCDEFGHJK') as v")).v;
  assert.equal(joined.status,"ok"); assert.equal(joined.mode,"draw");
  assert.equal((await one("select public.redeem_storybridge_join_code('ABCDEFGHJK') as v")).v.status,"invalid");
  for (const table of ["draw_guess_rounds","draw_guess_prompts","draw_guess_guesses","draw_guess_subject_sets","draw_guess_subject_limits"])
    await assert.rejects(one(`select * from public.${table}`),/permission denied/);
  const snapshot = async slot => (await one("select public.draw_guess_player_snapshot($1,$2) as v",[tokens[slot],connections[slot]])).v;
  for (let slot=0; slot<3; slot++) assert.equal((await snapshot(slot)).state.phase,"lobby");
  await assert.rejects(one("select public.draw_guess_player_snapshot($1,$2)",[tokens[0],"d".repeat(64)]),/already in use/);
  await identity("authenticated",owner);
  await one("select public.draw_guess_host_action($1,'start')",[id]);
  const host = (await one("select public.draw_guess_host_snapshot($1) as v",[id])).v;
  const artist = host.state.artist, round = host.state.roundId;
  assert.equal(host.choices,undefined); assert.equal(host.subject,undefined);
  assert.deepEqual([...host.state.turnOrder].sort(),[0,1,2]);
  await identity("anon");
  const own = await snapshot(artist), guessers = [0,1,2].filter(slot => slot!==artist);
  assert.equal(own.choices.length,3);
  for (const slot of guessers) {
    const view = await snapshot(slot);
    assert.equal(view.choices,undefined); assert.equal(view.subject,undefined); assert.equal(view.state.answer,undefined);
    await assert.rejects(one("select public.draw_guess_choose($1,$2,$3,0)",[tokens[slot],connections[slot],round]),/current artist/);
  }
  await assert.rejects(one("select public.draw_guess_choose($1,$2,$3,3)",[tokens[artist],connections[artist],round]),/three subjects/);
  await one("select public.draw_guess_choose($1,$2,$3,0)",[tokens[artist],connections[artist],round]);
  const subject = (await snapshot(artist)).subject;
  await identity("authenticated",owner);
  const drawingHost = (await one("select public.draw_guess_host_snapshot($1) as v",[id])).v;
  assert.equal(drawingHost.subject,undefined); assert.equal(drawingHost.state.answer,undefined);
  assert.equal(validSnapshot({...drawingHost,subject},"host"),false);
  await identity("anon");
  await assert.rejects(one("select public.draw_guess_choose($1,$2,$3,1)",[tokens[artist],connections[artist],round]),/already been chosen/);
  const stroke = {id:crypto.randomUUID(),colour:"#1e88e5",width:6,points:[[0,0],[1000,650]]};
  const sendStroke = value => one("select public.draw_guess_stroke($1,$2,$3,$4::jsonb)",[tokens[artist],connections[artist],round,JSON.stringify(value)]);
  await sendStroke(stroke); await sendStroke(stroke);
  assert.equal((await snapshot(guessers[0])).state.strokes.length,1);
  await assert.rejects(sendStroke({...stroke,width:12}),/stroke changed/);
  for (const invalid of [{...stroke,id:crypto.randomUUID(),width:"6"},{...stroke,id:crypto.randomUUID(),points:[[1001,0]]},
    {...stroke,id:crypto.randomUUID(),points:[["10",20]]},{...stroke,id:crypto.randomUUID(),points:[[0,0,0]]},
    {...stroke,id:crypto.randomUUID(),points:Array.from({length:201},()=>[1,1])}])
    await assert.rejects(sendStroke(invalid),/Invalid drawing|outside/);
  await assert.rejects(one("select public.draw_guess_stroke($1,$2,$3,$4::jsonb)",[tokens[guessers[0]],connections[guessers[0]],round,JSON.stringify(stroke)]),/current artist/);
  await one("select public.draw_guess_edit($1,$2,$3,'undo')",[tokens[artist],connections[artist],round]);
  assert.equal((await snapshot(artist)).state.strokes.length,0);
  await sendStroke({...stroke,id:crypto.randomUUID()});
  await one("select public.draw_guess_edit($1,$2,$3,'clear')",[tokens[artist],connections[artist],round]);
  assert.equal((await snapshot(artist)).state.strokes.length,0);
  await db.exec("reset role");
  const fullCanvas = Array.from({length:250},()=>({...stroke,id:crypto.randomUUID(),points:[[1,1]]}));
  await one("update public.draw_sessions set state=jsonb_set(state,'{strokes}',$2::jsonb) where id=$1",[id,JSON.stringify(fullCanvas)]);
  await identity("anon");
  await assert.rejects(sendStroke({...stroke,id:crypto.randomUUID()}),/250 strokes/);
  await one("select public.draw_guess_edit($1,$2,$3,'undo')",[tokens[artist],connections[artist],round]);
  await sendStroke({...stroke,id:crypto.randomUUID()});
  assert.equal((await snapshot(artist)).state.strokes.length,250);
  await one("select public.draw_guess_edit($1,$2,$3,'clear')",[tokens[artist],connections[artist],round]);
  const before = await snapshot(guessers[0]);
  const unchanged = (await one("select public.draw_guess_player_snapshot($1,$2,$3) as v",
    [tokens[guessers[0]],connections[guessers[0]],before.revision])).v;
  assert.equal(unchanged.unchanged,true); assert.equal(unchanged.state,undefined);
  await assert.rejects(one("select public.draw_guess_claim($1,$2,$3,'cat',$4)",[tokens[guessers[0]],connections[guessers[0]],round,crypto.randomUUID()]),/permission denied/);
  await db.exec("reset role");
  const burst = (await db.query(`insert into public.draw_guess_guesses(id,round_id,player_id,slot,body,body_hash,connection_hash,status,created_at)
    select gen_random_uuid(),$1,(select id from public.draw_players where session_id=$2 and slot=$3),$3,'buffer',$4,$4,'blocked',
      clock_timestamp()-interval '2 seconds' from generate_series(1,15) returning id`,[round,id,guessers[0],hash("buffer")])).rows.map(row=>row.id);
  await identity("service_role");
  await assert.rejects(one("select public.draw_guess_claim($1,$2,$3,'cat',$4)",
    [tokens[guessers[0]],connections[guessers[0]],round,crypto.randomUUID()]),/Too many guesses/);
  await db.exec("reset role");
  await one("delete from public.draw_guess_guesses where id=any($1::uuid[])",[burst]);
  await identity("service_role");
  async function claim(slot, body) {
    const request = crypto.randomUUID();
    const value = (await one("select public.draw_guess_claim($1,$2,$3,$4,$5) as v",[tokens[slot],connections[slot],round,body,request])).v;
    return {request,key:value.claim,body,slot};
  }
  const finish = async (entry, allowed = true) => (await one("select public.draw_guess_finish($1,$2,$3) as v",[entry.request,entry.key,allowed])).v;
  const blocked = await claim(guessers[0],"A blocked example");
  assert.equal((await finish(blocked,false)).status,"blocked");
  await db.exec("reset role");
  await one("update public.draw_guess_guesses set created_at=created_at-interval '2 seconds' where id=$1",[blocked.request]);
  await identity("service_role");
  const hidden = await claim(guessers[0],`I think it is ${subject}`);
  assert.equal((await finish(hidden)).status,"incorrect");
  await identity("anon");
  const feed = (await snapshot(guessers[1])).state.guesses;
  assert.equal(feed.length,1); assert.equal(feed[0].text,"[guess hidden]");
  await db.exec("reset role");
  await one("update public.draw_guess_guesses set created_at=created_at-interval '2 seconds' where id=$1",[hidden.request]);
  await identity("service_role");
  const first = await claim(guessers[0],`The ${subject.toUpperCase()}!`);
  await assert.rejects(claim(guessers[0],"Another guess"),/wait before guessing/);
  await db.exec("reset role");
  await one("update public.draw_guess_rounds set started_at=clock_timestamp()-interval '20 seconds' where id=$1",[round]);
  await one("update public.draw_guess_guesses set created_at=(select started_at+interval '20 seconds' from public.draw_guess_rounds where id=$2) where id=$1",[first.request,round]);
  await identity("service_role");
  const result = await finish(first);
  assert.deepEqual(result,{status:"correct",points:900});
  assert.deepEqual(await finish(first),result);
  const retry = (await one("select public.draw_guess_claim($1,$2,$3,$4,$5) as v",
    [tokens[first.slot],connections[first.slot],round,first.body,first.request])).v;
  assert.deepEqual(retry,result);
  await assert.rejects(claim(first.slot,subject),/already guessed correctly/);
  await identity("anon");
  const waiting = await snapshot(guessers[1]);
  assert.equal(waiting.state.phase,"drawing"); assert.equal(waiting.state.answer,undefined);
  assert.equal(waiting.subject,undefined); assert.equal(waiting.state.guesses.find(g=>g.correct).text,null);
  assert.equal(waiting.state.players[artist].points,100); assert.equal(waiting.state.players[first.slot].points,900);
  assert.equal(validSnapshot(waiting),true);
  assert.equal(validSnapshot({...waiting,choices:["Cat","Tree","Dog"]}),false);
  assert.equal(validSnapshot({...waiting,subject}),false);
  assert.equal(validSnapshot({...waiting,state:{...waiting.state,answer:subject}}),false);
  await db.exec("reset role");
  await db.query(`insert into public.draw_guess_guesses(id,round_id,player_id,slot,body,body_hash,connection_hash,status,created_at)
    select gen_random_uuid(),$1,(select id from public.draw_players where session_id=$2 and slot=$3),$3,'Old guess',$4,$4,'incorrect',
      clock_timestamp()-interval '2 minutes' from generate_series(1,61)`,[round,id,guessers[1],hash("Old guess")]);
  await identity("anon");
  const bounded = await snapshot(guessers[1]);
  assert.equal(bounded.state.guesses.filter(guess=>!guess.correct).length,60);
  assert.equal(bounded.state.guesses.find(guess=>guess.id===first.request).text,null);
  await identity("service_role");
  const disconnected = await claim(guessers[1],subject);
  await db.exec("reset role");
  await one("update public.draw_players set connection_hash=null,connection_expires_at=null where session_id=$1 and slot=$2",[id,guessers[1]]);
  await identity("service_role");
  assert.equal((await finish(disconnected)).status,"expired");
  await identity("anon"); await snapshot(guessers[1]);
  await db.exec("reset role");
  await one("update public.draw_guess_guesses set created_at=created_at-interval '2 seconds' where id=$1",[disconnected.request]);
  await identity("service_role");
  const last = await claim(guessers[1],subject.toLowerCase());
  await db.exec("reset role");
  await one("update public.draw_guess_guesses set created_at=(select started_at+interval '300 seconds' from public.draw_guess_rounds where id=$2) where id=$1",[last.request,round]);
  await identity("service_role");
  assert.equal((await finish(last)).points,100);
  await identity("anon");
  const revealed = await snapshot(guessers[1]);
  assert.equal(revealed.state.phase,"reveal"); assert.equal(revealed.state.answer,subject);
  assert.equal(revealed.state.players[artist].points,200);
  assert.equal(validSnapshot(revealed),true);
  await identity("authenticated",owner);
  await one("select public.draw_guess_host_action($1,'next',$2)",[id,round]);
  const second = (await one("select public.draw_guess_host_snapshot($1) as v",[id])).v;
  assert.equal(second.state.roundNumber,2); assert.notEqual(second.state.artist,artist);
  assert.equal(second.state.answer,undefined); assert.deepEqual(second.state.guesses,[]);
  await identity("anon");
  assert.ok(!(await snapshot(second.state.artist)).choices.includes(subject));
  await identity("authenticated",owner);
  await assert.rejects(one("select public.draw_guess_host_action($1,'reveal',$2)",[id,round]),/round changed/);
  await one("select public.draw_guess_host_action($1,'reveal',$2)",[id,second.state.roundId]);
  await one("select public.draw_guess_host_action($1,'next',$2)",[id,second.state.roundId]);
  const third = (await one("select public.draw_guess_host_snapshot($1) as v",[id])).v;
  await one("select public.draw_guess_host_action($1,'reveal',$2)",[id,third.state.roundId]);
  await one("select public.draw_guess_host_action($1,'next',$2)",[id,third.state.roundId]);
  assert.equal((await one("select public.draw_guess_host_snapshot($1) as v",[id])).v.state.phase,"finished");
  await one("select public.draw_guess_host_action($1,'end')",[id]);
  await db.exec("reset role");
  assert.equal((await one("select count(*)::integer as n from public.draw_guess_rounds where session_id=$1",[id])).n,0);
  assert.equal((await one("select state->'strokes' as v from public.draw_sessions where id=$1",[id])).v.length,0);
  const aiID=crypto.randomUUID(), aiTokens=tokens.map(()=>crypto.randomBytes(32).toString("hex")),
    aiConnections=aiTokens.map(()=>crypto.randomBytes(32).toString("hex")),
    aiPlayers=aiTokens.map((token,slot)=>({name:`AI Player ${slot+1}`,host:slot===0,token_hash:hash(token)}));
  await identity("authenticated",owner);
  await one("select public.draw_guess_create_with_prompts($1,'children',$2::jsonb,'draw-guess-ai-1','ai')",[aiID,JSON.stringify(aiPlayers)]);
  await assert.rejects(one("select public.draw_guess_claim_subjects($1,$2,false)",[aiID,owner]),/permission denied/);
  await assert.rejects(one("select subjects from public.draw_guess_subject_sets"),/permission denied/);
  await identity("service_role");
  await assert.rejects(one("select public.draw_guess_claim_subjects($1,$2,false)",[aiID,other]),/cannot prepare/);
  const aiClaim=(await one("select public.draw_guess_claim_subjects($1,$2,false) as v",[aiID,owner])).v;
  assert.equal(aiClaim.rounds,3); assert.equal(aiClaim.audience,"children");
  assert.deepEqual((await one("select public.draw_guess_claim_subjects($1,$2,true) as v",[aiID,owner])).v,{status:"pending"});
  assert.equal((await one("select attempts from public.draw_guess_subject_limits where parent_id=$1",[owner])).attempts,1);
  await one("select public.draw_guess_fail_subjects($1,$2)",[aiID,aiClaim.claim]);
  await assert.rejects(one("select public.draw_guess_claim_subjects($1,$2,false)",[aiID,owner]),/Recover Last Creation/);
  const aiRetry=(await one("select public.draw_guess_claim_subjects($1,$2,true) as v",[aiID,owner])).v;
  const subjects=["Moon buggy","Flower pot","Rain boot","Paper crane","Toy robot","Fruit basket","Garden shed","Lunch box","Bubble wand"]
    .map(label=>({label,aliases:label==="Moon buggy" ? ["moon buggy","lunar rover"] : [label.toLowerCase()]}));
  const sets=[subjects.slice(0,3),subjects.slice(3,6),subjects.slice(6,9)];
  await assert.rejects(one("select public.draw_guess_store_subjects($1,$2,$3::jsonb)",[aiID,aiClaim.claim,JSON.stringify(sets)]),/expired/);
  await assert.rejects(one("select public.draw_guess_store_subjects($1,$2,'{}')",[aiID,aiRetry.claim]),/Invalid generated/);
  await assert.rejects(one("select public.draw_guess_store_subjects($1,$2,$3::jsonb)",[aiID,aiRetry.claim,JSON.stringify([sets[0],sets[0],sets[2]])]),/Invalid generated/);
  await identity("anon");
  for (let slot=0;slot<3;slot++) await snapshotAI(slot);
  await identity("authenticated",owner);
  await assert.rejects(one("select public.draw_guess_host_action($1,'start')",[aiID]),/Prepare AI subjects/);
  await identity("service_role");
  assert.deepEqual((await one("select public.draw_guess_store_subjects($1,$2,$3::jsonb) as v",[aiID,aiRetry.claim,JSON.stringify(sets)])).v,{status:"ready"});
  assert.deepEqual((await one("select public.draw_guess_claim_subjects($1,$2,true) as v",[aiID,owner])).v,{status:"ready"});
  assert.equal((await one("select attempts from public.draw_guess_subject_limits where parent_id=$1",[owner])).attempts,2);
  await identity("authenticated",owner);
  await one("select public.draw_guess_host_action($1,'start')",[aiID]);
  let aiHost=(await one("select public.draw_guess_host_snapshot($1) as v",[aiID])).v;
  await db.exec("reset role");
  await one("update public.draw_guess_rounds set artist=1 where id=$1",[aiHost.state.roundId]);
  await one("update public.draw_sessions set state=state||'{\"artist\":1,\"turnOrder\":[1,0,2]}'::jsonb where id=$1",[aiID]);
  await identity("anon");
  assert.deepEqual((await snapshotAI(1)).choices,sets[0].map(subject=>subject.label));
  assert.equal((await snapshotAI(0)).choices,undefined);
  await one("select public.draw_guess_choose($1,$2,$3,0)",[aiTokens[1],aiConnections[1],aiHost.state.roundId]);
  assert.equal((await snapshotAI(1)).subject,"Moon buggy");
  assert.equal((await snapshotAI(0)).subject,undefined);
  await identity("authenticated",owner);
  aiHost=(await one("select public.draw_guess_host_snapshot($1) as v",[aiID])).v;
  assert.equal(aiHost.subject,undefined); assert.equal(aiHost.choices,undefined); assert.equal(aiHost.state.answer,undefined);
  await assert.rejects(one("select state from public.draw_host_session($1)",[aiID]),/permission denied/);
  assert.equal((await one("select state from public.draw_sessions where id=$1",[aiID])).state.answer,undefined);
  await identity("service_role");
  const hiddenAI=crypto.randomUUID();
  const hClaim=(await one("select public.draw_guess_claim($1,$2,$3,'I think lunar rover',$4) as v",[aiTokens[0],aiConnections[0],aiHost.state.roundId,hiddenAI])).v;
  await one("select public.draw_guess_finish($1,$2,true)",[hiddenAI,hClaim.claim]);
  await identity("anon");
  assert.equal((await snapshotAI(2)).state.guesses[0].text,"[guess hidden]");
  await db.exec("reset role");
  await one("update public.draw_guess_guesses set created_at=created_at-interval '2 seconds' where id=$1",[hiddenAI]);
  await identity("service_role");
  const correctAI=crypto.randomUUID();
  const cClaim=(await one("select public.draw_guess_claim($1,$2,$3,'Lunar rover',$4) as v",[aiTokens[0],aiConnections[0],aiHost.state.roundId,correctAI])).v;
  assert.equal((await one("select public.draw_guess_finish($1,$2,true) as v",[correctAI,cClaim.claim])).v.status,"correct");
  await identity("authenticated",owner);
  await one("select public.draw_guess_host_action($1,'reveal',$2)",[aiID,aiHost.state.roundId]);
  assert.equal((await one("select public.draw_guess_host_snapshot($1) as v",[aiID])).v.state.answer,"Moon buggy");
  await one("select public.draw_guess_host_action($1,'next',$2)",[aiID,aiHost.state.roundId]);
  assert.deepEqual((await snapshotAI(0)).choices,sets[1].map(subject=>subject.label));
  await one("select public.draw_guess_host_action($1,'end')",[aiID]);
  await db.exec("reset role");
  assert.equal((await one("select count(*)::integer as n from public.draw_guess_subject_sets where session_id=$1",[aiID])).n,0);
  const spectatorID=crypto.randomUUID(), spectatorTokens=aiTokens.map(()=>crypto.randomBytes(32).toString("hex")),
    spectatorPlayers=spectatorTokens.map((token,slot)=>({name:`Player ${slot+1}`,host:false,token_hash:hash(token)}));
  await identity("authenticated",owner);
  await one("select public.draw_guess_create($1,'children',$2::jsonb,'draw-guess-1')",[spectatorID,JSON.stringify(spectatorPlayers)]);
  for (let slot=0;slot<3;slot++) await one("select public.draw_guess_player_snapshot($1,$2)",[spectatorTokens[slot],aiConnections[slot]]);
  await one("select public.draw_guess_host_action($1,'start')",[spectatorID]);
  const spectator=(await one("select public.draw_guess_host_snapshot($1) as v",[spectatorID])).v;
  assert.equal(spectator.choices,undefined);
  const artistView=(await one("select public.draw_guess_player_snapshot($1,$2) as v",[spectatorTokens[spectator.state.artist],aiConnections[spectator.state.artist]])).v;
  await one("select public.draw_guess_choose($1,$2,$3,0)",[spectatorTokens[spectator.state.artist],aiConnections[spectator.state.artist],spectator.state.roundId]);
  const spectatorDrawing=(await one("select public.draw_guess_host_snapshot($1) as v",[spectatorID])).v;
  assert.equal(spectatorDrawing.subject,artistView.choices[0]); assert.equal(validSnapshot(spectatorDrawing,"host"),true);
  await one("select public.draw_guess_host_action($1,'end')",[spectatorID]);
  const quotaID=crypto.randomUUID(), quotaPlayers=spectatorPlayers.map(player=>({...player,token_hash:hash(crypto.randomUUID())}));
  await one("select public.draw_guess_create_with_prompts($1,'adult',$2::jsonb,'draw-guess-ai-1','ai')",[quotaID,JSON.stringify(quotaPlayers)]);
  await db.exec("reset role");
  await one("update public.draw_guess_subject_limits set attempts=6 where parent_id=$1",[owner]);
  await identity("service_role");
  await assert.rejects(one("select public.draw_guess_claim_subjects($1,$2,false)",[quotaID,owner]),/Wait an hour/);
  await db.exec("reset role");
  await one("update public.draw_guess_subject_limits set window_started_at=clock_timestamp()-interval '61 minutes' where parent_id=$1",[owner]);
  await identity("service_role");
  const quotaClaim=(await one("select public.draw_guess_claim_subjects($1,$2,false) as v",[quotaID,owner])).v;
  assert.equal(quotaClaim.audience,"adult");
  assert.equal((await one("select attempts from public.draw_guess_subject_limits where parent_id=$1",[owner])).attempts,1);
  await db.exec("reset role");
  await one("update public.draw_guess_subject_sets set claim_until=clock_timestamp()-interval '1 second' where session_id=$1",[quotaID]);
  await identity("service_role");
  await assert.rejects(one("select public.draw_guess_claim_subjects($1,$2,false)",[quotaID,owner]),/Recover Last Creation/);
  const reclaimed=(await one("select public.draw_guess_claim_subjects($1,$2,true) as v",[quotaID,owner])).v;
  assert.notEqual(reclaimed.claim,quotaClaim.claim);
  await one("select public.draw_guess_fail_subjects($1,$2)",[quotaID,quotaClaim.claim]);
  assert.deepEqual((await one("select public.draw_guess_claim_subjects($1,$2,true) as v",[quotaID,owner])).v,{status:"pending"});
  await identity("authenticated",owner);
  await one("select public.draw_guess_host_action($1,'end')",[quotaID]);
  async function snapshotAI(slot) {
    return (await one("select public.draw_guess_player_snapshot($1,$2) as v",[aiTokens[slot],aiConnections[slot]])).v;
  }
  await identity("authenticated",owner);
  const colour = crypto.randomUUID();
  const colourPlayers = players.map(player => ({...player,token_hash:hash(crypto.randomUUID())}));
  await one("select public.draw_create($1,'A garden','children',4,$2::jsonb)",[colour,JSON.stringify(colourPlayers)]);
  assert.equal((await one("select state->>'phase' as v from public.draw_sessions where id=$1",[colour])).v,"setup");
  await assert.rejects(one("select public.draw_guess_host_snapshot($1)",[colour]),/Colour by Numbers/);
  await one("select public.draw_save_close($1)",[colour]);
  assert.ok((await one("select saved_until from public.draw_sessions where id=$1",[colour])).saved_until);
});

test("guess safety precedes delivery, fails closed and does not remoderate completed retries", async t => {
  const {createGuessHandler} = await import("../supabase/functions/draw-guess/handler.mjs");
  t.mock.method(console,"error",()=>{});
  for (const scenario of ["allowed","blocked","malformed","offline","denied","retry","large"]) {
    const calls = [], id = crypto.randomUUID();
    const handler = createGuessHandler({url:"https://example.test",serviceKey:"service",openAIKey:"key",
      fetchImpl:async (url,init) => {
        calls.push({url,body:JSON.parse(init.body)});
        if (url.endsWith("draw_guess_claim")) return scenario==="denied" ? Response.json({message:"You cannot guess in this round"},{status:400}) :
          Response.json(scenario==="retry" ? {status:"correct",points:900} : {status:"claimed",claim:id});
        if (url.endsWith("moderations")) {
          if (scenario==="offline") throw new Error("Offline");
          if (scenario==="malformed") return Response.json({results:[{flagged:false,categories:{}}]});
          const categories = {"sexual":scenario==="blocked","sexual/minors":false,"violence":false,"harassment":false,"hate":false,"self-harm":false};
          return Response.json({results:[{flagged:scenario==="blocked",categories}]});
        }
        assert.ok(url.endsWith("draw_guess_finish"));
        return Response.json({status:scenario==="blocked" ? "blocked" : "incorrect",points:0});
      }});
    const response = await handler(new Request("https://example.test",{method:"POST",body:JSON.stringify({
      token:"a".repeat(64),connection:"b".repeat(64),round:id,requestId:id,text:scenario==="large" ? "x".repeat(3000) : "A guess",
    })}));
    assert.equal(response.status,{allowed:200,blocked:200,malformed:503,offline:503,denied:409,retry:200,large:413}[scenario]);
    assert.equal(calls.some(call=>call.url.endsWith("draw_guess_finish")),["allowed","blocked"].includes(scenario));
    assert.equal(calls.some(call=>call.url.endsWith("moderations")),!["denied","retry","large"].includes(scenario));
    if (scenario==="blocked") assert.equal(calls.at(-1).body.p_allowed,false);
  }
});

test("AI subjects authorize before generation, never expose choices to the host, and fail without automatic retries", async t => {
  const {createGuessHandler}=await import("../supabase/functions/draw-guess/handler.mjs");
  const {validateSubjects}=await import("../supabase/functions/draw-guess/subjects.mjs");
  t.mock.method(console,"error",()=>{});
  const output={rounds:[{subjects:[{label:"Moon buggy",aliases:["Lunar rover"]},{label:"Flower pot",aliases:[]},{label:"Rain boot",aliases:[]}]},
    {subjects:[{label:"Paper crane",aliases:[]},{label:"Toy robot",aliases:[]},{label:"Fruit basket",aliases:[]}]}]};
  const normal=validateSubjects(output,2);
  assert.deepEqual(normal[0][0].aliases,["moon buggy","lunar rover"]);
  assert.throws(()=>validateSubjects(output,3),/could not be prepared/);
  const maximum={rounds:Array.from({length:10},(_,round)=>({subjects:Array.from({length:3},(_,index)=>({
    label:"Object "+String.fromCharCode(65+round)+String.fromCharCode(65+index),aliases:[],
  }))}))};
  assert.equal(validateSubjects(maximum,10).flat().length,30);
  const overlapping=structuredClone(output); overlapping.rounds[1].subjects[0].aliases=["Lunar rover"];
  assert.throws(()=>validateSubjects(overlapping,2),/could not be prepared/);
  const tooLong=structuredClone(output); tooLong.rounds[0].subjects[0].label="a".repeat(33);
  assert.throws(()=>validateSubjects(tooLong,2),/could not be prepared/);
  for (const scenario of ["allowed","adult","noauth","invalidauth","denied","pending","ready","unsafe","malformed","duplicates","offline","safetyoffline","storefailed"]) {
    const calls=[], session=crypto.randomUUID(), actor=crypto.randomUUID(), claim=crypto.randomUUID();
    const handler=createGuessHandler({url:"https://example.test",serviceKey:"service",anonKey:"anon",openAIKey:"key",textModel:"fixture-model",
      fetchImpl:async(url,init)=>{
        const body=init.body ? JSON.parse(init.body) : null; calls.push({url,body});
        if (url.endsWith("/auth/v1/user")) return Response.json({id:actor},{status:scenario==="invalidauth" ? 401 : 200});
        if (url.endsWith("draw_guess_claim_subjects")) {
          assert.equal(body.p_actor,actor);
          return scenario==="denied" ? Response.json({message:"You cannot prepare subjects for this game"},{status:400}) :
            Response.json(["pending","ready"].includes(scenario) ? {status:scenario} :
              {status:"claimed",claim,rounds:2,audience:scenario==="adult" ? "adult" : "children"});
        }
        if (url.endsWith("chat/completions")) {
          assert.equal(body.response_format.json_schema.strict,true); assert.equal(body.model,"fixture-model");
          assert.equal(body.response_format.json_schema.schema.properties.rounds.minItems,2);
          assert.equal(body.response_format.json_schema.schema.properties.rounds.maxItems,2);
          assert.deepEqual(JSON.parse(body.messages[1].content),{audience:scenario==="adult" ? "Adults aged 16+" : "Children aged 5-15",rounds:2,subjectsPerRound:3});
          assert.equal(JSON.stringify(body).includes(session),false); assert.equal(JSON.stringify(body).includes(actor),false);
          if (scenario==="offline") throw new Error("Offline");
          return Response.json({choices:[{message:{content:scenario==="malformed" ? "{}" :
            JSON.stringify(scenario==="duplicates" ? overlapping : output)}}]});
        }
        if (url.endsWith("moderations")) {
          if (scenario==="safetyoffline") throw new Error("Offline");
          const categories={"sexual":scenario==="unsafe","sexual/minors":false,"violence":false,"harassment":false,"hate":false,"self-harm":false};
          return Response.json({results:[{flagged:scenario==="unsafe",categories}]});
        }
        if (url.endsWith("draw_guess_store_subjects")) {
          assert.deepEqual(body.p_subjects,normal); assert.equal(body.p_claim,claim);
          return scenario==="storefailed" ? Response.json({message:"Subject preparation expired. Check the game before retrying"},{status:400}) :
            Response.json({status:"ready"});
        }
        assert.ok(url.endsWith("draw_guess_fail_subjects")); return Response.json({status:"failed"});
      }});
    const response=await handler(new Request("https://example.test",{method:"POST",
      headers:scenario==="noauth" ? {} : {Authorization:"Bearer fixture-host"},
      body:JSON.stringify({action:"prepare-subjects",session,retry:false})}));
    assert.equal(response.status,{allowed:200,adult:200,noauth:401,invalidauth:401,denied:409,pending:409,ready:200,
      unsafe:503,malformed:503,duplicates:503,offline:503,safetyoffline:503,storefailed:409}[scenario],scenario);
    const paid=calls.filter(call=>call.url.endsWith("chat/completions"));
    assert.equal(paid.length,["noauth","invalidauth","denied","pending","ready"].includes(scenario) ? 0 : 1);
    assert.equal(calls.some(call=>call.url.endsWith("draw_guess_fail_subjects")),
      ["unsafe","malformed","duplicates","offline","safetyoffline","storefailed"].includes(scenario));
    if (response.ok) assert.deepEqual(await response.json(),{status:"ready"});
  }
});

test("freehand input supports scaled touch and mouse strokes, read-only guessers and bounded paths", async () => {
  const {createBoard,drawingRect,samplePoints,validStroke} = await import("../js/draw-guess.mjs");
  const handlers = new Map(), captured = new Set(), sent = [], errors = [];
  const ctx = {beginPath(){},moveTo(){},lineTo(){},stroke(){},arc(){},fill(){},fillRect(){}};
  const canvas = {getContext:()=>ctx,classList:{toggle(){}},addEventListener:(name,fn)=>handlers.set(name,fn),
    getBoundingClientRect:()=>({left:10,top:20,width:500,height:325}),
    setPointerCapture:id=>captured.add(id),hasPointerCapture:id=>captured.has(id),releasePointerCapture:id=>captured.delete(id)};
  const board = createBoard(canvas,stroke=>sent.push(stroke),error=>errors.push(error));
  const event = (x,y,extra={}) => ({clientX:x,clientY:y,pointerId:1,button:0,isPrimary:true,preventDefault(){},...extra});
  handlers.get("pointerdown")(event(10,20)); handlers.get("pointerup")(event(510,345));
  assert.equal(sent.length,0);
  board.setEnabled(true); board.setTool("#1e88e5",12);
  handlers.get("pointerdown")(event(10,20,{pointerType:"touch"}));
  handlers.get("pointerdown")(event(20,30,{pointerId:2,isPrimary:false}));
  handlers.get("pointermove")(event(260,182.5)); handlers.get("pointerup")(event(510,345));
  assert.deepEqual(sent[0].points,[[0,0],[500,325],[1000,650]]);
  assert.equal(validStroke(sent[0]),true); assert.equal(sent[0].width,12); assert.equal(errors.length,0);
  handlers.get("pointerdown")(event(260,182.5)); handlers.get("pointercancel")(event(260,182.5));
  assert.equal(sent[1].points.length,1);
  const points = Array.from({length:2000},(_,index)=>[index%1000,index%650]), sampled = samplePoints(points);
  assert.equal(sampled.length,200); assert.deepEqual(sampled[0],points[0]); assert.deepEqual(sampled.at(-1),points.at(-1));
  assert.throws(()=>board.setTool("invalid",12),/valid pen/);
  canvas.getBoundingClientRect = ()=>({left:10,top:20,width:500,height:500});
  assert.deepEqual(drawingRect(canvas.getBoundingClientRect()),{left:10,top:107.5,width:500,height:325});
  handlers.get("pointerdown")(event(20,30)); handlers.get("pointerup")(event(20,30));
  assert.equal(sent.length,2);
  handlers.get("pointerdown")(event(10,107.5)); handlers.get("pointerup")(event(510,432.5));
  assert.deepEqual(sent[2].points,[[0,0],[1000,650]]);
});
