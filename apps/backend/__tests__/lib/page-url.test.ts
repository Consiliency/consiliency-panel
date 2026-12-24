import { describe, expect, it } from "vitest";
import { sanitizePageUrl, sanitizeUrlsInText } from "../../lib/page-url";

describe("sanitizePageUrl", () => {
  it.each([
    ["https://app.example/reset?token=SECRET#access_token=SECRET", "https://app.example/reset"],
    ["https://user:SECRET@app.example:8443/a/b?x=1", "https://app.example:8443/a/b"],
    ["https://app.example/#/route?token=SECRET", "https://app.example/"],
    ["/x?token=SECRET#SECRET", "/x"],
    ["//user:SECRET@app.example/a?x=1", "//app.example/a"],
    // Nothing is kept of what cannot be parsed, or has no host.
    ["reset?token=SECRET", ""],
    ["?token=SECRET", ""],
    ["//[bad?token=SECRET", ""],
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

describe("sanitizeUrlsInText", () => {
  it.each([
    ["Home (https://a.example/?q=(1)&t=SECRET) -> Reset (https://u:SECRET@a.example/r#SECRET)",
      "Home (https://a.example/) -> Reset (https://a.example/r)"],
    ["Odd (/x?token=SECRET#SECRET) -> Next (/y#SECRET)", "Odd (/x) -> Next (/y)"],
    ["Bare (x?token=SECRET) -> Host (//u:SECRET@a.example/b?t=SECRET)", "Bare (x) -> Host (//a.example/b)"],
    ["Spaces (/x?q=a (b) c&token=SECRET) -> Next (/y)", "Spaces (/x) -> Next (/y)"],
    ["Cut off (/x?token=SECRET", "Cut off (/x"],
    // Titles without a URL, or with the characters that start a query, survive.
    ["Why? (/a) -> C# (/b?t=SECRET) -> Untitled", "Why? (/a) -> C# (/b) -> Untitled"],
    ["Beta (new) (https://a.example/p?t=SECRET)", "Beta (new) (https://a.example/p)"],
  ])("%s", (stored, expected) => {
    expect(sanitizeUrlsInText(stored)).toBe(expected);
  });
});
