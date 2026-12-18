import assert from "node:assert/strict";
import { test } from "node:test";
import { compiledModule } from "./render-module.mjs";
const { publicOrigin, productionRequestPolicy } = await import(compiledModule(new URL("../server/security.ts", import.meta.url)));

test("only an exact HTTPS origin can enable public mode", () => {
  assert.equal(publicOrigin("https://brain.example"), "https://brain.example");
  for (const origin of ["", "http://brain.example", "https://brain.example/", "https://brain.example/path", "https://brain.example?x=1",
    "https://brain.example#x", "https://user@brain.example", "https://127.0.0.1", "https://localhost", "https://[::1]"]) {
    assert.throws(() => publicOrigin(origin), /exact HTTPS origin/);
  }
});

test("public proxy trust is limited to loopback; caller forwarding headers cannot grant access", () => {
  const allowed = productionRequestPolicy("https://brain.example");
  const headers = { host: "brain.example", "x-forwarded-proto": "https", origin: "https://brain.example" };
  assert.equal(allowed({ socket: { remoteAddress: "127.0.0.1" }, headers }), true);
  for (const remoteAddress of ["192.0.2.1", "::ffff:192.0.2.1", "", undefined]) {
    assert.equal(allowed({ socket: { remoteAddress }, headers: { ...headers, "x-forwarded-for": "127.0.0.1", "cf-connecting-ip": "127.0.0.1" } }), false);
  }
  assert.equal(allowed({ socket: { remoteAddress: "127.0.0.1" }, headers: { ...headers, host: "brain.example.evil.invalid", "x-forwarded-host": "brain.example" } }), false);
  assert.equal(productionRequestPolicy()({ socket: { remoteAddress: "127.0.0.1" }, headers }), false);
});
