const test = require("node:test");
const assert = require("node:assert/strict");
const {segment, pixelIndex} = require("../js/draw-art.js");
const rules = import("../supabase/functions/draw-ai/rules.mjs");
const handler = import("../supabase/functions/draw-ai/handler.mjs");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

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
      if(url.endsWith("moderations"))return Response.json({results:[{flagged:false}]});
      if(url.endsWith("chat/completions"))return Response.json({choices:[{message:{content:JSON.stringify({title:"A garden",palette})}}]});
      if(url.endsWith("images/generations"))return Response.json({data:[{b64_json:"/9j/2Q=="}]});
      assert.ok(url.endsWith("draw_generation_image"));return Response.json(null);
    }});
  const response=await handle(new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer host"},
    body:JSON.stringify({action:"generate",sessionId:id,concept:"An enchanted garden",players:["PrivateName"]})}));
  assert.equal(response.status,200);
  assert.equal((await response.json()).palette.length,30);
  assert.equal(calls.filter(c=>c.url.endsWith("moderations")).length,3);
  assert.equal(JSON.stringify(calls).includes("PrivateName"),false);
  assert.ok(calls.find(c=>c.url.endsWith("images/generations")).body.prompt.includes("150 distinct enclosed areas"));
  const denied=await handle(new Request("https://example.test",{method:"POST",body:JSON.stringify({action:"generate",sessionId:id,concept:"Garden"})}));
  assert.equal(denied.status,401);
});

test("editable host palette inputs unlock after loading and stay locked once drawing starts",()=>{
  function node() {
    return {children:[],value:"",classList:{toggle(){},add(){},remove(){}},appendChild(value){this.children.push(value);},
      append(...values){this.children.push(...values);},replaceChildren(){this.children=[];},setAttribute(){},addEventListener(){},
      querySelectorAll(tag){return this.children.flatMap(child=>[...(child.tag===tag?[child]:[]),...(child.querySelectorAll?child.querySelectorAll(tag):[])]);}};
  }
  const nodes=new Map();
  const $=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);};
  const document={createElement(tag){return Object.assign(node(),{tag});},createTextNode(text){return {text};}};
  const source=fs.readFileSync(path.join(__dirname,"..","js","draw-host.js"),"utf8");
  const context={$,document,busy:true,paletteKey:"",invitationKey:"",codes:{},records:()=>[],board:{render(){}},
    current:{id:"drawing",state:{title:"Picture",phase:"setup",palette:["#ff0000","#00ff00"],players:[{name:"Pip",filled:0},{name:"Ada",filled:0}],artVersion:"art"}}};
  vm.runInNewContext(source.slice(source.indexOf("  function render()"),source.indexOf("  async function open(")),context);
  context.render();assert.ok($("draw-palette").querySelectorAll("input").every(input=>input.disabled));
  context.busy=false;context.render();assert.ok($("draw-palette").querySelectorAll("input").every(input=>!input.disabled));
  context.current.state.phase="roll";context.render();assert.ok($("draw-palette").querySelectorAll("input").every(input=>input.disabled));
});
