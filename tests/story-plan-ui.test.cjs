const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");

function harness(options = {}) {
  const elements = new Map(), calls = [];
  function element(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {value:"", textContent:"", disabled:false, classList:{
        toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
        contains(name) { return classes.has(name); },
      }});
    }
    return elements.get(id);
  }
  const session = {id:"session", story_plan_required:true, character_setup:false,
    generated_story:null, started:false, ended:false, participant_count:1,
    hero:"Mia", concept:"Find the moonstone", audience:"children", difficulty:"medium",
    story_language:"en", tone:"wonder", chapter_count:3, personalized_ending:false};
  if (options.characters) Object.assign(session, {character_setup:true, characters_locked:false,
    characters_revision:null});
  let stored = null, failEdit = false;
  const client = {
    async rpc(name, args) {
      calls.push({name,args});
      if (name === "parent_lock_characters") {
        session.characters_locked = true;
        session.characters_revision = "character-revision";
        return {data:{revision:session.characters_revision}};
      }
      if (name === "host_get_story_plan") return {data:stored};
      if (name === "host_approve_story_plan") {
        stored = {...stored, approved:true};
        return {data:true};
      }
      throw new Error("Unexpected RPC " + name);
    },
    functions:{async invoke(name, args) {
      calls.push({name,body:args.body});
      if (failEdit && args.body.plan) return {error:{message:"Connection lost"}};
      stored = {revision:args.body.plan ? "revision-2" : "revision-1",
        plan:args.body.plan || "A dragon needs help", approved:false, stale:false};
      return {data:{revision:stored.revision}};
    }},
    from() { return {update(values) { calls.push({name:"save-opening",values});
      const chain = {eq() { return chain; }, is() { return chain; }, select() { return chain; },
        async single() { return {data:{...session, generated_story:values.generated_story}}; }};
      return chain;
    }}; },
  };
  const context = {
    $:element, currentSession:session, client, storyPlan:null, storyPlanLoaded:false,
    storyPlanBusy:false, storyPlanDirty:false, storyPlanStatus:"", storyOpeningUncertain:false,
    participantStatuses:[options.characters ?
      {slot:0,label:"Mia",gender:"girl",character_name:"Nova",character_strength:"kindness",character_item:"compass"} :
      {slot:0,label:"Mia",gender:"girl"}], characterWriteVersion:0,
    endingSession:false, window:{confirm:() => true, StoryBridge:{edgeErrorMessage:async e => e.message}},
    charactersReady:() => true, renderStageTracker() {}, pollSession:async () => true, loadActiveSessions() {},
    imagePaths:() => [], removeImages:async () => {},
    generateStory:async values => { calls.push({name:"opening",values}); return {chapters:[{title:"Start"}]}; },
    showSession(value) { context.currentSession = value; },
  };
  const start = source.indexOf("  function renderStoryPlan()");
  const end = source.indexOf("  function charactersReady()", start);
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(source.slice(start, end) + `
    this.api = {refresh:refreshStoryPlan, prepare:prepareStoryPlan, approve:approveStoryPlan,
      opening:createPlannedOpening, render:renderStoryPlan,
      dirty:() => { storyPlanDirty = true; }, status:() => storyPlanStatus};
  `, context);
  return {api:context.api, element, calls, failEdit() { failEdit = true; }};
}

test("the Story Master can generate, edit and approve a plan before creating the opening", async () => {
  const h = harness();
  await h.api.refresh("session");
  await h.api.prepare(false);
  assert.equal(h.element("story-plan-text").value, "A dragon needs help");
  h.element("story-plan-text").value = "The dragon needs a map";
  h.api.dirty();
  h.api.render();
  assert.equal(h.element("story-plan-approve").disabled, true);
  await h.api.prepare(true);
  assert.equal(h.calls.find(call => call.body && call.body.plan).body.revision, "revision-1");
  assert.equal(h.element("story-plan-text").value, "The dragon needs a map");
  await h.api.approve();
  assert.equal(h.element("story-plan-text").disabled, true);
  assert.equal(h.calls.some(call => call.name === "opening"), false);
  await h.api.opening();
  assert.equal(h.calls.find(call => call.name === "opening").values.concept, "Find the moonstone");
  assert.ok(h.calls.some(call => call.name === "save-opening"));
});

test("a failed edit retains the host's unsaved text", async () => {
  const h = harness();
  await h.api.refresh("session");
  await h.api.prepare(false);
  h.element("story-plan-text").value = "My edited plan";
  h.api.dirty();
  h.failEdit();
  await h.api.prepare(true);
  assert.equal(h.element("story-plan-text").value, "My edited plan");
  assert.match(h.api.status(), /may have completed/);
  assert.equal(h.element("story-plan-approve").disabled, true);
});

test("regeneration uses the displayed revision to avoid overwriting another tab's changes", async () => {
  const h = harness();
  await h.api.refresh("session");
  await h.api.prepare(false);
  await h.api.prepare(false);
  const requests = h.calls.filter(call => call.body && call.body.action === "prepare_story_plan");
  assert.equal(requests[0].body.revision, undefined);
  assert.equal(requests[1].body.revision, "revision-1");
});

test("player-created characters are locked before planning and used in the approved opening", async () => {
  const h = harness({characters:true});
  await h.api.refresh("session");
  await h.api.prepare(false);
  assert.ok(h.calls.some(call => call.name === "parent_lock_characters"));
  await h.api.approve();
  await h.api.opening();
  assert.equal(h.calls.find(call => call.name === "opening").values.participants[0].name, "Nova");
  assert.equal(h.calls.find(call => call.name === "save-opening").values.generated_story._character_revision,
    "character-revision");
});

test("a new standard adventure waits for a plan instead of generating an opening immediately", async () => {
  const calls = [], elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {disabled:false, textContent:""});
    return elements.get(id);
  };
  const values = {participant_count:1, participants:[{name:"Mia",gender:"girl"}], hero:"Mia",
    hero_gender:"girl", concept:"Find the moonstone", audience:"children", difficulty:"medium",
    story_language:"en", tone:"wonder", chapter_count:3, challenge_count:0, scramble_count:0,
    dice_chapters:[], challenge_source:"builtin", teamwork_challenges:false,
    personalized_ending:false, character_setup:false, remaining_seconds:360};
  let inserted;
  const context = {
    $:element, endingSession:false, characterBusy:false, returningToModes:false, playersConfirmed:true,
    currentSession:null, childParticipants:[], participantStatuses:[], readinessError:"", childToken:"",
    user:{id:"owner"}, window:{STORYBRIDGE_CONFIG:{}, StoryBridge:{
      makeUuid:() => "session", makeToken:() => "token", hashToken:async () => "hash",
    }},
    flushDiscussionNotes:async () => true, storyValues:() => values, getParticipants:() => values.participants,
    generateStory:async () => { throw new Error("Opening generated before approval"); },
    setMessage(_id, text) { calls.push(text); }, saveSessionTokens() {}, loadActiveSessions() {}, stopLocalTimer() {},
    showSession(value) { context.currentSession = value; }, imagePaths:() => [], removeImages:async () => {},
    client:{
      from() { return {insert(row) { inserted = row; return {select() { return {
        async single() { return {data:row}; }
      }; }}; }}; },
      async rpc(name) { assert.equal(name,"parent_create_adventure_participants"); return {data:inserted}; },
    },
  };
  const start = source.indexOf("        async function createSession(event)");
  const end = source.indexOf("  async function updateAdventure()", start);
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(source.slice(start,end), context);
  await context.createSession({preventDefault() {}});
  assert.equal(inserted.story_plan_required, true);
  assert.equal(inserted.generated_story, null);
  assert.ok(calls.some(text => /approve the private story plan/i.test(text)));
});

test("restarting a planned adventure clears the old challenge and waits for a new plan", async () => {
  const calls = [], elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {disabled:false});
    return elements.get(id);
  };
  const session = {id:"session", story_plan_required:true, character_setup:false,
    generated_story:{chapters:[{title:"Previous opening"}]}, participant_count:1, chapter_count:3};
  const context = {
    $:element, currentSession:session, endingSession:false, updatingStory:false, storyPlanBusy:false,
    childParticipants:[{slot:0,label:"Mia",gender:"girl"}], participantStatuses:[],
    user:{id:"owner"}, window:{StoryBridge:{chapterGenerating:() => false}, confirm:() => true},
    renderDiscussionNotes() {}, setMessage(_id, text) { calls.push(text); },
    flushDiscussionNotes:async () => true, storyValues:() => ({started:false, chapter:0}),
    imagePaths:() => ["old-image"], removeImages:async () => {}, loadActiveSessions() {}, stopLocalTimer() {},
    refreshStoryPlan:async () => { calls.push("refreshed plan"); },
    showSession(value) { context.currentSession = value; },
    generateStory:async () => { throw new Error("Opening generated before approval"); },
    client:{from() { return {update(values) {
      calls.push(values);
      const chain = {eq() { return chain; }, select() { return chain; },
        async single() { return {data:{...session,...values}}; }};
      return chain;
    }}; }},
  };
  const start = source.indexOf("  async function updateAdventure()");
  const end = source.indexOf("  async function startTimer(", start);
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(source.slice(start,end), context);
  await context.updateAdventure();
  const reset = calls.find(value => value && typeof value === "object");
  assert.equal(reset.generated_story, null);
  assert.equal(reset.challenge, null);
  assert.equal(reset.challenge_solved, false);
  assert.equal(reset.choice_unlock_remaining, null);
  assert.equal(reset.challenges_created, 0);
  assert.equal(reset.scrambles_created, 0);
  assert.ok(calls.includes("refreshed plan"));
  assert.ok(calls.some(value => typeof value === "string" && /prepare a new plan/i.test(value)));
});
