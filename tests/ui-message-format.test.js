"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

test("app messages use real newline escapes instead of displaying backslash-n", () => {
  assert.equal(html.includes("\\\\n"), false, "user-facing messages must not contain double-escaped newline sequences");
});
