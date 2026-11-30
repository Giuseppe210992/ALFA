import { expect, it } from "vitest";
import { iconBytes } from "../src/icon.js";

it("l'icona incorporata è un PNG valido 512x512", () => {
  const b = iconBytes();
  expect([...b.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dv = new DataView(b.buffer);
  expect(dv.getUint32(16)).toBe(512);
  expect(dv.getUint32(20)).toBe(512);
});
