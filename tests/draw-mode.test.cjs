const test = require("node:test");
const assert = require("node:assert/strict");
const {segment, pixelIndex} = require("../js/draw-art.js");
const rules = import("../supabase/functions/draw-ai/rules.mjs");
const handler = import("../supabase/functions/draw-ai/handler.mjs");
const colouring = import("../js/draw-colours.mjs");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const originality = {decision:"allow",category:"none"};

function grid() {
  const width = 241, height = 201, data = new Uint8ClampedArray(width * height * 4).fill(255);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) if(x%40===0||y%40===0) {
    const i=(y*width+x)*4; data[i]=data[i+1]=data[i+2]=0;
  }
  return {width,height,data};
}
function game() {
  return {phase:"roll",turn:2,turnOrder:[2,0,1],rolled:null,players:[0,1,2].map(i=>({name:`Player ${i+1}`,filled:0})),
    regions:Array.from({length:60},(_,i)=>({id:i+1,colour:i%30+1,filledBy:null}))};
}

test("predefined themes resolve on the server and Surprise Me selects another idea without AI",async()=>{
  const {themes,drawingIdea,surpriseTheme}=await import("../js/draw-settings.mjs");
  assert.equal(drawingIdea("  My original garden  "),"My original garden");
  for(const theme of themes) {
    assert.equal(drawingIdea("Untrusted replacement",theme.id),theme.idea);
    assert.notEqual(surpriseTheme(theme.id,()=>0).id,theme.id);
  }
  assert.throws(()=>drawingIdea("Garden","unknown"),/valid drawing theme/);
  assert.throws(()=>drawingIdea(" "),/1 to 4,000/);
  assert.equal(drawingIdea("x".repeat(4000)).length,4000);
  assert.throws(()=>drawingIdea("x".repeat(4001)),/1 to 4,000/);
  assert.throws(()=>surpriseTheme("custom",()=>1),/Could not select/);
});

test("scene settings preserve detailed defaults and constrain complexity without changing colour count",async()=>{
  const {normaliseDrawSettings,sceneIdea,drawingDetail}=await import("../js/draw-settings.mjs");
  const defaults=normaliseDrawSettings();
  assert.equal(drawingDetail(defaults,30).target,150);
  assert.equal(drawingDetail({...defaults,complexity:"simple"},30).target,60);
  assert.equal(drawingDetail({...defaults,complexity:"standard"},30).maxAreas,240);
  assert.match(sceneIdea("A garden",{subject:"  A dragon  ",setting:"A waterfall",mood:"calm"}),/Main subject: A dragon.*Setting: A waterfall.*Mood: calm/);
  for(const value of [null,[],{complexity:"unlimited"},{themeId:"unknown"},{subject:"x".repeat(51)},{mood:"scary"},{players:["PrivateName"]}])
    assert.throws(()=>normaliseDrawSettings(value),/settings/);
  assert.equal(sceneIdea("x".repeat(4000),{subject:"Dragon"}),"x".repeat(4000)+". Main subject: Dragon");
});

test("fixed presets and custom palettes are canonical, bounded and distinct",async()=>{
  const {normaliseDrawSettings,palettePresets}=await import("../js/draw-settings.mjs");
  assert.deepEqual(normaliseDrawSettings().colours,[]);
  for(const preset of palettePresets)assert.deepEqual(normaliseDrawSettings({paletteId:preset.id}).colours,preset.colours);
  const colours=["#AABBCC","#112233","#445566","#778899"];
  assert.deepEqual(normaliseDrawSettings({paletteId:"custom",colours}).colours,colours.map(value=>value.toLowerCase()));
  for(const value of [{paletteId:"unknown"},{paletteId:"ai",colours},{paletteId:"custom",colours:colours.slice(1)},
    {paletteId:"custom",colours:[...colours,"#aabbcc"]},{paletteId:"custom",colours:[...colours,"pink"]},
    {paletteId:"nature",colours}])assert.throws(()=>normaliseDrawSettings(value),/palette|colours/);
});

test("preset palettes resize from four to thirty colours and reject noncanonical replacements",async()=>{
  const {presetColours,palettePresets,normaliseDrawSettings}=await import("../js/draw-settings.mjs");
  for(const preset of palettePresets) {
    for(const count of [4,10,17,30]) {
      const colours=presetColours(preset.id,count);
      assert.equal(colours.length,count);assert.equal(new Set(colours).size,count);
      assert.deepEqual(normaliseDrawSettings({paletteId:preset.id,colours}).colours,colours);
      if(count>preset.colours.length)assert.deepEqual(colours.slice(0,preset.colours.length),preset.colours);
      else assert.ok(colours.every(colour=>preset.colours.includes(colour)));
      assert.throws(()=>normaliseDrawSettings({paletteId:preset.id,colours:["#010203",...colours.slice(1)]}),/palette colours/);
    }
    for(const count of [3,31,4.5,NaN])assert.throws(()=>presetColours(preset.id,count),/4 to 30/);
  }
});

test("edited theme ideas and resized presets reach generation settings with their mood",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8"),nodes=new Map();
  const $=id=>{if(!nodes.has(id))nodes.set(id,{value:""});return nodes.get(id);};
  let countUpdates=0;
  const drawOptions=await import("../js/draw-settings.mjs"),context={$,drawOptions,updateConceptCount(){countUpdates++;}};
  vm.runInNewContext(source.slice(source.indexOf("  function selectTheme("),source.indexOf("  function setBusy(")),context);
  context.selectTheme("garden");assert.equal($("draw-concept").readOnly,false);
  assert.equal(countUpdates,1);
  $("draw-concept").value="An original dragon sailing beside a waterfall";
  $("draw-complexity").value="simple";$("draw-mood").value="playful";
  $("draw-palette-choice").value="nature";$("draw-colour-count").value="17";
  const settings=context.readSceneSettings();
  assert.equal(settings.themeId,"custom");assert.equal($("draw-theme").value,"custom");
  assert.deepEqual(settings.colours,drawOptions.presetColours("nature",17));
  assert.equal(drawOptions.sceneIdea($("draw-concept").value,settings),
    "An original dragon sailing beside a waterfall. Mood: playful");
});

test("custom palette count follows main settings while retaining colours and adding distinct slots",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8"),nodes=new Map();
  const $=id=>{if(!nodes.has(id))nodes.set(id,{value:""});return nodes.get(id);};
  const drawOptions=await import("../js/draw-settings.mjs"),original=drawOptions.presetColours("nature",30);
  const context={$,drawOptions,customColours:original.slice(),updateConceptCount(){}};
  vm.runInNewContext(source.slice(source.indexOf("  function selectTheme("),source.indexOf("  function setBusy(")),context);
  assert.deepEqual(context.customPaletteColours(4),original.slice(0,4));
  assert.deepEqual(context.customPaletteColours(30),original);
  assert.deepEqual(context.customColours,original);
  context.customColours=original.slice(0,4);
  const expanded=context.customPaletteColours(17);
  assert.equal(expanded.length,17);assert.equal(new Set(expanded).size,17);
  assert.deepEqual(expanded.slice(0,4),original.slice(0,4));
  assert.deepEqual(context.customPaletteColours(30).slice(0,17),expanded);
  $("draw-theme").value="custom";$("draw-concept").value="An original garden";
  $("draw-complexity").value="detailed";$("draw-mood").value="";
  $("draw-palette-choice").value="custom";$("draw-colour-count").value="17";
  assert.deepEqual(context.readSceneSettings().colours,expanded);
  for(const count of [3,31,4.5,NaN])assert.throws(()=>context.customPaletteColours(count),/4 to 30/);
});

test("thirty-colour line drawings produce closed disjoint regions with numbers inside them",async()=>{
  const input=grid(), art=segment(input.data,input.width,input.height,30), index=pixelIndex(art);
  assert.equal(art.regions.length,30);
  assert.equal(new Set(art.regions.map(r=>r.colour)).size,30);
  for(const region of art.regions) assert.equal(index[region.label[1]*art.width+region.label[0]],region.id);
  art.image=" /9j/2Q==".trim();
  const {validateArt}=await rules;
  assert.equal(validateArt(art,30).regions.length,30);
  const overlap=structuredClone(art); overlap.regions[1].runs[0]=overlap.regions[0].runs[0];
  assert.throws(()=>validateArt(overlap,30),/overlapping/);
  const outside=structuredClone(art); outside.regions[0].label=[0,0];
  assert.throws(()=>validateArt(outside,30),/outside/);
});
test("open outlines, invalid sizes and too few areas are reported rather than silently accepted",()=>{
  const input=grid();
  input.data.fill(255);
  assert.throws(()=>segment(input.data,input.width,input.height,30),/Only 0 enclosed/);
  assert.throws(()=>segment(input.data,2048,2048,30),/invalid dimensions/);
  assert.throws(()=>segment(input.data,input.width,input.height,31),/invalid dimensions/);
});
test("a turn fills every matching area, excludes completed colours and ends collaboratively",async()=>{
  const {playTurn}=await rules;
  let state=game();
  assert.throws(()=>playTurn(state,0,{type:"roll"},()=>0),/not your turn/);
  state=playTurn(state,2,{type:"roll"},()=>0);
  assert.equal(state.rolled,1);
  assert.throws(()=>playTurn(state,2,{type:"fill",region:2},()=>0),/matching/);
  let first=playTurn(state,2,{type:"fill",region:1},()=>0);
  assert.equal(first.turn,2); assert.equal(first.phase,"colour");
  assert.equal(state.regions[0].filledBy,null);
  assert.throws(()=>playTurn(first,2,{type:"fill",region:1},()=>0),/unfinished/);
  state=playTurn(first,2,{type:"fill",region:31},()=>0);
  assert.equal(state.turn,0); assert.equal(state.phase,"roll");
  for(let colour=2;colour<=30;colour++) {
    state=playTurn(state,state.turn,{type:"roll"},()=>0); assert.equal(state.rolled,colour);
    for(const region of state.regions.filter(r=>r.colour===colour)) state=playTurn(state,state.turn,{type:"fill",region:region.id},()=>0);
  }
  assert.equal(state.phase,"finished"); assert.equal(state.rolled,null);
  assert.equal(state.players.reduce((sum,p)=>sum+p.filled,0),60);
  assert.throws(()=>playTurn(state,state.turn,{type:"roll"},()=>0),/complete/);
});
test("turn limits rotate players while leaving unfinished colours available",async()=>{
  const {playTurn}=await rules;
  let state=game();
  state.areasPerTurn=1;
  state=playTurn(state,2,{type:"roll"},()=>0);
  assert.match(state.lastEvent,/up to 1 area/);
  state=playTurn(state,2,{type:"fill",region:1},()=>0);
  assert.equal(state.turn,0); assert.equal(state.phase,"roll");
  assert.equal(state.regions[30].filledBy,null);
  state=playTurn(state,0,{type:"roll"},length=>length-1);
  assert.equal(state.rolled,1);
  state=playTurn(state,0,{type:"fill",region:31},()=>0);
  assert.equal(state.turn,1);
  assert.throws(()=>playTurn({...state,areasPerTurn:11},1,{type:"roll"},()=>0),/turn settings/);
});
test("changing a turn limit takes effect on the next fill and respects picture completion",async()=>{
  const {playTurn}=await rules;
  let state=game();
  state.areasPerTurn=3;
  state=playTurn(state,2,{type:"roll"},()=>0);
  state=playTurn(state,2,{type:"fill",region:1},()=>0);
  assert.equal(state.turn,2);
  state.areasPerTurn=1;
  state=playTurn(state,2,{type:"fill",region:31},()=>0);
  assert.equal(state.turn,0);
  state.regions.forEach(region=>{region.filledBy=0;});
  state.regions[1].filledBy=null;
  state.phase="colour"; state.rolled=2; state.turnFillCount=0;
  state=playTurn(state,0,{type:"fill",region:2},()=>0);
  assert.equal(state.phase,"finished"); assert.equal(state.rolled,null);
});
test("one area per turn lets ten players participate in a four-colour picture",async()=>{
  const {playTurn}=await rules;
  let state={phase:"roll",turn:0,turnOrder:Array.from({length:10},(_,i)=>i),areasPerTurn:1,
    players:Array.from({length:10},(_,i)=>({name:`P${i+1}`,filled:0})),
    regions:Array.from({length:12},(_,i)=>({id:i+1,colour:Math.floor(i/3)+1,filledBy:null}))};
  for(let i=0;i<10;i++){
    const slot=state.turn;
    state=playTurn(state,slot,{type:"roll"},()=>0);
    const region=state.regions.find(item=>item.filledBy===null&&item.colour===state.rolled);
    state=playTurn(state,slot,{type:"fill",region:region.id},()=>0);
  }
  assert.equal(state.players.filter(player=>player.filled>0).length,10);
});
test("palettes require different valid colours and permit all thirty",async()=>{
  const {validatePalette}=await rules;
  const palette=Array.from({length:30},(_,i)=>`#${(i*70000).toString(16).padStart(6,"0")}`);
  assert.equal(validatePalette(palette,30).length,30);
  assert.throws(()=>validatePalette(["#ff0000","#FF0000"],2),/different/);
  assert.throws(()=>validatePalette(["red","#000000"],2),/six-digit/);
});
test("drawing actions enforce revision checks, private connections and countdowns",async()=>{
  const {createDrawHandler}=await handler;
  const token="ab".repeat(32),connection="cd".repeat(32),id="11111111-1111-4111-8111-111111111111";
  let state=game(),revision=2,commits=0;
  const handle=createDrawHandler({url:"https://example.test",serviceKey:"service",random:()=>0,now:()=>10000,
    fetchImpl:async(url,options)=>{
      if(url.endsWith("draw_turn_context")) return Response.json({id,slot:2,state,revision});
      assert.ok(url.endsWith("draw_commit_turn"));
      const body=JSON.parse(options.body); commits++; state=body.p_state; revision++;
      return Response.json(revision);
    }});
  const request=(rev=revision)=>new Request("https://example.test",{method:"POST",body:JSON.stringify({token,connection,revision:rev,action:{type:"roll"}})});
  assert.equal((await handle(request(1))).status,409); assert.equal(commits,0);
  state.turnReadyAt=10001; assert.equal((await handle(request())).status,409); assert.equal(commits,0);
  delete state.turnReadyAt;
  const result=await handle(request()); assert.equal(result.status,200); assert.equal((await result.json()).state.rolled,1); assert.equal(commits,1);
  assert.equal((await handle(new Request("https://example.test",{method:"POST",body:"{}"}))).status,400);
  assert.equal((await handle(new Request("https://example.test",{method:"OPTIONS"}))).status,204);
});

test("AI preparation verifies the host and safety-checks a palette and image without sending player names",async()=>{
  const {createDrawHandler}=await handler;
  const id="11111111-1111-4111-8111-111111111111",generation="22222222-2222-4222-8222-222222222222";
  const palette=Array.from({length:30},(_,i)=>`#${(i*70000).toString(16).padStart(6,"0")}`),calls=[];
  const handle=createDrawHandler({url:"https://example.test",serviceKey:"service",anonKey:"anon",openAIKey:"test",
    fetchImpl:async(url,options={})=>{
      calls.push({url,body:options.body?JSON.parse(options.body):null});
      if(url.endsWith("/auth/v1/user"))return Response.json({id});
      if(url.endsWith("draw_begin_generation"))return Response.json({generation,colour_count:30,audience:"children"});
      if(url.endsWith("draw_configure_generation"))return new Response(null,{status:204});
      if(url.endsWith("moderations"))return Response.json({results:[{flagged:false}]});
      if(url.endsWith("chat/completions"))return Response.json({choices:[{message:{content:JSON.stringify({title:"A garden",palette,originality})}}]});
      if(url.endsWith("images/generations"))return Response.json({data:[{b64_json:"/9j/2Q=="}]});
      assert.ok(url.endsWith("draw_record_recoverable_image"));return new Response(null,{status:204});
    }});
  const concept="A".repeat(3999)+"Z";
  const response=await handle(new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer host"},
    body:JSON.stringify({action:"generate",sessionId:id,concept,settings:{subject:"Dragon"},players:["PrivateName"]})}));
  assert.equal(response.status,200);
  assert.equal((await response.json()).palette.length,30);
  assert.equal(calls.filter(c=>c.url.endsWith("moderations")).length,3);
  assert.equal(calls.find(c=>c.url.endsWith("moderations")).body.input,concept+". Main subject: Dragon");
  assert.equal(calls.find(c=>c.url.endsWith("draw_begin_generation")).body.p_concept,concept);
  const recorded=calls.find(c=>c.url.endsWith("draw_record_recoverable_image")).body;
  assert.equal(recorded.p_image,"/9j/2Q==");assert.equal(recorded.p_title,"A garden");
  assert.deepEqual(recorded.p_palette,palette);
  assert.ok(calls.findLastIndex(c=>c.url.endsWith("moderations"))<calls.findIndex(c=>c.url.endsWith("draw_record_recoverable_image")));
  assert.equal(JSON.stringify(calls).includes("PrivateName"),false);
  assert.ok(calls.find(c=>c.url.endsWith("images/generations")).body.prompt.includes("150 distinct enclosed areas"));
  assert.match(calls.find(c=>c.url.endsWith("chat/completions")).body.messages[0].content,/harmonious palette.*natural colours/);
  const denied=await handle(new Request("https://example.test",{method:"POST",body:JSON.stringify({action:"generate",sessionId:id,concept:"Garden"})}));
  assert.equal(denied.status,401);
  const oversized=await handle(new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer host"},
    body:JSON.stringify({action:"generate",sessionId:id,concept:concept+"Z"})}));
  assert.equal(oversized.status,400);
});

test("a picture that fails image moderation is never retained for recovery",async()=>{
  const {createDrawHandler}=await handler,id="11111111-1111-4111-8111-111111111111",
    generation="22222222-2222-4222-8222-222222222222",palette=["#112233","#223344","#334455","#445566"],calls=[];
  let moderation=0;
  const handle=createDrawHandler({url:"https://example.test",serviceKey:"service",anonKey:"anon",openAIKey:"test",
    fetchImpl:async(url)=>{
      calls.push(url);
      if(url.endsWith("/auth/v1/user"))return Response.json({id});
      if(url.endsWith("draw_begin_generation"))return Response.json({generation,colour_count:4,audience:"children"});
      if(url.endsWith("moderations"))return Response.json({results:[{flagged:++moderation===3}]});
      if(url.endsWith("chat/completions"))return Response.json({choices:[{message:{content:JSON.stringify({title:"Garden",palette,originality})}}]});
      if(url.endsWith("images/generations"))return Response.json({data:[{b64_json:"/9j/2Q=="}]});
      assert.ok(["draw_configure_generation","draw_fail_generation"].some(name=>url.endsWith(name)));
      return new Response(null,{status:204});
    }});
  const response=await handle(new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer host"},
    body:JSON.stringify({action:"generate",sessionId:id,concept:"A garden"})}));
  assert.equal(response.status,422);
  assert.equal(calls.some(url=>url.endsWith("draw_record_recoverable_image")),false);
  assert.equal(calls.filter(url=>url.endsWith("draw_fail_generation")).length,1);
});

test("failed AI image requests clear their own job and report safe actionable errors",async t=>{
  const {createDrawHandler}=await handler;
  const id="11111111-1111-4111-8111-111111111111",generation="22222222-2222-4222-8222-222222222222";
  const palette=["#112233","#223344","#334455","#445566"],logs=[];
  t.mock.method(console,"error",(...values)=>logs.push(values));
  for(const [status,provider,expected,message] of [
    [400,{message:"Your organization must be verified to use this model.",type:"invalid_request_error"},502,/organisation verification/],
    [400,{message:"Rejected private drawing idea",type:"invalid_request_error",code:"invalid_value",param:"quality"},502,/OpenAI rejected/],
    [429,{code:"insufficient_quota"},502,/billing or usage limit/],
    [400,{code:"content_policy_violation"},422,/safety check/],
    [503,null,502,/AI could not prepare/],
  ]) {
    const cleared=[];
    const handle=createDrawHandler({url:"https://example.test",serviceKey:"service",anonKey:"anon",openAIKey:"private-key",
      fetchImpl:async(url,options={})=>{
        if(url.endsWith("/auth/v1/user"))return Response.json({id});
        if(url.endsWith("draw_begin_generation"))return Response.json({generation,colour_count:4,audience:"children"});
        if(url.endsWith("draw_configure_generation"))return new Response(null,{status:204});
        if(url.endsWith("moderations"))return Response.json({results:[{flagged:false}]});
        if(url.endsWith("chat/completions"))return Response.json({choices:[{message:{content:JSON.stringify({title:"Garden",palette,originality})}}]});
        if(url.endsWith("images/generations"))return provider?Response.json({error:provider},{status,headers:{"x-request-id":"request-test"}}):
          new Response("Unavailable",{status});
        assert.ok(url.endsWith("draw_fail_generation"));cleared.push(JSON.parse(options.body));
        return new Response(null,{status:204});
      }});
    const response=await handle(new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer host"},
      body:JSON.stringify({action:"generate",sessionId:id,concept:"Rejected private drawing idea"})}));
    assert.equal(response.status,expected);assert.match((await response.json()).error,message);
    assert.deepEqual(cleared,[{p_session_id:id,p_parent_id:id,p_generation:generation}]);
  }
  const output=JSON.stringify(logs);
  assert.equal(output.includes("Rejected private drawing idea"),false);
  assert.equal(output.includes("private-key"),false);
  assert.match(output,/invalid_value/);assert.match(output,/quality/);assert.match(output,/request-test/);
});

test("input screening covers custom scene details and rejects uncertain plans before any image charge",async()=>{
  const {createDrawHandler}=await handler,id="11111111-1111-4111-8111-111111111111",
    generation="22222222-2222-4222-8222-222222222222",palette=["#112233","#223344","#334455","#445566"];
  for(const [concept,settings,policy,expected] of [
    ["Kirby in a garden",{},originality,422],
    ["A friendly creature",{subject:"Pikachu"},originality,422],
    ["An original garden",{}, {decision:"block",category:"character"},422],
    ["An original garden",{}, {decision:"uncertain",category:"uncertain"},422],
    ["An original garden",{}, undefined,502],
    ["An original garden",{},originality,200],
  ]) {
    const calls=[];
    const handle=createDrawHandler({url:"https://example.test",serviceKey:"service",anonKey:"anon",openAIKey:"test",
      fetchImpl:async(url,options={})=>{
        calls.push(url);
        if(url.endsWith("/auth/v1/user"))return Response.json({id});
        if(url.endsWith("draw_begin_generation"))return Response.json({generation,colour_count:4,audience:"children"});
        if(url.endsWith("moderations"))return Response.json({results:[{flagged:false}]});
        if(url.endsWith("chat/completions"))return Response.json({choices:[{message:{content:JSON.stringify({title:"Garden",palette,originality:policy})}}]});
        if(url.endsWith("images/generations"))return Response.json({data:[{b64_json:"/9j/2Q=="}]});
        assert.ok(["draw_configure_generation","draw_record_recoverable_image","draw_fail_generation"].some(name=>url.endsWith(name)));
        return new Response(null,{status:204});
      }});
    const response=await handle(new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer host"},
      body:JSON.stringify({action:"generate",sessionId:id,concept,settings})}));
    assert.equal(response.status,expected);
    assert.equal(calls.filter(url=>url.endsWith("images/generations")).length,expected===200?1:0);
    assert.equal(calls.filter(url=>url.endsWith("chat/completions")).length,concept.startsWith("Kirby")||settings.subject?0:1);
    assert.equal(calls.filter(url=>url.endsWith("draw_fail_generation")).length,expected!==200&&!concept.startsWith("Kirby")&&!settings.subject?1:0);
  }
});

test("object-aware colour review is bound to the generated image and stores the reviewed palette",async t=>{
  const {createDrawHandler}=await handler,{assignColours}=await colouring;
  const crypto=require("node:crypto"),id="11111111-1111-4111-8111-111111111111",
    generation="22222222-2222-4222-8222-222222222222",image="/9j/2Q==";
  const input=grid(),original=assignColours(segment(input.data,input.width,input.height,4),4);original.image=image;
  const suggested=["#ffaacc","#aabbcc","#33aa55","#aa8844"],palette=["#73b6e3","#4e8b52","#ba925a","#f5a7c0"];
  const targets=original.regions.map((_,i)=>palette[i%4]);
  t.mock.method(console,"error",()=>{});
  for(const outcome of ["success","missing-details","uncertain","invalid-review","wrong-image","invalid-plan","duplicate-id","already-claimed"]) {
    const aiCalls=[],stores=[],clears=[];
    const art=structuredClone(original);if(outcome==="wrong-image")art.image="/9j/AA==";
    const handle=createDrawHandler({url:"https://example.test",serviceKey:"service",anonKey:"anon",openAIKey:"test",
      fetchImpl:async(url,options={})=>{
        if(url.endsWith("/auth/v1/user"))return Response.json({id});
        if(url.endsWith("draw_begin_colour_review"))return outcome==="already-claimed"?
          Response.json({message:"The colour review is already running or finished"},{status:400}):
          Response.json({colour_count:4,concept:"A sunny garden with blue sky",audience:"children",
            image_hash:crypto.createHash("sha256").update(image).digest("hex")});
        if(url.endsWith("chat/completions")){
          aiCalls.push(JSON.parse(options.body));
          const regions=targets.map((target,i)=>({id:i+1,target})).reverse();
          if(outcome==="duplicate-id")regions[1].id=regions[0].id;
          const ideaReview=outcome==="missing-details"?{decision:"missing",missing:["A red kite"]}:
            outcome==="uncertain"?{decision:"uncertain",missing:[]}:
              outcome==="invalid-review"?{decision:"missing",missing:[]}:{decision:"matched",missing:[]};
          return Response.json({choices:[{message:{content:JSON.stringify({palette,originality,ideaReview,
            regions:outcome==="invalid-plan"?regions.slice(1):regions})}}]});
        }
        if(url.endsWith("draw_store_art")){stores.push(JSON.parse(options.body));return new Response(null,{status:204});}
        assert.ok(url.endsWith("draw_fail_generation"));clears.push(JSON.parse(options.body));
        return new Response(null,{status:204});
      }});
    const response=await handle(new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer host"},
      body:JSON.stringify({action:"store",sessionId:id,generation,title:"Garden",palette:suggested,art,reviewColours:true,players:["PrivateName"]})}));
    const stored=["success","missing-details","uncertain","invalid-review"].includes(outcome);
    assert.equal(response.status,stored?200:["invalid-plan","duplicate-id"].includes(outcome)?502:409);
    assert.equal(aiCalls.length,[ "success","missing-details","uncertain","invalid-review","invalid-plan","duplicate-id"].includes(outcome)?1:0);
    assert.equal(clears.length,["wrong-image","invalid-plan","duplicate-id"].includes(outcome)?1:0);
    assert.equal(stores.length,stored?1:0);
    if(stored){
      const prompt=aiCalls[0].messages.find(message=>message.role==="user").content;
      assert.equal(prompt[1].image_url.url,"data:image/jpeg;base64,"+image);
      assert.match(prompt[2].image_url.url,/^data:image\/png;base64,/);
      assert.deepEqual([...Buffer.from(prompt[2].image_url.url.split(",")[1],"base64").subarray(0,8)],[137,80,78,71,13,10,26,10]);
      const metadata=JSON.parse(prompt[0].text);
      assert.equal(metadata.areas.length,art.regions.length);
      assert.deepEqual(metadata.areas[0],[1,...art.regions[0].label,...art.regions[0].bounds]);
      assert.equal(JSON.stringify(aiCalls).includes("PrivateName"),false);
      assert.deepEqual(stores[0].p_palette,palette);
      assert.equal(palette[stores[0].p_art.regions[0].colour-1],"#73b6e3");
      assert.equal(stores[0].p_art.image,image);
      assert.equal(stores[0].p_art.colourReview.version,2);
      assert.deepEqual(stores[0].p_art.colourReview.targets[0],{id:1,target:palette[0]});
      assert.deepEqual(stores[0].p_art.ideaReview,outcome==="missing-details"?{decision:"missing",missing:["A red kite"]}:
        outcome==="success"?{decision:"matched",missing:[]}:{decision:"uncertain",missing:[]});
      assert.ok(aiCalls[0].response_format.json_schema.schema.required.includes("ideaReview"));
    }
  }
});

test("AI region IDs cannot be replaced by palette indices or shifted response positions",async()=>{
  const {validateColourTargets}=await rules;
  assert.deepEqual(validateColourTargets([{id:3,target:"#33AA55"},{id:1,target:"#ff88aa"},{id:2,target:"#88bbff"}],3),
    ["#ff88aa","#88bbff","#33aa55"]);
  for(const regions of [
    [{id:1,target:"#ff88aa"},{id:1,target:"#88bbff"}],
    [{id:0,target:"#ff88aa"},{id:2,target:"#88bbff"}],
    [{id:1,target:"#ff88aa"},{id:3,target:"#88bbff"}],
    [{id:1,target:"#ff88aa"}],
    [{id:1,target:"pink"},{id:2,target:"#88bbff"}],
    ["#ff88aa","#88bbff"],
  ])assert.throws(()=>validateColourTargets(regions,2),/identify every area exactly once/);
});

test("new generation jobs require image screening even when the browser disables colour review",async t=>{
  const {createDrawHandler}=await handler,{assignColours}=await colouring,input=grid(),crypto=require("node:crypto");
  const id="11111111-1111-4111-8111-111111111111",generation="22222222-2222-4222-8222-222222222222";
  const art=assignColours(segment(input.data,input.width,input.height,4),4);art.image="/9j/2Q==";
  const palette=["#112233","#223344","#334455","#445566"],regions=art.regions.map(region=>({id:region.id,target:palette[(region.id-1)%4]}));
  t.mock.method(console,"error",()=>{});
  for(const outcome of ["allow","block","uncertain","missing","duplicate","wrong-image","unscreened"]) {
    const calls=[],stores=[],context={colour_count:4,concept:"An original garden",audience:"children",
      image_hash:crypto.createHash("sha256").update(art.image).digest("hex"),policy_version:1,input_screened:outcome!=="unscreened"};
    const handle=createDrawHandler({url:"https://example.test",serviceKey:"service",anonKey:"anon",openAIKey:"test",
      fetchImpl:async(url,options={})=>{
        calls.push(url);
        if(url.endsWith("/auth/v1/user"))return Response.json({id});
        if(url.endsWith("draw_generation_context"))return Response.json(context);
        if(url.endsWith("draw_begin_colour_review"))return outcome==="duplicate"?Response.json({message:"Already claimed"},{status:400}):Response.json(context);
        if(url.endsWith("chat/completions"))return Response.json({choices:[{message:{content:JSON.stringify({palette,regions,
          originality:outcome==="missing"?undefined:outcome==="block"?{decision:"block",category:"character"}:
            outcome==="uncertain"?{decision:"uncertain",category:"uncertain"}:originality})}}]});
        if(url.endsWith("draw_store_art"))stores.push(JSON.parse(options.body));
        assert.ok(["draw_approve_art","draw_store_art","draw_fail_generation"].some(name=>url.endsWith(name)));
        return new Response(null,{status:204});
      }});
    const response=await handle(new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer host"},
      body:JSON.stringify({action:"store",sessionId:id,generation,title:"Garden",palette,
        art:outcome==="wrong-image"?{...art,image:"/9j/AA=="}:art,reviewColours:false})}));
    assert.equal(response.status,outcome==="allow"?200:outcome==="missing"?502:["duplicate","wrong-image"].includes(outcome)?409:422);
    assert.equal(stores.length,outcome==="allow"?1:0);
    assert.equal(calls.filter(url=>url.endsWith("draw_approve_art")).length,outcome==="allow"?1:0);
    assert.equal(calls.filter(url=>url.endsWith("draw_fail_generation")).length,["allow","duplicate"].includes(outcome)?0:1);
    assert.equal(calls.filter(url=>url.endsWith("images/generations")).length,0);
    assert.equal(calls.filter(url=>url.endsWith("chat/completions")).length,["duplicate","wrong-image","unscreened"].includes(outcome)?0:1);
    if(outcome==="allow")assert.deepEqual(stores[0].p_art.screening,{version:1,input:"allowed",image:"allowed"});
  }
});

test("generation and colour review preserve exact preset/custom palettes and reject browser substitutions",async()=>{
  const {createDrawHandler}=await handler,{normaliseDrawSettings,presetColours}=await import("../js/draw-settings.mjs");
  const {assignColours}=await colouring,input=grid(),crypto=require("node:crypto");
  const id="11111111-1111-4111-8111-111111111111",generation="22222222-2222-4222-8222-222222222222",image="/9j/2Q==";
  for(const selection of [{paletteId:"ocean"},{paletteId:"nature",colours:presetColours("nature",17)},
    {paletteId:"custom",colours:["#112233","#445566","#778899","#aabbcc"]}]) {
    for(const substituted of [false,true]) {
      const settings=normaliseDrawSettings(selection),palette=settings.colours,calls=[],stores=[];
      const art=assignColours(segment(input.data,input.width,input.height,palette.length),palette.length);art.image=image;
      const context={colour_count:palette.length,concept:"An original garden",audience:"children",settings,
        image_hash:crypto.createHash("sha256").update(image).digest("hex"),policy_version:1,input_screened:true};
      const different=palette.map((_,i)=>"#"+(i+12345).toString(16).padStart(6,"0"));
      const handle=createDrawHandler({url:"https://example.test",serviceKey:"service",anonKey:"anon",openAIKey:"test",
        fetchImpl:async(url,options={})=>{
          calls.push(url);
          if(url.endsWith("/auth/v1/user"))return Response.json({id});
          if(url.endsWith("draw_begin_generation"))return Response.json({generation,colour_count:30,audience:"children"});
          if(url.endsWith("draw_begin_colour_review"))return Response.json(context);
          if(url.endsWith("moderations"))return Response.json({results:[{flagged:false}]});
          if(url.endsWith("images/generations"))return Response.json({data:[{b64_json:image}]});
          if(url.endsWith("chat/completions")){
            const data=JSON.parse(options.body),review=data.response_format.json_schema.name==="draw_object_colours";
            const userMessage=data.messages.find(message=>message.role==="user").content;
            assert.deepEqual(JSON.parse(userMessage instanceof Array?userMessage[0].text:userMessage).fixedPalette,palette);
            return Response.json({choices:[{message:{content:JSON.stringify(review?{palette:different,originality,
              regions:art.regions.map(region=>({id:region.id,target:palette[(region.id-1)%palette.length]}))}:
              {title:"Garden",palette:different,originality})}}]});
          }
          if(url.endsWith("draw_store_art"))stores.push(JSON.parse(options.body));
          assert.ok(["draw_configure_generation","draw_record_recoverable_image","draw_approve_art","draw_store_art","draw_fail_generation"].some(name=>url.endsWith(name)));
          return new Response(null,{status:204});
        }});
      const request=body=>new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer host"},body:JSON.stringify(body)});
      const generated=await handle(request({action:"generate",sessionId:id,concept:"Garden",settings}));
      assert.equal(generated.status,200);assert.deepEqual((await generated.json()).palette,palette);
      const response=await handle(request({action:"store",sessionId:id,generation,title:"Garden",art,reviewColours:true,
        palette:substituted?[different[0],...palette.slice(1)]:palette}));
      assert.equal(response.status,substituted?409:200);
      assert.equal(calls.filter(url=>url.endsWith("images/generations")).length,1);
      assert.equal(calls.filter(url=>url.endsWith("chat/completions")).length,substituted?1:2);
      assert.equal(stores.length,substituted?0:1);
      if(!substituted)assert.deepEqual(stores[0].p_palette,palette);
    }
  }
});

test("explicit area targets select pink palette number 1 for the character and green number 10 for grass",async()=>{
  const {validateColourTargets,validateArt}=await rules,{assignColours}=await colouring,input=grid();
  const art=segment(input.data,input.width,input.height,30);
  const palette=Array.from({length:30},(_,i)=>`#${(i*70000).toString(16).padStart(6,"0")}`);
  palette[0]="#ff88aa";palette[9]="#62a542";
  const targets=[palette[0],palette[9],...palette.filter((_,i)=>i!==0&&i!==9)];
  const response=targets.map((target,i)=>({id:i+1,target})).reverse();
  assignColours(art,30,palette,validateColourTargets(response,30));art.image="/9j/2Q==";
  assert.equal(art.regions[0].colour,1);
  assert.equal(art.regions[1].colour,10);
  assert.equal(validateArt(art,30).regions.length,30);
});

test("the visual region map is a valid PNG with exact area outlines and blue numeric labels",async()=>{
  const {regionMap}=await import("../supabase/functions/draw-ai/region-map.mjs"),zlib=require("node:zlib");
  const art={width:40,height:24,regions:[{id:1,label:[10,10],labelSize:10,runs:[]},{id:2,label:[30,10],labelSize:10,runs:[]}]};
  for(let y=3;y<21;y++){art.regions[0].runs.push([y,2,17]);art.regions[1].runs.push([y,22,16]);}
  const png=Buffer.from(await regionMap(art),"base64"),data=[];
  assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  for(let offset=8;offset<png.length;){
    const length=png.readUInt32BE(offset),type=png.toString("ascii",offset+4,offset+8);
    assert.equal(zlib.crc32(png.subarray(offset+4,offset+8+length)),png.readUInt32BE(offset+8+length));
    if(type==="IHDR"){assert.equal(png.readUInt32BE(offset+8),40);assert.equal(png.readUInt32BE(offset+12),24);}
    if(type==="IDAT")data.push(png.subarray(offset+8,offset+8+length));
    offset+=length+12;
  }
  const raw=zlib.inflateSync(Buffer.concat(data)),pixel=(x,y)=>[...raw.subarray(y*(40*4+1)+1+x*4,y*(40*4+1)+1+x*4+4)];
  assert.equal(raw.length,(40*4+1)*24);
  assert.deepEqual(pixel(2,3),[0,0,0,255]);
  assert.deepEqual(pixel(0,0),[255,255,255,255]);
  assert.deepEqual(pixel(20,10),[255,255,255,255]);
  assert.deepEqual(pixel(10,7),[0,56,160,255]);
  assert.deepEqual(pixel(29,7),[0,56,160,255]);
});

test("generation conflicts do not clear another job and failed cleanup stays visible",async t=>{
  const {createDrawHandler}=await handler;
  const id="11111111-1111-4111-8111-111111111111",generation="22222222-2222-4222-8222-222222222222";
  t.mock.method(console,"error",()=>{});
  for(const conflict of [true,false]) {
    let clears=0;
    const handle=createDrawHandler({url:"https://example.test",serviceKey:"service",anonKey:"anon",openAIKey:"test",
      fetchImpl:async(url)=>{
        if(url.endsWith("/auth/v1/user"))return Response.json({id});
        if(url.endsWith("draw_begin_generation"))return conflict?
          Response.json({message:"Drawing preparation is already running"},{status:400}):
          Response.json({generation,colour_count:4,audience:"children"});
        if(url.endsWith("moderations"))throw new Error("Network unavailable");
        assert.ok(url.endsWith("draw_fail_generation"));clears++;return new Response(null,{status:503});
      }});
    const response=await handle(new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer host"},
      body:JSON.stringify({action:"generate",sessionId:id,concept:"A garden"})}));
    assert.equal(response.status,conflict?409:502);
    assert.match((await response.json()).error,conflict?/already running/:/could not be cleared/);
    assert.equal(clears,conflict?0:1);
  }
});

test("the host palette is read-only and preparation stays locked until the request finishes",async()=>{
  function node() {
    return {children:[],value:"",style:{},attributes:{},classList:{toggle(){},add(){},remove(){}},appendChild(value){this.children.push(value);},
      append(...values){this.children.push(...values);},replaceChildren(){this.children=[];},setAttribute(name,value){this.attributes[name]=value;},getAttribute(name){return this.attributes[name];},addEventListener(){},
      querySelectorAll(tag){return this.children.flatMap(child=>[...(child.tag===tag?[child]:[]),...(child.querySelectorAll?child.querySelectorAll(tag):[])]);}};
  }
  const nodes=new Map();
  const $=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);};
  const document={createElement(tag){return Object.assign(node(),{tag});},createTextNode(text){return {text};},
    querySelectorAll(){return [$("draw-prepare")];}};
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  const context={$,document,busy:true,embedded:false,paletteKey:"",invitationKey:"",codes:{},ideaReview:null,previewing:false,preparationStatus:{stage:"none"},artVersion:"art",records:()=>[],board:{render(){}},
    current:{id:"drawing",state:{title:"Picture",phase:"setup",turn:0,palette:["#ff0000","#00ff00"],players:[{name:"Pip",filled:0},{name:"Ada",filled:0}],artVersion:"art",regions:[{filledBy:null}]}}};
  $("draw-area-seconds").value="12";
  vm.runInNewContext(source.slice(source.indexOf("  function renderDurationPlan()"),source.indexOf("  function setBusy("))+
    source.slice(source.indexOf("  function drawNextStep("),source.indexOf("  async function open(")),context);
  context.render();assert.equal($("draw-palette").querySelectorAll("input").length,0);
  assert.equal($("draw-area-count").textContent,"1 numbered area; 1 remaining.");
  assert.equal($("draw-palette").children.length,2);
  assert.equal($("draw-palette").children[0].children[0].style.backgroundColor,"#ff0000");
  assert.match($("draw-idea-review").children[0].textContent,/unavailable/);
  context.ideaReview={decision:"missing",missing:["A red kite"]};context.render();
  assert.match($("draw-idea-review").children[0].textContent,/may be missing/);
  assert.equal($("draw-idea-review").children[1].children[0].textContent,"A red kite");
  assert.match($("draw-idea-review").children[2].textContent,/still start/);
  assert.equal($("draw-colour-preview").attributes["aria-pressed"],"false");
  context.previewing=true;context.render();
  assert.equal($("draw-colour-preview").attributes["aria-pressed"],"true");
  assert.equal($("draw-colour-preview").textContent,"Show actual progress");
  context.current.state.artVersion="";context.render();assert.equal($("draw-palette").children.length,0);
  context.current.state.artVersion="art";context.render();assert.equal($("draw-palette").children.length,2);
  context.busy=false;context.render();assert.equal($("draw-palette").querySelectorAll("input").length,0);
  context.current.state.phase="roll";context.render();assert.equal($("draw-palette").querySelectorAll("input").length,0);
  let recordReads=0;
  context.records=()=>{recordReads++;return [{slot:0,host:true,joinCode:"ABCDE-FGHJK"},{slot:1,host:false}];};
  context.invitationKey="";context.render();
  assert.equal(recordReads,1);
  assert.equal($("draw-play").textContent,"Play As Pip");
  assert.equal($("draw-invitations").children[0].children[1].children[0].textContent,"ABCDE-FGHJK");
  assert.equal($("draw-invitations").children[0].querySelectorAll("button")[0].disabled,false);
  assert.equal($("draw-invitations").children[1].querySelectorAll("button")[0].disabled,true);
  assert.equal($("draw-invitations").children[1].querySelectorAll("button")[1].disabled,false);
  context.codes={};context.invitationKey="";recordReads=0;context.render();
  assert.equal(recordReads,1);
  assert.equal(context.codes[0],"ABCDE-FGHJK");
  context.records=()=>[{slot:0,host:true,joinCode:"ABCDE-FGHJK"}];
  context.render();
  assert.equal($("draw-invitations").children[1].querySelectorAll("button")[1].disabled,true);
  let reject;
  Object.assign(context,{busy:false,loading:false,user:{},readSceneSettings:()=>({}),message(text){$("draw-action-message").textContent=text;},
    error(value){context.message(value.message);},async refreshPreparationStatus(){},edge:()=>new Promise((_resolve,fail)=>{reject=fail;})});
  context.current.state.phase="setup";
  vm.runInNewContext(source.slice(source.indexOf("  function setBusy("),source.indexOf("  function playerFields("))+
    source.slice(source.indexOf("  async function run("),source.indexOf("  async function createCode("))+
    source.slice(source.indexOf("  async function prepare("),source.indexOf("  async function manage(")),context);
  const work=context.run(context.prepare);
  assert.equal($("draw-prepare").disabled,true);
  assert.equal($("draw-prepare").textContent,"Preparing picture...");
  assert.equal($("draw-prepare").attributes["aria-busy"],"true");
  context.render();assert.equal($("draw-prepare").disabled,true);
  reject(new Error("Preparation failed."));await work;
  assert.equal($("draw-prepare").disabled,false);assert.equal($("draw-prepare").textContent,"Prepare picture");
  assert.equal($("draw-prepare").attributes["aria-busy"],"false");
  assert.equal($("draw-action-message").textContent,"Preparation failed.");
});

test("browser preparation failures retain the image and can resume without generating another",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  const html=fs.readFileSync(path.join(__dirname,"..","draw-host.html"),"utf8");
  assert.equal(html.includes("draw-cancel-prepare"),false);
  assert.equal(source.includes("draw-cancel-prepare"),false);
  for(const statusFails of [false,true]) {
    const nodes=new Map(),calls=[];
    const $=id=>{if(!nodes.has(id))nodes.set(id,{setAttribute(){}});return nodes.get(id);};
    const context={$,
      document:{querySelectorAll:()=>[$("draw-prepare")]},console:{error(){}},
      current:{id:"drawing",state:{phase:"setup"}},user:{},busy:false,loading:false,preparationStatus:{stage:"ready",generation:"generation"},
      render(){},renderDrawNextStep(){},readSceneSettings:()=>({}),message(text){$("draw-action-message").textContent=text;},
      error(value){context.message(value.message);},
      Image:class {set src(_value){this.onerror();}},
      edge:async body=>{
        calls.push(body);
        if(body.action==="generate")return {generation:"generation",image:"/9j/2Q=="};
        throw new Error("Unexpected AI request");
      },rpc:async(name,args)=>{calls.push({action:name,...args});return {generation:"generation",image:"/9j/2Q=="};},
      async refreshPreparationStatus(){if(statusFails)throw new Error("Database unavailable");}};
    vm.runInNewContext(source.slice(source.indexOf("  function setBusy("),source.indexOf("  function playerFields("))+
      source.slice(source.indexOf("  async function run("),source.indexOf("  async function createCode("))+
      source.slice(source.indexOf("  async function prepare("),source.indexOf("  async function manage(")),context);
    await context.run(context.prepare);
    assert.equal(context.busy,false);assert.equal($("draw-prepare").disabled,false);
    assert.equal($("draw-prepare").textContent,"Prepare picture");
    assert.match($("draw-action-message").textContent,/generated image could not be opened/);
    assert.equal($("draw-action-message").textContent.includes("Could not check"),statusFails);
    if(!statusFails) {
      assert.match($("draw-action-message").textContent,/still available/);
      await context.run(()=>context.prepare(true));
      assert.deepEqual(calls.map(body=>body.action),["generate","draw_recover_preparation"]);
      assert.equal(calls[1].p_generation,"generation");
    }
  }
});

test("resuming a generated picture completes preparation without requesting a new image",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8"),nodes=new Map(),calls=[];
  const $=id=>{if(!nodes.has(id))nodes.set(id,{setAttribute(){}});return nodes.get(id);};
  const input=grid(),palette=["#112233","#223344","#334455","#445566"];
  const context={$,
    current:{id:"drawing",state:{phase:"setup",artVersion:""}},preparationStatus:{stage:"ready",generation:"original"},
    document:{createElement(){return {getContext(){return {drawImage(){},getImageData(){return {data:input.data};}};}};}},
    window:{StoryBridgeDrawArt:{segment:()=>segment(input.data,input.width,input.height,4)}},
    Image:class {set src(_value){this.onload();}},console,testColouring:await colouring,
    message(){},async rpc(name,args){calls.push([name,args]);return {generation:"original",image:"/9j/2Q==",title:"Garden",palette};},
    async edge(body){calls.push([body.action,body]);return {prepared:true};},async open(){},async list(){}};
  const preparation=source.slice(source.indexOf("  async function prepare("),source.indexOf("  async function manage("))
    .replace('import("./draw-colours.mjs?v=neighbours2")',"Promise.resolve(testColouring)");
  vm.runInNewContext(preparation,context);
  await context.prepare(true);
  assert.deepEqual(calls.map(call=>call[0]),["draw_recover_preparation","store"]);
  assert.equal(calls[1][1].generation,"original");assert.equal(calls[1][1].art.image,"/9j/2Q==");
  calls.length=0;context.current.state.artVersion="old";
  context.edge=async body=>{calls.push([body.action,body]);throw new Error("Connection interrupted");};
  context.open=async()=>{context.current.state.artVersion="new";};
  context.message=text=>{context.notice=text;};
  await context.prepare(true);
  assert.deepEqual(calls.map(call=>call[0]),["draw_recover_preparation","store"]);
  assert.match(context.notice,/saved despite the interruption/);
});

test("preparation status fails closed when it cannot be verified",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  let fail=false,renders=0;
  const context={current:{id:"drawing"},preparationStatus:{stage:"none"},render(){renders++;},
    async rpc(){if(fail)throw new Error("Offline");return {stage:"ready",generation:"11111111-1111-4111-8111-111111111111",
      expiresAt:"2999-01-01T00:00:00Z"};}};
  vm.runInNewContext(source.slice(source.indexOf("  async function refreshPreparationStatus("),
    source.indexOf("  async function list(")),context);
  await context.refreshPreparationStatus("drawing");assert.equal(context.preparationStatus.stage,"ready");
  fail=true;await assert.rejects(context.refreshPreparationStatus("drawing"),/Offline/);
  assert.equal(context.preparationStatus,null);assert.equal(renders,2);
});

test("prepared drawings accept empty storage acknowledgements but reject missing contexts and database failures",async()=>{
  const {createDrawHandler}=await handler;
  const id="11111111-1111-4111-8111-111111111111",generation="22222222-2222-4222-8222-222222222222";
  const input=grid(),art=segment(input.data,input.width,input.height,30);art.image="/9j/2Q==";
  const palette=Array.from({length:30},(_,i)=>`#${(i*70000).toString(16).padStart(6,"0")}`);
  for(const [emptyContext,storageStatus,expected] of [[false,204,200],[false,503,502],[true,204,502]]) {
    let stores=0,clears=0;
    const handle=createDrawHandler({url:"https://example.test",serviceKey:"service",anonKey:"anon",
      fetchImpl:async(url)=>{
        if(url.endsWith("/auth/v1/user"))return Response.json({id});
        if(url.endsWith("draw_generation_context"))return emptyContext?new Response(null,{status:204}):Response.json({colour_count:30});
        if(url.endsWith("draw_fail_generation")){clears++;return new Response(null,{status:204});}
        assert.ok(url.endsWith("draw_store_art"));stores++;return new Response(null,{status:storageStatus});
      }});
    const response=await handle(new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer host"},
      body:JSON.stringify({action:"store",sessionId:id,generation,title:"Garden",palette,art})}));
    const result=await response.json();assert.equal(response.status,expected);
    if(expected===200)assert.equal(result.prepared,true);else assert.equal(typeof result.error,"string");
    assert.equal(stores,emptyContext?0:1);
    assert.equal(clears,!emptyContext&&storageStatus!==204?1:0);
  }
});

test("drawing action messages and failures appear under the controls, while setup messages stay at the top",()=>{
  const logs=[],nodes={"draw-message":{},"draw-action-message":{}},
    context={$:id=>nodes[id],current:null,window:{},console:{error(...values){logs.push(values);}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"..","js","common.js"),"utf8"),context);
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  vm.runInNewContext(source.slice(source.indexOf("  function message("),source.indexOf("  var board =")),context);
  context.message("Choose your settings.");
  assert.equal(nodes["draw-message"].textContent,"Choose your settings.");
  assert.equal(nodes["draw-action-message"].textContent,"");
  context.current={id:"drawing"};context.message("AI is preparing your picture...");
  assert.equal(nodes["draw-message"].textContent,"");
  assert.equal(nodes["draw-action-message"].textContent,"AI is preparing your picture...");
  context.error(new Error("Preparation failed. Try again."));
  assert.equal(nodes["draw-action-message"].textContent,"Preparation failed. Try again.");
  assert.equal(logs.length,1);
  context.current=null;context.message("Drawing saved and closed.");
  assert.equal(nodes["draw-message"].textContent,"Drawing saved and closed.");
  assert.equal(nodes["draw-action-message"].textContent,"");
});

test("Draw player fields keep names and the Draw Master choice under Player 1 when the count changes",()=>{
  function node(tag) {
    return {tag,children:[],value:"",append(...children){this.children.push(...children);},
      appendChild(child){this.children.push(child);},replaceChildren(){this.children=[];},
      querySelectorAll(selector){
        return this.children.flatMap(child=>[
          ...(child.tag==="input"&&(selector==="input"||selector===`input[type="${child.type}"]`)?[child]:[]),
          ...(child.querySelectorAll?child.querySelectorAll(selector):[])
        ]);
      }};
  }
  const fields=node("div"),count={value:"2"};
  const find=id=>{const visit=root=>root.id===id?root:root.children?.map(visit).find(Boolean);return visit(fields);};
  const context={$:id=>id==="draw-player-fields"?fields:id==="draw-player-count"?count:find(id),
    document:{createElement:node,createTextNode:text=>({text})}};
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  vm.runInNewContext(source.slice(source.indexOf("  function playerFields()"),source.indexOf("  function render()")),context);
  context.playerFields();
  assert.equal(fields.children.length,2);
  assert.equal(fields.children[0].children[1].className,"game-host-player-choice");
  assert.equal(fields.children[0].children[1].children[0].id,"draw-host-playing");
  assert.equal(fields.children[0].children[1].children[1].text,"Player 1 is the Draw Master and will play too");
  find("draw-name-0").value="River";find("draw-name-1").value="Sky";find("draw-host-playing").checked=true;
  count.value="10";context.playerFields();
  assert.equal(fields.querySelectorAll('input[type="text"]').length,10);
  assert.equal(find("draw-name-0").value,"River");assert.equal(find("draw-name-1").value,"Sky");
  assert.equal(find("draw-name-2").value,"");assert.equal(find("draw-host-playing").checked,true);
  find("draw-host-playing").checked=false;count.value="2";context.playerFields();
  assert.equal(fields.querySelectorAll('input[type="text"]').length,2);
  assert.equal(find("draw-name-1").value,"Sky");assert.equal(find("draw-host-playing").checked,false);
});

test("opening a drawing collapses settings once, and closing it restores setup",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8"),nodes=new Map();
  const $=id=>{if(!nodes.has(id))nodes.set(id,{value:"",maxLength:4000,open:true,addEventListener(){},replaceChildren(){},classList:{add(){},remove(){}}});return nodes.get(id);};
  const session={id:"drawing",concept:"Garden",audience:"children",colour_count:30,expires_at:"2999-01-01T00:00:00Z",
    state:{artVersion:"",players:[{name:"River"}],drawSettings:{themeId:"garden",complexity:"simple",subject:"A dragon",setting:"A waterfall",mood:"calm"}}};
  const query={select(){return this;},eq(){return this;},async single(){return {data:session};}};
  const calls=[],context={$,drawOptions:await import("../js/draw-settings.mjs"),current:null,artVersion:"",client:{from:()=>query},board:{clear(){}},render(){},
    async rpc(name,args){calls.push([name,args]);return name==="draw_preparation_status"?{stage:"none"}:[];},async list(){},message(){},
    window:{confirm:()=>true,addEventListener(){},localStorage:{removeItem(){}}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"..","js","common.js"),"utf8"),context);
  context.updateConceptCount=context.window.StoryBridge.bindCharacterCounter($("draw-concept"),$("draw-concept-count"));
  vm.runInNewContext(source.slice(source.indexOf("  function selectTheme("),source.indexOf("  function setBusy("))+
    source.slice(source.indexOf("  async function open("),source.indexOf("  async function list("))+
    source.slice(source.indexOf("  async function manage("),source.indexOf("  async function create(")),context);
  await context.open("drawing");assert.equal($("draw-settings").open,false);
  assert.equal($("draw-theme").value,"custom");assert.equal($("draw-complexity").value,"simple");
  assert.match($("draw-concept").value,/Main subject: A dragon.*Setting: A waterfall/);
  assert.equal($("draw-concept-count").textContent,`${$("draw-concept").value.length} / 4,000 characters`);
  assert.equal($("draw-mood").value,"calm");
  $("draw-settings").open=true;await context.open("drawing");assert.equal($("draw-settings").open,true);
  assert.equal(($("draw-concept").value.match(/Main subject:/g)||[]).length,1);
  for(const action of ["save","end"]) {
    $("draw-settings").open=false;await context.manage(action,"drawing");
    assert.equal(context.current,null);assert.equal($("draw-settings").open,true);
    await context.open("drawing");
  }
  assert.deepEqual(calls.filter(([name])=>name==="draw_host_action").map(([,args])=>args.p_action),["end"]);
  assert.equal(calls.filter(([name])=>name==="draw_save_close").length,1);
});

test("creating a drawing is blocked even if the existing drawing is not open",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  let submit,pending,error,prevented=false;
  const form={addEventListener(_name,fn){submit=fn;}};
  const context={$:id=>id==="draw-create-form"?form:null,current:null,user:{id:"host"},client:{},draftKey:"draft",
    window:{localStorage:{getItem:()=>null},StoryBridge:{activeModeSessions:async()=>[{id:"active"}]}},
    run(fn){pending=fn().catch(value=>{error=value;});}};
  vm.runInNewContext(source.slice(source.indexOf('  $("draw-create-form").addEventListener'),
    source.indexOf('  $("draw-recover").addEventListener')),context);
  submit({preventDefault(){prevented=true;}}); await pending;
  assert.equal(prevented,true);
  assert.match(error.message,/Save or end your current drawing/);
});

test("Draw switching stays on cancellation, saves eligible work, and verifies server cleanup before navigation",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  let handler,pending,error,navigated=false,active=[{id:"drawing"}],decision="stay",canSave;
  const actions=[];
  const context={$:()=>({addEventListener(_name,fn){handler=fn;}}),client:{},user:{id:"host"},
    current:{id:"drawing",state:{phase:"roll"}},preparationStatus:{stage:"none"},
    async manage(action,id,confirmed){assert.equal(confirmed,true);actions.push([action,id]);active=[];},
    window:{StoryBridge:{activeModeSessions:async()=>active,
      chooseModeSwitch:async(mode,count,eligible)=>{assert.equal(mode,"Draw");assert.equal(count,1);canSave=Boolean(eligible);return decision;}}},
    run(fn){pending=fn().catch(value=>{error=value;});},navigate(){navigated=true;}};
  vm.runInNewContext(source.slice(source.indexOf('  $("draw-return").addEventListener'),
    source.indexOf("  async function init()")),context);
  handler();await pending;
  assert.equal(error,undefined);
  assert.equal(canSave,true);
  assert.deepEqual(actions,[]);
  assert.equal(navigated,false);
  context.current.state.phase="setup";context.preparationStatus=null;handler();await pending;assert.equal(canSave,false);
  context.preparationStatus={stage:"ready"};handler();await pending;assert.equal(canSave,false);
  context.preparationStatus={stage:"none"};decision="save";handler();await pending;
  assert.deepEqual(actions,[["save","drawing"]]);assert.equal(navigated,true);
  navigated=false;active=[{id:"drawing"}];decision="end";
  context.manage=async()=>{throw new Error("End failed");};
  handler();await pending;assert.match(error.message,/End failed/);assert.equal(navigated,false);
  active=[];handler();await pending;assert.equal(navigated,true);
});

test("the host can update an active drawing's turn limit and restore All",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  let handler,pending;
  const select={value:"3",addEventListener(_name,fn){handler=fn;}},calls=[];
  const context={$:()=>select,busy:false,loading:false,current:{id:"drawing",state:{areasPerTurn:null}},
    run(fn){pending=fn();},rpc:async(name,args)=>calls.push([name,args]),open:async()=>{},message(){}};
  vm.runInNewContext(source.slice(source.indexOf('  $("draw-turn-limit").addEventListener'),
    source.indexOf('  $("draw-area-seconds").addEventListener')),context);
  handler.call(select); await pending;
  assert.equal(calls[0][0],"draw_set_turn_limit"); assert.equal(calls[0][1].p_limit,3);
  select.value="all"; handler.call(select); await pending;
  assert.equal(calls[1][1].p_limit,null);
  context.loading=true; select.value="2"; handler.call(select);
  assert.equal(select.value,"all"); assert.equal(calls.length,2);
});

test("Draw time guidance follows preparation, progress and the host's pace",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8"),nodes=new Map();
  const $=id=>{if(!nodes.has(id))nodes.set(id,{textContent:"",value:"",classList:{toggle(_name,value){this.hidden=value;}}});return nodes.get(id);};
  const state={artVersion:"",regions:[]},context={$,current:{state}};
  vm.runInNewContext(source.slice(source.indexOf("  function renderDurationPlan()"),source.indexOf("  function setBusy(")),context);
  $("draw-area-seconds").value="12";
  context.renderDurationPlan();assert.equal($("draw-duration-plan").classList.hidden,true);
  state.artVersion="picture";state.regions=Array.from({length:150},()=>({filledBy:null}));
  context.renderDurationPlan();
  assert.equal($("draw-duration-plan").classList.hidden,false);
  assert.equal($("draw-area-count").textContent,"150 numbered areas; 150 remaining.");
  assert.equal($("draw-duration-estimate").textContent,"Estimated remaining play time: about 30 minutes.");
  state.regions[0].filledBy=0;$("draw-area-seconds").value="6";context.renderDurationPlan();
  assert.equal($("draw-area-count").textContent,"150 numbered areas; 149 remaining.");
  assert.equal($("draw-duration-estimate").textContent,"Estimated remaining play time: about 14.9 minutes.");
  for(const value of ["","0","301","1.5","foo"]) {
    $("draw-area-seconds").value=value;context.renderDurationPlan();
    assert.match($("draw-duration-estimate").textContent,/whole number from 1 to 300/);
  }
  $("draw-area-seconds").value="1";state.regions.forEach(region=>{region.filledBy=0;});
  context.renderDurationPlan();assert.equal($("draw-duration-estimate").textContent,"Picture complete.");
  state.regions=[{}];context.renderDurationPlan();
  assert.match($("draw-area-count").textContent,/unavailable/);assert.equal($("draw-duration-estimate").textContent,"");
});

test("Draw next steps follow preparation, recovery, turns and completion",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8"),context={};
  vm.runInNewContext(source.slice(source.indexOf("  function drawNextStep("),source.indexOf("  function renderDrawNextStep(")),context);
  const state={phase:"setup",artVersion:"",players:[{name:"Pip"}],turn:0};
  const options={busy:false,preparation:{stage:"none"},loadedVersion:""};
  assert.match(context.drawNextStep(state,options),/Prepare picture/);
  options.preparation={stage:"ready"};assert.match(context.drawNextStep(state,options),/Resume preparation/);
  options.preparation={stage:"reviewing"};assert.match(context.drawNextStep(state,options),/Wait/);
  options.preparation={stage:"none"};state.artVersion="art";options.loadedVersion="art";
  assert.match(context.drawNextStep(state,options),/Review.*Start drawing/);
  state.phase="roll";assert.match(context.drawNextStep(state,options),/Pip can roll/);
  state.phase="colour";assert.match(context.drawNextStep(state,options),/Pip can fill/);
  options.busy=true;assert.match(context.drawNextStep(state,options),/Wait/);
  state.phase="finished";assert.match(context.drawNextStep(state,options),/Download.*before ending/);
});

test("changing the Draw planning pace immediately updates the estimate",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  let handler,calls=0;
  const context={$:id=>{assert.equal(id,"draw-area-seconds");return {addEventListener(name,fn){assert.equal(name,"input");handler=fn;}};},
    renderDurationPlan(){calls++;}};
  vm.runInNewContext(source.slice(source.indexOf('  $("draw-area-seconds").addEventListener'),
    source.indexOf('  $("draw-overview").addEventListener')),context);
  handler();assert.equal(calls,1);
});

test("Draw countdown updates controls without repainting the picture, including after returning to the tab",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-player.js"),"utf8");
  const nodes=new Map(),intervals=[],listeners=new Map();
  const $=id=>{if(!nodes.has(id))nodes.set(id,{setAttribute(){}});return nodes.get(id);};
  let now=10000,renders=0,refreshes=0;
  const state={phase:"roll",turn:0,turnReadyAt:12250,players:[{name:"River"}]};
  const context={$,current:{slot:0,state},busy:false,connected:true,client:null,token:"",connection:"",
    Date:class extends Date {static now(){return now;}},
    document:{hidden:false,addEventListener:(name,fn)=>listeners.set(name,fn)},
    window:{setInterval:(fn,delay)=>intervals.push({fn,delay}),
      localStorage:{getItem:()=>"connection",setItem(){}},
      StoryBridge:{getClient:()=>({auth:{onAuthStateChange(){}}}),rejectPrivatePlayerLink:()=>false,
        readCodePlayer:()=>({mode:"draw",token:"token"}),watchSessionActivity(){}}},
    handleStudioAuth(){},refresh:async()=>{refreshes++;},render:()=>{renders++;}};
  vm.runInNewContext(source.slice(source.indexOf("  function renderTurn("),source.indexOf("  function render()"))+
    source.slice(source.indexOf("  async function init()"),source.indexOf("  if (window.StoryBridgePersonalChat)")),context);
  await context.init();
  const tick=intervals.find(item=>item.delay===250).fn;
  tick();assert.equal($("draw-turn").textContent,"Next turn in 3...");assert.equal($("draw-roll").disabled,true);
  now=12250;tick();assert.equal($("draw-turn").textContent,"It's your turn!");assert.equal($("draw-roll").disabled,false);
  assert.equal(renders,0);
  state.turnReadyAt=20000;tick();assert.equal($("draw-turn").textContent,"Next turn in 8...");
  context.document.hidden=true;tick();assert.equal($("draw-turn").textContent,"Next turn in 8...");
  now=21000;context.document.hidden=false;listeners.get("visibilitychange")();
  assert.equal($("draw-turn").textContent,"It's your turn!");assert.equal($("draw-roll").disabled,false);
  assert.equal(refreshes,2);assert.equal(renders,0);
  context.current.slot=1;context.renderTurn();assert.equal($("draw-turn").textContent,"Waiting for River's turn.");
  context.connected=false;tick();context.renderTurn();assert.equal($("draw-roll").disabled,true);
  assert.equal($("draw-turn").textContent,"Waiting for a connection...");
});

test("the Fill button keeps a descriptive accessible name and a decorative icon",()=>{
  const html=fs.readFileSync(path.join(__dirname,"..","draw-player.html"),"utf8");
  const button=html.match(/<button\b[^>]*id="draw-fill"[^>]*>[\s\S]*?<\/button>/)[0];
  assert.match(button,/aria-label="Fill highlighted area"/);
  assert.match(button,/<svg\b[^>]*aria-hidden="true"[^>]*>/);
  assert.match(button,/<span>Fill<\/span>/);
});

test("the fill button follows the active player, connection, loaded picture and action state",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-player.js"),"utf8"),nodes=new Map();
  const $=id=>{if(!nodes.has(id))nodes.set(id,{attributes:{},setAttribute(name,value){this.attributes[name]=value;}});return nodes.get(id);};
  const state={phase:"colour",turn:0,turnReadyAt:0,artVersion:"v1",players:[{name:"River"},{name:"Sky"}]};
  let target={id:3};
  const context={$,current:{slot:0,state},busy:false,connected:true,artVersion:"v1",board:{target:()=>target}};
  vm.runInNewContext(source.slice(source.indexOf("  function renderTurn("),source.indexOf("  function updateTurnCountdown(")),context);
  context.renderTurn();assert.equal($("draw-fill").disabled,false);assert.equal($("draw-fill").attributes["aria-disabled"],"false");
  context.busy=true;context.renderTurn();assert.equal($("draw-fill").disabled,false);assert.equal($("draw-fill").attributes["aria-disabled"],"true");
  context.busy=false;context.connected=false;context.renderTurn();assert.equal($("draw-fill").disabled,true);
  context.connected=true;state.turn=1;context.renderTurn();assert.equal($("draw-fill").disabled,true);
  state.turn=0;state.phase="roll";context.renderTurn();assert.equal($("draw-fill").disabled,true);
  state.phase="colour";context.artVersion="old";context.renderTurn();assert.equal($("draw-fill").disabled,true);
  context.artVersion="v1";target=null;context.renderTurn();assert.equal($("draw-fill").disabled,true);
  target={id:3};state.turnReadyAt=Date.now()+10000;context.renderTurn();assert.equal($("draw-fill").disabled,true);
  state.turnReadyAt=0;state.phase="finished";context.renderTurn();assert.equal($("draw-fill").disabled,true);
});

test("the fill button triggers the focused-area action once and reports a busy or refreshing picture",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-player.js"),"utf8");
  let click,fills=0,notice="";
  const button={disabled:false,addEventListener(name,handler){assert.equal(name,"click");click=handler;}};
  const context={$:()=>button,busy:false,loading:false,board:{fillFocused(){fills++;}},status(text){notice=text;}};
  vm.runInNewContext(source.slice(source.indexOf('  $("draw-fill").addEventListener'),
    source.indexOf('  $("draw-dice-close").addEventListener')),context);
  click();assert.equal(fills,1);
  context.busy=true;click();assert.equal(fills,1);assert.match(notice,/wait/);
  context.busy=false;context.loading=true;click();assert.equal(fills,1);assert.match(notice,/refreshing/);
  context.loading=false;button.disabled=true;click();assert.equal(fills,1);
});

test("the focused-area action selects the next actual unfilled region",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-board.js"),"utf8"),actions=[];
  const node=()=>({classList:{add(){},toggle(){}},style:{},setAttribute(){},append(){},appendChild(){}});
  const context2d={drawImage(){},fillRect(){},strokeText(){},fillText(){},clearRect(){}};
  const canvas={width:16,height:16,getContext:()=>context2d,addEventListener(){}};
  const viewport={clientWidth:100,clientHeight:100},stage=node();
  const context={document:{createElementNS:node},Image:class {set src(_value){this.onload();}},
    window:{StoryBridgeDrawArt:{pixelIndex},addEventListener(){}}};
  vm.runInNewContext(source,context);
  const board=context.window.StoryBridgeDrawBoard(viewport,canvas,stage,id=>actions.push(id),()=>{});
  const art={width:16,height:16,image:"jpeg",regions:[
    {id:1,colour:2,label:[3,3],bounds:[2,2,2,1],runs:[[2,2,2]]},
    {id:2,colour:2,label:[6,6],bounds:[5,5,2,1],runs:[[5,5,2]]}]};
  const state={phase:"colour",turn:0,rolled:2,palette:["#112233","#445566"],regions:[{filledBy:null},{filledBy:null}]};
  await board.load(art);board.render(state,0);board.fillFocused();assert.deepEqual(actions,[1]);
  state.regions[0].filledBy=0;board.render(state,0);board.fillFocused();assert.deepEqual(actions,[1,2]);
  state.phase="roll";board.render(state,0);board.fillFocused();assert.deepEqual(actions,[1,2]);
});

test("floating dice reveal the rolled colour once, with readable text and a fresh surprise next turn",async()=>{
  const nodes=new Map();
  const node=()=>({style:{},children:[],attributes:{},classList:{toggle(){},add(){},remove(){}},
    setAttribute(name,value){this.attributes[name]=value;},replaceChildren(){this.children=[];},
    showModal(){this.open=true;this.shows=(this.shows||0)+1;},close(){this.open=false;},
    appendChild(child){this.children.push(child);}});
  const $=id=>{
    assert.notEqual(id,"draw-palette","The player screen has no palette");
    if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);
  };
  const state={phase:"roll",turn:0,rolled:null,title:"Garden",artVersion:"art",palette:["#ffffff","#000000","#ff0000"],
    players:[{name:"River",filled:0},{name:"Sky",filled:0}]};
  let closeDice;const tipStates=[];
  const context={$,current:{id:"drawing",slot:0,state},connected:true,busy:false,shownRoll:"",diceTimer:null,artVersion:"art",completedSession:"",
    window:{clearTimeout(){},setTimeout(fn,delay){assert.equal(delay,3800);closeDice=fn;return 1;},
      StoryBridgePlayerTips:{update:value=>tipStates.push(value)}},
    board:{render(){},target:()=>({id:1})},document:{createElement:node}};
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-player.js"),"utf8");
  vm.runInNewContext(source.slice(source.indexOf("  function dieTextColour("),source.indexOf("  async function refresh(")),context);
  $("draw-roll").textContent="Roll the dice";
  context.render();
  assert.equal(tipStates.at(-1),true);
  assert.equal($("draw-roll").textContent,"Roll the dice");
  assert.equal($("draw-rolled").textContent,"Roll the dice to reveal a colour");assert.equal($("draw-roll").disabled,false);
  for(const [number,textColour] of [[1,"#000000"],[2,"#ffffff"],[3,"#000000"]]) {
    state.phase="colour";state.rolled=number;context.render();
    assert.equal($("draw-roll").textContent,"Roll the dice");
    assert.equal($("draw-dice-face").textContent,String(number));assert.equal($("draw-dice-face").style.background,state.palette[number-1]);
    assert.equal($("draw-dice-face").style.color,textColour);assert.equal($("draw-rolled").textContent,"Colour "+number);
    assert.equal($("draw-rolled-swatch").style.backgroundColor,state.palette[number-1]);
    assert.equal($("draw-roll").disabled,true);
  }
  closeDice();assert.equal($("draw-dice-overlay").open,false);
  const shows=$("draw-dice-overlay").shows;state.players[0].filled++;context.render();
  assert.equal($("draw-dice-overlay").shows,shows);assert.equal($("draw-dice-overlay").open,false);
  state.phase="roll";state.turn=1;state.rolled=null;context.render();
  assert.equal($("draw-roll").textContent,"Roll the dice");assert.equal($("draw-rolled-swatch").style.backgroundColor,"");
  assert.equal($("draw-turn").textContent,"Waiting for Sky's turn.");
  assert.equal($("draw-rolled").textContent,"Waiting for Sky to roll");
  assert.equal($("draw-roll").disabled,true);
  state.phase="colour";state.rolled=3;context.render();assert.equal($("draw-dice-overlay").shows,shows+1);
  state.phase="finished";context.render();
  assert.equal(tipStates.at(-1),false);
  assert.equal($("draw-dice-overlay").open,false);assert.equal($("draw-rolled").textContent,"Picture complete!");
  assert.equal($("draw-completion").open,true);assert.equal($("draw-completion-download").disabled,false);
  context.render();assert.equal($("draw-completion").shows,1);
  $("draw-completion").close();context.render();assert.equal($("draw-completion").open,false);
  state.phase="roll";state.turn=0;state.rolled=null;
  const errors=[];
  Object.assign(context,{loading:false,token:"a".repeat(64),connection:"b".repeat(64),
    status:text=>{$("draw-status").textContent=text;},console:{error:(...values)=>errors.push(values)},
    client:{functions:{invoke:async()=>({error:{message:"Offline"}})}}});
  context.window.StoryBridge={edgeErrorMessage:async error=>error.message};
  vm.runInNewContext(source.slice(source.indexOf("  async function act("),source.indexOf('  $("draw-roll").addEventListener')),context);
  await context.act({type:"roll"});
  assert.equal($("draw-dice-overlay").open,false);assert.equal($("draw-roll").disabled,true);
  assert.match($("draw-status").textContent,/Offline.*Reconnect/);assert.equal(errors.length,1);
});

test("drawing invitations persist grouped codes while hashing and encrypting the unformatted value",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8"),nodes=new Map(),calls=[],logs=[];
  const players=[{slot:0,name:"River",host:true,token:"a".repeat(64)}];
  const context={current:{id:"drawing"},codes:{},$:id=>{if(!nodes.has(id))nodes.set(id,{});return nodes.get(id);},
    records:()=>structuredClone(players),store(_id,values){players.splice(0,players.length,...values);},
    message(text){context.notice=text;},console:{error(...args){logs.push(args);}},
    rpc:async(name,args)=>{calls.push({name,args});},
    window:{StoryBridge:{makeJoinCode:()=>"ABCDEFGHJK",encryptJoinToken:async(code)=>{assert.equal(code,"ABCDEFGHJK");return {encryptedToken:"cipher",iv:"iv"};},
      hashToken:async(value)=>"hash:"+value}}};
  vm.runInNewContext(source.slice(source.indexOf("  async function createCode("),source.indexOf("  async function prepare(")),context);
  await context.createCode(0);
  assert.equal(context.codes[0],"ABCDE-FGHJK");assert.equal(context.$("draw-code-0").textContent,"ABCDE-FGHJK");
  assert.equal(players[0].joinCode,"ABCDE-FGHJK");assert.equal(calls[0].args.p_code_hash,"hash:ABCDEFGHJK");
  context.store=()=>{throw new Error("Storage full");};await context.createCode(0);
  assert.match(context.notice,/code was created but could not be saved/);assert.equal(logs.length,1);
});

test("the target perimeter follows concave regions and holes without drawing internal pixel edges",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-board.js"),"utf8");
  for(const pixels of [[[1,1],[2,1],[1,2]],[[1,1],[2,1],[3,1],[1,2],[3,2],[1,3],[2,3],[3,3]]]) {
    const width=5,height=5,index=new Uint16Array(width*height),region={id:1,runs:pixels.map(([x,y])=>[y,x,1])};
    pixels.forEach(([x,y])=>index[y*width+x]=1);
    const context={art:{width,height},index};
    vm.runInNewContext(source.slice(source.indexOf("    function perimeter("),source.indexOf("    function camera(")),context);
    const path=context.perimeter(region),actual=new Set(),expected=new Set();
    for(const [,xText,yText,axis,lengthText] of path.matchAll(/M(\d+) (\d+)([hv])(\d+)/g)) {
      const x=Number(xText),y=Number(yText);
      for(let i=0;i<Number(lengthText);i++)actual.add(axis+":"+(axis==="h"?x+i:x)+":"+(axis==="v"?y+i:y));
    }
    for(const [x,y] of pixels) {
      if(index[y*width+x-1]!==1)expected.add("v:"+x+":"+y);
      if(index[y*width+x+1]!==1)expected.add("v:"+(x+1)+":"+y);
      if(index[(y-1)*width+x]!==1)expected.add("h:"+x+":"+y);
      if(index[(y+1)*width+x]!==1)expected.add("h:"+x+":"+(y+1));
    }
    assert.deepEqual(actual,expected);
  }
});

test("the glowing boundary is visible only to the active player and updates when turns change",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-board.js"),"utf8");
  const region={id:1,colour:1,label:[10,10],runs:[[10,5,10]]},paths=[];
  const context={image:{},art:{regions:[region]},state:{turn:0,phase:"colour",rolled:1,palette:["#112233"],
    regions:[{filledBy:null}]},slot:0,focused:null,outlinedId:null,preview:false,
    context:{drawImage(){},fillRect(){},strokeText(){},fillText(){}},
    outline:{classList:{toggle(name,hidden){assert.equal(name,"hidden");context.hidden=hidden;}}},
    outer:{setAttribute(name,value){paths.push([name,value]);}},inner:{setAttribute(){}},
    perimeter:()=>"M5 10h10",camera(){context.focused=context.target();}};
  vm.runInNewContext(source.slice(source.indexOf("    function target()"),source.indexOf("    function perimeter("))+
    source.slice(source.indexOf("    function paint()"),source.indexOf('    canvas.addEventListener("click"')),context);
  context.paint();assert.equal(context.hidden,false);
  context.slot=1;context.paint();assert.equal(context.hidden,true);
  context.slot=null;context.paint();assert.equal(context.hidden,true);
  context.slot=0;context.state.turn=1;context.paint();assert.equal(context.hidden,true);
  context.slot=1;context.paint();assert.equal(context.hidden,false);
  assert.equal(paths.length,1);
  context.state.regions[0].filledBy=1;context.paint();assert.equal(context.hidden,true);
});

test("full-colour preview paints all areas without changing actual progress or labels",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-board.js"),"utf8");
  const regions=[{id:1,colour:1,label:[2,2],runs:[[2,1,2]]},{id:2,colour:2,label:[4,4],runs:[[4,3,2]]}];
  const state={phase:"colour",turn:0,rolled:2,palette:["#112233","#445566"],
    regions:[{filledBy:0},{filledBy:null}]},original=structuredClone(state),fills=[],labels=[];
  const context={image:{},art:{width:8,height:8,regions},state,slot:null,focused:null,outlinedId:null,preview:false,
    context:{drawImage(){},fillRect(...args){fills.push([this.fillStyle,...args]);},strokeText(){},fillText(value){labels.push(value);}},
    outline:{classList:{toggle(){}}},outer:{setAttribute(){}},inner:{setAttribute(){}},camera(){}};
  vm.runInNewContext(source.slice(source.indexOf("    function paint()"),source.indexOf('    canvas.addEventListener("click"')),context);
  context.paint();assert.equal(fills.length,1);assert.deepEqual(labels,["2"]);
  fills.length=0;labels.length=0;context.preview=true;context.paint();
  assert.deepEqual(fills.map(fill=>fill[0]),["#112233","#445566"]);assert.equal(labels.length,0);
  assert.deepEqual(state,original);
  fills.length=0;labels.length=0;context.preview=false;context.paint();
  assert.equal(fills.length,1);assert.deepEqual(labels,["2"]);
});

test("the host preview toggle is local and only works for the loaded picture",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  const playerPage=fs.readFileSync(path.join(__dirname,"..","draw-player.html"),"utf8");
  assert.equal(playerPage.includes('id="draw-colour-preview"'),false);
  let click,rendered=0;
  const calls=[],context={current:{state:{artVersion:"a"}},artVersion:"a",previewing:false,
    board:{preview(value){calls.push(value);}},render(){rendered++;},
    $:()=>({addEventListener(event,handler){assert.equal(event,"click");click=handler;}})};
  vm.runInNewContext(source.slice(source.indexOf('  $("draw-colour-preview").addEventListener'),
    source.indexOf('  $("draw-download").addEventListener')),context);
  click();click();assert.deepEqual(calls,[true,false]);assert.equal(rendered,2);
  context.artVersion="old";click();assert.deepEqual(calls,[true,false]);
});

test("the drawing camera uses layout dimensions rather than scaled screen coordinates",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-board.js"),"utf8");
  const context={art:{width:1200,height:800},overview:true,scale:1,
    viewport:{clientWidth:600,clientHeight:400,getBoundingClientRect(){return {width:402,height:268};}},
    stage:{style:{}}};
  vm.runInNewContext(source.slice(source.indexOf("    function camera()"),source.indexOf("    function paint()")),context);
  context.camera();
  assert.equal(context.scale,.5);
  assert.equal(context.stage.style.transform,"translate(0px,0px) scale(0.5)");
});

test("playing as the Draw host resumes only their matching Draw connection or prefills a grouped code",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8"),token="a".repeat(64);
  for(const saved of [{mode:"draw",token},{mode:"game",token},{mode:"draw",token:"b".repeat(64)},null]) {
    const values=new Map([["storybridge.host-join-code","old"]]),activated=[],tabs=[],context={current:{id:"drawing"},codes:{},
      records:()=>[{host:true,token}],async createCode(){assert.equal(tabs.length,1);context.codes[0]="ABCDE-FGHJK";},
      window:{sessionStorage:{setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)},
        StoryBridge:{readCodePlayer:active=>{assert.equal(active,false);return saved;},activateCodePlayer:player=>activated.push(player),
          openHostPlayerTab(){const tab={navigate:destination=>{context.destination=destination;},close(){this.closed=true;}};
            tabs.push(tab);return tab;}},
        location:{assign:destination=>{context.destination=destination;}}}};
    context.embedded=false;
    vm.runInNewContext(source.slice(source.indexOf("  function navigate("),source.indexOf("  function message("))+
      source.slice(source.indexOf("  async function playAsHost("),source.indexOf("  async function prepare(")),context);
    await context.playAsHost();assert.equal(values.get("storybridge.draw-host-player"),"drawing");
    const matches=saved&&saved.mode==="draw"&&saved.token===token;
    assert.equal(context.destination,matches?"draw-player.html":"player.html?join=1");
    assert.equal(activated.length,matches?1:0);
    assert.equal(values.get("storybridge.host-join-code"),matches?undefined:"ABCDE-FGHJK");
    assert.equal(context.window.location.destination,undefined);
    context.records=()=>[{host:false,token}];await assert.rejects(context.playAsHost(),/host player is not available/);
    assert.equal(tabs.length,1);
    context.records=()=>[{host:true,token}];context.codes={};
    context.window.StoryBridge.readCodePlayer=()=>null;
    context.createCode=async()=>{throw new Error("Code unavailable");};
    await assert.rejects(context.playAsHost(),/Code unavailable/);
    assert.equal(tabs[1].closed,true);
  }
});

test("copying drawing invitations uses the selected grouped code and reports clipboard failures",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8"),written=[],logs=[];
  const context={codes:{0:"ABCDE-FGHJK",1:"LMNPQ-RSTUV"},current:{state:{players:[{name:"River"},{name:"Sky"}]}},
    navigator:{clipboard:{writeText:async value=>written.push(value)}},console:{error:(...values)=>logs.push(values)},
    message:text=>{context.notice=text;}};
  vm.runInNewContext(source.slice(source.indexOf("  async function copyCode("),source.indexOf("  async function playAsHost(")),context);
  await context.copyCode(1);assert.deepEqual(written,["LMNPQ-RSTUV"]);assert.match(context.notice,/Code copied.*Sky/);
  context.navigator.clipboard.writeText=async()=>{throw new Error("Permission denied");};
  await context.copyCode(0);assert.match(context.notice,/Copy wasn't available/);assert.equal(logs.length,1);
  assert.equal(context.codes[0],"ABCDE-FGHJK");delete context.codes[0];
  await assert.rejects(context.copyCode(0),/Create a private code before copying/);
});

test("returning to Draw studio restores the requested active session without starting another drawing",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  for(const active of [true,false]) {
    const calls=[],context={current:null,URLSearchParams,
      window:{location:{search:"?session=active-drawing&view=picture",hash:"#studio"},
        history:{replaceState:(_state,_title,url)=>{context.cleaned=url;}}},
      $:id=>({scrollIntoView(){calls.push(["focus",id]);}}),
      open:async id=>{calls.push(["open",id]);context.current=active?{id}:null;},
      message:text=>{context.notice=text;}};
    vm.runInNewContext(source.slice(source.indexOf("  async function restoreDrawing("),source.indexOf("  async function run(")),context);
    await context.restoreDrawing();assert.deepEqual(calls[0],["open","active-drawing"]);
    assert.equal(context.cleaned,"draw-host.html?view=picture#studio");
    if(active)assert.deepEqual(calls[1],["focus","draw-management"]);else assert.match(context.notice,/no longer active/);
    context.open=async()=>{throw new Error("Access denied");};
    await assert.rejects(context.restoreDrawing(),/Access denied/);
    context.window.location.search="";await context.restoreDrawing();
  }
});

test("the playing Draw host can expand the owned studio without redeeming a code or releasing a connection",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-player.js"),"utf8");
  function setup({host=true,marker="drawing",owner=true,failure=false,pending=false}={}) {
    const nodes=new Map(),queries=[],values=new Map([["storybridge.draw-host-player",marker]]),logs=[];
    function classes(){const names=new Set(["hidden"]);return {add:name=>names.add(name),remove:name=>names.delete(name),
      toggle(name,value){value?names.add(name):names.delete(name);},contains:name=>names.has(name)};}
    const $=id=>{
      if(!nodes.has(id))nodes.set(id,{open:false,classList:classes(),src:"",
        removeAttribute(name){if(name==="src")this.src="";},getAttribute(name){return this[name]||null;}});
      return nodes.get(id);
    };
    let finish;
    const context={$,studioCheckedSession:"",studioSession:"",studioOwner:"",studioAuthVersion:0,
      current:{id:"drawing",slot:0,state:{players:[{host}]}},console:{error:(...args)=>logs.push(args)},
      document:{body:{classList:classes()}},window:{sessionStorage:{getItem:key=>values.get(key)||null}},
      status:text=>{context.notice=text;},client:{
        rpc(){throw new Error("Studio expansion must not redeem a code or release a player");},
        from(table){queries.push(table);return {
          select(fields){assert.equal(fields,"id,parent_id");return this;},
          eq(field,value){assert.equal(field,"id");assert.equal(value,"drawing");return this;},
          async maybeSingle(){
            if(pending)await new Promise(resolve=>{finish=resolve;});
            return failure?{error:new Error("Offline")}:{data:owner?{id:"drawing",parent_id:"parent"}:null};
          }};}}};
    vm.runInNewContext(source.slice(source.indexOf("  function resetHostStudio("),source.indexOf("  async function refresh(")),context);
    return {context,$,queries,values,logs,finish:()=>finish()};
  }
  const host=setup();
  await host.context.updateHostStudio();
  assert.equal(host.$("draw-host-studio").classList.contains("hidden"),false);
  assert.equal(host.$("draw-host-studio").open,false);
  assert.equal(host.$("draw-host-studio-frame").src,"");
  host.$("draw-host-studio").open=true;host.context.toggleHostStudio();
  const address="draw-host.html?session=drawing&embedded=1";
  assert.equal(host.$("draw-host-studio-frame").src,address);
  assert.equal(host.context.document.body.classList.contains("draw-studio-expanded"),true);
  host.$("draw-host-studio").open=false;host.context.toggleHostStudio();
  assert.equal(host.$("draw-host-studio-frame").src,address);
  assert.equal(host.context.document.body.classList.contains("draw-studio-expanded"),false);
  await host.context.updateHostStudio();assert.deepEqual(host.queries,["draw_sessions"]);
  assert.equal(host.$("draw-studio-return").href,"draw-host.html?session=drawing");
  host.context.handleStudioAuth("TOKEN_REFRESHED",{user:{id:"parent"}});
  assert.equal(host.$("draw-host-studio-frame").src,address);
  host.context.handleStudioAuth("SIGNED_OUT",null);
  assert.equal(host.$("draw-host-studio-frame").src,"");
  assert.equal(host.$("draw-host-studio").classList.contains("hidden"),true);
  assert.equal(host.values.get("storybridge.draw-host-player"),"drawing");
  for(const options of [{host:false},{owner:false},{failure:true}]) {
    const app=setup(options);await app.context.updateHostStudio();
    app.$("draw-host-studio").open=true;app.context.toggleHostStudio();
    assert.equal(app.$("draw-host-studio").classList.contains("hidden"),true);
    assert.equal(app.$("draw-host-studio-frame").src,"");
    assert.equal(app.queries.length,options.host===false?0:1);
    if(options.failure){assert.match(app.context.notice,/Could not verify studio access/);assert.equal(app.logs.length,1);}
  }
  const manualJoin=setup({marker:null});await manualJoin.context.updateHostStudio();
  assert.equal(manualJoin.$("draw-host-studio").classList.contains("hidden"),false);
  const switched=setup({pending:true}),verification=switched.context.updateHostStudio();
  switched.context.handleStudioAuth("SIGNED_IN",{user:{id:"other-parent"}});
  switched.finish();await verification;
  assert.equal(switched.$("draw-host-studio").classList.contains("hidden"),true);
  assert.equal(switched.context.studioOwner,"");
});

test("embedded Draw studio navigation stays at the player-page level",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  for(const embedded of [false,true]) {
    const calls=[],context={embedded,window:{
      location:{assign:page=>calls.push(["studio",page])},
      parent:{location:{assign:page=>calls.push(["player",page])}}}};
    vm.runInNewContext(source.slice(source.indexOf("  function navigate("),source.indexOf("  function message(")),context);
    context.navigate("host.html");
    assert.deepEqual(calls,[[embedded?"player":"studio","host.html"]]);
  }
});

test("host-ended Draw sessions return every player to code entry without treating temporary failures as closure",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-player.js"),"utf8");
  function setup({slot=0,phase="roll",message,initial=false,artFailure=false,storageFailure=false}={}) {
    const nodes=new Map(),calls=[],cleared=[],removed=[],logs=[];
    const snapshot={id:"drawing",slot,revision:1,state:{phase,artVersion:"art",lastEvent:"Picture complete!"}};
    const $=id=>{
      if(!nodes.has(id))nodes.set(id,{open:id==="draw-completion"&&phase==="finished",closes:0,
        close(){this.open=false;this.closes++;},classList:{remove:name=>calls.push(["show",id,name]),add(){}}});
      return nodes.get(id);
    };
    const context={$,token:"a".repeat(64),connection:"b".repeat(64),current:initial?null:snapshot,
      loading:false,busy:false,connected:true,artVersion:artFailure?"old":"art",
      valid:value=>Boolean(value&&value.state),render:()=>calls.push(["render"]),
      hideDice:()=>calls.push(["hideDice"]),resetHostStudio:()=>calls.push(["resetStudio"]),
      updateHostStudio:async()=>calls.push(["studio"]),status:text=>{context.notice=text;},
      console:{info:(...args)=>logs.push(["info",...args]),error:(...args)=>logs.push(["error",...args])},
      board:{load:async()=>{throw new Error("Closed drawings must not load artwork");}},
      client:{rpc:async(name,args)=>{
        calls.push([name,args]);
        return artFailure&&name==="draw_player_snapshot"?{data:snapshot}:
          message?{error:{message}}:{data:snapshot};
      }},
      window:{StoryBridge:{friendlyError:text=>text,clearCodePlayer:value=>{
        if(storageFailure)throw new Error("Storage blocked");
        cleared.push(value);
      }},localStorage:{removeItem:key=>removed.push(key)},location:{assign:page=>{context.destination=page;}}}};
    vm.runInNewContext(source.slice(source.indexOf("  function handleClosedDrawing("),source.indexOf("  async function act(")),context);
    return {context,$,calls,cleared,removed,logs,snapshot};
  }
  for(const slot of [0,1,2])for(const phase of ["roll","finished"]) {
    const app=setup({slot,phase,message:"Drawing has ended or expired"});
    await app.context.refresh();
    assert.equal(app.context.destination,"player.html?join=1");
    assert.deepEqual(app.cleared,["a".repeat(64)]);
    assert.deepEqual(app.removed,["storybridge.draw-connection."+"a".repeat(64)]);
    assert.equal(app.context.connected,false);assert.equal(app.context.current,null);
    assert.equal(app.context.token,"");assert.equal(app.context.loading,false);
    assert.ok(app.calls.some(([name])=>name==="resetStudio"));
    assert.ok(app.calls.some(([name])=>name==="hideDice"));
    assert.equal(app.$("draw-completion").open,false);
    assert.ok(!app.calls.some(([name])=>name==="show"||name==="draw_release_connection"));
    const count=app.calls.length;await app.context.refresh();assert.equal(app.calls.length,count);
  }
  for(const options of [
    {message:"Drawing has ended or expired",initial:true},
    {message:"Drawing link not found"},{message:"Drawing is saved and closed"},
    {message:"Drawing has ended or expired",artFailure:true},
    {message:"Drawing has ended or expired",storageFailure:true},
  ]) {
    const app=setup(options);await app.context.refresh();
    assert.equal(app.context.destination,"player.html?join=1");
    if(options.storageFailure)assert.ok(app.logs.some(([level,text])=>level==="error"&&/Could not clear/.test(text)));
  }
  for(const message of ["Offline","Drawing link already in use","Drawing connection released","Invalid drawing connection","Drawing is not ready"]) {
    const app=setup({message});await app.context.refresh();
    assert.equal(app.context.destination,undefined);assert.equal(app.context.current,app.snapshot);
    assert.equal(app.context.token,"a".repeat(64));assert.equal(app.cleared.length,0);
    assert.match(app.context.notice,/internet.*tap Reconnect.*Draw Master/);
    assert.ok(app.calls.some(([name,id])=>name==="show"&&id==="draw-reconnect"));
  }
  const completed=setup({phase:"finished"});await completed.context.refresh();
  assert.equal(completed.context.destination,undefined);assert.equal(completed.cleared.length,0);
  assert.equal(completed.context.connected,true);
});

test("completion downloads are optional and repeatable, and exit releases only that player's connection",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-player.js"),"utf8");
  for(const failure of [null,"Offline","Drawing connection not found"]) {
    const nodes=new Map(),calls=[],removed=[],cleared=[],logs=[];
    const context={busy:false,loading:false,token:"a".repeat(64),connection:"b".repeat(64),current:{state:{phase:"finished"}},
      $:id=>{if(!nodes.has(id))nodes.set(id,{});return nodes.get(id);},render(){},downloads:0,
      board:{download(){context.downloads++;}},status:text=>{context.notice=text;},
      client:{rpc:async(name,args)=>{calls.push({name,args});return failure?{error:{message:failure}}:{data:null};}},
      console:{error:(...values)=>logs.push(values),info:(...values)=>logs.push(values)},
      window:{confirm(){throw new Error("Finished players should not need another confirmation");},
        StoryBridge:{clearCodePlayer:token=>cleared.push(token)},localStorage:{removeItem:key=>removed.push(key)},
        location:{assign:destination=>{context.destination=destination;}}}};
    vm.runInNewContext(source.slice(source.indexOf("  function showCompletion("),source.indexOf("  function render(")),context);
    if(!failure){context.downloadDrawing();context.downloadDrawing();assert.equal(context.downloads,2);assert.match(context.$("draw-completion-message").textContent,/Download requested/);}
    await context.leaveDrawing();
    assert.equal(calls[0].name,"draw_release_connection");assert.equal(calls[0].args.p_token,context.token);
    assert.equal(calls[0].args.p_connection,context.connection);assert.equal(context.busy,false);
    if(failure==="Offline") {
      assert.equal(context.destination,undefined);assert.equal(cleared.length,0);
      assert.match(context.$("draw-completion-message").textContent,/Could not confirm your exit.*Offline/);
    } else {
      assert.equal(context.destination,"player.html?join=1");assert.deepEqual(cleared,[context.token]);
      assert.deepEqual(removed,["storybridge.draw-connection."+context.token]);
    }
    assert.equal(logs.length,failure?1:0);
  }
});

test("downloaded PNGs preserve the picture and add a small bottom-right AI and non-resale footer",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-board.js"),"utf8"),exports=[],links=[];
  const canvas={width:1024,height:1024,toDataURL(){throw new Error("Do not export the uncaptioned display canvas");}};
  const context={art:{width:1024,height:1024},state:{phase:"finished"},canvas,paint(){},
    document:{createElement(tag){
      if(tag==="a"){const link={click(){},remove(){this.removed=true;}};links.push(link);return link;}
      assert.equal(tag,"canvas");const exported={texts:[],getContext(){return {
        fillRect(){},drawImage(input,x,y){exported.picture={input,x,y};},
        fillText(text,x,y){exported.texts.push({text,x,y,font:this.font,align:this.textAlign});}}},
        toDataURL(type){assert.equal(type,"image/png");return "data:image/png;base64,captioned";}};
      exports.push(exported);return exported;
    },body:{appendChild(){}}}};
  const body=source.slice(source.indexOf("      download: function () {")+"      download: ".length,source.lastIndexOf("    };"));
  vm.runInNewContext("var download = "+body,context);context.download();
  assert.equal(exports[0].width,1024);assert.equal(exports[0].height,1104);
  assert.equal(exports[0].picture.input,canvas);assert.equal(exports[0].picture.x,0);assert.equal(exports[0].picture.y,0);
  assert.equal(canvas.height,1024);assert.equal(exports[0].texts.length,3);
  assert.match(exports[0].texts[0].text,/This image is generated by StoryBridge's AI Engine/);
  assert.match(exports[0].texts[1].text,/Personal, classroom and internal professional use\. Not for resale\./);
  assert.match(exports[0].texts[2].text,/Third-party rights remain with their respective owners/);
  for(const text of exports[0].texts){assert.equal(text.align,"right");assert.equal(text.font,"12px sans-serif");assert.equal(text.x,1008);assert.ok(text.y>1024&&text.y<1104);}
  assert.equal(links[0].href,"data:image/png;base64,captioned");assert.equal(links[0].download,"storybridge-colouring.png");assert.equal(links[0].removed,true);
  context.state.phase="roll";assert.throws(context.download,/Finish the picture/);
});

test("neighbouring areas have different colours across thick outlines, including four and thirty colour pictures",async()=>{
  const {assignColours,regionNeighbours}=await colouring,{validateArt}=await rules;
  for(const thickness of [1,5,12]) {
    const input=grid();
    for(let y=0;y<input.height;y++)for(let x=0;x<input.width;x++) {
      const i=(y*input.width+x)*4,value=x%40<thickness||y%40<thickness?0:255;
      input.data[i]=input.data[i+1]=input.data[i+2]=value;
    }
    for(const count of [4,6,30]) {
      const art=segment(input.data,input.width,input.height,count);
      assignColours(art,count);art.image="/9j/2Q==";
      const neighbours=regionNeighbours(art);
      assert.ok(neighbours[0].has(1));assert.ok(neighbours[0].has(6));
      for(let i=0;i<neighbours.length;i++) {
        const row=Math.floor(i/6),column=i%6,expected=[];
        if(column>0)expected.push(i-1);if(column<5)expected.push(i+1);
        if(row>0)expected.push(i-6);if(row<4)expected.push(i+6);
        assert.deepEqual([...neighbours[i]].sort((a,b)=>a-b),expected.sort((a,b)=>a-b));
      }
      assert.equal(new Set(art.regions.map(r=>r.colour)).size,count);
      for(let i=0;i<art.regions.length;i++)for(const adjacent of neighbours[i]) {
        assert.notEqual(art.regions[i].colour,art.regions[adjacent].colour);
      }
      assert.equal(validateArt(art,count).regions.length,30);
      if(count===4) {
        const altered=structuredClone(art);altered.regions[1].colour=altered.regions[0].colour;
        assert.throws(()=>validateArt(altered,count),/Neighbouring areas/);
      }
    }
  }
});

test("natural colour targets keep sky blue and plants green while choosing distinct neighbouring shades",async()=>{
  const {assignColours,regionNeighbours}=await colouring,{validateArt}=await rules,input=grid();
  const palette=["#f5a7c0","#73b6e3","#4e8b52","#ba925a"];
  let art=segment(input.data,input.width,input.height,4);
  assignColours(art,4,palette,art.regions.map((_,i)=>palette[(i+1)%4]));art.image="/9j/2Q==";
  assert.equal(palette[art.regions[0].colour-1],"#73b6e3");
  assert.equal(palette[art.regions[1].colour-1],"#4e8b52");
  assert.equal(new Set(art.regions.map(region=>region.colour)).size,4);
  assert.equal(validateArt(art,4).regions.length,30);
  const shades=["#73b6e3","#93cef1","#568b54","#7fa772"];
  art=segment(input.data,input.width,input.height,4);
  assignColours(art,4,shades,art.regions.map((_,i)=>i<2?shades[0]:shades[2]));
  assert.ok([1,2].includes(art.regions[0].colour));assert.ok([1,2].includes(art.regions[1].colour));
  assert.notEqual(art.regions[0].colour,art.regions[1].colour);
  const neighbours=regionNeighbours(art);
  for(let i=0;i<art.regions.length;i++)for(const next of neighbours[i])assert.notEqual(art.regions[i].colour,art.regions[next].colour);
  assert.throws(()=>assignColours(art,4,shades,["#73b6e3"]),/colour plan does not match/);
});

test("colour assignment covers five hundred areas within five seconds and fails explicitly for impossible boundaries",async()=>{
  const {assignColours,regionNeighbours}=await colouring;
  const width=801,height=1001,data=new Uint8ClampedArray(width*height*4).fill(255);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(x%40===0||y%40===0) {
    const i=(y*width+x)*4;data[i]=data[i+1]=data[i+2]=0;
  }
  const art=segment(data,width,height,4),start=performance.now();
  assert.equal(art.regions.length,500);
  for(const count of [4,30]) {
    for(const reviewed of [false,true]) {
      const palette=Array.from({length:count},(_,i)=>`#${(i*70000).toString(16).padStart(6,"0")}`);
      if(reviewed)assignColours(art,count,palette,art.regions.map((_,i)=>palette[i%count]));
      else assignColours(art,count);
      assert.equal(new Set(art.regions.map(r=>r.colour)).size,count);
      const neighbours=regionNeighbours(art);
      for(let i=0;i<500;i++)for(const other of neighbours[i])assert.notEqual(art.regions[i].colour,art.regions[other].colour);
    }
  }
  const {regionMap}=await import("../supabase/functions/draw-ai/region-map.mjs");
  assert.ok((await regionMap(art)).length>0);
  assert.ok(performance.now()-start<5000,"Colouring 500 areas should not stall the studio");
  const impossible={width:16,height:32,regions:Array.from({length:5},(_,i)=>({id:i+1,colour:i+1,runs:[]}))};
  let y=0;
  for(let a=0;a<5;a++)for(let b=a+1;b<5;b++,y+=3) {
    impossible.regions[a].runs.push([y,0,1]);impossible.regions[b].runs.push([y,1,1]);
  }
  assert.throws(()=>assignColours(impossible,4),/could not be coloured without matching neighbours/);
  assert.throws(()=>assignColours(impossible,3),/Choose 4 to 30/);
});
