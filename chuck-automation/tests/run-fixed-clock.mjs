// Historical regression harness only. Production time semantics are untouched.
const target = process.argv[2];
if (!target) throw new Error("Usage: node tests/run-fixed-clock.mjs ./test-file.mjs");

const fixedNow = Date.parse(process.env.CHUCK_TEST_FIXED_NOW || "2026-09-11T18:00:00Z");
if (!Number.isFinite(fixedNow)) throw new Error("CHUCK_TEST_FIXED_NOW must be a valid timestamp.");

const RealDate = globalThis.Date;
class FixedDate extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [fixedNow]));
  }
  static now() { return fixedNow; }
  static parse(value) { return RealDate.parse(value); }
  static UTC(...args) { return RealDate.UTC(...args); }
}
globalThis.Date = FixedDate;

await import(new URL(target, import.meta.url));
