import assert from "node:assert/strict";

import {
  getCleanerPreparationSnapshot,
  resolveCleanerD1Scope
} from "../src/features/coe/cleaner/preparation.js";
import { getTruthSnapshot } from "../src/data/qfr/reader/reader.js";
import { clearTruthMemoryForTests } from "../src/data/qfr/reader/cache.js";

function compactMappingDb(rows) {
  return {
    prepare(sql) {
      assert.match(String(sql), /account_team_mapping/);
      const statement = {
        bind(...values) {
          assert.equal(values[0], "U_AJAY");
          assert.equal(values[1], "U_AJAY");
          return statement;
        },
        async all() {
          return { results: rows };
        }
      };
      return statement;
    }
  };
}

{
  const env = {
    CHUCK_DATA_DB: compactMappingDb([
      { account: "Sigma", requester_name: "Ajay" },
      { account: "Bremer", requester_name: "Ajay" },
      { account: "Bremer", requester_name: "Ajay" }
    ])
  };
  const scope = await resolveCleanerD1Scope(env, "U_AJAY");
  assert.equal(scope.requesterName, "Ajay");
  assert.deepEqual(scope.clients, ["Bremer", "Sigma"]);

  const snapshot = await getCleanerPreparationSnapshot({
    context: { env, userId: "U_AJAY" }
  });
  assert.equal(snapshot.requesterName, "Ajay");
  assert.deepEqual(snapshot.clients, ["Bremer", "Sigma"]);
  assert.equal(snapshot.qfrCacheSource, "d1-mapping-fast");
}

{
  clearTruthMemoryForTests();
  await assert.rejects(
    () => getTruthSnapshot({}, { cacheOnly: true }),
    /Cached QFR truth is unavailable or expired/,
    "cacheOnly must fail closed instead of touching the live QFR workbook"
  );
}

{
  clearTruthMemoryForTests();
  const env = {
    CHUCK_DATA_DB: {
      prepare() {
        throw new Error("D1 temporarily unavailable");
      }
    }
  };
  await assert.rejects(
    () => getCleanerPreparationSnapshot({
      context: { env, userId: "U_AJAY" }
    }),
    /Cached QFR truth is unavailable or expired/,
    "Cleaner fallback must remain cache-only when compact D1 mapping is unavailable"
  );
}

{
  const truthSnapshot = {
    organization: {
      byMemberId: {
        U_AJAY: {
          memberId: "U_AJAY",
          name: "Ajay",
          roles: ["COE"],
          roleNames: { COE: ["Ajay"] },
          coeAccounts: ["Sigma", "Bremer"]
        }
      },
      actors: []
    }
  };
  const snapshot = await getCleanerPreparationSnapshot({
    context: { env: {}, userId: "U_AJAY" },
    truthSnapshot
  });
  assert.deepEqual(snapshot.clients, ["Bremer", "Sigma"]);
  assert.equal(snapshot.requesterName, "Ajay");
}

console.log("PASS Cleaner preparation CPU guard");
