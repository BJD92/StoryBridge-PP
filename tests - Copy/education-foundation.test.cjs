const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

test("Educational foundation keeps data private and enforces reserved-seat and lobby limits", {
  skip: !process.env.PGLITE_DIR && "Set PGLITE_DIR to a PGlite package directory",
}, async t => {
  const { PGlite } = require(path.join(process.env.PGLITE_DIR, "dist", "index.cjs"));
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key);
    create role anon;
    create role authenticated;
  `);
  await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", "education-foundation.sql"), "utf8"));
  const tables = ["education_organisations", "education_memberships", "education_lobbies", "education_lobby_players"];
  for (const table of tables) {
    const result = await db.query(`
      select c.relrowsecurity, has_table_privilege('anon', c.oid, 'select') as anonymous_read,
        has_table_privilege('authenticated', c.oid, 'insert') as authenticated_write
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = $1`, [table]);
    assert.deepEqual(result.rows[0], { relrowsecurity: true, anonymous_read: false, authenticated_write: false });
  }

  const school = randomUUID();
  const otherSchool = randomUUID();
  const users = Array.from({ length: 7 }, () => randomUUID());
  await db.query("insert into public.education_organisations (id, name) values ($1, 'Sample School'), ($2, 'Other School')", [school, otherSchool]);
  for (const user of users) await db.query("insert into auth.users (id) values ($1)", [user]);
  for (let i = 0; i < 5; i++) {
    await db.query("insert into public.education_memberships (user_id, organisation_id, role, status) values ($1, $2, $3, $4)",
      [users[i], school, i === 0 ? "school_admin" : "host", i === 0 ? "active" : "pending"]);
  }
  await assert.rejects(db.query("insert into public.education_memberships (user_id, organisation_id, role) values ($1, $2, 'host')", [users[5], school]), /no available host seats/);
  await db.query("update public.education_memberships set status = 'revoked' where user_id = $1", [users[4]]);
  await db.query("insert into public.education_memberships (user_id, organisation_id, role) values ($1, $2, 'host')", [users[5], school]);
  await assert.rejects(db.query("update public.education_memberships set status = 'active' where user_id = $1", [users[4]]), /no available host seats/);
  await assert.rejects(db.query("insert into public.education_memberships (user_id, organisation_id, role) values ($1, $2, 'host')", [users[0], otherSchool]), /duplicate key/);
  await assert.rejects(db.query("update public.education_memberships set user_id = $1 where user_id = $2", [users[6], users[4]]), /Host identity cannot be changed/);

  const lobby = randomUUID();
  await assert.rejects(db.query("insert into public.education_lobbies (id, organisation_id, host_id) values ($1, $2, $3)", [lobby, school, users[0]]), /approved organisation and active host/);
  await db.query("update public.education_organisations set status = 'approved' where id = $1", [school]);
  await assert.rejects(db.query("insert into public.education_lobbies (organisation_id, host_id) values ($1, $2)", [school, users[1]]), /approved organisation and active host/);
  await db.query("insert into public.education_lobbies (id, organisation_id, host_id) values ($1, $2, $3)", [lobby, school, users[0]]);
  await assert.rejects(db.query("insert into public.education_lobbies (organisation_id, host_id) values ($1, $2)", [otherSchool, users[0]]), /approved organisation and active host/);
  const firstPlayer = randomUUID();
  await db.query("insert into public.education_lobby_players (id, lobby_id, nickname) values ($1, $2, '  Alex  ')", [firstPlayer, lobby]);
  const stored = await db.query("select nickname from public.education_lobby_players where id = $1", [firstPlayer]);
  assert.equal(stored.rows[0].nickname, "Alex");
  await assert.rejects(db.query("insert into public.education_lobby_players (lobby_id, nickname) values ($1, 'alex')", [lobby]), /duplicate key/);
  for (let i = 1; i < 30; i++) {
    await db.query("insert into public.education_lobby_players (lobby_id, nickname) values ($1, $2)", [lobby, `Player ${i}`]);
  }
  await assert.rejects(db.query("insert into public.education_lobby_players (lobby_id, nickname) values ($1, 'Player 30')", [lobby]), /Classroom is full/);
  await db.query("delete from public.education_lobby_players where id = $1", [firstPlayer]);
  await db.query("update public.education_lobbies set status = 'locked' where id = $1", [lobby]);
  await assert.rejects(db.query("insert into public.education_lobby_players (lobby_id, nickname) values ($1, 'New Player')", [lobby]), /not open/);
  await db.query("update public.education_lobbies set status = 'open' where id = $1", [lobby]);
  await db.query("insert into public.education_lobby_players (lobby_id, nickname) values ($1, 'New Player')", [lobby]);
  await db.query("update public.education_memberships set status = 'revoked' where user_id = $1", [users[0]]);
  await assert.rejects(db.query("update public.education_lobbies set status = 'locked' where id = $1", [lobby]), /approved organisation and active host/);
  await db.query("update public.education_lobbies set status = 'ended' where id = $1", [lobby]);
});
