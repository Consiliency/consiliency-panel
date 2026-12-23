import { describe, expect, it } from "vitest";
import { sanitizePageUrl, sanitizeUrlsInText } from "../../lib/page-url";

describe("sanitizePageUrl", () => {
  it.each([
    ["https://app.example/reset?token=SECRET#access_token=SECRET", "https://app.example/reset"],
    ["https://user:SECRET@app.example:8443/a/b?x=1", "https://app.example:8443/a/b"],
    ["https://app.example/#/route?token=SECRET", "https://app.example/"],
    // Nothing is kept of what cannot be parsed, or has no host.
    ["/reset?token=SECRET", ""],
    ["https://[bad?token=SECRET", ""],
    ["user:SECRET@app.example/a", ""],
    ["data:text/html,SECRET", ""],
    ["blob:https://app.example/SECRET", ""],
    ["", ""],
    [undefined, ""],
    [{ url: "SECRET" }, ""],
  ])("%s", (raw, expected) => {
    expect(sanitizePageUrl(raw)).toBe(expected);
  });
});

it("sanitizes every URL of a stored navigation summary", () => {
  expect(sanitizeUrlsInText("Home (https://a.example/?q=(1)&t=SECRET) -> Reset (https://u:SECRET@a.example/r#SECRET)"))
    .toBe("Home (https://a.example/) -> Reset (https://a.example/r)");
});
