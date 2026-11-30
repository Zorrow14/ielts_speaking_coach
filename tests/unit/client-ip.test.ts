import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clientIp, normaliseIp } from "../../lib/auth/client-ip";

const h = (init: Record<string, string>) => new Headers(init);

describe("clientIp", () => {
  it("uses the first x-forwarded-for entry", () => {
    assert.equal(clientIp(h({ "x-forwarded-for": "203.0.113.7, 10.0.0.1, 10.0.0.2" })), "203.0.113.7");
  });

  it("falls back to x-real-ip", () => {
    assert.equal(clientIp(h({ "x-real-ip": "198.51.100.4" })), "198.51.100.4");
  });

  it("prefers x-forwarded-for over x-real-ip", () => {
    assert.equal(
      clientIp(h({ "x-forwarded-for": "203.0.113.7", "x-real-ip": "198.51.100.4" })),
      "203.0.113.7",
    );
  });

  it("returns null when there is no usable address", () => {
    assert.equal(clientIp(h({})), null);
    assert.equal(clientIp(h({ "x-forwarded-for": "" })), null);
    assert.equal(clientIp(h({ "x-forwarded-for": "not-an-ip" })), null);
    assert.equal(clientIp(h({ "x-forwarded-for": "999.1.1.1" })), null);
  });

  it("skips a garbage first entry in favour of x-real-ip", () => {
    assert.equal(
      clientIp(h({ "x-forwarded-for": "garbage, 1.2.3.4", "x-real-ip": "198.51.100.4" })),
      "198.51.100.4",
    );
  });

  it("groups IPv6 by /64, so addresses in one /64 are one key", () => {
    const a = clientIp(h({ "x-forwarded-for": "2001:db8:1:2:aaaa:bbbb:cccc:dddd" }));
    const b = clientIp(h({ "x-forwarded-for": "2001:db8:1:2::1" }));
    const c = clientIp(h({ "x-forwarded-for": "2001:db8:1:3::1" }));
    assert.equal(a, "2001:0db8:0001:0002::/64");
    assert.equal(a, b);
    assert.notEqual(a, c);
  });

  it("expands :: correctly at the start, middle and end", () => {
    assert.equal(normaliseIp("::1"), "0000:0000:0000:0000::/64");
    assert.equal(normaliseIp("2001:db8::"), "2001:0db8:0000:0000::/64");
    assert.equal(normaliseIp("fe80::1%eth0"), "fe80:0000:0000:0000::/64");
    assert.equal(normaliseIp("2001:DB8::1"), "2001:0db8:0000:0000::/64");
  });

  it("treats an IPv4-mapped IPv6 address as the IPv4 address", () => {
    assert.equal(normaliseIp("::ffff:203.0.113.7"), "203.0.113.7");
  });

  it("returns IPv4 unchanged", () => {
    assert.equal(normaliseIp("203.0.113.7"), "203.0.113.7");
  });
});
