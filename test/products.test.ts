import { describe, expect, it } from "vitest";
import { configuredProducts, type ProductConfig } from "../src/products";

const base: Record<string, ProductConfig> = {
  board: { repo: "arfct/board", origins: ["http://127.0.0.1:7777"] },
};
const envWith = (extra?: string) => ({ PRODUCTS: base, EXTRA_ORIGINS: extra }) as unknown as Env;

describe("EXTRA_ORIGINS", () => {
  it("leaves products unchanged when unset", () => {
    expect(configuredProducts(envWith())).toEqual(base);
  });

  it("appends origins to a configured product", () => {
    const products = configuredProducts(envWith('{"board":["https://board.example.net"]}'));
    expect(products.board.origins).toEqual(["http://127.0.0.1:7777", "https://board.example.net"]);
    expect(base.board.origins).toEqual(["http://127.0.0.1:7777"]);
  });

  it("ignores unknown products and non-string origins", () => {
    const products = configuredProducts(envWith('{"other":["https://x.example"],"board":[1,"https://y.example"]}'));
    expect(Object.keys(products)).toEqual(["board"]);
    expect(products.board.origins).toEqual(["http://127.0.0.1:7777", "https://y.example"]);
  });

  it("adds nothing when the value is malformed", () => {
    expect(configuredProducts(envWith("not json"))).toEqual(base);
    expect(configuredProducts(envWith('["https://x.example"]'))).toEqual(base);
  });
});
