const test = require("node:test");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const path = require("node:path");

async function preview() {
  const { createEducationPreview } = await import(pathToFileURL(path.join(__dirname, "..", "js", "education-preview.mjs")).href);
  return createEducationPreview();
}
function approved(model) {
  model.requestSchool("Sample School");
  model.approveSchool();
  model.useHost(1);
}

test("Educational preview requires approval and counts pending invitations within five host seats", async () => {
  const model = await preview();
  assert.throws(() => model.approveSchool(), /Submit a sample school request/);
  assert.throws(() => model.useHost(1), /must be approved/);
  model.requestSchool("  Fictional School  ");
  assert.equal(model.state.school, "Fictional School");
  assert.throws(() => model.prepare("story"), /must be approved/);
  model.approveSchool();
  assert.throws(() => model.inviteHost("Host 2"), /sample account/);
  model.useHost(1);
  for (let i = 2; i <= 5; i++) model.inviteHost(`Host ${i}`);
  assert.equal(model.state.hosts.length, 5);
  assert.throws(() => model.inviteHost("Host 6"), /five host seats/);
  assert.throws(() => model.useHost(2), /Accept the demo invitation/);
  model.acceptHost(2);
  model.useHost(2);
  assert.throws(() => model.removeHost(3), /School Admin/);
  model.prepare("game");
  model.useHost(1);
  assert.throws(() => model.removeHost(1), /cannot be removed/);
  model.removeHost(3);
  model.inviteHost("Replacement Host");
  assert.equal(model.state.hosts.length, 5);
});

test("Educational preview joins by code, rejects duplicate names and enforces exactly 30 players", async () => {
  const model = await preview();
  approved(model);
  assert.throws(() => model.addPlayer("Alex", "CLASS30"), /Prepare an open classroom/);
  model.prepare("story");
  assert.throws(() => model.addPlayer("Alex", "WRONG"), /code is CLASS30/);
  model.addPlayer(" Alex ", " class30 ");
  assert.throws(() => model.addPlayer("aLeX", "CLASS30"), /already in the classroom/);
  assert.throws(() => model.addPlayer("  ", "CLASS30"), /sample name/);
  assert.equal(model.addSamples(30), 29);
  assert.equal(model.state.players.length, 30);
  assert.throws(() => model.addPlayer("Player 31", "CLASS30"), /full: 30 of 30/);
  model.removePlayer(model.state.players[1].id);
  model.addPlayer("Replacement", "CLASS30");
  assert.equal(model.state.players.length, 30);
  model.lock();
  assert.throws(() => model.addPlayer("Another", "CLASS30"), /Joining is locked/);
});

test("All three sample modes wait for the host, record one choice and stop accepting new players", async () => {
  for (const mode of ["story", "game", "draw"]) {
    const model = await preview();
    approved(model);
    model.prepare(mode);
    assert.throws(() => model.start(), /at least one player/);
    const player = model.addPlayer("Sample Child", "CLASS30");
    assert.throws(() => model.choose(player, 0), /Wait for the sample host/);
    model.start();
    assert.equal(model.state.locked, true);
    assert.throws(() => model.prepare("story"), /End the demo activity/);
    assert.throws(() => model.addPlayer("Late Player", "CLASS30"), /open classroom lobby/);
    assert.throws(() => model.choose(player, 3), /displayed options/);
    model.choose(player, 1);
    assert.equal(model.state.players[0].choice, 1);
    assert.throws(() => model.choose(player, 2), /already made a choice/);
    model.end();
    assert.throws(() => model.choose(player, 0), /Wait for the sample host/);
    model.reopen();
    assert.equal(model.state.players[0].choice, null);
    assert.equal(model.state.locked, false);
    const other = await preview();
    assert.equal(other.state.approval, "draft");
    assert.equal(other.state.players.length, 0);
  }
});
