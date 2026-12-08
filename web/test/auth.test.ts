import { test } from "node:test";
import assert from "node:assert/strict";
import { loginCookieDomain } from "../src/auth.ts";
import { clearCookie, setCookie } from "../src/http.ts";

test("both addresses share the login cookie under the configured domain", () => {
  assert.equal(loginCookieDomain("stellaris.scanlake.rocks", "scanlake.rocks"), "scanlake.rocks");
  assert.equal(loginCookieDomain("stellarris.scanlake.rocks", "scanlake.rocks"), "scanlake.rocks");
  assert.equal(loginCookieDomain("scanlake.rocks", "scanlake.rocks"), "scanlake.rocks");
});

test("addresses outside the domain keep their own cookie", () => {
  assert.equal(loginCookieDomain("localhost", "scanlake.rocks"), null);
  assert.equal(loginCookieDomain("notscanlake.rocks", "scanlake.rocks"), null);
  assert.equal(loginCookieDomain("scanlake.rocks.example.com", "scanlake.rocks"), null);
  assert.equal(loginCookieDomain("stellaris.scanlake.rocks", ""), null);
  assert.equal(loginCookieDomain("stellaris.scanlake.rocks", undefined), null);
});

test("cookies name their domain only when they have one", () => {
  assert.equal(setCookie("a", "b", 60), "a=b; Path=/; Max-Age=60; HttpOnly; Secure; SameSite=Lax");
  assert.equal(setCookie("a", "b", 60, "/", "scanlake.rocks"), "a=b; Path=/; Domain=scanlake.rocks; Max-Age=60; HttpOnly; Secure; SameSite=Lax");
  assert.equal(clearCookie("a", "/", "scanlake.rocks"), "a=; Path=/; Domain=scanlake.rocks; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
});
