const test = require("node:test");
const assert = require("node:assert/strict");
const codes = require("./classroom-code.js");

test("classroom codes are generated as twelve characters and displayed in groups of four", () => {
  const code = codes.generate({ getRandomValues: bytes => bytes.forEach((_, i) => { bytes[i] = i; }) });
  assert.equal(code, "ABCDEFGHJKLM");
  assert.equal(codes.format(code), "ABCD-EFGH-JKLM");
});

test("codes normalize grouped and lowercase values and reject personal and malformed codes", () => {
  for (const value of ["abcd-efgh-2345", "ABCDEFGH2345", " abcd efgh 2345 "])
    assert.equal(codes.normalize(value), "ABCDEFGH2345");
  for (const value of ["ABCDEFGH23", "abcde-fgh23", "ABCD-EFGH-234", "ABCD-EFGH-2340", "ABCD_EFGH_2345", "ABC-DEFGH-2345", "ABCD--EFGH-2345", "", null])
    assert.equal(codes.normalize(value), "");
});
