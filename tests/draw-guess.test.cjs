const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");

test("Draw and Guess keeps prompts private and authoritatively manages strokes, scoring and rounds", {
  skip:!process.env.PGLITE_DIR && "Set PGLITE_DIR to a PGlite package directory",
}, async t => {
  const {PGlite} = require(path.join(process.env.PGLITE_DIR,"dist","index.cjs"));
  const {pgcrypto} = require(path.join(process.env.PGLITE_DIR,"dist","contrib","pgcrypto.cjs"));
  const db = new PGlite({extensions:{pgcrypto}}); t.after(() => db.close());
  await db.exec(`
    create schema extensions; create schema auth; create schema storage;
    create role anon; create role authenticated; create role service_role;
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
    "draw-preparation-recovery-upgrade","draw-guess","draw-guess"])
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
  for (const table of ["draw_guess_rounds","draw_guess_prompts","draw_guess_guesses"])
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
  const {validSnapshot} = await import("../js/draw-guess.mjs");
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
