// ======================================================
// CHUCK — GOOGLE DRIVE CLIENT
// ======================================================
//
// Google Drive is Chuck's file storage.
//
// This module:
// 1. Authenticates with Google using the existing service account
// 2. Starts at GOOGLE_DRIVE_FOLDER_ID
// 3. Recursively walks every subfolder below that root
// 4. Scores files against the user's request
// 5. Prefers line-card folders and LC_* files for line-card commands
// 6. Downloads normal Drive files and exports native Google files
//
// GOOGLE_DRIVE_FOLDER_ID should remain the ROOT folder:
// Chuck File Directory
//
// ======================================================

import {
  getGoogleAccessToken,
  getGoogleWriteAccessToken
} from "./auth.js";


const GOOGLE_DRIVE_API =
  "https://www.googleapis.com/drive/v3/files";

const GOOGLE_FOLDER_MIME_TYPE =
  "application/vnd.google-apps.folder";

const GOOGLE_SHORTCUT_MIME_TYPE =
  "application/vnd.google-apps.shortcut";

const MAX_FOLDERS_TO_SCAN = 250;
const MAX_FILES_TO_SCAN = 5000;


// ======================================================
// LIST ONE FOLDER'S CHILDREN
// ======================================================

async function listFolderChildren(
  accessToken,
  folderId
) {

  const items = [];

  let pageToken = null;


  do {

    const params =
      new URLSearchParams({
        q:
          `'${folderId}' in parents and trashed = false`,

        fields:
          "nextPageToken,files(id,name,mimeType,size,modifiedTime,parents,shortcutDetails(targetId,targetMimeType))",

        pageSize:
          "1000",

        orderBy:
          "name",

        supportsAllDrives:
          "true",

        includeItemsFromAllDrives:
          "true"
      });


    if (
      pageToken
    ) {

      params.set(
        "pageToken",
        pageToken
      );
    }


    const response =
      await fetch(
        `${GOOGLE_DRIVE_API}?${params.toString()}`,
        {
          method:
            "GET",

          headers: {
            Authorization:
              `Bearer ${accessToken}`
          }
        }
      );


    const data =
      await response.json();


    if (
      !response.ok
    ) {

      console.error(
        "Google Drive list error:",
        JSON.stringify(data)
      );

      throw new Error(
        `Could not list Google Drive folder ${folderId}.`
      );
    }


    items.push(
      ...(data.files || [])
    );


    pageToken =
      data.nextPageToken || null;

  } while (
    pageToken
  );


  return items;
}


// ======================================================
// RECURSIVELY LIST ALL FILES BELOW ROOT FOLDER
// ======================================================

export async function listGoogleDriveFiles(
  env
) {

  if (
    !env.GOOGLE_DRIVE_FOLDER_ID
  ) {

    throw new Error(
      "GOOGLE_DRIVE_FOLDER_ID is missing."
    );
  }


  const accessToken =
    await getGoogleAccessToken(
      env
    );


  const rootFolderId =
    env.GOOGLE_DRIVE_FOLDER_ID;


  const queue = [
    {
      id:
        rootFolderId,

      path:
        []
    }
  ];


  const visitedFolders =
    new Set();


  const files = [];


  while (
    queue.length > 0
  ) {

    const folder =
      queue.shift();


    if (
      !folder?.id ||
      visitedFolders.has(
        folder.id
      )
    ) {

      continue;
    }


    visitedFolders.add(
      folder.id
    );


    if (
      visitedFolders.size >
      MAX_FOLDERS_TO_SCAN
    ) {

      throw new Error(
        "Google Drive folder tree is too large for this request."
      );
    }


    const children =
      await listFolderChildren(
        accessToken,
        folder.id
      );


    for (
      const item of children
    ) {

      if (
        item.mimeType ===
        GOOGLE_FOLDER_MIME_TYPE
      ) {

        queue.push({
          id:
            item.id,

          path: [
            ...folder.path,
            item.name
          ]
        });

        continue;
      }


      files.push({
        ...item,

        folderPath:
          folder.path.join(" / "),

        parentFolderId:
          folder.id
      });


      if (
        files.length >
        MAX_FILES_TO_SCAN
      ) {

        throw new Error(
          "Google Drive contains too many files for this request."
        );
      }
    }
  }


  console.log(
    "Google Drive recursive scan:",
    JSON.stringify({
      foldersScanned:
        visitedFolders.size,

      filesFound:
        files.length
    })
  );


  return files;
}


// ======================================================
// SMART COMPANY-NAME NORMALIZATION + MATCHING
// ======================================================
//
// Goals:
// - Equimin's / Equimin’s / Equimin -> same company
// - E&M / E & M / E and M / EM -> same compact identity
// - M&W / MW, P&G / PG, AT&T / ATT, etc.
// - O'Neal / O Neal / ONeal -> same compact identity
// - Prima_Motors / Prima-Motors / Prima Motors -> same identity
// - Ignore line-card words and common legal company suffixes
// - Do not silently guess when a short/ambiguous request matches
//   multiple files. The caller can show the top suggestions instead.
//
// ======================================================

const SEARCH_NOISE_WORDS =
  new Set([
    "chuck",
    "give",
    "me",
    "get",
    "send",
    "share",
    "show",
    "find",
    "fetch",
    "pull",
    "retrieve",
    "open",
    "can",
    "you",
    "could",
    "would",
    "i",
    "please",
    "do",
    "have",
    "we",
    "where",
    "is",
    "the",
    "a",
    "an",
    "for",
    "from",
    "of",
    "my",
    "need",
    "want",
    "line",
    "card",
    "linecard",
    "file",
    "document",
    "lc",
    "and",

    // Common legal suffixes. These normally do not identify the company.
    "inc",
    "incorporated",
    "llc",
    "ltd",
    "limited",
    "corp",
    "corporation",
    "company",
    "co",
    "plc",
    "llp",
    "lp"
  ]);


function decodeCommonEntities(
  text
) {

  return String(
    text || ""
  )
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'");
}


function normalizeText(
  text
) {

  return decodeCommonEntities(
    text
  )
    .toLowerCase()

    // Slack mention tokens must never become search words.
    .replace(/<@[^>]+>/g, " ")

    // Possessives:
    // Equimin's -> Equimin
    // Equimin’s -> Equimin
    .replace(/['’]s\b/g, "")

    // Remove one conventional filename extension.
    .replace(/\.[a-z0-9]{1,10}$/i, "")

    // Make common separators equivalent.
    .replace(/[_\-]+/g, " ")

    // Make ampersand and the word "and" equivalent.
    // E&M -> E and M
    .replace(/&/g, " and ")

    // Remove other punctuation while keeping letters/numbers/spaces.
    .replace(/[^a-z0-9\s]/g, " ")

    .replace(/\s+/g, " ")
    .trim();
}


function getMeaningfulTokens(
  text
) {

  return normalizeText(
    text
  )
    .split(" ")
    .filter(
      token =>
        token &&
        !SEARCH_NOISE_WORDS.has(
          token
        )
    );
}


function buildMatchProfile(
  text
) {

  const tokens =
    getMeaningfulTokens(
      text
    );


  return {
    tokens,

    phrase:
      tokens.join(" "),

    // Punctuation/spaces/ampersands disappear here.
    // E&M, E and M, E M and EM all converge to "em".
    compact:
      tokens.join(""),

    // Helpful for abbreviated multi-word names.
    // E M Industries -> emi
    initials:
      tokens
        .map(
          token =>
            token.charAt(0)
        )
        .join("")
  };
}


function levenshteinDistance(
  a,
  b
) {

  const left =
    String(
      a || ""
    );

  const right =
    String(
      b || ""
    );


  if (
    left === right
  ) {

    return 0;
  }


  if (
    left.length === 0
  ) {

    return right.length;
  }


  if (
    right.length === 0
  ) {

    return left.length;
  }


  const previous =
    Array.from(
      {
        length:
          right.length + 1
      },
      (_, index) =>
        index
    );


  const current =
    new Array(
      right.length + 1
    );


  for (
    let i = 1;
    i <= left.length;
    i++
  ) {

    current[0] = i;


    for (
      let j = 1;
      j <= right.length;
      j++
    ) {

      const cost =
        left[i - 1] ===
        right[j - 1]
          ? 0
          : 1;


      current[j] =
        Math.min(
          current[j - 1] + 1,
          previous[j] + 1,
          previous[j - 1] + cost
        );
    }


    for (
      let j = 0;
      j <= right.length;
      j++
    ) {

      previous[j] =
        current[j];
    }
  }


  return previous[
    right.length
  ];
}


function getSimilarity(
  left,
  right
) {

  const a =
    String(
      left || ""
    );

  const b =
    String(
      right || ""
    );


  if (
    !a ||
    !b
  ) {

    return 0;
  }


  if (
    a === b
  ) {

    return 1;
  }


  const maxLength =
    Math.max(
      a.length,
      b.length
    );


  if (
    maxLength === 0
  ) {

    return 1;
  }


  return Math.max(
    0,
    1 -
      levenshteinDistance(
        a,
        b
      ) /
      maxLength
  );
}


function isLineCardLike(
  file
) {

  const fileName =
    normalizeText(
      file?.name
    );

  const folderPath =
    normalizeText(
      file?.folderPath
    );


  return (
    folderPath.includes(
      "line card"
    ) ||
    folderPath.includes(
      "line cards"
    ) ||
    fileName === "lc" ||
    fileName.startsWith(
      "lc "
    ) ||
    fileName.includes(
      "line card"
    ) ||
    fileName.includes(
      "linecard"
    )
  );
}


function scoreFileDetailed(
  file,
  requestText,
  options = {}
) {

  const requestProfile =
    buildMatchProfile(
      requestText
    );

  const fileProfile =
    buildMatchProfile(
      file?.name
    );


  if (
    !requestProfile.compact ||
    !fileProfile.compact
  ) {

    return {
      score:
        0,

      requestProfile,
      fileProfile,
      match: {}
    };
  }


  const requestTokenSet =
    new Set(
      requestProfile.tokens
    );

  const fileTokenSet =
    new Set(
      fileProfile.tokens
    );


  let matchedTokens = 0;


  for (
    const token of requestTokenSet
  ) {

    if (
      fileTokenSet.has(
        token
      )
    ) {

      matchedTokens += 1;
    }
  }


  const tokenCoverage =
    requestTokenSet.size > 0
      ? matchedTokens /
        requestTokenSet.size
      : 0;


  const exactPhrase =
    requestProfile.phrase &&
    requestProfile.phrase ===
      fileProfile.phrase;


  const exactCompact =
    requestProfile.compact ===
      fileProfile.compact;


  const exactInitials =
    requestProfile.compact.length >= 2 &&
    requestProfile.compact ===
      fileProfile.initials;


  const phraseContained =
    requestProfile.phrase.length >= 3 &&
    fileProfile.phrase.includes(
      requestProfile.phrase
    );


  const compactPrefix =
    requestProfile.compact.length >= 3 &&
    fileProfile.compact.startsWith(
      requestProfile.compact
    );


  const initialsPrefix =
    requestProfile.compact.length >= 2 &&
    fileProfile.initials.length >=
      requestProfile.compact.length &&
    fileProfile.initials.startsWith(
      requestProfile.compact
    );


  const similarity =
    getSimilarity(
      requestProfile.compact,
      fileProfile.compact
    );


  const hasNameSignal =
    exactPhrase ||
    exactCompact ||
    exactInitials ||
    tokenCoverage > 0 ||
    phraseContained ||
    compactPrefix ||
    initialsPrefix ||
    similarity >= 0.45;


  if (
    !hasNameSignal
  ) {

    return {
      score:
        0,

      requestProfile,
      fileProfile,

      match: {
        exactPhrase,
        exactCompact,
        exactInitials,
        tokenCoverage,
        phraseContained,
        compactPrefix,
        initialsPrefix,
        similarity
      }
    };
  }


  let score = 0;


  if (
    exactPhrase
  ) {

    score += 1400;
  }


  if (
    exactCompact
  ) {

    score += 1200;
  }


  if (
    exactInitials
  ) {

    score += 900;
  }


  if (
    tokenCoverage === 1
  ) {

    score += 600;

  } else {

    score +=
      Math.round(
        tokenCoverage * 280
      );
  }


  if (
    phraseContained &&
    !exactPhrase
  ) {

    score += 280;
  }


  if (
    compactPrefix &&
    !exactCompact
  ) {

    score += 220;
  }


  if (
    initialsPrefix &&
    !exactInitials
  ) {

    score += 180;
  }


  if (
    similarity >= 0.45
  ) {

    score +=
      Math.round(
        similarity * 320
      );
  }


  if (
    options.preferLineCards &&
    isLineCardLike(
      file
    )
  ) {

    score += 450;
  }


  return {
    score,

    requestProfile,
    fileProfile,

    match: {
      exactPhrase,
      exactCompact,
      exactInitials,
      tokenCoverage,
      phraseContained,
      compactPrefix,
      initialsPrefix,
      similarity
    }
  };
}


function isStrongCandidate(
  candidate
) {

  const match =
    candidate?.details?.match || {};

  const requestProfile =
    candidate?.details?.requestProfile || {};


  if (
    match.exactPhrase ||
    match.exactCompact
  ) {

    return true;
  }


  // Full token coverage is safe for company names of 3+ characters.
  // For very short abbreviations (EM, MW, PG, etc.), do not guess.
  if (
    match.tokenCoverage === 1 &&
    String(
      requestProfile.compact || ""
    ).length >= 3
  ) {

    return true;
  }


  return (
    String(
      requestProfile.compact || ""
    ).length >= 4 &&
    match.similarity >= 0.92
  );
}


// ======================================================
// PREFER DIRECTLY DOWNLOADABLE / EXPORTABLE MATCHES
// ======================================================

function getDownloadPreference(
  file
) {

  let mimeType =
    file?.mimeType || "";


  if (
    mimeType ===
    GOOGLE_SHORTCUT_MIME_TYPE
  ) {

    mimeType =
      file?.shortcutDetails?.targetMimeType ||
      "";
  }


  // Normal binary files are the cleanest choice.
  if (
    mimeType &&
    !mimeType.startsWith(
      "application/vnd.google-apps."
    )
  ) {

    return 3;
  }


  // Google-native files that Chuck knows how to export.
  if (
    mimeType ===
      "application/vnd.google-apps.document" ||
    mimeType ===
      "application/vnd.google-apps.spreadsheet" ||
    mimeType ===
      "application/vnd.google-apps.presentation" ||
    mimeType ===
      "application/vnd.google-apps.drawing"
  ) {

    return 2;
  }


  // Keep other matches as a last resort.
  return 1;
}


// ======================================================
// SEARCH GOOGLE DRIVE WITH CONFIDENCE + SUGGESTIONS
// ======================================================

export async function searchGoogleDriveFiles(
  requestText,
  env,
  options = {}
) {

  let files =
    await listGoogleDriveFiles(
      env
    );


  // A line-card request should never accidentally return an RFQ/report
  // just because the company name happens to match.
  if (
    options.preferLineCards
  ) {

    files =
      files.filter(
        file =>
          isLineCardLike(
            file
          )
      );
  }


  if (
    files.length === 0
  ) {

    return {
      file:
        null,

      reason:
        "not-found",

      suggestions:
        [],

      candidates:
        []
    };
  }


  const scoredFiles =
    files
      .map(
        file => {

          const details =
            scoreFileDetailed(
              file,
              requestText,
              options
            );


          return {
            file,
            score:
              details.score,
            details
          };
        }
      )
      .filter(
        candidate =>
          candidate.score > 0
      )
      .sort(
        (a, b) => {

          if (
            b.score !== a.score
          ) {

            return (
              b.score - a.score
            );
          }


          const downloadPreferenceDifference =
            getDownloadPreference(
              b.file
            ) -
            getDownloadPreference(
              a.file
            );


          if (
            downloadPreferenceDifference !== 0
          ) {

            return downloadPreferenceDifference;
          }


          return String(
            a.file.name || ""
          ).localeCompare(
            String(
              b.file.name || ""
            )
          );
        }
      );


  if (
    scoredFiles.length === 0
  ) {

    return {
      file:
        null,

      reason:
        "not-found",

      suggestions:
        [],

      candidates:
        []
    };
  }


  // Collapse equivalent filename identities so, for example, a binary PDF
  // and a Google-native duplicate of the same LC_Equimin name do not create
  // fake ambiguity. The higher-ranked/downloadable version wins.
  const uniqueCandidates = [];
  const seenIdentities =
    new Set();


  for (
    const candidate of scoredFiles
  ) {

    const identity =
      candidate.details?.fileProfile?.compact ||
      normalizeText(
        candidate.file?.name
      );


    if (
      seenIdentities.has(
        identity
      )
    ) {

      continue;
    }


    seenIdentities.add(
      identity
    );

    uniqueCandidates.push(
      candidate
    );
  }


  const topFive =
    uniqueCandidates.slice(
      0,
      5
    );


  console.log(
    "Google Drive smart matches:",
    JSON.stringify(
      topFive.map(
        candidate => ({
          score:
            candidate.score,

          id:
            candidate.file.id,

          name:
            candidate.file.name,

          folderPath:
            candidate.file.folderPath,

          mimeType:
            candidate.file.mimeType,

          compact:
            candidate.details?.fileProfile?.compact,

          match:
            candidate.details?.match
        })
      )
    )
  );


  const exactCandidates =
    uniqueCandidates.filter(
      candidate => {

        const match =
          candidate.details?.match || {};


        return (
          match.exactPhrase ||
          match.exactCompact
        );
      }
    );


  // If exactly one identity is an exact/equivalent match, use it.
  // Example: EM -> LC_E&M.pdf
  if (
    exactCandidates.length === 1
  ) {

    return {
      file:
        exactCandidates[0].file,

      reason:
        "selected-exact",

      suggestions:
        topFive.map(
          candidate =>
            candidate.file
        ),

      candidates:
        topFive
    };
  }


  // More than one exact identity means the request is genuinely ambiguous.
  if (
    exactCandidates.length > 1
  ) {

    return {
      file:
        null,

      reason:
        "ambiguous",

      suggestions:
        topFive.map(
          candidate =>
            candidate.file
        ),

      candidates:
        topFive
    };
  }


  const strongCandidates =
    uniqueCandidates.filter(
      candidate =>
        isStrongCandidate(
          candidate
        )
    );


  // One clearly strong normal-length company match is safe to use.
  if (
    strongCandidates.length === 1
  ) {

    return {
      file:
        strongCandidates[0].file,

      reason:
        "selected-strong",

      suggestions:
        topFive.map(
          candidate =>
            candidate.file
        ),

      candidates:
        topFive
    };
  }


  // Multiple strong matches -> ask the user instead of guessing.
  if (
    strongCandidates.length > 1
  ) {

    return {
      file:
        null,

      reason:
        "ambiguous",

      suggestions:
        topFive.map(
          candidate =>
            candidate.file
        ),

      candidates:
        topFive
    };
  }


  // We found something similar, but not confidently enough to send a file.
  // Return the closest 4-5 names so the user can copy/paste an exact choice.
  return {
    file:
      null,

    reason:
      "low-confidence",

    suggestions:
      topFive.map(
        candidate =>
          candidate.file
      ),

    candidates:
      topFive
  };
}


// ======================================================
// BACKWARD-COMPATIBLE BEST-MATCH HELPER
// ======================================================

export async function findGoogleDriveFile(
  requestText,
  env,
  options = {}
) {

  const result =
    await searchGoogleDriveFiles(
      requestText,
      env,
      options
    );


  return result.file;
}


// ======================================================
// GOOGLE NATIVE FILE EXPORT SETTINGS
// ======================================================

function getGoogleExportSettings(
  file
) {

  const mimeType =
    file?.mimeType || "";


  if (
    mimeType ===
    "application/vnd.google-apps.document"
  ) {

    return {
      mimeType:
        "application/pdf",

      extension:
        ".pdf"
    };
  }


  if (
    mimeType ===
    "application/vnd.google-apps.spreadsheet"
  ) {

    return {
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",

      extension:
        ".xlsx"
    };
  }


  if (
    mimeType ===
    "application/vnd.google-apps.presentation"
  ) {

    return {
      mimeType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",

      extension:
        ".pptx"
    };
  }


  if (
    mimeType ===
    "application/vnd.google-apps.drawing"
  ) {

    return {
      mimeType:
        "application/pdf",

      extension:
        ".pdf"
    };
  }


  return null;
}


// ======================================================
// ENSURE EXPORTED FILE HAS THE CORRECT EXTENSION
// ======================================================

function useExportExtension(
  fileName,
  extension
) {

  const name =
    String(
      fileName || "file"
    );


  if (
    name
      .toLowerCase()
      .endsWith(
        extension.toLowerCase()
      )
  ) {

    return name;
  }


  // A Google-native file can be named something misleading such as
  // "LC_Equimin.pdf" even though the real MIME type is Slides.
  // Remove one conventional extension before adding the export type.
  const withoutExtension =
    name.replace(
      /\.[a-z0-9]{1,8}$/i,
      ""
    );


  return (
    withoutExtension + extension
  );
}


// ======================================================
// DOWNLOAD FILE
// ======================================================

export async function downloadGoogleDriveFile(
  file,
  env
) {

  if (
    !file?.id
  ) {

    throw new Error(
      "Google Drive file ID is missing."
    );
  }


  const accessToken =
    await getGoogleAccessToken(
      env
    );


  // ==================================================
  // LOAD METADATA FOR THE MATCH CHUCK SELECTED
  // ==================================================

  let sourceFileId =
    file.id;

  let displayName =
    file.name || "file";


  let metadata =
    await getFileMetadata(
      accessToken,
      sourceFileId
    );


  // ==================================================
  // RESOLVE GOOGLE DRIVE SHORTCUTS
  // ==================================================
  // A shortcut is not binary content. Download/export the target instead.

  if (
    metadata.mimeType ===
    GOOGLE_SHORTCUT_MIME_TYPE
  ) {

    const targetId =
      metadata?.shortcutDetails?.targetId ||
      file?.shortcutDetails?.targetId;


    if (
      !targetId
    ) {

      throw new Error(
        `Google Drive shortcut has no target: ${displayName}`
      );
    }


    console.log(
      "Resolving Google Drive shortcut:",
      JSON.stringify({
        shortcutId:
          sourceFileId,

        shortcutName:
          displayName,

        targetId
      })
    );


    sourceFileId =
      targetId;


    metadata =
      await getFileMetadata(
        accessToken,
        sourceFileId
      );
  }


  const effectiveMimeType =
    metadata.mimeType ||
    file.mimeType ||
    "";


  console.log(
    "Google Drive download preflight:",
    JSON.stringify({
      selectedId:
        file.id,

      downloadId:
        sourceFileId,

      selectedName:
        displayName,

      targetName:
        metadata.name || "",

      mimeType:
        effectiveMimeType,

      canDownload:
        metadata?.capabilities?.canDownload
    })
  );


  if (
    metadata?.capabilities?.canDownload === false
  ) {

    throw new Error(
      `Google Drive says this file cannot be downloaded (capabilities.canDownload=false): ${displayName}`
    );
  }


  // ==================================================
  // GOOGLE-NATIVE FILES MUST USE files.export
  // ==================================================

  const exportSettings =
    getGoogleExportSettings({
      ...file,
      mimeType:
        effectiveMimeType
    });


  let downloadUrl;
  let fileName;
  let contentType;


  if (
    exportSettings
  ) {

    const params =
      new URLSearchParams({
        mimeType:
          exportSettings.mimeType
      });


    downloadUrl =
      `${GOOGLE_DRIVE_API}/${encodeURIComponent(sourceFileId)}/export?${params.toString()}`;


    fileName =
      useExportExtension(
        displayName,
        exportSettings.extension
      );


    contentType =
      exportSettings.mimeType;


    console.log(
      "Google Drive transfer strategy:",
      JSON.stringify({
        strategy:
          "export",

        sourceFileId,

        sourceMimeType:
          effectiveMimeType,

        outputFileName:
          fileName,

        outputMimeType:
          contentType
      })
    );

  } else {

    // Any other google-apps MIME type is not normal binary content and
    // is not currently exportable by Chuck.
    if (
      effectiveMimeType.startsWith(
        "application/vnd.google-apps."
      )
    ) {

      throw new Error(
        `Unsupported Google-native file type: ${effectiveMimeType} (${displayName})`
      );
    }


    const params =
      new URLSearchParams({
        alt:
          "media",

        supportsAllDrives:
          "true"
      });


    downloadUrl =
      `${GOOGLE_DRIVE_API}/${encodeURIComponent(sourceFileId)}?${params.toString()}`;


    fileName =
      displayName;


    contentType =
      effectiveMimeType ||
      "application/octet-stream";


    console.log(
      "Google Drive transfer strategy:",
      JSON.stringify({
        strategy:
          "binary-download",

        sourceFileId,

        sourceMimeType:
          effectiveMimeType,

        outputFileName:
          fileName
      })
    );
  }


  const response =
    await fetch(
      downloadUrl,
      {
        method:
          "GET",

        headers: {
          Authorization:
            `Bearer ${accessToken}`
        }
      }
    );


  if (
    !response.ok
  ) {

    const errorText =
      await response.text();


    console.error(
      `Google Drive download error: HTTP ${response.status} | ${errorText}`
    );


    throw new Error(
      `Google Drive download failed: HTTP ${response.status} | ${extractGoogleError(errorText)}`
    );
  }


  const fileData =
    await response.arrayBuffer();


  console.log(
    "Google Drive transfer complete:",
    JSON.stringify({
      fileName,
      contentType,
      byteLength:
        fileData.byteLength
    })
  );


  return {
    fileData,
    fileName,
    contentType
  };
}


// ======================================================
// GET FILE METADATA
// ======================================================

async function getFileMetadata(
  accessToken,
  fileId
) {

  const params =
    new URLSearchParams({
      fields:
        "id,name,mimeType,capabilities(canDownload),shortcutDetails(targetId,targetMimeType)",

      supportsAllDrives:
        "true"
    });


  const response =
    await fetch(
      `${GOOGLE_DRIVE_API}/${encodeURIComponent(fileId)}?${params.toString()}`,
      {
        method:
          "GET",

        headers: {
          Authorization:
            `Bearer ${accessToken}`
        }
      }
    );


  const text =
    await response.text();


  if (
    !response.ok
  ) {

    console.error(
      `Google Drive metadata error: HTTP ${response.status} | ${text}`
    );


    throw new Error(
      `Google Drive metadata failed: HTTP ${response.status} | ${extractGoogleError(text)}`
    );
  }


  try {

    return JSON.parse(
      text
    );

  } catch {

    throw new Error(
      `Google Drive returned invalid metadata for file ${fileId}.`
    );
  }
}


// ======================================================
// EXTRACT USEFUL GOOGLE ERROR TEXT
// ======================================================

function extractGoogleError(
  errorText
) {

  try {

    const data =
      JSON.parse(
        errorText
      );


    const reason =
      data?.error?.errors?.[0]?.reason ||
      data?.error?.details?.[0]?.reason ||
      "";


    const message =
      data?.error?.message ||
      "";


    if (
      reason &&
      message
    ) {

      return `${reason}: ${message}`;
    }


    if (
      message
    ) {

      return message;
    }

  } catch {
    // Fall through to plain text.
  }


  return String(
    errorText || "Unknown Google Drive error"
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);
}

// ======================================================
// ADMIN - RECURSIVELY LIST FOLDERS BELOW ROOT
// ======================================================

export async function listGoogleDriveFolders(env) {
  if (!env.GOOGLE_DRIVE_FOLDER_ID) {
    throw new Error(
      "GOOGLE_DRIVE_FOLDER_ID is missing."
    );
  }

  const accessToken =
    await getGoogleAccessToken(env);

  const root = {
    id:
      env.GOOGLE_DRIVE_FOLDER_ID,
    name:
      "root",
    folderPath:
      "root",
    parentId:
      null
  };

  const queue = [
    {
      id:
        env.GOOGLE_DRIVE_FOLDER_ID,
      path:
        []
    }
  ];

  const folders = [];
  const visited = new Set();

  while (queue.length) {
    const current = queue.shift();

    if (!current?.id || visited.has(current.id)) {
      continue;
    }

    visited.add(current.id);

    if (visited.size > MAX_FOLDERS_TO_SCAN) {
      throw new Error(
        "Google Drive folder tree is too large for this request."
      );
    }

    const children = await listFolderChildren(
      accessToken,
      current.id
    );

    for (const item of children) {
      if (item.mimeType !== GOOGLE_FOLDER_MIME_TYPE) {
        continue;
      }

      const path = [
        ...current.path,
        item.name
      ];

      folders.push({
        ...item,
        folderPath:
          path.join("/"),
        parentId:
          current.id
      });

      queue.push({
        id:
          item.id,
        path
      });
    }
  }

  return {
    root,
    folders
  };
}


function normalizeFolderLookup(text) {
  return decodeCommonEntities(text)
    .toLowerCase()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .map(part =>
      part
        .replace(/[_\-]+/g, " ")
        .replace(/&/g, " and ")
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean)
    .join("/");
}


function compactFolderLookup(text) {
  return normalizeFolderLookup(text)
    .replace(/\band\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}


// ======================================================
// ADMIN - RESOLVE A FOLDER PATH INSIDE CHUCK ROOT
// ======================================================

export async function resolveGoogleDriveFolder(
  folderPath,
  env
) {
  const requested = String(folderPath || "root").trim();

  if (
    !requested ||
    /^(?:root|chuck\s+file\s+directory)$/i.test(requested)
  ) {
    return {
      folder: {
        id:
          env.GOOGLE_DRIVE_FOLDER_ID,
        name:
          "root",
        folderPath:
          "root"
      },
      suggestions: []
    };
  }

  const tree = await listGoogleDriveFolders(env);
  const normalizedRequest = normalizeFolderLookup(requested);
  const compactRequest = compactFolderLookup(requested);

  let exact = tree.folders.filter(folder =>
    normalizeFolderLookup(folder.folderPath) === normalizedRequest
  );

  if (exact.length === 1) {
    return {
      folder: exact[0],
      suggestions: exact
    };
  }

  if (exact.length > 1) {
    return {
      folder: null,
      suggestions: exact.slice(0, 5),
      reason: "ambiguous"
    };
  }

  // If the caller provided only one folder name, accept one unique exact
  // name match anywhere under the root.
  if (!requested.includes("/") && !requested.includes("\\")) {
    exact = tree.folders.filter(folder =>
      normalizeFolderLookup(folder.name) === normalizedRequest ||
      compactFolderLookup(folder.name) === compactRequest
    );

    if (exact.length === 1) {
      return {
        folder: exact[0],
        suggestions: exact
      };
    }

    if (exact.length > 1) {
      return {
        folder: null,
        suggestions: exact.slice(0, 5),
        reason: "ambiguous"
      };
    }
  }

  const scored = tree.folders
    .map(folder => ({
      folder,
      similarity:
        getSimilarity(
          compactRequest,
          compactFolderLookup(folder.folderPath)
        )
    }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 5)
    .map(item => item.folder);

  return {
    folder: null,
    suggestions: scored,
    reason: "not-found"
  };
}


// ======================================================
// ADMIN - LIST DIRECT CONTENTS OF ONE FOLDER
// ======================================================

export async function listGoogleDriveFolderContents(
  folderPath,
  env
) {
  const resolved = await resolveGoogleDriveFolder(
    folderPath,
    env
  );

  if (!resolved.folder) {
    return {
      folder: null,
      items: [],
      suggestions:
        resolved.suggestions || []
    };
  }

  const accessToken =
    await getGoogleAccessToken(env);

  const items = await listFolderChildren(
    accessToken,
    resolved.folder.id
  );

  return {
    folder: resolved.folder,
    items,
    suggestions: []
  };
}


// ======================================================
// ADMIN - SAFE FILE LOOKUP
// ======================================================
// Destructive/admin actions never auto-select a fuzzy match.
// Only an exact canonical identity is selected automatically.
// Otherwise Chuck returns up to five suggestions.
// ======================================================

export async function findGoogleDriveFileForAdmin(
  query,
  env
) {
  const files = await listGoogleDriveFiles(env);
  const requestProfile = buildMatchProfile(query);

  if (!requestProfile.compact) {
    return {
      file: null,
      reason: "not-found",
      suggestions: []
    };
  }

  const exact = files.filter(file => {
    const profile = buildMatchProfile(file.name);
    return (
      profile.compact === requestProfile.compact ||
      profile.phrase === requestProfile.phrase
    );
  });

  if (exact.length === 1) {
    return {
      file: exact[0],
      reason: "selected-exact",
      suggestions: exact
    };
  }

  if (exact.length > 1) {
    return {
      file: null,
      reason: "ambiguous",
      suggestions: exact.slice(0, 5)
    };
  }

  const suggestions = files
    .map(file => ({
      file,
      details:
        scoreFileDetailed(file, query, {})
    }))
    .filter(candidate => candidate.details.score > 0)
    .sort((a, b) => b.details.score - a.details.score)
    .slice(0, 5)
    .map(candidate => candidate.file);

  return {
    file: null,
    reason:
      suggestions.length ? "low-confidence" : "not-found",
    suggestions
  };
}


// ======================================================
// ADMIN - GOOGLE WRITE RESPONSE HELPER
// ======================================================

async function readGoogleWriteResponse(
  response,
  action
) {
  const text = await response.text();

  if (!response.ok) {
    console.error(
      `Google Drive ${action} error: HTTP ${response.status} | ${text}`
    );

    const reason = extractGoogleError(text);

    if (
      /storageQuotaExceeded|service accounts? (?:do not|don't) have storage quota/i.test(
        `${reason} ${text}`
      )
    ) {
      throw new Error(
        "Google blocked this create/upload because the current service account cannot own new files in a personal My Drive. Configure Chuck's Google user OAuth credentials or use a Shared Drive."
      );
    }

    throw new Error(
      `Google Drive ${action} failed: HTTP ${response.status} | ${reason}`
    );
  }

  if (!text) {
    return {};
  }

  try {
    return JSON.parse(text);
  } catch {
    return {
      raw: text
    };
  }
}


// ======================================================
// ADMIN - UPLOAD NEW FILE TO DRIVE
// ======================================================

export async function uploadGoogleDriveFile(
  parentFolderId,
  fileName,
  contentType,
  fileData,
  env
) {
  const accessToken =
    await getGoogleWriteAccessToken(env);

  const boundary =
    `chuck_${crypto.randomUUID().replace(/-/g, "")}`;

  const metadata = {
    name:
      fileName,
    parents: [
      parentFolderId
    ]
  };

  const body = new Blob([
    `--${boundary}\r\n`,
    "Content-Type: application/json; charset=UTF-8\r\n\r\n",
    JSON.stringify(metadata),
    `\r\n--${boundary}\r\n`,
    `Content-Type: ${contentType || "application/octet-stream"}\r\n\r\n`,
    fileData,
    `\r\n--${boundary}--\r\n`
  ]);

  const params = new URLSearchParams({
    uploadType:
      "multipart",
    supportsAllDrives:
      "true",
    fields:
      "id,name,mimeType,parents,modifiedTime"
  });

  const response = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files?${params.toString()}`,
    {
      method: "POST",
      headers: {
        Authorization:
          `Bearer ${accessToken}`,
        "Content-Type":
          `multipart/related; boundary=${boundary}`
      },
      body
    }
  );

  return readGoogleWriteResponse(
    response,
    "upload"
  );
}


// ======================================================
// ADMIN - REPLACE EXISTING FILE CONTENT
// ======================================================

export async function replaceGoogleDriveFileContent(
  file,
  contentType,
  fileData,
  env
) {
  if (!file?.id) {
    throw new Error(
      "Google Drive file ID is missing."
    );
  }

  if (
    String(file.mimeType || "").startsWith(
      "application/vnd.google-apps."
    )
  ) {
    throw new Error(
      "Chuck cannot replace the binary contents of a Google-native Docs/Sheets/Slides file. Upload a new file instead."
    );
  }

  const accessToken =
    await getGoogleWriteAccessToken(env);

  const params = new URLSearchParams({
    uploadType:
      "media",
    supportsAllDrives:
      "true",
    fields:
      "id,name,mimeType,parents,modifiedTime"
  });

  const response = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(file.id)}?${params.toString()}`,
    {
      method: "PATCH",
      headers: {
        Authorization:
          `Bearer ${accessToken}`,
        "Content-Type":
          contentType || "application/octet-stream"
      },
      body:
        fileData
    }
  );

  return readGoogleWriteResponse(
    response,
    "replace"
  );
}


// ======================================================
// ADMIN - RENAME FILE
// ======================================================

export async function renameGoogleDriveFile(
  file,
  newName,
  env
) {
  if (!file?.id || !String(newName || "").trim()) {
    throw new Error(
      "A file and new filename are required."
    );
  }

  const accessToken =
    await getGoogleWriteAccessToken(env);

  const params = new URLSearchParams({
    supportsAllDrives:
      "true",
    fields:
      "id,name,mimeType,parents,modifiedTime"
  });

  const response = await fetch(
    `${GOOGLE_DRIVE_API}/${encodeURIComponent(file.id)}?${params.toString()}`,
    {
      method: "PATCH",
      headers: {
        Authorization:
          `Bearer ${accessToken}`,
        "Content-Type":
          "application/json"
      },
      body:
        JSON.stringify({
          name:
            String(newName).trim()
        })
    }
  );

  return readGoogleWriteResponse(
    response,
    "rename"
  );
}


// ======================================================
// ADMIN - MOVE FILE WITHIN CHUCK ROOT
// ======================================================

export async function moveGoogleDriveFile(
  file,
  targetFolder,
  env
) {
  if (!file?.id || !targetFolder?.id) {
    throw new Error(
      "A file and destination folder are required."
    );
  }

  const accessToken =
    await getGoogleWriteAccessToken(env);

  const currentParents = Array.isArray(file.parents)
    ? file.parents.filter(Boolean)
    : [];

  const params = new URLSearchParams({
    addParents:
      targetFolder.id,
    supportsAllDrives:
      "true",
    fields:
      "id,name,mimeType,parents,modifiedTime"
  });

  if (currentParents.length) {
    params.set(
      "removeParents",
      currentParents.join(",")
    );
  }

  const response = await fetch(
    `${GOOGLE_DRIVE_API}/${encodeURIComponent(file.id)}?${params.toString()}`,
    {
      method: "PATCH",
      headers: {
        Authorization:
          `Bearer ${accessToken}`,
        "Content-Type":
          "application/json"
      },
      body:
        "{}"
    }
  );

  return readGoogleWriteResponse(
    response,
    "move"
  );
}


// ======================================================
// ADMIN - MOVE FILE TO GOOGLE DRIVE TRASH
// ======================================================

export async function trashGoogleDriveFile(
  file,
  env
) {
  if (!file?.id) {
    throw new Error(
      "Google Drive file ID is missing."
    );
  }

  const accessToken =
    await getGoogleWriteAccessToken(env);

  const params = new URLSearchParams({
    supportsAllDrives:
      "true",
    fields:
      "id,name,trashed"
  });

  const response = await fetch(
    `${GOOGLE_DRIVE_API}/${encodeURIComponent(file.id)}?${params.toString()}`,
    {
      method: "PATCH",
      headers: {
        Authorization:
          `Bearer ${accessToken}`,
        "Content-Type":
          "application/json"
      },
      body:
        JSON.stringify({
          trashed:
            true
        })
    }
  );

  return readGoogleWriteResponse(
    response,
    "trash"
  );
}


// ======================================================
// ADMIN - CREATE FOLDER PATH
// ======================================================

async function createOneGoogleDriveFolder(
  name,
  parentId,
  accessToken
) {
  const params = new URLSearchParams({
    supportsAllDrives:
      "true",
    fields:
      "id,name,mimeType,parents"
  });

  const response = await fetch(
    `${GOOGLE_DRIVE_API}?${params.toString()}`,
    {
      method: "POST",
      headers: {
        Authorization:
          `Bearer ${accessToken}`,
        "Content-Type":
          "application/json"
      },
      body:
        JSON.stringify({
          name,
          mimeType:
            GOOGLE_FOLDER_MIME_TYPE,
          parents: [
            parentId
          ]
        })
    }
  );

  return readGoogleWriteResponse(
    response,
    "create-folder"
  );
}


export async function createGoogleDriveFolder(
  folderPath,
  env
) {
  const parts = String(folderPath || "")
    .replace(/\\/g, "/")
    .split("/")
    .map(part => part.trim())
    .filter(Boolean);

  if (!parts.length) {
    throw new Error(
      "Folder path is empty."
    );
  }

  const accessToken =
    await getGoogleWriteAccessToken(env);

  let parentId =
    env.GOOGLE_DRIVE_FOLDER_ID;

  const builtPath = [];
  let lastFolder = null;

  for (const part of parts) {
    const children = await listFolderChildren(
      accessToken,
      parentId
    );

    const existingFolders = children.filter(
      item => item.mimeType === GOOGLE_FOLDER_MIME_TYPE
    );

    const normalizedPart = normalizeFolderLookup(part);
    const compactPart = compactFolderLookup(part);

    const exact = existingFolders.filter(folder =>
      normalizeFolderLookup(folder.name) === normalizedPart ||
      compactFolderLookup(folder.name) === compactPart
    );

    if (exact.length > 1) {
      throw new Error(
        `More than one folder named ${part} exists at ${builtPath.join("/") || "root"}. Use a unique folder structure.`
      );
    }

    if (exact.length === 1) {
      lastFolder = exact[0];
      parentId = exact[0].id;
      builtPath.push(exact[0].name);
      continue;
    }

    const created = await createOneGoogleDriveFolder(
      part,
      parentId,
      accessToken
    );

    lastFolder = created;
    parentId = created.id;
    builtPath.push(created.name || part);
  }

  return {
    ...lastFolder,
    folderPath:
      builtPath.join("/")
  };
}
