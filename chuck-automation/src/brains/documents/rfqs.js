// ======================================================
// CHUCK V3 - RFQ DOCUMENT BRAIN
// ======================================================

import {
  findDocument,
  downloadDocument
} from "./fileSearch.js";

export async function findRfq(requestText, env) {
  const searchText = `${requestText} RFQ`;

  return findDocument(
    searchText,
    env
  );
}

export {
  downloadDocument
};
