import { test } from "node:test";
import assert from "node:assert/strict";
import { coopState, MAX_PARTNERS, type Seat } from "../src/coop.ts";

const seat = (user_id: string, partners: string[] = [], lot: string | null = null): Seat => ({
  user_id,
  partners: partners.map((id) => ({ user_id: id })),
  lot,
});

test("a co-op link is open to newcomers and signed-out visitors", () => {
  const ann = seat("ann");
  assert.equal(coopState([ann], ann, "bob"), "open");
  assert.equal(coopState([ann], ann, null), "open");
});

test("it stays open after the captain got a lot", () => {
  const ann = seat("ann", [], "{}");
  assert.equal(coopState([ann], ann, "bob"), "open");
});

test("a player without a lot can switch to being a partner; one with a lot can't", () => {
  const ann = seat("ann");
  assert.equal(coopState([ann, seat("bob")], ann, "bob"), "switch");
  assert.equal(coopState([ann, seat("bob", [], "{}")], ann, "bob"), "has-lot");
  assert.equal(coopState([ann, seat("bob", ["cat"])], ann, "bob"), "has-partner");
});

test("a player can have three partners, and no more", () => {
  assert.equal(MAX_PARTNERS, 3);
  const two = seat("ann", ["bob", "cat"]);
  assert.equal(coopState([two], two, "dan"), "open");
  const three = seat("ann", ["bob", "cat", "dan"]);
  assert.equal(coopState([three], three, "eve"), "full");
  assert.equal(coopState([three], three, null), "full");
  assert.equal(coopState([three], three, "ann"), "own-link");
  for (const id of ["bob", "cat", "dan"]) assert.equal(coopState([three], three, id), "joined");
});

test("nobody can be a partner twice in one session", () => {
  const ann = seat("ann");
  assert.equal(coopState([ann, seat("bob", ["dan", "cat"])], ann, "cat"), "elsewhere");
});
