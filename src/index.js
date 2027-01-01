
const TOOLS = [
  {
    name: "search_poly_haven",
    description: "Search free CC0 3D models, textures and HDRIs from Poly Haven.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Asset search term" },
        limit: { type: "number", description: "Maximum results, up to 10" }
      },
      required: ["query"]
    }
  },
  {
    name: "search_wikimedia_commons",
    description: "Search historical images, maps and media on Wikimedia Commons, including source and license details.",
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
    description: "Search archival films, audio, images and historical records on Internet Archive.",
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

const headers = {
  "Content-Type": "application/json"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers
  });
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "DocumentaryAssetsMCP/1.0"
    }
  });

  if (!response.ok) {
    throw new Error("Source returned HTTP " + response.status);
  }

  return response.json();
}

function limitValue(value) {
  return Math.max(1, Math.min(10, Number(value) || 5));
}

async function searchPolyHaven(args) {
  const data = await getJson(
    "https://api.polyhaven.com/assets?type=models"
  );

  const query = args.query.toLowerCase();

  const results = Object.entries(data)
    .filter(([id, item]) =>
      [id, item.name, item.description, ...(item.tags || [])]
        .join(" ")
        .toLowerCase()
        .includes(query)
    )
    .slice(0, limitValue(args.limit))
    .map(([id, item]) => ({
      name: item.name || id,
      description: item.description || "",
      tags: item.tags || [],
      url: "https://polyhaven.com/a/" + id,
      license: "CC0"
    }));

  return { source: "Poly Haven", results };
}

async function searchWikimedia(args) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");

  url.search = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: args.query,
    gsrnamespace: "6",
    gsrlimit: String(limitValue(args.limit)),
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    iiurlwidth: "1000",
    format: "json",
    formatversion: "2"
  });

  const data = await getJson(url.toString());

  const results = (data.query?.pages || []).map(page => {
    const info = page.imageinfo?.[0] || {};
    const meta = info.extmetadata || {};

    return {
      title: page.title,
      image_url: info.thumburl || info.url || "",
      original_url: info.url || "",
      source_page: info.descriptionurl || "",
      author: meta.Artist?.value || "",
      license: meta.LicenseShortName?.value || "Check source page",
      license_url: meta.LicenseUrl?.value || ""
    };
  });

  return {
    source: "Wikimedia Commons",
    results,
    note: "Check individual file licenses and attribution requirements."
  };
}

async function searchArchive(args) {
  const url = new URL("https://archive.org/advancedsearch.php");

  let query = args.query;
  const type = args.media_type || "all";

  if (type !== "all") {
    query += " AND mediatype:" + type;
  }

  url.search = new URLSearchParams({
    q: query,
    fl: "identifier,title,mediatype,year,creator,description,licenseurl",
    rows: String(limitValue(args.limit)),
    output: "json"
  });

  const data = await getJson(url.toString());

  const results = (data.response?.docs || []).map(item => ({
    title: item.title || "",
    identifier: item.identifier,
    media_type: item.mediatype,
    year: item.year || "",
    creator: item.creator || "",
    license: item.licenseurl || "Not specified",
    source_page: "https://archive.org/details/" + item.identifier
  }));

  return {
    source: "Internet Archive",
    results,
    note: "Check individual item rights before reuse."
  };
}

async function callTool(name, args) {
  if (typeof args.query !== "string" || args.query.length < 2) {
    throw new Error("Please provide a search query of at least 2 characters.");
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

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Mcp-Session-Id, Mcp-Protocol-Version"
        }
      });
    }

    if (url.pathname === "/health" || url.pathname === "/") {
      return json({
        name: "Documentary Assets MCP",
        status: "running",
        endpoint: "/mcp",
        tools: TOOLS.map(t => t.name)
      });
    }

    if (url.pathname !== "/mcp" || request.method !== "POST") {
      return json({ error: "Use POST /mcp" }, 404);
    }

    try {
      const body = await request.json();
      const { id, method, params = {} } = body;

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
              version: "1.0.0"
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
      }

      return json({
        jsonrpc: "2.0",
        id: id ?? null,
        error: {
          code: -32601,
          message: "Method not found: " + method
        }
      });
    } catch (error) {
      return json({
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32603,
          message: error.message || "Internal error"
        }
      }, 200);
    }
  }
};
