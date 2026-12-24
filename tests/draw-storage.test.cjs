const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");

test("Draw sessions preserve private codes, isolated hosts, authoritative turns and save/reactivate progress",{
  skip:!process.env.PGLITE_DIR&&"Set PGLITE_DIR to a PGlite package directory",
},async t=>{
  const {PGlite}=require(path.join(process.env.PGLITE_DIR,"dist","index.cjs"));
  const {pgcrypto}=require(path.join(process.env.PGLITE_DIR,"dist","contrib","pgcrypto.cjs"));
  const db=new PGlite({extensions:{pgcrypto}});t.after(()=>db.close());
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
  `);
  for(const name of ["schema","ai","join-codes","finish-adventure","pacing","story-twists","teamwork-challenges",
    "characters","cleanup-sessions","scheduled-cleanup","game-multiplayer","game-setup-upgrade","game-single-active-upgrade",
    "game-long-board-upgrade","game-themed-pieces-upgrade","game-characters-upgrade","game-fixed-tokens-upgrade",
    "game-card-reveal-upgrade","game-code-expiry-upgrade","session-lifecycle-upgrade","draw-mode","draw-mode"]) {
    let sql=fs.readFileSync(path.join(__dirname,"..","supabase",name+".sql"),"utf8");
    if(name==="schema"||name==="draw-mode")sql=sql.replace(/between 1 and 4000/g,"between 1 and 400");
    await db.exec(sql);
  }
  const pictureReviewUpgrade=fs.readFileSync(path.join(__dirname,"..","supabase","draw-picture-review-upgrade.sql"),"utf8");
  await db.exec(pictureReviewUpgrade);await db.exec(pictureReviewUpgrade);
  const owner=crypto.randomUUID(),other=crypto.randomUUID(),limitOwner=crypto.randomUUID();
  await db.query("insert into auth.users(id) values($1),($2),($3)",[owner,other,limitOwner]);
  const token=()=>crypto.randomBytes(32).toString("hex"),hash=x=>crypto.createHash("sha256").update(x).digest("hex");
  async function identity(role,user){await db.exec("reset role");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user||""]);await db.exec(`set role ${role}`);}
  async function one(sql,args=[]){return (await db.query(sql,args)).rows[0];}
  const idea="x".repeat(4000),storyIdForLimit=crypto.randomUUID(),drawIdForLimit=crypto.randomUUID();
  const limitPlayers=[0,1].map(i=>({name:`Limit ${i}`,host:i===0,token_hash:hash(token())}));
  const storyInsert=`insert into public.adventure_sessions(id,parent_id,child_token_hash,hero,concept,tone)
    values($1,$2,$3,'River',$4,'wonder')`;
  await assert.rejects(one(storyInsert,[storyIdForLimit,limitOwner,hash(token()),idea]),/check constraint/);
  await identity("authenticated",limitOwner);
  await assert.rejects(one("select public.draw_create($1,$2,'children',4,$3::jsonb)",
    [drawIdForLimit,idea,JSON.stringify(limitPlayers)]),/Invalid drawing setup/);
  await db.exec("reset role");
  const upgrade=fs.readFileSync(path.join(__dirname,"..","supabase","personal-idea-length-upgrade.sql"),"utf8");
  await db.exec(upgrade);await db.exec(upgrade);
  await one(storyInsert,[storyIdForLimit,limitOwner,hash(token()),idea]);
  await assert.rejects(one(storyInsert,[crypto.randomUUID(),limitOwner,hash(token()),idea+"x"]),/check constraint/);
  await identity("authenticated",limitOwner);
  await assert.rejects(one("select public.draw_create($1,$2,'children',4,$3::jsonb)",
    [crypto.randomUUID(),idea+"x",JSON.stringify(limitPlayers)]),/Invalid drawing setup/);
  await one("select public.draw_create($1,$2,'children',4,$3::jsonb)",[drawIdForLimit,idea,JSON.stringify(limitPlayers)]);
  await assert.rejects(one("select public.draw_begin_generation($1,$2,$3)",[drawIdForLimit,limitOwner,idea]),/permission denied/);
  await identity("service_role");
  await assert.rejects(one("select public.draw_begin_generation($1,$2,$3)",[drawIdForLimit,limitOwner,idea+"x"]),/Invalid drawing idea/);
  await one("select public.draw_begin_generation($1,$2,$3)",[drawIdForLimit,limitOwner,idea]);
  async function create(user=owner){
    const id=crypto.randomUUID(),tokens=[token(),token()];
    await identity("authenticated",user);
    const players=tokens.map((value,i)=>({name:`Player ${i+1}`,host:i===0,token_hash:hash(value)}));
    await assert.rejects(one("select public.draw_create($1,'An enchanted garden','children',3,$2::jsonb)",
      [id,JSON.stringify(players)]),/Invalid drawing setup/);
    await one("select public.draw_create($1,'An enchanted garden','children',30,$2::jsonb)",[id,JSON.stringify(players)]);
    await one("select public.draw_create($1,'An enchanted garden','children',30,$2::jsonb)",[id,JSON.stringify(players)]);
    return {id,tokens};
  }
  const game=await create(),otherGame=await create(other);
  await identity("authenticated",other);
  assert.equal((await db.query("select id from public.draw_sessions where id=$1",[game.id])).rows.length,0);
  await assert.rejects(one("select public.draw_host_action($1,'end')",[game.id]),/not found/);
  await identity("service_role");
  let generation=(await one("select public.draw_begin_generation($1,$2) as v",[game.id,owner])).v.generation;
  await assert.rejects(one("select public.draw_begin_generation($1,$2)",[game.id,owner]),/already running/);
  await assert.rejects(one("select public.draw_fail_generation($1,$2,$3)",[game.id,other,generation]),/not found/);
  await one("select public.draw_fail_generation($1,$2,$3)",[game.id,owner,crypto.randomUUID()]);
  await one("select public.draw_generation_context($1,$2,$3)",[game.id,owner,generation]);
  await identity("authenticated",owner);
  await assert.rejects(one("select public.draw_fail_generation($1,$2,$3)",[game.id,owner,generation]),/permission denied/);
  await identity("anon");
  await assert.rejects(one("select public.draw_fail_generation($1,$2,$3)",[game.id,owner,generation]),/permission denied/);
  await identity("service_role");
  await one("select public.draw_fail_generation($1,$2,$3)",[game.id,owner,generation]);
  const failedGeneration=generation;
  generation=(await one("select public.draw_begin_generation($1,$2) as v",[game.id,owner])).v.generation;
  await one("select public.draw_fail_generation($1,$2,$3)",[game.id,owner,failedGeneration]);
  await one("select public.draw_generation_context($1,$2,$3)",[game.id,owner,generation]);
  const image="/9j/2Q==";
  const settings={themeId:"custom",complexity:"detailed",subject:"",setting:"",mood:""};
  await assert.rejects(one("select public.draw_generation_image($1,$2,$3,$4)",[game.id,owner,generation,image]),/has not passed screening/);
  await one("select public.draw_configure_generation($1,$2,$3,$4::jsonb)",[game.id,owner,generation,JSON.stringify(settings)]);
  await assert.rejects(one("select public.draw_configure_generation($1,$2,$3,$4::jsonb)",[game.id,owner,generation,JSON.stringify(settings)]),/already configured/);
  await assert.rejects(one("select public.draw_begin_colour_review($1,$2,$3)",[game.id,owner,generation]),/not ready/);
  await one("select public.draw_generation_image($1,$2,$3,$4)",[game.id,owner,generation,image]);
  const review=(await one("select public.draw_begin_colour_review($1,$2,$3) as v",[game.id,owner,generation])).v;
  assert.equal(review.concept,"An enchanted garden");assert.equal(review.audience,"children");
  assert.equal(review.image_hash,hash(image));
  await assert.rejects(one("select public.draw_begin_colour_review($1,$2,$3)",[game.id,owner,generation]),/already running or finished/);
  await assert.rejects(one("select public.draw_generation_image($1,$2,$3,$4)",[game.id,owner,generation,"/9j/AA=="]),/already been recorded/);
  await assert.rejects(one("select public.draw_begin_colour_review($1,$2,$3)",[game.id,other,generation]),/expired or was closed/);
  await identity("authenticated",owner);
  await assert.rejects(one("select public.draw_begin_colour_review($1,$2,$3)",[game.id,owner,generation]),/permission denied/);
  await assert.rejects(one("select public.draw_configure_generation($1,$2,$3,$4::jsonb)",[game.id,owner,generation,JSON.stringify(settings)]),/permission denied/);
  await assert.rejects(one("select public.draw_approve_art($1,$2,$3)",[game.id,owner,generation]),/permission denied/);
  await identity("anon");
  await assert.rejects(one("select public.draw_approve_art($1,$2,$3)",[game.id,owner,generation]),/permission denied/);
  await identity("service_role");
  const palette=Array.from({length:30},(_,i)=>`#${(i*70000).toString(16).padStart(6,"0")}`);
  const art={width:600,height:30,image,ideaReview:{decision:"missing",missing:["A secret kite"]},regions:Array.from({length:30},(_,i)=>({id:i+1,colour:i+1,label:[i*20+5,5],
    bounds:[i*20,0,10,10],runs:Array.from({length:10},(_,y)=>[y,i*20,10])}))};
  await assert.rejects(one("select public.draw_store_art($1,$2,$3,'Garden',$4::jsonb,$5::jsonb)",
    [game.id,owner,generation,JSON.stringify(palette),JSON.stringify({...art,image:"/9j/AA=="})]),/does not match/);
  await assert.rejects(one("select public.draw_store_art($1,$2,$3,'Garden',$4::jsonb,$5::jsonb)",
    [game.id,owner,generation,JSON.stringify(palette),JSON.stringify(art)]),/has not passed required screening/);
  await one("select public.draw_approve_art($1,$2,$3)",[game.id,owner,generation]);
  await assert.rejects(one("select public.draw_approve_art($1,$2,$3)",[game.id,owner,generation]),/already approved/);
  await one("select public.draw_store_art($1,$2,$3,'Garden',$4::jsonb,$5::jsonb)",
    [game.id,owner,generation,JSON.stringify(palette),JSON.stringify(art)]);
  await identity("authenticated",owner);
  assert.deepEqual((await one("select state->'drawSettings' as v from public.draw_sessions where id=$1",[game.id])).v,settings);
  assert.deepEqual((await one("select art->'ideaReview' as v from public.draw_sessions where id=$1",[game.id])).v,art.ideaReview);
  const duplicate=[...palette];duplicate[1]=duplicate[0];
  await assert.rejects(one("select public.draw_set_palette($1,$2::jsonb)",[game.id,JSON.stringify(duplicate)]),/different/);
  await one("select public.draw_set_palette($1,$2::jsonb)",[game.id,JSON.stringify(palette)]);
  await one("select public.draw_host_action($1,'start')",[game.id]);
  let state=(await one("select state from public.draw_sessions where id=$1",[game.id])).state;
  assert.deepEqual([...state.turnOrder].sort(),[0,1]);
  const code="ABCDEFGHJK";
  await one("select public.draw_create_join_code($1,0,$2,$3,$4,$5)",[game.id,hash(game.tokens[0]),hash(code),"ab".repeat(80),"cd".repeat(12)]);
  await identity("anon");
  const joined=(await one("select public.redeem_storybridge_join_code($1) as v",[code])).v;
  assert.equal(joined.mode,"draw");assert.equal(joined.status,"ok");
  assert.equal((await one("select public.redeem_storybridge_join_code($1) as v",[code])).v.status,"invalid");
  assert.equal((await one("select public.redeem_storybridge_join_code('bad') as v")).v.status,"invalid");
  await db.exec("reset role");
  const storyId=crypto.randomUUID(),storyToken=token();
  await one(`insert into public.adventure_sessions(id,parent_id,child_token_hash,hero,concept,tone,generated_story)
    values($1,$2,$3,'River','A forest','wonder','{"chapters":[{"title":"Forest","scene":"A path","choices":["Left","Right"]}]}')`,
    [storyId,owner,hash(storyToken)]);
  await one("insert into public.adventure_participants(session_id,slot,label,child_token_hash) values($1,0,'River',$2)",[storyId,hash(storyToken)]);
  await identity("authenticated",owner);
  await one("select public.parent_create_join_code($1,0,$2,$3,$4,$5)",[storyId,hash(storyToken),hash(code),"ab".repeat(80),"cd".repeat(12)]);
  await identity("anon");
  assert.equal((await one("select public.redeem_storybridge_join_code($1) as v",[code])).v.mode,"story");
  await identity("authenticated",owner);
  const gameTokens=[token(),token()];
  const boardId=(await one("select public.game_create(20,$1::jsonb,array[3]) as v",
    [JSON.stringify(gameTokens.map((value,i)=>({name:`Board ${i+1}`,token_hash:hash(value)})))])).v;
  await db.exec("reset role");
  await one("update public.game_sessions set state=state||'{\"phase\":\"roll\"}'::jsonb where id=$1",[boardId]);
  await identity("authenticated",owner);
  await one("select public.game_create_join_code($1,0,$2,$3,$4,$5)",[boardId,hash(gameTokens[0]),hash(code),"ab".repeat(80),"cd".repeat(12)]);
  await identity("anon");
  assert.equal((await one("select public.redeem_storybridge_join_code($1) as v",[code])).v.mode,"game");
  await assert.rejects(one("select public.draw_turn_context($1,$2)",[game.tokens[0],token()]),/permission denied/);
  const connections=[token(),token()];
  const snapshots=[];
  for(let slot=0;slot<2;slot++){
    snapshots.push((await one("select public.draw_player_snapshot($1,$2) as v",[game.tokens[slot],connections[slot]])).v);
  }
  assert.equal(snapshots[0].slot,0);
  const playerArt=(await one("select public.draw_player_art($1,$2) as v",[game.tokens[0],connections[0]])).v;
  assert.equal(playerArt.ideaReview,undefined);assert.equal(playerArt.image,image);assert.equal(playerArt.regions.length,30);
  await assert.rejects(one("select public.draw_player_art($1,$2)",[token(),connections[0]]),/not found/);
  await assert.rejects(one("select public.draw_player_snapshot($1,$2)",[game.tokens[0],token()]),/already in use/);
  await assert.rejects(one("select public.draw_host_action($1,'skip')",[game.id]),/permission denied/);
  await identity("service_role");
  const context=(await one("select public.draw_turn_context($1,$2) as v",[game.tokens[state.turn],connections[state.turn]])).v;
  const {playTurn}=await import("../supabase/functions/draw-ai/rules.mjs");
  state=playTurn(context.state,context.slot,{type:"roll"},()=>0);
  await one("select public.draw_commit_turn($1,$2,$3,$4,$5::jsonb)",[game.id,game.tokens[context.slot],connections[context.slot],context.revision,JSON.stringify(state)]);
  await assert.rejects(one("select public.draw_commit_turn($1,$2,$3,$4,$5::jsonb)",
    [game.id,game.tokens[context.slot],connections[context.slot],context.revision,JSON.stringify(state)]),/changed/);
  await identity("authenticated",owner);
  await one("select public.draw_host_action($1,'save')",[game.id]);
  const saved=(await one("select state,saved_until from public.draw_sessions where id=$1",[game.id]));
  assert.equal(saved.state.phase,"colour");assert.equal(saved.state.rolled,1);
  assert.ok(Date.parse(saved.saved_until)>Date.now()+7*24*60*60*1000);
  await identity("anon");
  await assert.rejects(one("select public.draw_player_snapshot($1,$2)",[game.tokens[0],connections[0]]),/saved and closed/);
  await identity("authenticated",owner);
  const reactivated=(await one("select public.draw_host_action($1,'reactivate') as v",[game.id])).v;
  assert.equal(reactivated.players.length,2);
  assert.ok(reactivated.players.every((p,i)=>p.token!==game.tokens[i]));
  const resumed=(await one("select state from public.draw_sessions where id=$1",[game.id])).state;
  assert.deepEqual(resumed,saved.state);
  await identity("anon");
  await assert.rejects(one("select public.draw_player_snapshot($1,$2)",[game.tokens[0],connections[0]]),/not found/);
  const fresh=token();
  await one("select public.draw_player_snapshot($1,$2)",[reactivated.players[0].token,fresh]);
  await one("select public.draw_release_connection($1,$2)",[reactivated.players[0].token,fresh]);
  await assert.rejects(one("select public.draw_player_snapshot($1,$2)",[reactivated.players[0].token,fresh]),/released/);
  await db.exec("reset role");
  assert.equal((await one("select ended from public.draw_sessions where id=$1",[game.id])).ended,false);
  await one("update public.draw_sessions set expires_at=clock_timestamp()-interval '1 minute' where id=$1",[game.id]);
  await identity("anon");
  await assert.rejects(one("select public.draw_player_snapshot($1,$2)",[reactivated.players[0].token,token()]),/expired/);
  await db.exec("reset role");
  assert.equal((await one("select ended from public.draw_sessions where id=$1",[otherGame.id])).ended,false);
  await one("select public.draw_cleanup()");
  assert.equal((await db.query("select id from public.draw_sessions where id=$1",[game.id])).rows.length,0);

  async function finish(drawing){
    await db.exec("reset role");
    const complete=structuredClone(resumed);complete.phase="finished";complete.rolled=null;
    complete.regions.forEach((region,i)=>{region.filledBy=i%2;});
    complete.players.forEach(player=>{player.filled=15;});
    await one("update public.draw_sessions set state=$2::jsonb,art=$3::jsonb where id=$1",
      [drawing.id,JSON.stringify(complete),JSON.stringify(art)]);
  }
  const complete=await create();await finish(complete);
  const joinedConnections=[token(),token()];
  await identity("anon");
  for(let slot=0;slot<2;slot++)await one("select public.draw_player_snapshot($1,$2)",[complete.tokens[slot],joinedConnections[slot]]);
  await assert.rejects(one("select public.draw_release_connection($1,$2)",[complete.tokens[0],token()]),/not found/);
  await one("select public.draw_release_connection($1,$2)",[complete.tokens[0],joinedConnections[0]]);
  await db.exec("reset role");
  assert.equal((await one("select ended from public.draw_sessions where id=$1",[complete.id])).ended,false);
  await one("select public.draw_cleanup()");
  assert.equal((await db.query("select id from public.draw_sessions where id=$1",[complete.id])).rows.length,1);
  await identity("anon");
  assert.equal((await one("select public.draw_player_art($1,$2) as v",[complete.tokens[1],joinedConnections[1]])).v.width,600);
  await one("select public.draw_release_connection($1,$2)",[complete.tokens[1],joinedConnections[1]]);
  await assert.rejects(one("select public.draw_player_snapshot($1,$2)",[complete.tokens[0],joinedConnections[0]]),/ended/);
  await db.exec("reset role");
  assert.equal((await one("select ended from public.draw_sessions where id=$1",[complete.id])).ended,true);
  await one("select public.draw_cleanup()");

  const abandoned=await create();await finish(abandoned);
  const leases=[token(),token()];
  await identity("anon");
  for(let slot=0;slot<2;slot++)await one("select public.draw_player_snapshot($1,$2)",[abandoned.tokens[slot],leases[slot]]);
  await db.exec("reset role");
  await one("update public.draw_players set connection_expires_at=clock_timestamp()-interval '1 minute' where session_id=$1 and slot=0",[abandoned.id]);
  await one("select public.draw_cleanup()");
  assert.equal((await db.query("select id from public.draw_sessions where id=$1",[abandoned.id])).rows.length,1);
  await one("update public.draw_players set connection_expires_at=clock_timestamp()-interval '1 minute' where session_id=$1",[abandoned.id]);
  await one("select public.draw_cleanup()");
  assert.equal((await db.query("select id from public.draw_sessions where id=$1",[abandoned.id])).rows.length,0);

  const legacySave=await create();await finish(legacySave);
  await one("update public.draw_sessions set saved_until=clock_timestamp()+interval '8 days' where id=$1",[legacySave.id]);
  const unfinished=await create();
  await db.exec("reset role");await one("select public.draw_cleanup()");
  for(const id of [legacySave.id,unfinished.id,otherGame.id])assert.equal((await db.query("select id from public.draw_sessions where id=$1",[id])).rows.length,1);
  const custom=await create(),customSettings={...settings,paletteId:"custom",colours:palette.slice(0,4)};
  await identity("service_role");
  const customGeneration=(await one("select public.draw_begin_generation($1,$2) as v",[custom.id,owner])).v.generation;
  await one("select public.draw_configure_generation($1,$2,$3,$4::jsonb)",[custom.id,owner,customGeneration,JSON.stringify(customSettings)]);
  assert.equal((await one("select public.draw_generation_context($1,$2,$3) as v",[custom.id,owner,customGeneration])).v.colour_count,4);
  await identity("authenticated",owner);
  assert.equal((await one("select colour_count from public.draw_sessions where id=$1",[custom.id])).colour_count,30);
  await identity("service_role");
  await one("select public.draw_generation_image($1,$2,$3,$4)",[custom.id,owner,customGeneration,image]);
  await one("select public.draw_begin_colour_review($1,$2,$3)",[custom.id,owner,customGeneration]);
  await one("select public.draw_approve_art($1,$2,$3)",[custom.id,owner,customGeneration]);
  const customArt={...art,regions:art.regions.slice(0,4)};
  await assert.rejects(one("select public.draw_store_art($1,$2,$3,'Garden',$4::jsonb,$5::jsonb)",
    [custom.id,owner,customGeneration,JSON.stringify(palette.slice(1,5)),JSON.stringify(customArt)]),/palette does not match/);
  await one("select public.draw_store_art($1,$2,$3,'Garden',$4::jsonb,$5::jsonb)",
    [custom.id,owner,customGeneration,JSON.stringify(customSettings.colours),JSON.stringify(customArt)]);
  await identity("authenticated",owner);
  assert.equal((await one("select colour_count from public.draw_sessions where id=$1",[custom.id])).colour_count,4);

  await t.test("sign-out closes every unsaved mode, preserves saves and isolates other hosts",async()=>{
    const upgrade=fs.readFileSync(path.join(__dirname,"..","supabase","host-sign-out.sql"),"utf8");
    await db.exec("reset role");await db.exec(upgrade);await db.exec(upgrade);
    const logoutOwner=crypto.randomUUID(),unaffectedOwner=crypto.randomUUID();
    await one("insert into auth.users(id) values($1),($2)",[logoutOwner,unaffectedOwner]);
    const storyId=crypto.randomUUID(),storyPlayer=crypto.randomUUID(),foreignStory=crypto.randomUUID();
    await one(`insert into public.adventure_sessions(id,parent_id,child_token_hash,hero,concept,tone)
      values($1,$2,$3,'River','A forest','wonder')`,[storyId,logoutOwner,hash(token())]);
    await one(`insert into public.adventure_sessions(id,parent_id,child_token_hash,hero,concept,tone)
      values($1,$2,$3,'Sky','A garden','wonder')`,[foreignStory,unaffectedOwner,hash(token())]);
    await one(`insert into public.adventure_participants(id,session_id,slot,label,child_token_hash,connection_hash,connection_expires_at)
      values($1,$2,0,'River',$3,$4,clock_timestamp()+interval '2 minutes')`,[storyPlayer,storyId,hash(token()),hash(token())]);
    await one(`insert into public.adventure_join_codes(participant_id,code_hash,encrypted_token,token_iv,expires_at)
      values($1,$2,$3,$4,clock_timestamp()+interval '1 hour')`,[storyPlayer,hash(token()),"a".repeat(160),"b".repeat(24)]);
    const activeGame=crypto.randomUUID(),savedGame=crypto.randomUUID(),foreignGame=crypto.randomUUID();
    for(const [id,userId,saved] of [[activeGame,logoutOwner,false],[savedGame,logoutOwner,true],[foreignGame,unaffectedOwner,false]]) {
      await one("insert into public.game_sessions(id,parent_id,state) values($1,$2,$3::jsonb)",
        [id,userId,JSON.stringify({phase:"roll",players:[{name:"River"},{name:"Sky"}],turn:0})]);
      if(saved)await one("update public.game_sessions set saved_until=clock_timestamp()+interval '8 days' where id=$1",[id]);
      await one("insert into public.game_players(session_id,slot,token_hash) values($1,0,$2)",[id,hash(token())]);
      await one("insert into public.game_assets(session_id,map_image,stone_image) values($1,decode('ffd8aabbffd9','hex'),decode('ffd8ccddffd9','hex'))",[id]);
    }
    const activeDraw=crypto.randomUUID(),savedDraw=crypto.randomUUID(),foreignDraw=crypto.randomUUID();
    for(const [id,userId,saved] of [[activeDraw,logoutOwner,false],[savedDraw,logoutOwner,true],[foreignDraw,unaffectedOwner,false]]) {
      await one(`insert into public.draw_sessions(id,parent_id,concept,audience,colour_count,state,saved_until)
        values($1,$2,'A garden','children',4,$3::jsonb,case when $4 then clock_timestamp()+interval '8 days' end)`,
        [id,userId,JSON.stringify({phase:"roll",players:[{name:"River"},{name:"Sky"}],turn:0}),saved]);
      const playerId=crypto.randomUUID();
      await one(`insert into public.draw_players(id,session_id,slot,token_hash,connection_hash,connection_expires_at)
        values($1,$2,0,$3,$4,clock_timestamp()+interval '2 minutes')`,[playerId,id,hash(token()),hash(token())]);
      await one(`insert into public.draw_join_codes(player_id,code_hash,encrypted_token,token_iv,expires_at)
        values($1,$2,$3,$4,clock_timestamp()+interval '1 hour')`,[playerId,hash(token()),"a".repeat(160),"b".repeat(24)]);
      await one("insert into public.draw_generation_jobs(session_id,generation,expires_at) values($1,$2,clock_timestamp()+interval '1 hour')",
        [id,crypto.randomUUID()]);
    }
    const snapshots=async()=>({
      stories:(await db.query("select * from public.adventure_sessions where id=$1",[foreignStory])).rows,
      games:(await db.query("select * from public.game_sessions where id=any($1::uuid[]) order by id",[[savedGame,foreignGame]])).rows,
      gamePlayers:(await db.query("select * from public.game_players where session_id=any($1::uuid[]) order by id",[[savedGame,foreignGame]])).rows,
      gameAssets:(await db.query("select * from public.game_assets where session_id=any($1::uuid[]) order by session_id",[[savedGame,foreignGame]])).rows,
      draws:(await db.query("select * from public.draw_sessions where id=any($1::uuid[]) order by id",[[savedDraw,foreignDraw]])).rows,
      drawPlayers:(await db.query("select * from public.draw_players where session_id=any($1::uuid[]) order by id",[[savedDraw,foreignDraw]])).rows,
      drawCodes:(await db.query("select * from public.draw_join_codes where player_id in (select id from public.draw_players where session_id=any($1::uuid[])) order by player_id",[[savedDraw,foreignDraw]])).rows
    });
    const before=await snapshots();
    await db.exec(`create function public.reject_test_signout() returns trigger language plpgsql as $$
      begin
        if new.ended and new.id::text=tg_argv[0] then raise exception 'Injected cleanup failure'; end if;
        return new;
      end;
    $$;
    create trigger reject_test_signout before update on public.game_sessions
      for each row execute function public.reject_test_signout('${activeGame}');`);
    await identity("authenticated",logoutOwner);
    await assert.rejects(one("select public.host_end_active_sessions()"),/Injected cleanup failure/);
    await db.exec("reset role");
    assert.equal((await one("select ended from public.adventure_sessions where id=$1",[storyId])).ended,false);
    assert.notEqual((await one("select connection_hash from public.adventure_participants where id=$1",[storyPlayer])).connection_hash,null);
    await db.exec("drop trigger reject_test_signout on public.game_sessions; drop function public.reject_test_signout();");
    await identity("anon");
    await assert.rejects(one("select public.host_end_active_sessions()"),/permission denied/);
    await identity("authenticated");
    await assert.rejects(one("select public.host_end_active_sessions()"),/Host authentication required/);
    await identity("authenticated",logoutOwner);
    assert.deepEqual((await one("select public.host_end_active_sessions() as result")).result,{story:1,game:1,draw:1});
    assert.deepEqual((await one("select public.host_end_active_sessions() as result")).result,{story:0,game:0,draw:0});
    await db.exec("reset role");
    assert.deepEqual(await snapshots(),before);
    assert.equal((await one("select ended from public.adventure_sessions where id=$1",[storyId])).ended,true);
    assert.equal((await one("select connection_hash from public.adventure_participants where id=$1",[storyPlayer])).connection_hash,null);
    assert.equal((await one("select count(*)::integer as n from public.adventure_join_codes where participant_id=$1",[storyPlayer])).n,0);
    assert.equal((await one("select ended from public.game_sessions where id=$1",[activeGame])).ended,true);
    for(const table of ["game_players","game_assets"])assert.equal((await one(`select count(*)::integer as n from public.${table} where session_id=$1`,[activeGame])).n,0);
    assert.equal((await one("select ended from public.draw_sessions where id=$1",[activeDraw])).ended,true);
    assert.equal((await one("select connection_hash from public.draw_players where session_id=$1",[activeDraw])).connection_hash,null);
    assert.equal((await one("select count(*)::integer as n from public.draw_join_codes where player_id in (select id from public.draw_players where session_id=$1)",[activeDraw])).n,0);
    assert.equal((await one("select count(*)::integer as n from public.draw_generation_jobs where session_id=$1",[activeDraw])).n,0);
  });

  await t.test("draw preservation protects active work and lets hosts configure and resume it",async()=>{
    await db.exec("reset role");
    for(const name of ["story-host-presence-upgrade","game-preservation","draw-preservation-upgrade","draw-preservation-upgrade"]) {
      await db.exec(fs.readFileSync(path.join(__dirname,"..","supabase",name+".sql"),"utf8"));
    }
    const host=crypto.randomUUID();
    await one("insert into auth.users(id) values($1)",[host]);
    const drawing=await create(host),connection=token();
    const replacement=crypto.randomUUID();
    const replacementPlayers=[0,1].map(i=>({name:`New ${i}`,host:i===0,token_hash:hash(token())}));
    await assert.rejects(one("select public.draw_create($1,'New idea','children',4,$2::jsonb)",
      [replacement,JSON.stringify(replacementPlayers)]),/Save or end the current drawing/);
    assert.equal((await one("select ended from public.draw_sessions where id=$1",[drawing.id])).ended,false);
    for(const limit of [0,11]) await assert.rejects(one("select public.draw_set_turn_limit($1,$2)",[drawing.id,limit]),/1 to 10/);
    for(const limit of [1,10]) await one("select public.draw_set_turn_limit($1,$2)",[drawing.id,limit]);
    await one("select public.draw_set_turn_limit($1,3)",[drawing.id]);
    assert.equal((await one("select state->>'areasPerTurn' as value from public.draw_sessions where id=$1",[drawing.id])).value,"3");
    await identity("authenticated",other);
    await assert.rejects(one("select public.draw_set_turn_limit($1,1)",[drawing.id]),/not found/);
    await identity("anon");
    await assert.rejects(one("select public.draw_set_turn_limit($1,1)",[drawing.id]),/permission denied/);
    await assert.rejects(one("select public.parent_has_active_group_draw()"),/permission denied/);
    await db.exec("reset role");
    await one("update public.draw_sessions set state=state||'{\"phase\":\"roll\"}'::jsonb where id=$1",[drawing.id]);
    await identity("anon");
    await one("select public.draw_player_snapshot($1,$2)",[drawing.tokens[0],connection]);
    await identity("authenticated",host);
    assert.equal((await one("select public.parent_has_active_group_draw() as active")).active,false);
    await identity("anon");
    await one("select public.draw_player_activity($1,$2)",[drawing.tokens[0],connection]);
    await identity("authenticated",host);
    assert.equal((await one("select public.parent_has_active_group_draw() as active")).active,true);
    await db.exec("reset role");
    await one("update public.draw_players set last_interaction_at=clock_timestamp()-interval '16 minutes' where session_id=$1",[drawing.id]);
    await identity("authenticated",host);
    assert.equal((await one("select public.parent_has_active_group_draw() as active")).active,false);
    await identity("anon");
    await one("select public.draw_release_connection($1,$2)",[drawing.tokens[0],connection]);
    const replacementConnection=token();
    await one("select public.draw_player_snapshot($1,$2)",[drawing.tokens[0],replacementConnection]);
    await identity("authenticated",host);
    assert.equal((await one("select public.parent_has_active_group_draw() as active")).active,false);
    await identity("anon");
    await one("select public.draw_player_activity($1,$2)",[drawing.tokens[0],replacementConnection]);
    await identity("authenticated",host);
    assert.equal((await one("select public.host_end_inactive_sessions() as result")).result,false);
    assert.equal((await one("select ended from public.draw_sessions where id=$1",[drawing.id])).ended,false);
    await db.exec("reset role");
    await one("insert into public.draw_generation_jobs(session_id,generation,expires_at) values($1,$2,clock_timestamp()+interval '1 minute')",
      [drawing.id,crypto.randomUUID()]);
    await identity("authenticated",host);
    await assert.rejects(one("select public.draw_save_close($1)",[drawing.id]),/Wait for picture preparation/);
    await db.exec("reset role");
    await one("delete from public.draw_generation_jobs where session_id=$1",[drawing.id]);
    await identity("authenticated",host);
    await one("select public.draw_save_close($1)",[drawing.id]);
    const saved=(await one("select state,saved_until from public.draw_sessions where id=$1",[drawing.id]));
    assert.equal(saved.state.areasPerTurn,3);
    assert.ok(Date.parse(saved.saved_until)>Date.now()+7*86400000);
    assert.equal((await one("select public.parent_has_active_group_draw() as active")).active,false);
    await identity("anon");
    await assert.rejects(one("select public.draw_player_snapshot($1,$2)",[drawing.tokens[0],connection]),/saved and closed/);
    await identity("authenticated",host);
    const resumed=(await one("select public.draw_host_action($1,'reactivate') as value",[drawing.id])).value;
    assert.notEqual(resumed.players[0].token,drawing.tokens[0]);
    assert.equal((await one("select state->>'areasPerTurn' as value from public.draw_sessions where id=$1",[drawing.id])).value,"3");
    await one("select public.draw_set_turn_limit($1,null)",[drawing.id]);
    assert.equal((await one("select state->'areasPerTurn' as value from public.draw_sessions where id=$1",[drawing.id])).value,null);
    await one("select public.draw_save_close($1)",[drawing.id]);
    await one("select public.draw_create($1,'New idea','children',4,$2::jsonb)",[replacement,JSON.stringify(replacementPlayers)]);
    assert.ok((await one("select saved_until from public.draw_sessions where id=$1",[drawing.id])).saved_until);
  });

  await t.test("recoverable preparation is host-only, time-limited and cannot start a second review",async()=>{
    await db.exec("reset role");
    const sql=fs.readFileSync(path.join(__dirname,"..","supabase","draw-preparation-recovery-upgrade.sql"),"utf8");
    await db.exec(sql);await db.exec(sql);
    const host=crypto.randomUUID();await one("insert into auth.users(id) values($1)",[host]);
    const drawing=await create(host);
    await identity("service_role");
    const generation=(await one("select public.draw_begin_generation($1,$2) as v",[drawing.id,host])).v.generation;
    await one("select public.draw_configure_generation($1,$2,$3,$4::jsonb)",[drawing.id,host,generation,JSON.stringify(settings)]);
    await identity("authenticated",host);
    assert.equal((await one("select public.draw_preparation_status($1) as v",[drawing.id])).v.stage,"generating");
    await assert.rejects(one("select public.draw_recover_preparation($1,$2)",[drawing.id,generation]),/unavailable/);
    await identity("service_role");
    await one("select public.draw_record_recoverable_image($1,$2,$3,$4,'Garden',$5::jsonb)",
      [drawing.id,host,generation,image,JSON.stringify(palette)]);
    await identity("authenticated",host);
    const status=(await one("select public.draw_preparation_status($1) as v",[drawing.id])).v;
    assert.equal(status.stage,"ready");assert.equal(status.generation,generation);
    assert.ok(Date.parse(status.expiresAt)>Date.now()+29*60000);
    assert.equal((await one("select public.parent_has_active_group_draw() as v")).v,true);
    assert.equal((await one("select public.host_end_inactive_sessions() as v")).v,false);
    const recovery=(await one("select public.draw_recover_preparation($1,$2) as v",[drawing.id,generation])).v;
    assert.deepEqual(recovery,{generation,image,title:"Garden",palette});
    assert.deepEqual((await one("select public.draw_recover_preparation($1,$2) as v",[drawing.id,generation])).v,recovery);
    await assert.rejects(one("select public.draw_save_close($1)",[drawing.id]),/Wait for picture preparation/);
    await identity("authenticated",other);
    await assert.rejects(one("select public.draw_preparation_status($1)",[drawing.id]),/not found/);
    await assert.rejects(one("select public.draw_recover_preparation($1,$2)",[drawing.id,generation]),/not found/);
    await assert.rejects(one("select public.draw_discard_preparation($1,$2)",[drawing.id,generation]),/not found/);
    await identity("anon");
    await assert.rejects(one("select public.draw_recover_preparation($1,$2)",[drawing.id,generation]),/permission denied/);
    await assert.rejects(one("select recovery_image from public.draw_generation_jobs where session_id=$1",[drawing.id]),/permission denied/);
    await db.exec("reset role");
    await one("update public.draw_sessions set art=$2::jsonb,state=state||$3::jsonb where id=$1",
      [drawing.id,JSON.stringify({image}),JSON.stringify({palette})]);
    await identity("authenticated",host);
    await assert.rejects(one("select public.draw_host_action($1,'start')",[drawing.id]),/Finish or discard/);
    await identity("service_role");
    await one("select public.draw_begin_colour_review($1,$2,$3)",[drawing.id,host,generation]);
    await assert.rejects(one("select public.draw_begin_colour_review($1,$2,$3)",[drawing.id,host,generation]),/already running/);
    await identity("authenticated",host);
    assert.equal((await one("select public.draw_preparation_status($1) as v",[drawing.id])).v.stage,"reviewing");
    await assert.rejects(one("select public.draw_recover_preparation($1,$2)",[drawing.id,generation]),/review has started/);
    await assert.rejects(one("select public.draw_discard_preparation($1,$2)",[drawing.id,crypto.randomUUID()]),/changed/);
    await one("select public.draw_discard_preparation($1,$2)",[drawing.id,generation]);
    await one("select public.draw_host_action($1,'start')",[drawing.id]);
    await one("select public.draw_host_action($1,'end')",[drawing.id]);

    const second=await create(host);
    await identity("service_role");
    const expired=(await one("select public.draw_begin_generation($1,$2) as v",[second.id,host])).v.generation;
    await one("select public.draw_configure_generation($1,$2,$3,$4::jsonb)",[second.id,host,expired,JSON.stringify(settings)]);
    await one("select public.draw_record_recoverable_image($1,$2,$3,$4,'Garden',$5::jsonb)",
      [second.id,host,expired,image,JSON.stringify(palette)]);
    await db.exec("reset role");
    await one("update public.draw_generation_jobs set expires_at=clock_timestamp()-interval '1 second' where session_id=$1",[second.id]);
    await identity("authenticated",host);
    assert.equal((await one("select public.draw_preparation_status($1) as v",[second.id])).v.stage,"none");
    assert.equal((await one("select public.parent_has_active_group_draw() as v")).v,false);
    await assert.rejects(one("select public.draw_recover_preparation($1,$2)",[second.id,expired]),/unavailable/);
    await identity("service_role");
    const fresh=(await one("select public.draw_begin_generation($1,$2) as v",[second.id,host])).v.generation;
    await db.exec("reset role");
    assert.equal((await one("select recovery_image from public.draw_generation_jobs where session_id=$1",[second.id])).recovery_image,null);
    await one("update public.draw_generation_jobs set expires_at=clock_timestamp()-interval '1 second' where session_id=$1",[second.id]);
    await one("select public.draw_cleanup()");
    assert.equal((await one("select count(*)::integer as n from public.draw_generation_jobs where session_id=$1",[second.id])).n,0);
    assert.notEqual(fresh,expired);
    await identity("service_role");
    const ending=(await one("select public.draw_begin_generation($1,$2) as v",[second.id,host])).v.generation;
    await one("select public.draw_configure_generation($1,$2,$3,$4::jsonb)",[second.id,host,ending,JSON.stringify(settings)]);
    await one("select public.draw_record_recoverable_image($1,$2,$3,$4,'Garden',$5::jsonb)",
      [second.id,host,ending,image,JSON.stringify(palette)]);
    await identity("authenticated",host);
    await one("select public.draw_host_action($1,'end')",[second.id]);
    await db.exec("reset role");
    assert.equal((await one("select count(*)::integer as n from public.draw_generation_jobs where session_id=$1",[second.id])).n,0);
  });
});
