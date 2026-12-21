const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const codes = require("./classroom-code.js");

const source = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");

async function studio(search, account, isAdmin = false) {
  const elements = new Map(), calls = [];
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      hidden: false, value: "", textContent: "", children: [], dataset: {}, listeners: {},
      options: [{ value: "AU", textContent: "Australia" }, { value: "US", textContent: "United States" }],
      addEventListener(name, callback) { this.listeners[name] = callback; },
      append(...items) {
        for (const item of items) {
          this.children = this.children.filter(child => child !== item);
          this.children.push(item);
        }
      },
      replaceChildren() { this.children = []; },
      removeAttribute() {}, setAttribute() {}, focus() {},
      showModal() { this.open = true; }, close() { this.open = false; },
      querySelectorAll() { return []; }
    });
    return elements.get(id);
  }
  const session = account || isAdmin ? { user: { id: "test-user" } } : null;
  const responses = {
    education_access: { educational: Boolean(account), admin: isAdmin },
    education_account_status: account,
    education_school_staff: [],
    education_school_invitations: [],
    education_school_overview: { active_rooms: 0, has_administrator: true, audit: [] },
    education_admin_requests: [],
    education_has_current_terms: true
  };
  const client = {
    rpc: async (name, args) => {
      calls.push(name);
      if (name === "education_create_classroom" || name === "education_submit_school_application") calls.push(args);
      if (!(name in responses)) throw new Error("Unexpected RPC: " + name);
      return { data: responses[name], error: null };
    },
    auth: { getSession: async () => ({ data: { session }, error: null }),
      signUp: async data => { calls.push({ signUp: data }); return { error: null }; } }
  };
  const location = { search, origin: "http://127.0.0.1:4399" };
  const window = {
    EDUCATION_LOCAL_CONFIG: { url: "http://127.0.0.1:54321", key: "test", playerOrigin: "http://local:4399" },
    StoryBridgeClassroomCode: codes,
    addEventListener() {},
    supabase: { createClient: () => client }
  };
  vm.runInNewContext(source, {
    document: { getElementById: id => id === "share-classroom" ? null : element(id), createElement: () => ({}), importNode: () => ({ querySelectorAll: () => [] }) }, window, location,
    history: { replaceState(_state, _title, url) { location.search = new URL(url, location.origin).search; } }, URLSearchParams, console,
    sessionStorage: { getItem: () => null, setItem() {} }, setInterval: () => 1, clearInterval,
    crypto: { getRandomValues: bytes => bytes.fill(0) },
    DOMParser: class { parseFromString() { return { querySelector: () => ({ querySelector: () => ({ textContent: "Version education-draft-2026-12-20.3" }) }) }; } },
    fetch: async url => url.startsWith("/education-terms") ? { ok: true, text: async () => "draft" } :
      ({ ok: true, json: async () => ({ id: "room", status: "open", players: [], expires_at: new Date().toISOString() }) })
  });

  await new Promise(resolve => setImmediate(resolve));
  return { element, calls, responses, location };
}

const member = role => ({ organisation_id: "school", organisation_name: "School",
  organisation_status: "approved", membership_status: "active", role, staff_code: "ST-123" });

test("new classrooms display and share a grouped twelve-character code", async () => {
  const teacher = await studio("?view=studio", member("host"));
  teacher.responses.education_create_classroom = { id: "room" };
  teacher.element("create-lobby-form").listeners.submit({ preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(teacher.calls.find(call => call && call.p_code).p_code, "AAAAAAAAAAAA");
  assert.equal(teacher.element("lobby-code").textContent, "AAAA-AAAA-AAAA");
  assert.equal(teacher.element("player-link").href, "http://local:4399/player.html#code=AAAA-AAAA-AAAA");
});

test("the registration form and database accept the same worldwide country and territory codes", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase", "education-school-registration-development.sql"), "utf8");
  const select = html.match(/<select id="school-country"[\s\S]*?<\/select>/)[0];
  const formCodes = [...select.matchAll(/<option value="([A-Z]{2})">/g)].map(match => match[1]).sort();
  const databaseList = sql.match(/application ->> 'country' not in \(([^)]+)\)/)[1];
  const databaseCodes = [...databaseList.matchAll(/'([A-Z]{2})'/g)].map(match => match[1]).sort();
  assert.equal(formCodes.length, 249);
  assert.equal(new Set(formCodes).size, 249);
  assert.deepEqual(formCodes, databaseCodes);
  for (const code of ["AU", "NZ", "US", "GB", "IN", "ZA"]) assert.ok(formCodes.includes(code));
  assert.ok(html.indexOf('id="registration-school"') < html.indexOf('id="school-country"'));
  assert.ok(html.indexOf('id="school-country"') < html.indexOf('id="school-address-fields"'));
  assert.ok(html.indexOf('id="school-address-fields"') < html.indexOf('id="school-phone"'));
  assert.ok(html.indexOf('id="school-phone"') < html.indexOf('id="school-website"'));
});

test("address fields follow country formats and hide fields not used in that country", async () => {
  const setup = await studio("?view=school", null);
  const country = setup.element("school-country");
  assert.equal(setup.element("school-address-fields").hidden, true);
  function choose(code) {
    country.value = code;
    country.listeners.change();
    return setup.element("school-address-fields").children
      .filter(group => !group.hidden)
      .map(group => [...["address", "locality", "city", "region", "postcode", "sorting"]]
        .find(id => setup.element("school-" + id + "-group") === group));
  }
  assert.deepEqual(choose("US"), ["address", "city", "region", "postcode"]);
  assert.equal(setup.element("school-region-label").textContent, "State");
  assert.equal(setup.element("school-postcode-label").textContent, "ZIP code");
  assert.equal(setup.element("school-postcode").required, true);
  assert.deepEqual(choose("GB"), ["address", "city", "postcode"]);
  assert.equal(setup.element("school-city-label").textContent, "Post town");
  assert.equal(setup.element("school-postcode-label").textContent, "Postcode");
  assert.equal(setup.element("school-region").disabled, true);
  assert.deepEqual(choose("JP"), ["postcode", "region", "address"]);
  assert.equal(setup.element("school-region-label").textContent, "Prefecture");
  assert.deepEqual(choose("NZ"), ["address", "locality", "city", "postcode"]);
  assert.equal(setup.element("school-locality").required, true);
  assert.deepEqual(choose("HK"), ["region", "city", "address"]);
  assert.equal(setup.element("school-city").required, false);
  assert.equal(setup.element("school-postcode").disabled, true);
  assert.deepEqual(choose("FR"), ["address", "postcode", "city"]);
});

test("the teacher sign-in has no account creation option; setup and invitations remain separate", async () => {
  const teacher = await studio("?view=studio", null);
  assert.equal(teacher.element("sign-in-form").hidden, false);
  assert.equal(teacher.element("register-form").hidden, true);
  assert.equal(teacher.element("registration-return").hidden, true);
  teacher.element("show-register").listeners.click();
  assert.equal(teacher.element("register-form").hidden, true);
  assert.match(teacher.element("studio-welcome-description").textContent, /school teachers/);

  const setup = await studio("?view=school", null);
  assert.equal(setup.element("register-form").hidden, false);
  assert.equal(setup.element("register-title").textContent, "Register Your School");
  assert.equal(setup.element("school-registration-fields").disabled, false);
  assert.equal(setup.element("school-administrator-fields").disabled, false);
  const invited = await studio("?invitation=11111111-1111-4111-8111-111111111111", null);
  assert.equal(invited.element("register-form").hidden, false);
  assert.equal(invited.element("register-title").textContent, "Activate your school account");
  assert.equal(invited.element("school-registration-fields").disabled, true);
  assert.equal(invited.element("school-administrator-fields").disabled, true);
  invited.element("show-sign-in").listeners.click();
  assert.equal(invited.element("sign-in-form").hidden, false);
  assert.equal(invited.element("registration-return").hidden, false);
});

test("school registration requires reviewing the draft terms before submitting school details", async () => {
  const setup = await studio("?view=school", null);
  for (const [id, value] of Object.entries({
    "principal-first": "Alex", "principal-last": "Example", "registration-school": "Test School",
    "school-phone": "123456", "school-address": "1 Test Street", "school-city": "Testville",
    "school-region": "NSW", "school-postcode": "2000", "school-country": "AU",
    "school-locality": "Leftover district", "school-sorting": "Leftover code",
    "new-email": "principal@example.test", "new-password": "testpassword", "birth-date": "1980-01-01",
    "registration-admin-email": "admin@example.test"
  })) setup.element(id).value = value;
  setup.element("school-country").listeners.change();
  setup.element("school-authority").checked = true;
  setup.element("signup-terms-content").clientHeight = 100;
  setup.element("signup-terms-content").scrollHeight = 200;
  setup.element("signup-terms-content").scrollTop = 0;
  setup.element("register-form").listeners.submit({ preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(setup.element("signup-terms-country").textContent, /Australia.*common draft.*not country-specific/i);
  setup.element("signup-terms-agree").listeners.click();
  assert.equal(setup.calls.some(call => call.signUp), false);
  setup.element("signup-terms-content").scrollTop = 100;
  setup.element("signup-terms-content").listeners.scroll();
  setup.element("signup-terms-agree").listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  const submitted = setup.calls.find(call => call.signUp).signUp;
  assert.equal(submitted.options.data.accepted_terms_version, "education-draft-2026-12-20.3");
  assert.equal(submitted.options.data.school_application.school_name, "Test School");
  assert.equal(submitted.options.data.school_application.city, "Testville");
  assert.equal(submitted.options.data.school_application.locality, "");
  assert.equal(submitted.options.data.school_application.sorting_code, "");
  assert.equal(submitted.options.data.school_application.admin_email, "admin@example.test");
  assert.equal(submitted.options.data.school_application.authorised, true);
});

test("teachers and school managers see their own workspace and links to the correct portal", async () => {
  const teacher = await studio("?view=studio", member("host"));
  assert.equal(teacher.element("workspace").hidden, false);
  assert.equal(teacher.element("school-management").hidden, true);

  const principalInStudio = await studio("?view=studio", member("school_admin"));
  assert.equal(principalInStudio.element("workspace").hidden, true);
  assert.equal(principalInStudio.element("school-management").hidden, true);
  assert.equal(principalInStudio.element("account-status").children[0].href, "/?view=school-admin");

  for (const role of ["school_admin", "school_operator"]) {
    const manager = await studio("?view=school-admin", member(role));
    assert.equal(manager.element("school-management").hidden, false);
    assert.equal(manager.element("workspace").hidden, true);
    assert.ok(manager.calls.includes("education_school_overview"));
    assert.equal(manager.element("teacher-invite-form").hidden, role !== "school_operator");
  }
  const teacherInAdmin = await studio("?view=school-admin", member("host"));
  assert.equal(teacherInAdmin.element("workspace").hidden, true);
  assert.equal(teacherInAdmin.element("school-management").hidden, true);
  assert.equal(teacherInAdmin.element("account-status").children[0].href, "/?view=studio");
});

test("only school setup and invited accounts receive onboarding options", async () => {
  const unassigned = await studio("?view=studio", {});
  assert.equal(unassigned.element("request-forms").hidden, true);
  assert.match(unassigned.element("account-status").textContent, /ask your school administrator/i);
  const school = await studio("?view=school", {});
  assert.equal(school.element("request-forms").hidden, false);
  const invite = await studio("?invitation=11111111-1111-4111-8111-111111111111", {});
  assert.equal(invite.element("invitation-panel").hidden, false);
  assert.equal(invite.element("request-forms").hidden, true);
});

test("existing unassigned accounts submit the complete school application", async () => {
  const school = await studio("?view=school", {});
  school.responses.education_submit_school_application = "school";
  school.element("registration-school").value = "Existing account school";
  school.element("school-authority").checked = true;
  assert.ok(school.element("existing-school-fields").children.includes(school.element("school-registration-fields")));
  assert.ok(school.element("existing-school-fields").children.includes(school.element("school-administrator-fields")));
  school.element("school-form").listeners.submit({ preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(school.calls.find(call => call && call.p_application).p_application.school_name, "Existing account school");
});

test("platform approval stays available through its separate local route", async () => {
  const platform = await studio("?view=platform", null, true);
  assert.equal(platform.element("admin").hidden, false);
  assert.ok(platform.calls.includes("education_admin_requests"));
  const ordinaryTeacher = await studio("?view=platform", member("host"));
  assert.equal(ordinaryTeacher.element("admin").hidden, true);
  assert.equal(ordinaryTeacher.calls.includes("education_admin_requests"), false);
});

test("accepted invitations open the correct role-specific portal", async () => {
  for (const [role, destination, panel] of [
    ["host", "?view=studio", "workspace"],
    ["school_operator", "?view=school-admin", "school-management"]
  ]) {
    const invited = await studio("?invitation=11111111-1111-4111-8111-111111111111", {});
    invited.responses.education_accept_invitation = null;
    invited.responses.education_account_status = member(role);
    invited.element("accept-invitation").listeners.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(invited.location.search, destination);
    assert.equal(invited.element(panel).hidden, false);
  }
});

test("existing invited accounts review current Educational terms before accepting", async () => {
  const invited = await studio("?invitation=11111111-1111-4111-8111-111111111111", {});
  invited.responses.education_has_current_terms = false;
  invited.responses.education_accept_current_terms = null;
  invited.responses.education_accept_invitation = null;
  invited.responses.education_account_status = member("host");
  const content = invited.element("signup-terms-content");
  content.clientHeight = 100; content.scrollHeight = 200; content.scrollTop = 0;
  invited.element("accept-invitation").listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(invited.calls.includes("education_accept_invitation"), false);
  content.scrollTop = 100; content.listeners.scroll();
  invited.element("signup-terms-agree").listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(invited.calls.indexOf("education_accept_current_terms") < invited.calls.indexOf("education_accept_invitation"));
  assert.ok(invited.calls.includes("education_accept_invitation"));
});
