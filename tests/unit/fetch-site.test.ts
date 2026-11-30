import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isCrossSiteRequest } from "../../lib/auth/fetch-site";

describe("isCrossSiteRequest", () => {
  it("refuses cross-site, in any case", () => {
    assert.equal(isCrossSiteRequest("cross-site"), true);
    assert.equal(isCrossSiteRequest("Cross-Site"), true);
    assert.equal(isCrossSiteRequest(" CROSS-SITE "), true);
  });
  it("allows same-origin, same-site and none", () => {
    assert.equal(isCrossSiteRequest("same-origin"), false);
    assert.equal(isCrossSiteRequest("same-site"), false);
    assert.equal(isCrossSiteRequest("none"), false);
    assert.equal(isCrossSiteRequest("NONE"), false);
  });
  it("allows a missing or empty header", () => {
    assert.equal(isCrossSiteRequest(null), false);
    assert.equal(isCrossSiteRequest(undefined), false);
    assert.equal(isCrossSiteRequest(""), false);
  });
});
