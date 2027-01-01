
const VERSION = "2.0.1";
const USER_AGENT =
  "DocumentaryAssetsMCP/2.0 (documentary research asset discovery)";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version"
};

const TOOLS = [
  {
    name: "search_poly_haven",
    description:
      "Search Poly Haven for CC0 3D models, textures and HDRIs. Returns previews, source pages and download links.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        asset_type: {
          type: "string",
          enum: ["all", "models", "textures", "hdris"]
        },
        limit: { type: "integer", minimum: 1, maximum: 15 }
      },
      required: ["query"]
    }
  },
  {
    name: "search_wikimedia_commons",
    description:
      "Search Wikimedia Commons for historical photographs, maps, illustrations and media. Returns original images and license metadata.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 20 }
      },
      required: ["query"]
    }
  },
  {
    name: "search_internet_archive",
    description:
      "Search Internet Archive for historical films, documentary footage, audio, books and images. Returns available direct downloads and rights metadata.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        media_type: {
          type: "string",
          enum: ["all", "movies", "audio", "texts", "image"]
        },
        limit: { type: "integer", minimum: 1, maximum: 15 }
      },
      required: ["query"]
    }
  }
];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function getJson(url, retries = 2) {
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          "Accept": "application/json"
        }
      });

      if (
        response.status === 429 ||
        response.status >= 500
      ) {
        if (attempt < retries) {
          const retryAfter = Number(
            response.headers.get("Retry-After")
          );

          await sleep(
            retryAfter > 0
              ? Math.min(retryAfter * 1000, 4000)
              : 500 * Math.pow(2, attempt)
          );
          continue;
        }
      }

      if (!response.ok) {
        throw new Error(
          `HTTP ${response.status} from ${new URL(url).hostname}`
        );
      }

      const data = await response.json();

      if (data.error) {
        const message =
          data.error.info || data.error.code || "API error";

        if (
          /busy|ratelimit|readonly|internal_api_error/i.test(message) &&
          attempt < retries
        ) {
          await sleep(500 * Math.pow(2, attempt));
          continue;
        }

        throw new Error(message);
      }

      return data;
    } catch (error) {
      lastError = error;

      if (attempt < retries) {
        await sleep(500 * Math.pow(2, attempt));
      }
    }
  }

  throw new Error(lastError?.message || "Request failed");
}

function clean(value) {
  if (Array.isArray(value)) return value.map(clean).join(" ");
  if (typeof value !== "string") return "";
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#039;/g, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function words(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter(word => word.length > 1);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function score(query, content) {
  const queryWords = unique(words(query));
  const text = String(content || "").toLowerCase();

  let total = 0;

  for (const word of queryWords) {
    if (text.includes(word)) {
      total += word.length > 5 ? 3 : 2;
    }
  }

  if (
    query.length > 3 &&
    text.includes(query.toLowerCase().trim())
  ) {
    total += 6;
  }

  return total;
}

function expandSearchTerms(query) {
  const terms = words(query);
  const variations = [
    query.trim(),
    `"${query.trim()}"`,
    terms.slice(0, 4).join(" ")
  ];

  const replacements = [
    [/\bpyramids?\b/i, "Giza pyramid"],
    [/\begypt\b/i, "Ancient Egypt"],
    [/\bpharaohs?\b/i, "Egyptian pharaoh"],
    [/\brome\b/i, "Ancient Rome"],
    [/\bww2\b|\bworld war 2\b/i, "Second World War"]
  ];

  for (const [pattern, replacement] of replacements) {
    if (pattern.test(query)) variations.push(replacement);
  }

  return unique(variations).slice(0, 4);
}

function licenseAssessment(name, url) {
  const text = `${name || ""} ${url || ""}`.toLowerCase();

  if (!text.trim()) {
    return {
      commercial_use: "unknown",
      license_status: "not_specified",
      rights_note: "Rights are unspecified. Obtain permission or verify before reuse."
    };
  }

  if (/cc0|public domain|public-domain|pdm/.test(text)) {
    return {
      commercial_use: "generally_allowed",
      license_status: "public_domain_or_cc0",
      rights_note: "Metadata indicates public domain or CC0. Verify source details and other applicable rights."
    };
  }

  if (/by-nc|non.?commercial/.test(text)) {
    return {
      commercial_use: "restricted",
      license_status: "non_commercial",
      rights_note: "Non-commercial restriction. Do not use in monetized videos without separate permission."
    };
  }

  if (/all rights reserved|copyrighted|in copyright/.test(text)) {
    return {
      commercial_use: "restricted",
      license_status: "rights_reserved",
      rights_note: "Rights appear reserved. Obtain permission before reuse."
    };
  }

  if (/creativecommons.org\/licenses\/by-sa\//.test(text)) {
    return {
      commercial_use: "generally_allowed",
      license_status: "cc_by_sa",
      rights_note: "Commercial use generally allowed with attribution and ShareAlike compliance."
    };
  }

  if (/creativecommons.org\/licenses\/by-nd\//.test(text)) {
    return {
      commercial_use: "generally_allowed",
      license_status: "cc_by_nd",
      rights_note: "Commercial redistribution generally allowed with attribution. Adaptations are restricted."
    };
  }

  if (/creativecommons.org\/licenses\/by\//.test(text)) {
    return {
      commercial_use: "generally_allowed",
      license_status: "cc_by",
      rights_note: "Commercial reuse generally allowed with attribution."
    };
  }

  return {
    commercial_use: "unknown",
    license_status: "other_or_unclear",
    rights_note: "Verify the individual source page before reuse."
  };
}

// POLY HAVEN

function flattenFiles(node, path = [], output = []) {
  if (!node || typeof node !== "object") return output;

  if (typeof node.url === "string") {
    output.push({
      file_path: path.join("/"),
      url: node.url,
      filesize: node.filesize || null
    });
    return output;
  }

  for (const [key, value] of Object.entries(node)) {
    if (value && typeof value === "object") {
      flattenFiles(value, [...path, key], output);
    }
  }

  return output;
}

async function searchPolyHaven(args) {
  const query = args.query.trim();
  const type = ["all", "models", "textures", "hdris"].includes(
    args.asset_type
  ) ? args.asset_type : "all";

  const limit = Math.min(
    Math.max(Number(args.limit) || 8, 1),
    15
  );

  const url = new URL("https://api.polyhaven.com/assets");

  if (type !== "all") {
    url.searchParams.set("type", type);
  }

  const data = await getJson(url.toString());

  const ranked = Object.entries(data)
    .map(([id, asset]) => ({
      id,
      asset,
      relevance: score(
        query,
        [
          id,
          asset.name,
          asset.description,
          asset.category,
          ...(asset.tags || [])
        ].join(" ")
      )
    }))
    .filter(item => item.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, Math.min(limit, 8));

  const results = await Promise.all(
    ranked.map(async ({ id, asset, relevance }) => {
      let files = [];
      let file_error = null;

      try {
        const fileData = await getJson(
          `https://api.polyhaven.com/files/${encodeURIComponent(id)}`
        );

        files = flattenFiles(fileData).slice(0, 12);
      } catch (error) {
        file_error = error.message;
      }

      return {
        id,
        name: asset.name || id,
        type: asset.type || type,
        category: asset.category || null,
        description: clean(asset.description),
        tags: asset.tags || [],
        relevance_score: relevance,
        preview_url:
          `https://cdn.polyhaven.com/asset_img/thumbs/${encodeURIComponent(id)}.png?width=512`,
        source_url: `https://polyhaven.com/a/${encodeURIComponent(id)}`,
        license: "CC0",
        commercial_use: "generally_allowed",
        rights_note: "Poly Haven assets are CC0. Credit Poly Haven when using its API.",
        files,
        file_error
      };
    })
  );

  return {
    source: "Poly Haven",
    query,
    result_count: results.length,
    results,
    note: "Poly Haven provides 3D assets, not historical evidence."
  };
}

// WIKIMEDIA COMMONS

async function searchWikimedia(args) {
  const query = args.query.trim();
  const limit = Math.min(
    Math.max(Number(args.limit) || 10, 1),
    20
  );

  const url = new URL("https://commons.wikimedia.org/w/api.php");

  url.search = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query,
    gsrnamespace: "6",
    gsrlimit: String(Math.min(limit * 2, 40)),
    prop: "imageinfo",
    iiprop: "url|size|extmetadata",
    iiurlwidth: "640",
    format: "json",
    formatversion: "2"
  });

  const data = await getJson(url.toString(), 3);
  const pages = data.query?.pages || [];

  const results = pages
    .map(page => {
      const info = page.imageinfo?.[0] || {};
      const meta = info.extmetadata || {};

      const license = clean(meta.LicenseShortName?.value);
      const licenseUrl = meta.LicenseUrl?.value || "";

      return {
        title: clean(page.title),
        description: clean(meta.ImageDescription?.value),
        creator: clean(meta.Artist?.value),
        date: clean(
          meta.DateTimeOriginal?.value ||
          meta.DateTime?.value
        ),
        license: license || "Not specified",
        license_url: licenseUrl || null,
        ...licenseAssessment(license, licenseUrl),
        preview_url: info.thumburl || info.url || null,
        original_url: info.url || null,
        width: info.width || null,
        height: info.height || null,
        source_url:
          `https://commons.wikimedia.org/wiki/${encodeURIComponent(
            page.title.replace(/ /g, "_")
          )}`,
        relevance_score: score(
          query,
          `${page.title} ${meta.ImageDescription?.value || ""}`
        )
      };
    })
    .filter(item => item.original_url)
    .sort((a, b) => b.relevance_score - a.relevance_score)
    .slice(0, limit);

  return {
    source: "Wikimedia Commons",
    query,
    result_count: results.length,
    results,
    note: "PDM means Public Domain Mark, not a non-commercial license. Always inspect the original file page and rights information."
  };
}

// INTERNET ARCHIVE

function archiveFiles(files, type) {
  const extensions = {
    movies: /\.(mp4|m4v|mov|mpeg|mpg|ogv|webm|avi)$/i,
    audio: /\.(mp3|wav|ogg|flac|m4a|aac)$/i,
    image: /\.(jpg|jpeg|png|gif|tif|tiff|webp)$/i,
    texts: /\.(pdf|epub|txt|djvu)$/i,
    all: /\.(mp4|m4v|mov|mp3|wav|jpg|jpeg|png|pdf|epub|webm)$/i
  };

  return (files || [])
    .filter(file => {
      const name = file.name || "";
      const size = Number(file.size || 0);

      return (
        !file.private &&
        !name.startsWith("__") &&
        !name.endsWith(".xml") &&
        (!size || size > 100000) &&
        (extensions[type] || extensions.all).test(name)
      );
    })
    .sort((a, b) => {
      const preferred = name =>
        /\.(mp4|mp3|jpg|jpeg|png|pdf)$/i.test(name) ? 2 : 1;

      return preferred(b.name) - preferred(a.name);
    })
    .slice(0, 8)
    .map(file => ({
      filename: file.name,
      format: file.format || null,
      size_bytes: Number(file.size || 0) || null,
      download_url:
        `https://archive.org/download/${encodeURIComponent(file.identifier || "")}/${file.name.split("/").map(encodeURIComponent).join("/")}`
    }));
}

async function archiveItem(item, query, type) {
  const identifier = item.identifier;

  const metadata = await getJson(
    `https://archive.org/metadata/${encodeURIComponent(identifier)}`
  );

  const meta = metadata.metadata || {};
  const license = meta.licenseurl || meta.rights || meta.license || "";
  const assessment = licenseAssessment(
    typeof license === "string" ? license : "",
    typeof meta.licenseurl === "string" ? meta.licenseurl : ""
  );

  const subjects = Array.isArray(meta.subject)
    ? meta.subject
    : meta.subject ? [meta.subject] : [];

  const files = archiveFiles(
    (metadata.files || []).map(file => ({
      ...file,
      identifier
    })),
    type
  );

  const title = clean(meta.title || item.title || identifier);
  const description = clean(meta.description || item.description || "");

  return {
    identifier,
    title,
    description,
    creator: clean(meta.creator || item.creator || ""),
    date: meta.date || meta.year || item.year || null,
    media_type: meta.mediatype || item.mediatype || null,
    subjects: subjects.slice(0, 15),
    license: license || "Not specified",
    license_url: meta.licenseurl || null,
    ...assessment,
    source_url: `https://archive.org/details/${encodeURIComponent(identifier)}`,
    preview_url: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
    downloads: meta.downloads || null,
    files,
    relevance_score: score(
      query,
      `${title} ${description} ${subjects.join(" ")} ${meta.creator || ""}`
    )
  };
}

async function searchArchive(args) {
  const query = args.query.trim();
  const type = ["all", "movies", "audio", "texts", "image"].includes(
    args.media_type
  ) ? args.media_type : "movies";

  const limit = Math.min(
    Math.max(Number(args.limit) || 8, 1),
    15
  );

  const phrases = expandSearchTerms(query);
  const candidates = new Map();

  for (const phrase of phrases) {
    const url = new URL("https://archive.org/advancedsearch.php");

    let search = `("${phrase.replace(/["\\]/g, "")}")`;

    if (type !== "all") {
      search = `mediatype:${type} AND ${search}`;
    }

    url.search = new URLSearchParams({
      q: search,
      "fl[]": "identifier,title,description,creator,date,year,mediatype,subject,licenseurl,rights,downloads",
      rows: String(limit * 3),
      output: "json",
      "sort[]": "downloads desc"
    });

    try {
      const data = await getJson(url.toString());

      for (const item of data.response?.docs || []) {
        if (item.identifier) {
          candidates.set(item.identifier, item);
        }
      }
    } catch (error) {
      // Continue with other search variations.
    }
  }

  const ranked = [...candidates.values()]
    .map(item => ({
      item,
      relevance: score(
        query,
        `${item.title || ""} ${clean(item.description || "")} ${
          Array.isArray(item.subject)
            ? item.subject.join(" ")
            : item.subject || ""
        } ${item.creator || ""}`
      )
    }))
    .filter(item => item.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, limit * 2);

  const results = await Promise.all(
    ranked.map(async ({ item }) => {
      try {
        return await archiveItem(item, query, type);
      } catch (error) {
        return {
          identifier: item.identifier,
          title: clean(item.title || item.identifier),
          source_url:
            `https://archive.org/details/${encodeURIComponent(item.identifier)}`,
          license: item.licenseurl || item.rights || "Not specified",
          commercial_use: "unknown",
          rights_note: "Metadata could not be retrieved. Verify the source page.",
          files: [],
          metadata_error: error.message,
          relevance_score: score(query, item.title || "")
        };
      }
    })
  );

  results.sort(
    (a, b) => b.relevance_score - a.relevance_score
  );

  return {
    source: "Internet Archive",
    query,
    media_type: type,
    result_count: Math.min(results.length, limit),
    results: results.slice(0, limit),
    note: "Relevance is estimated from titles, descriptions and subjects. User-supplied license metadata is not independently verified."
  };
}

// MCP

async function callTool(name, args) {
  if (
    !args ||
    typeof args.query !== "string" ||
    args.query.trim().length < 2
  ) {
    throw new Error("Search query must contain at least 2 characters.");
  }

  if (args.query.length > 300) {
    throw new Error("Search query is too long.");
  }

  switch (name) {
    case "search_poly_haven":
      return searchPolyHaven(args);

    case "search_wikimedia_commons":
      return searchWikimedia(args);

    case "search_internet_archive":
      return searchArchive(args);

    default:
      throw new Error("Unknown tool: " + name);
  }
}

function mcpResult(id, result) {
  return {
    jsonrpc: "2.0",
    id,
    result
  };
}

async function handleMcp(request) {
  let body;

  try {
    body = await request.json();
  } catch {
    return json({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32700,
        message: "Invalid JSON"
      }
    });
  }

  const { id, method, params = {} } = body;

  if (
    method === "notifications/initialized" ||
    method?.startsWith("notifications/")
  ) {
    return new Response(null, {
      status: 202,
      headers: CORS_HEADERS
    });
  }

  if (method === "initialize") {
    return json(mcpResult(id, {
      protocolVersion: "2025-03-26",
      capabilities: {
        tools: {
          listChanged: false
        }
      },
      serverInfo: {
        name: "documentary-assets-mcp",
        version: VERSION
      }
    }));
  }

  if (method === "ping") {
    return json(mcpResult(id, {}));
  }

  if (method === "tools/list") {
    return json(mcpResult(id, {
      tools: TOOLS
    }));
  }

  if (method === "tools/call") {
    try {
      const result = await callTool(
        params.name,
        params.arguments || {}
      );

      return json(mcpResult(id, {
        content: [{
          type: "text",
          text: JSON.stringify(result, null, 2)
        }],
        isError: false
      }));
    } catch (error) {
      return json(mcpResult(id, {
        content: [{
          type: "text",
          text: `Tool error: ${error.message}`
        }],
        isError: true
      }));
    }
  }

  return json({
    jsonrpc: "2.0",
    id: id ?? null,
    error: {
      code: -32601,
      message: `Method not found: ${method}`
    }
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: CORS_HEADERS
      });
    }

    if (url.pathname === "/" && request.method === "GET") {
      return json({
        name: "Documentary Assets MCP",
        version: VERSION,
        status: "running",
        endpoint: "/mcp",
        tools: TOOLS.map(tool => tool.name)
      });
    }

    if (url.pathname === "/mcp" && request.method === "POST") {
      return handleMcp(request);
    }

    return json({
      error: "Not found"
    }, 404);
  }
};
