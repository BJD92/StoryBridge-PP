// Runs against the isolated Docker stack only, using disposable fictional accounts.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");

const stack = "C:\\Users\\Benjamin\\.copilot\\session-state\\b9927761-5520-4eb7-9d87-2441a02fb821\\files\\education-local-supabase";
const cli = "C:\\Users\\Benjamin\\scoop\\shims\\supabase.exe";
const docker = "C:\\Users\\Benjamin\\AppData\\Local\\Programs\\DockerDesktop\\resources\\bin\\docker.exe";
const status = spawnSync(cli, ["status", "--workdir", stack, "-o", "env"], { encoding: "utf8" });
if (status.status !== 0) throw new Error("Local Supabase status failed.");
const vars = Object.fromEntries(status.stdout.split(/\r?\n/).map(line => line.match(/^([A-Z_]+)="([^"]*)"$/)).filter(Boolean).map(match => [match[1], match[2]]));
if (vars.API_URL !== "http://127.0.0.1:54321" || !vars.ANON_KEY || !vars.SERVICE_ROLE_KEY) throw new Error("Not the isolated local stack.");
const api = vars.API_URL;
const password = randomBytes(18).toString("base64url");
const suffix = randomBytes(6).toString("hex");
const users = [];
const organisations = [];
const messages = [];

function sql(query) {
  const result = spawnSync(docker, ["exec", "-i", "supabase_db_education-local-supabase", "psql", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: query, encoding: "utf8" });
  if (result.status !== 0) throw new Error("Local SQL failed: " + result.stderr);
  return result.stdout.trim();
}
async function request(path, body, bearer = vars.ANON_KEY, method = "POST", key = vars.ANON_KEY) {
  const response = await fetch(api + path, { method, headers: { apikey: key, Authorization: "Bearer " + bearer, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch { data = text; } }
  return { ok: response.ok, status: response.status, data };
}
async function rpc(name, body, bearer) { return request("/rest/v1/rpc/" + name, body, bearer); }
async function classroom(action, body, bearer) {
  const headers = { Origin: "http://127.0.0.1:4399", "Content-Type": "application/json" };
  if (bearer) headers.Authorization = "Bearer " + bearer;
  const response = await fetch("http://127.0.0.1:4399/classroom/" + action, {
    method: "POST", headers, body: JSON.stringify(body)
  });
  const data = await response.json();
  return { ok: response.ok, status: response.status, data };
}
async function hostAction(room, action, bearer, player = null) {
  return classroom("action", { room, action, player }, bearer);
}
async function createUser(label, education = true, confirmed = true) {
  const email = `sb-${suffix}-${label}@example.test`;
  const data = { date_of_birth: "1980-01-01", accepted_terms_version: education ? "education-draft-2026-12-20.3" : "test", ...(education ? { account_type: "education" } : {}) };
  const result = await request("/auth/v1/admin/users", { email, password, email_confirm: confirmed, user_metadata: data }, vars.SERVICE_ROLE_KEY, "POST", vars.SERVICE_ROLE_KEY);
  assert.equal(result.ok, true, `create user ${label}: ${JSON.stringify(result.data)}`);
  users.push(result.data.id);
  return { id: result.data.id, email };
}
async function signIn(user) {
  const result = await request("/auth/v1/token?grant_type=password", { email: user.email, password });
  assert.equal(result.ok, true, `sign in: ${JSON.stringify(result.data)}`);
  return result.data.access_token;
}
async function registerAndConfirm(label, invitation, application, beforeConfirm) {
  const email = `sb-${suffix}-${label}@example.test`;
  const redirect = `http://127.0.0.1:4399/${invitation ? "?invitation=" + invitation : "?view=school"}`;
  const result = await request("/auth/v1/signup?redirect_to=" + encodeURIComponent(redirect), {
    email, password, data: { account_type: "education", date_of_birth: "1980-01-01", accepted_terms_version: "education-draft-2026-12-20.3",
      ...(application ? { school_application: application } : {}) }
  });
  assert.equal(result.ok, true, `signup: ${JSON.stringify(result.data)}`);
  const id = result.data.id || (result.data.user && result.data.user.id);
  assert.ok(id, "Signup returns a user ID");
  users.push(id);
  if (application) {
    const org = sql(`select organisation_id from public.education_memberships where user_id='${id}';`);
    if (org) organisations.push(org);
  }
  assert.equal((await request("/auth/v1/token?grant_type=password", { email, password })).ok, false);
  if (beforeConfirm) await beforeConfirm(id);
  const mailboxResponse = await fetch("http://127.0.0.1:54324/api/v1/search?query=" + encodeURIComponent("to:" + email));
  assert.equal(mailboxResponse.ok, true, "Local mailbox is available");
  const mailbox = await mailboxResponse.json();
  assert.equal(mailbox.messages.length, 1, "Confirmation email is captured in local mailbox");
  const messageId = mailbox.messages[0].ID;
  messages.push(messageId);
  const messageResponse = await fetch("http://127.0.0.1:54324/api/v1/message/" + encodeURIComponent(messageId));
  assert.equal(messageResponse.ok, true);
  const message = await messageResponse.json();
  const match = message.HTML.match(/href="([^"]+)"/);
  assert.ok(match, "Confirmation email contains a link");
  const confirmationUrl = match[1].replace(/&amp;/g, "&");
  assert.equal(new URL(confirmationUrl).origin, api, "Confirmation stays on the isolated stack");
  const confirmation = await fetch(confirmationUrl, { redirect: "manual" });
  assert.equal(confirmation.status, 303, "Confirmation redirects to the preview");
  assert.ok(confirmation.headers.get("location").startsWith(redirect), "Confirmation retains the invitation");
  return { id, email };
}
function token() { return randomBytes(32).toString("hex"); }

(async () => {
  try {
    const unconfirmed = await createUser("unconfirmed", true, false);
    const rejectedLogin = await request("/auth/v1/token?grant_type=password", { email: unconfirmed.email, password });
    assert.equal(rejectedLogin.ok, false, "Unconfirmed account must not sign in");
    const personal = await createUser("personal", false);
    const personalToken = await signIn(personal);
    assert.deepEqual((await rpc("education_access", {}, personalToken)).data, { educational: false, admin: false });
    assert.equal((await rpc("education_register_school", { p_name: "Not permitted" }, personalToken)).ok, false);
    assert.equal((await rpc("education_admin_requests", {}, personalToken)).ok, false);
    const admin = await createUser("admin", false);
    sql(`insert into public.education_platform_admins(user_id) values ('${admin.id}');`);
    const adminToken = await signIn(admin);
    const operatorEmail = `sb-${suffix}-operator@example.test`;
    const application = { first_name: "Principal", last_name: "Example", school_name: "Fictional Test School",
      phone: "0200000000", address: "1 Test Street", city: "Testville", region: "NSW", postcode: "2000",
      country: "AU", website: "", registration_number: "", admin_email: operatorEmail, authorised: true };
    for (const [label, invalid] of [["authority", { ...application, authorised: false }],
      ["country", { ...application, country: "XX" }],
      ["locality", { ...application, locality: 123 }],
      ["administrator", { ...application, admin_email: "" }],
      ["duplicate-email", { ...application, admin_email: `sb-${suffix}-invalid-duplicate-email@example.test` }]]) {
      const rejected = await request("/auth/v1/signup", { email: `sb-${suffix}-invalid-${label}@example.test`, password,
        data: { account_type: "education", date_of_birth: "1980-01-01",
          accepted_terms_version: "education-draft-2026-12-20.3", school_application: invalid } });
      if (rejected.ok) {
        const id = rejected.data.id || (rejected.data.user && rejected.data.user.id);
        if (id) {
          users.push(id);
          const org = sql(`select organisation_id from public.education_memberships where user_id='${id}';`);
          if (org) organisations.push(org);
        }
      }
      assert.equal(rejected.ok, false, `School registration rejects invalid ${label}`);
    }
    const school = await registerAndConfirm("school", null, application, async id => {
      assert.equal((await rpc("education_admin_requests", {}, adminToken)).data.some(item => item.user_id === id), false,
        "Unverified school applications cannot be reviewed");
      assert.equal((await rpc("education_admin_decide", { p_user: id, p_approve: true }, adminToken)).ok, false,
        "Unverified school applications cannot be approved");
      assert.equal(sql(`select count(*) from auth.users where id='${id}' and raw_user_meta_data ? 'school_application';`), "0",
        "Application details are removed from account metadata");
    });
    const schoolToken = await signIn(school);
    const wrongUser = await createUser("wrong-user");
    const wrongToken = await signIn(wrongUser);
    assert.equal((await rpc("education_create_lobby", { p_code: "ABCDEFGHJK23" }, schoolToken)).ok, false);
    assert.equal((await rpc("education_admin_requests", {}, schoolToken)).ok, false);
    const schoolStatus = (await rpc("education_account_status", {}, schoolToken)).data;
    const requested = { data: { organisation_id: schoolStatus.organisation_id } };
    const operatorInvitation = sql(`select id from public.education_invitations where school_host_id='${school.id}' and role='school_operator';`);
    assert.ok(operatorInvitation);
    const operator = await registerAndConfirm("operator", operatorInvitation);
    const operatorToken = await signIn(operator);
    assert.equal((await rpc("education_accept_invitation", { p_invitation: operatorInvitation }, operatorToken)).ok, false, "School approval is required before acceptance");
    assert.equal((await rpc("education_register_school", { p_name: "Duplicate" }, schoolToken)).ok, false);
    const pending = (await rpc("education_admin_requests", {}, adminToken)).data.find(item => item.user_id === school.id);
    assert.equal(pending.application.first_name, "Principal");
    assert.equal(pending.application.country, "AU");
    assert.equal(sql(`select position('Principal' in encode(details_encrypted,'escape')) from public.education_school_applications where organisation_id='${schoolStatus.organisation_id}';`), "0");
    assert.equal((await rpc("education_admin_decide", { p_user: school.id, p_approve: true }, adminToken)).ok, true);
    assert.equal((await rpc("education_admin_decide", { p_user: school.id, p_approve: true }, adminToken)).ok, false);
    assert.equal((await rpc("education_accept_invitation", { p_invitation: operatorInvitation }, wrongToken)).ok, false, "Invitation belongs to a verified email");
    assert.equal((await rpc("education_accept_invitation", { p_invitation: operatorInvitation }, operatorToken)).ok, true);
    assert.equal((await rpc("education_accept_invitation", { p_invitation: operatorInvitation }, operatorToken)).ok, false);
    const principalStatus = (await rpc("education_account_status", {}, schoolToken)).data;
    const operatorStatus = (await rpc("education_account_status", {}, operatorToken)).data;
    assert.equal(principalStatus.role, "school_admin");
    assert.equal(operatorStatus.role, "school_operator");
    assert.equal(operatorStatus.organisation_id, principalStatus.organisation_id);
    assert.equal((await rpc("education_invite_school_administrator", { p_email: wrongUser.email }, schoolToken)).ok, false, "Only one administrator per school");
    assert.equal((await rpc("education_invite_school_administrator", { p_email: wrongUser.email }, operatorToken)).ok, false);
    assert.equal((await rpc("education_create_classroom", { p_code: "ABCDEFGHJK22", p_first_name: "Principal", p_last_initial: "P" }, schoolToken)).ok, false);
    assert.equal((await rpc("education_create_classroom", { p_code: "ABCDEFGHJK22", p_first_name: "Admin", p_last_initial: "A" }, operatorToken)).ok, false);
    const expiredInvite = await rpc("education_invite_teacher", { p_email: wrongUser.email, p_first_name: "Wrong", p_last_initial: "U" }, operatorToken);
    assert.equal(expiredInvite.ok, true, JSON.stringify(expiredInvite.data));
    sql(`update public.education_invitations set expires_at=clock_timestamp()-interval '1 second' where id='${expiredInvite.data}';`);
    assert.equal((await rpc("education_accept_invitation", { p_invitation: expiredInvite.data }, wrongToken)).ok, false, "Expired invitations cannot be accepted");
    assert.equal((await rpc("education_school_invitations", {}, operatorToken)).data.find(item => item.id === expiredInvite.data).expired, true);
    assert.equal((await rpc("education_cancel_invitation", { p_invitation: expiredInvite.data }, schoolToken)).ok, false);
    assert.equal((await rpc("education_cancel_invitation", { p_invitation: expiredInvite.data }, operatorToken)).ok, true);
    const reissued = await rpc("education_invite_teacher", { p_email: wrongUser.email, p_first_name: "Wrong", p_last_initial: "U" }, operatorToken);
    assert.equal(reissued.ok, true, "Cancelled invitations can be reissued");
    assert.equal((await rpc("education_cancel_invitation", { p_invitation: reissued.data }, operatorToken)).ok, true);
    assert.equal((await rpc("education_accept_invitation", { p_invitation: reissued.data }, wrongToken)).ok, false, "Cancelled invitations cannot be accepted");
    const teachers = [];
    for (let i = 0; i < 6; i++) {
      const teacher = i === 0 ? { email: `sb-${suffix}-teacher0@example.test` } : await createUser("teacher" + i);
      if (i !== 0) teacher.access = await signIn(teacher);
      teacher.first = "Teacher" + i;
      teacher.initial = i === 0 ? "Ō" : "T";
      teachers.push(teacher);
    }
    assert.equal((await rpc("education_request_teacher", {
      p_organisation: requested.data.organisation_id, p_first_name: teachers[1].first, p_last_initial: teachers[1].initial
    }, teachers[1].access)).ok, false, "Teacher self-enrolment is disabled");
    assert.equal((await rpc("education_invite_teacher", { p_email: teachers[0].email, p_first_name: "Teacher0", p_last_initial: "T" }, schoolToken)).ok, false);
    const invitations = await Promise.all(teachers.map(teacher => rpc("education_invite_teacher", {
      p_email: teacher.email, p_first_name: teacher.first, p_last_initial: teacher.initial
    }, operatorToken)));
    assert.equal(invitations.filter(result => result.ok).length, 6, "Staff count is not capped at five");
    assert.equal((await rpc("education_accept_invitation", { p_invitation: invitations[0].data }, wrongToken)).ok, false);
    const registeredTeacher = await registerAndConfirm("teacher0", invitations[0].data);
    teachers[0].id = registeredTeacher.id;
    teachers[0].access = await signIn(registeredTeacher);
    const concurrentAccepts = await Promise.all([
      rpc("education_accept_invitation", { p_invitation: invitations[0].data }, teachers[0].access),
      rpc("education_accept_invitation", { p_invitation: invitations[0].data }, teachers[0].access)
    ]);
    assert.equal(concurrentAccepts.filter(result => result.ok).length, 1, "An invitation can be accepted only once");
    sql(`delete from public.education_terms_acceptances where user_id='${teachers[1].id}';`);
    assert.equal((await rpc("education_accept_invitation", { p_invitation: invitations[1].data }, teachers[1].access)).ok, false,
      "An existing account must accept the current Educational terms before joining a school");
    assert.equal((await rpc("education_has_current_terms", {}, teachers[1].access)).data, false);
    assert.equal((await rpc("education_accept_current_terms", {}, teachers[1].access)).ok, true);
    for (let i = 1; i < teachers.length; i++) {
      const accepted = await rpc("education_accept_invitation", { p_invitation: invitations[i].data }, teachers[i].access);
      assert.equal(accepted.ok, true, JSON.stringify(accepted.data));
    }
    const teacherStatus = (await rpc("education_account_status", {}, teachers[0].access)).data;
    assert.equal(teacherStatus.role, "host");
    assert.equal(teacherStatus.organisation_id, principalStatus.organisation_id);
    const parallelInvite = await rpc("education_invite_teacher", { p_email: wrongUser.email, p_first_name: "Wrong", p_last_initial: "U" }, operatorToken);
    assert.equal(parallelInvite.ok, true);
    const [parallelAcceptance, parallelRoom] = await Promise.all([
      rpc("education_accept_invitation", { p_invitation: parallelInvite.data }, wrongToken),
      rpc("education_create_classroom", { p_code: "ABCDEFGHJK2B", p_first_name: teachers[0].first, p_last_initial: teachers[0].initial }, teachers[0].access)
    ]);
    assert.equal(parallelAcceptance.ok, true, `Concurrent invitation acceptance: ${JSON.stringify(parallelAcceptance.data)}`);
    assert.equal(parallelRoom.ok, true, `Concurrent classroom creation: ${JSON.stringify(parallelRoom.data)}`);
    assert.equal((await hostAction(parallelRoom.data.id, "end", teachers[0].access)).ok, true);
    assert.equal((await rpc("education_school_staff", {}, teachers[0].access)).ok, false);
    assert.equal((await rpc("education_school_decide_teacher", { p_user: teachers[1].id, p_approve: true }, teachers[0].access)).ok, false);
    assert.equal((await rpc("education_admin_decide", { p_user: teachers[0].id, p_approve: true }, adminToken)).ok, false);
    const roster = await rpc("education_school_staff", {}, schoolToken);
    assert.equal(roster.data.length, 7);
    assert.equal((await rpc("education_school_staff", {}, operatorToken)).data.length, 7);
    assert.equal(new Set(roster.data.map(item => item.staff_code)).size, 7);
    assert.ok(roster.data.some(item => item.first_name === "Teacher0" && item.last_initial === "Ō"));
    assert.equal((await request("/rest/v1/education_staff", undefined, teachers[0].access, "GET")).ok, false);
    assert.equal((await rpc("education_create_classroom", { p_code: "ABCDEFGHJK22", p_first_name: "Wrong", p_last_initial: "T" }, teachers[0].access)).ok, false);
    const rooms = await Promise.all(teachers.map((teacher, i) => rpc("education_create_classroom", {
      p_code: "ABCDEFGHJK2" + (i + 2), p_first_name: teacher.first, p_last_initial: teacher.initial
    }, teacher.access)));
    assert.equal(rooms.filter(result => result.ok).length, 5, "Exactly five simultaneous classrooms may succeed");
    const failed = rooms.findIndex(result => !result.ok);
    const first = rooms.findIndex(result => result.ok);
    let overview = await rpc("education_school_overview", {}, schoolToken);
    assert.equal(overview.data.active_rooms, 5);
    assert.equal((await rpc("education_school_overview", {}, operatorToken)).data.active_rooms, 5);
    assert.equal(overview.data.audit.length, 6);
    assert.equal(sql(`select count(*) from public.education_staff where user_id='${teachers[0].id}' and
      position(encode(convert_to('Teacher0','UTF8'),'hex') in encode(first_name_encrypted,'hex'))=0;`), "1");
    const firstStaffCode = roster.data.find(item => item.user_id === teachers[first].id).staff_code;
    assert.equal(sql(`select bool_and(position(encode(convert_to('${teachers[first].first}','UTF8'),'hex')
      in encode(first_name_encrypted,'hex'))=0) from public.education_classroom_audit
      where school_host_id='${school.id}' and staff_code='${firstStaffCode}';`), "t");
    const otherSchool = await createUser("other-school");
    const otherToken = await signIn(otherSchool);
    assert.equal((await rpc("education_register_school", { p_name: "Incomplete application" }, otherToken)).ok, false,
      "The old minimal registration cannot bypass the complete application");
    const otherOperator = await createUser("other-operator");
    const otherOperatorToken = await signIn(otherOperator);
    const otherSubmission = await rpc("education_submit_school_application", { p_application: {
      ...application, school_name: "Another Fictional School", country: "HK", city: "", region: "Example area", postcode: "",
      locality: "Example district", sorting_code: "Example sort",
      admin_email: otherOperator.email
    } }, otherToken);
    assert.equal(otherSubmission.ok, true, JSON.stringify(otherSubmission.data));
    organisations.push(otherSubmission.data);
    const otherPending = (await rpc("education_admin_requests", {}, adminToken)).data.find(item => item.user_id === otherSchool.id);
    assert.equal(otherPending.application.country, "HK");
    assert.equal(otherPending.application.city, "");
    assert.equal(otherPending.application.locality, "Example district");
    assert.equal(otherPending.application.sorting_code, "Example sort");
    const otherRequest = { data: { organisation_id: otherSubmission.data,
      administrator_invitation_id: sql(`select id from public.education_invitations where school_host_id='${otherSchool.id}' and role='school_operator';`) } };
    assert.equal((await rpc("education_admin_decide", { p_user: otherSchool.id, p_approve: true }, adminToken)).ok, true);
    assert.equal((await rpc("education_school_decide_teacher", { p_user: teachers[0].id, p_approve: false }, otherToken)).ok, false);
    assert.equal((await rpc("education_accept_invitation", { p_invitation: otherRequest.data.administrator_invitation_id }, otherOperatorToken)).ok, true);
    const otherTeacher = await createUser("other-teacher");
    const otherTeacherToken = await signIn(otherTeacher);
    const otherInvite = await rpc("education_invite_teacher", { p_email: otherTeacher.email, p_first_name: "Other", p_last_initial: "S" }, otherOperatorToken);
    assert.equal(otherInvite.ok, true, JSON.stringify(otherInvite.data));
    assert.equal((await rpc("education_accept_invitation", { p_invitation: otherInvite.data }, otherTeacherToken)).ok, true);
    assert.equal((await rpc("education_host_snapshot", { p_lobby: rooms[first].data.id }, otherTeacherToken)).ok, false, "Schools cannot access each other's classrooms");
    const independentRoom = await rpc("education_create_classroom", { p_code: "ABCDEFGHJK2A",
      p_first_name: "Other", p_last_initial: "S" }, otherTeacherToken);
    assert.equal(independentRoom.ok, true, "Another school has an independent five-room allowance");
    assert.equal((await rpc("education_school_overview", {}, otherToken)).data.active_rooms, 1);
    assert.equal((await rpc("education_school_overview", {}, otherToken)).data.audit.length, 1);
    assert.equal((await hostAction(rooms[first].data.id, "end", teachers[first].access)).ok, true);
    const replacement = await rpc("education_create_classroom", { p_code: "ABCDEFGHJK2" + (failed + 2),
      p_first_name: teachers[failed].first, p_last_initial: teachers[failed].initial }, teachers[failed].access);
    assert.equal(replacement.ok, true, JSON.stringify(replacement.data));
    overview = await rpc("education_school_overview", {}, schoolToken);
    assert.equal(overview.data.active_rooms, 5);
    assert.equal(overview.data.audit.length, 7);

    for (const [table, row] of [
      ["adventure_sessions", { parent_id: school.id, child_token_hash: token(), hero: "Hero", concept: "Test", tone: "wonder" }],
      ["game_sessions", { parent_id: school.id, state: {} }],
      ["draw_sessions", { parent_id: school.id, concept: "Test", audience: "children", colour_count: 2, state: {} }]
    ]) {
      const result = await request("/rest/v1/" + table, row, vars.SERVICE_ROLE_KEY, "POST", vars.SERVICE_ROLE_KEY);
      assert.equal(result.ok, false, `${table} must reject Educational owner`);
      assert.match(JSON.stringify(result.data), /Educational accounts cannot create Personal sessions/);
    }
    const personalStory = await request("/rest/v1/adventure_sessions", { parent_id: personal.id, child_token_hash: token(), hero: "Hero", concept: "Test", tone: "wonder" }, personalToken);
    assert.equal(personalStory.ok, true, "Existing Personal creation remains available");
    const personalCode = "ABCDEFGH29";
    const personalSession = sql(`select id from public.adventure_sessions where parent_id='${personal.id}' order by created_at desc limit 1;`);
    const personalPlayer = sql(`insert into public.adventure_participants(session_id,slot,label,child_token_hash)
      values('${personalSession}',0,'Hero','${token()}') returning id;`);
    sql(`insert into public.adventure_join_codes(participant_id,code_hash,encrypted_token,token_iv,expires_at)
      values('${personalPlayer}',encode(extensions.digest('${personalCode}','sha256'),'hex'),
      repeat('a',160),repeat('b',24),clock_timestamp()+interval '30 minutes');`);
    assert.equal((await request("/rest/v1/education_lobby_players", undefined, vars.ANON_KEY, "GET")).ok, false);
    assert.equal((await rpc("education_create_lobby", { p_code: "ABCDEFGHJK23" }, schoolToken)).ok, false);
    assert.equal((await hostAction(replacement.data.id, "end", teachers[failed].access)).ok, true);
    const hostToken = teachers[failed].access;
    const hostFirst = teachers[failed].first;
    const hostInitial = teachers[failed].initial;
    const oldCreation = await rpc("education_create_classroom", { p_code: "ABCDEFGH29", p_first_name: hostFirst, p_last_initial: hostInitial }, hostToken);
    assert.equal(oldCreation.ok, false, "New ten-character classrooms are rejected");
    assert.match(JSON.stringify(oldCreation.data), /Invalid classroom code/);
    const created = await rpc("education_create_classroom", { p_code: "ABCDEFGHJK29", p_first_name: hostFirst, p_last_initial: hostInitial }, hostToken);
    assert.equal(created.ok, true, JSON.stringify(created.data));
    const lobby = created.data.id;
    assert.equal((await classroom("join", { code: "abcde-fgh29", name: "Cloud", token: token() })).data.status, "invalid",
      "A real Personal code is rejected by Educational joining");
    const directEducation = await request("/rest/v1/rpc/education_memory_join", { p_code: personalCode, p_token: token() },
      vars.SERVICE_ROLE_KEY, "POST", vars.SERVICE_ROLE_KEY);
    assert.equal(directEducation.data.status, "invalid", "The Educational database rejects Personal codes");
    const crossPersonal = await rpc("redeem_storybridge_join_code", { p_code: "ABCDEFGHJK29" });
    assert.equal(crossPersonal.data.status, "invalid", "A real Educational code is rejected by Personal joining");
    const personalJoin = await rpc("redeem_storybridge_join_code", { p_code: personalCode });
    assert.equal(personalJoin.data.status, "ok", "The same Personal code still joins its Personal session");
    assert.equal(personalJoin.data.mode, "story");
    const playerToken = token();
    const secondToken = token();
    assert.equal((await classroom("join", { code: "abcd-efgh-jk29", name: "  Dragon  ", token: playerToken })).data.status, "joined");
    assert.equal((await classroom("join", { code: "ABCDEFGHJK29", name: "Dragon", token: secondToken })).data.status, "joined");
    const firstPlayer = (await classroom("player", { token: playerToken })).data;
    const secondPlayer = (await classroom("player", { token: secondToken })).data;
    assert.equal(firstPlayer.nickname, "Dragon");
    assert.equal(secondPlayer.nickname, "Dragon");
    assert.notEqual(firstPlayer.symbol, secondPlayer.symbol);
    assert.equal(sql("select count(*) from information_schema.columns where table_schema='public' and table_name='education_lobby_players' and column_name in ('nickname','name_encrypted');"), "0");
    assert.equal(sql(`select position('Dragon' in coalesce(json_agg(p)::text,'')) from public.education_lobby_players p where lobby_id='${lobby}';`), "0");
    assert.equal((await rpc("education_memory_join", { p_code: "ABCDEFGHJK29", p_token: token() })).ok, false);
    assert.equal((await rpc("education_player_snapshot", { p_token: playerToken })).ok, false);
    assert.equal((await rpc("education_leave", { p_token: playerToken })).ok, false);
    assert.equal((await rpc("education_memory_clear_players", {})).ok, false);
    assert.equal((await rpc("education_host_action", { p_lobby: lobby, p_action: "end" }, hostToken)).ok, false);
    assert.equal((await classroom("host", { room: lobby }, otherTeacherToken)).ok, false);
    let snapshot = await classroom("host", { room: lobby }, hostToken);
    assert.equal(snapshot.data.players.length, 2);
    assert.equal(new Set(snapshot.data.players.map(player => player.symbol)).size, 2);
    assert.equal((await hostAction(lobby, "lock", hostToken)).ok, true);
    assert.equal((await classroom("join", { code: "ABCDEFGHJK29", name: "Other", token: token() })).data.status, "unavailable");
    assert.equal((await hostAction(lobby, "unlock", hostToken)).ok, true);
    const joins = await Promise.all(Array.from({ length: 30 }, () => classroom("join", { code: "ABCDEFGHJK29", name: "Dragon", token: token() })));
    assert.equal(joins.filter(result => result.data.status === "joined").length, 28);
    assert.equal(joins.filter(result => result.data.status === "full").length, 2);
    snapshot = await classroom("host", { room: lobby }, hostToken);
    assert.equal(snapshot.data.players.length, 30);
    assert.equal(new Set(snapshot.data.players.map(player => player.symbol)).size, 30);
    const firstRosterEntry = snapshot.data.players.find(player => player.symbol === firstPlayer.symbol);
    assert.equal((await hostAction(lobby, "remove", hostToken, firstRosterEntry.id)).ok, true);
    assert.equal((await classroom("player", { token: playerToken })).data.status, "unavailable");
    assert.equal((await classroom("leave", { token: secondToken })).ok, true);
    assert.equal((await classroom("player", { token: secondToken })).data.status, "unavailable");
    assert.equal((await hostAction(lobby, "end", hostToken)).ok, true);
    assert.equal((await rpc("education_host_snapshot", { p_lobby: lobby }, hostToken)).ok, false);
    assert.equal(sql(`select count(*) from public.education_lobby_players where lobby_id='${lobby}';`), "0");
    const expiry = await rpc("education_create_classroom", { p_code: "ABCDEFGHJK29", p_first_name: hostFirst, p_last_initial: hostInitial }, hostToken);
    assert.equal(expiry.ok, true);
    const expiryToken = token();
    assert.equal((await classroom("join", { code: "ABCDEFGHJK29", name: "Cloud", token: expiryToken })).data.status, "joined");
    sql(`update public.education_lobbies set expires_at=clock_timestamp()-interval '1 second' where id='${expiry.data.id}'; select public.education_purge_expired();`);
    assert.equal((await rpc("education_host_snapshot", { p_lobby: expiry.data.id }, hostToken)).ok, false);
    assert.equal(sql(`select count(*) from public.education_lobby_players where lobby_id='${expiry.data.id}';`), "0");
    assert.equal((await classroom("player", { token: expiryToken })).data.status, "unavailable");
    console.log("PASS: Personal/Educational code separation; school roles; five-room concurrency; encrypted staff and audit fields; memory-only player names and room deletion.");
  } finally {
    for (const organisation of organisations) sql(`delete from public.education_lobbies where organisation_id='${organisation}'; delete from public.education_organisations where id='${organisation}';`);
    for (const id of users) {
      const result = await request("/auth/v1/admin/users/" + id, undefined, vars.SERVICE_ROLE_KEY, "DELETE", vars.SERVICE_ROLE_KEY);
      if (!result.ok) throw new Error("Could not remove a test account: " + JSON.stringify(result.data));
    }
    if (messages.length) {
      const result = await fetch("http://127.0.0.1:54324/api/v1/messages", {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ IDs: messages })
      });
      if (!result.ok) throw new Error("Could not remove local test confirmation messages.");
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
