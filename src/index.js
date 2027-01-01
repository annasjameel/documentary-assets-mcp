
const TOOLS = [
  {
    name: "search_poly_haven",
    description: "Search Poly Haven CC0 3D models, textures and HDRIs. Returns matching assets and direct download URLs where available.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        asset_type: {
          type: "string",
          enum: ["all", "models", "textures", "hdris"]
        },
        limit: { type: "number" }
      },
      required: ["query"]
    }
  },
  {
    name: "search_wikimedia_commons",
    description: "Search historical photographs, maps, illustrations and media on Wikimedia Commons. Returns thumbnails, original image URLs, source pages and license metadata.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number" }
      },
      required: ["query"]
    }
  },
  {
    name: "search_internet_archive",
    description: "Search historical films, videos, audio and images on Internet Archive. Returns item metadata and direct downloadable file URLs where available.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        media_type: {
          type: "string",
          enum: ["all", "movies", "audio", "texts", "image"]
        },
        limit: { type: "number" }
      },
      required: ["query"]
    }
  }
];

const HEADERS = {
  "Content-Type": "application/json"
};

const USER_AGENT =
  "DocumentaryAssetsMCP/1.1 (https://documentary-assets-mcp.annasjlu.workers.dev; documentary research asset search)";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: HEADERS
  });
}

function limitValue(value) {
  return Math.max(1, Math.min(10, Number(value) || 5));
}

function clean(value) {
  if (typeof value !== "string") return "";
  return value.replace(/<[^>]*>/g, "").trim();
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      "Accept": "application/json"
    }
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(
      `HTTP ${response.status}: ${detail.slice(0, 400)}`
    );
  }

  const data = await response.json();

  if (data.error) {
    throw new Error(
      data.error.info || data.error.code || "API error"
    );
  }

  return data;
}

function searchScore(text, query) {
  const normalized = String(text || "").toLowerCase();
  const words = query.toLowerCase()
    .split(/[\s,]+/)
    .filter(word => word.length > 1);

  return words.reduce(
    (score, word) => score + (normalized.includes(word) ? 1 : 0),
    0
  );
}

// POLY HAVEN

function flattenFiles(tree, path = "", output = []) {
  if (!tree || typeof tree !== "object") return output;

  if (typeof tree.url === "string") {
    output.push({
      path,
      url: tree.url,
      size: tree.size || null,
      md5: tree.md5 || null
    });
    return output;
  }

  for (const [key, value] of Object.entries(tree)) {
    flattenFiles(
      value,
      path ? `${path}/${key}` : key,
      output
    );
  }

  return output;
}

async function searchPolyHaven(args) {
  const type = args.asset_type || "all";
  const query = args.query.toLowerCase();

  const url = new URL("https://api.polyhaven.com/assets");

  if (type !== "all") {
    url.searchParams.set("type", type);
  }

  const data = await getJson(url.toString());

  const matches = Object.entries(data)
    .map(([id, item]) => {
      const searchable = [
        id,
        item.name,
        item.description,
        item.category,
        ...(item.tags || [])
      ].join(" ");

      return {
        id,
        item,
        score: searchScore(searchable, query)
      };
    })
    .filter(result => result.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limitValue(args.limit));

  const results = await Promise.all(
    matches.map(async ({ id, item, score }) => {
      let files = [];

      try {
        const fileData = await getJson(
          `https://api.polyhaven.com/files/${encodeURIComponent(id)}`
        );

        files = flattenFiles(fileData);

        files.sort((a, b) => {
          const scoreFile = path => {
            const p = path.toLowerCase();
            return (
              (p.includes("2k") ? 3 : 0) +
              (p.includes("1k") ? 2 : 0) +
              (p.includes("blend") ? 2 : 0)
            );
          };

          return scoreFile(b.path) - scoreFile(a.path);
        });
      } catch (error) {
        files = [];
      }

      return {
        id,
        name: item.name || id,
        description: item.description || "",
        category: item.category || "",
        tags: item.tags || [],
        match_score: score,
        preview_url: `https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?width=512`,
        source_page: `https://polyhaven.com/a/${id}`,
        download_files: files.slice(0, 5),
        license: "CC0",
        commercial_use: true,
        attribution_note: "Credit Poly Haven as the asset source when using its API."
      };
    })
  );

  return {
    source: "Poly Haven",
    result_count: results.length,
    results,
    note: "Poly Haven specializes in 3D assets, not historical Egyptian photographs."
  };
}

// WIKIMEDIA COMMONS

async function searchWikimedia(args) {
  const limit = limitValue(args.limit);

  const searchUrl = new URL(
    "https://commons.wikimedia.org/w/api.php"
  );

  searchUrl.search = new URLSearchParams({
    action: "query",
    list: "search",
    srsearch: args.query,
    srnamespace: "6",
    srlimit: String(limit),
    format: "json",
    formatversion: "2"
  });

  const searchData = await getJson(searchUrl.toString());

  const pages = searchData.query?.search || [];

  if (!pages.length) {
    return {
      source: "Wikimedia Commons",
      result_count: 0,
      results: [],
      message: "No matching files found.",
      search_query: args.query
    };
  }

  const titles = pages.map(page => page.title);

  const detailUrl = new URL(
    "https://commons.wikimedia.org/w/api.php"
  );

  detailUrl.search = new URLSearchParams({
    action: "query",
    prop: "imageinfo",
    titles: titles.join("|"),
    iiprop: "url|extmetadata",
    iiurlwidth: "1200",
    format: "json",
    formatversion: "2"
  });

  const detailData = await getJson(detailUrl.toString());

  const results = (detailData.query?.pages || []).map(page => {
    const info = page.imageinfo?.[0] || {};
    const meta = info.extmetadata || {};

    const license = clean(meta.LicenseShortName?.value) ||
      "Not specified";

    return {
      title: page.title,
      description: clean(meta.ImageDescription?.value),
      thumbnail_url: info.thumburl || info.url || "",
      original_url: info.url || "",
      source_page: info.descriptionurl ||
        `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
      author: clean(meta.Artist?.value),
      credit: clean(meta.Credit?.value),
      license,
      license_url: clean(meta.LicenseUrl?.value),
      attribution_required: !/CC0|Public domain/i.test(license),
      commercial_use: /CC0|CC BY|Public domain|Public Domain/i.test(license),
      width: info.width || null,
      height: info.height || null,
      mime_type: info.mime || ""
    };
  });

  return {
    source: "Wikimedia Commons",
    result_count: results.length,
    results,
    note: "Verify the original file page for licensing, attribution and reuse conditions."
  };
}

// INTERNET ARCHIVE

function chooseArchiveFile(files, mediaType) {
  const available = (files || []).filter(file =>
    file.name &&
    !file.name.startsWith("__") &&
    !file.private &&
    !file.name.endsWith(".xml")
  );

  const preferences = {
    movies: ["mp4", "mpeg4", "mkv", "ogv"],
    audio: ["mp3", "ogg", "flac", "wav"],
    image: ["jpg", "jpeg", "png", "tif"],
    texts: ["pdf", "epub"],
    all: ["mp4", "mpeg4", "jpg", "jpeg", "mp3", "pdf"]
  };

  const preferred = preferences[mediaType] || preferences.all;

  available.sort((a, b) => {
    const aName = a.name.toLowerCase();
    const bName = b.name.toLowerCase();

    const aScore = preferred.findIndex(ext =>
      aName.endsWith("." + ext)
    );

    const bScore = preferred.findIndex(ext =>
      bName.endsWith("." + ext)
    );

    return (
      (aScore === -1 ? 999 : aScore) -
      (bScore === -1 ? 999 : bScore)
    );
  });

  return available.slice(0, 5).map(file => ({
    filename: file.name,
    format: file.format || "",
    size_bytes: Number(file.size) || null,
    download_url:
      `https://archive.org/download/${encodeURIComponent(file.identifier || "")}/${file.name.split("/").map(encodeURIComponent).join("/")}`
  }));
}

async function getArchiveItem(item, mediaType) {
  const identifier = item.identifier;

  try {
    const metadata = await getJson(
      `https://archive.org/metadata/${encodeURIComponent(identifier)}`
    );

    const files = (metadata.files || []).map(file => ({
      ...file,
      identifier
    }));

    return {
      title: item.title || metadata.metadata?.title || "",
      identifier,
      media_type: item.mediatype,
      year: item.year || metadata.metadata?.year || "",
      creator: item.creator || "",
      description: item.description || "",
      source_page: `https://archive.org/details/${encodeURIComponent(identifier)}`,
      preview_url: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
      license: item.licenseurl ||
        metadata.metadata?.licenseurl ||
        "Not specified",
      download_files: chooseArchiveFile(files, mediaType)
    };
  } catch (error) {
    return {
      title: item.title || "",
      identifier,
      source_page: `https://archive.org/details/${encodeURIComponent(identifier)}`,
      download_files: [],
      metadata_error: error.message
    };
  }
}

async function searchArchive(args) {
  const type = args.media_type || "all";

  const url = new URL(
    "https://archive.org/advancedsearch.php"
  );

  let query = args.query;

  if (type !== "all") {
    query += ` AND mediatype:${type}`;
  }

  url.search = new URLSearchParams({
    q: query,
    fl: "identifier,title,mediatype,year,creator,description,licenseurl",
    rows: String(limitValue(args.limit)),
    output: "json"
  });

  const data = await getJson(url.toString());

  const items = data.response?.docs || [];

  const results = await Promise.all(
    items.map(item => getArchiveItem(item, type))
  );

  return {
    source: "Internet Archive",
    result_count: results.length,
    results,
    note: "Check each item's rights statement and individual file license before commercial reuse."
  };
}

// TOOL EXECUTION

async function callTool(name, args) {
  if (
    typeof args.query !== "string" ||
    args.query.trim().length < 2
  ) {
    throw new Error("Enter a search query of at least 2 characters.");
  }

  if (args.query.length > 300) {
    throw new Error("Search query is too long.");
  }

  switch (name) {
    case "search_poly_haven":
      return await searchPolyHaven(args);

    case "search_wikimedia_commons":
      return await searchWikimedia(args);

    case "search_internet_archive":
      return await searchArchive(args);

    default:
      throw new Error("Unknown tool: " + name);
  }
}

// MCP SERVER

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...HEADERS,
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
          "Access-Control-Allow-Headers":
            "Content-Type, Mcp-Session-Id, Mcp-Protocol-Version"
        }
      });
    }

    if (
      url.pathname === "/" ||
      url.pathname === "/health"
    ) {
      return json({
        name: "Documentary Assets MCP",
        status: "running",
        version: "1.1.0",
        endpoint: "/mcp",
        tools: TOOLS.map(tool => tool.name)
      });
    }

    if (url.pathname !== "/mcp" || request.method !== "POST") {
      return json({ error: "Use POST /mcp" }, 404);
    }

    let id = null;

    try {
      const body = await request.json();

      id = body.id ?? null;

      const { method, params = {} } = body;

      if (method === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }

      if (method === "initialize") {
        return json({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: {
              tools: { listChanged: false }
            },
            serverInfo: {
              name: "documentary-assets-mcp",
              version: "1.1.0"
            }
          }
        });
      }

      if (method === "ping") {
        return json({
          jsonrpc: "2.0",
          id,
          result: {}
        });
      }

      if (method === "tools/list") {
        return json({
          jsonrpc: "2.0",
          id,
          result: { tools: TOOLS }
        });
      }

      if (method === "tools/call") {
        try {
          const result = await callTool(
            params.name,
            params.arguments || {}
          );

          return json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{
                type: "text",
                text: JSON.stringify(result, null, 2)
              }],
              isError: false
            }
          });
        } catch (error) {
          return json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{
                type: "text",
                text: `Tool error: ${error.message}`
              }],
              isError: true
            }
          });
        }
      }

      return json({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32601,
          message: "Method not found: " + method
        }
      });
    } catch (error) {
      return json({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32603,
          message: error.message || "Internal error"
        }
      });
    }
  }
};
