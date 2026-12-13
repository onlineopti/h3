import { beforeEach, describe, expect, it, vi } from "vitest";

const parseCookieSpy = vi.hoisted(() => vi.fn());
const parseSetCookieSpy = vi.hoisted(() => vi.fn());

vi.mock("cookie-es", async (importOriginal) => {
  const actual = await importOriginal<typeof import("cookie-es")>();
  return {
    ...actual,
    parseCookie: parseCookieSpy.mockImplementation(actual.parseCookie),
    parseSetCookie: parseSetCookieSpy.mockImplementation(actual.parseSetCookie),
  };
});

const { getChunkedCookie, getCookie, parseCookies, setChunkedCookie } =
  await import("../../src/utils/cookie.ts");
const { H3Event } = await import("../../src/event.ts");

describe("cookie performance", () => {
  beforeEach(() => {
    parseCookieSpy.mockClear();
    parseSetCookieSpy.mockClear();
  });

  it("parses the request cookie header once when reading chunked cookies", () => {
    const event = new H3Event(
      new Request("http://localhost/", {
        headers: {
          cookie: [
            "session=__chunked__3",
            "session.1=alpha",
            "session.2=beta",
            "session.3=gamma",
          ].join("; "),
        },
      }),
    );

    expect(getChunkedCookie(event, "session")).toBe("alphabetagamma");
    expect(parseCookieSpy).toHaveBeenCalledTimes(1);
  });

  it("caches parsed request cookies across repeated getCookie calls on an H3Event", () => {
    const event = new H3Event(
      new Request("http://localhost/", {
        headers: {
          cookie: "session=abc; theme=dark; lang=en",
        },
      }),
    );

    expect(getCookie(event, "session")).toBe("abc");
    expect(getCookie(event, "theme")).toBe("dark");
    expect(getCookie(event, "lang")).toBe("en");
    expect(getCookie(event, "missing")).toBeUndefined();
    expect(parseCookieSpy).toHaveBeenCalledTimes(1);
  });

  it("re-parses request cookies when the cookie header changes mid-request", () => {
    const event = new H3Event(
      new Request("http://localhost/", {
        headers: { cookie: "session=old; theme=light" },
      }),
    );

    expect(getCookie(event, "session")).toBe("old");
    expect(parseCookieSpy).toHaveBeenCalledTimes(1);

    event.req.headers.set("cookie", "session=new; theme=dark");
    expect(getCookie(event, "session")).toBe("new");
    expect(getCookie(event, "theme")).toBe("dark");
    expect(parseCookieSpy).toHaveBeenCalledTimes(2);

    event.req.headers.delete("cookie");
    expect(getCookie(event, "session")).toBeUndefined();
    expect(parseCookieSpy).toHaveBeenCalledTimes(3);
  });

  it("isolates the cache from mutations to the parseCookies return value", () => {
    const event = new H3Event(
      new Request("http://localhost/", {
        headers: { cookie: "session=abc; role=user" },
      }),
    );

    const first = parseCookies(event);
    expect(Object.getPrototypeOf(first)).toBeNull();
    first.session = "tampered";
    delete first.role;
    first.injected = "extra";

    const second = parseCookies(event);
    expect(second).toEqual({ session: "abc", role: "user" });
    expect(getCookie(event, "session")).toBe("abc");
    expect(getCookie(event, "role")).toBe("user");
    expect(getCookie(event, "injected")).toBeUndefined();
    expect(parseCookieSpy).toHaveBeenCalledTimes(1);
  });

  it("caches on plain HTTPEvent objects and skips caching on frozen events", () => {
    const plain = {
      req: new Request("http://localhost/", {
        headers: { cookie: "a=1; b=2" },
      }),
    };

    expect(getCookie(plain, "a")).toBe("1");
    expect(getCookie(plain, "b")).toBe("2");
    expect(parseCookieSpy).toHaveBeenCalledTimes(1);

    const frozen = Object.freeze({
      req: new Request("http://localhost/", {
        headers: { cookie: "c=3; d=4" },
      }),
    });

    expect(getCookie(frozen, "c")).toBe("3");
    expect(getCookie(frozen, "d")).toBe("4");
    expect(parseCookies(frozen)).toEqual({ c: "3", d: "4" });
  });

  it("does not reparse existing set-cookie headers when appending unique chunks", () => {
    const event = new H3Event(new Request("http://localhost/"));

    setChunkedCookie(event, "session", "abcdefghij", {
      chunkMaxLength: 3,
    });

    expect(event.res.headers.getSetCookie()).toEqual([
      "session=__chunked__4; Path=/",
      "session.1=abc; Path=/",
      "session.2=def; Path=/",
      "session.3=ghi; Path=/",
      "session.4=j; Path=/",
    ]);
    expect(parseSetCookieSpy).toHaveBeenCalledTimes(0);
  });
});
