import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";

const USER_AGENT =
  "DocumentaryAssetsMCP/1.0 (https://github.com/annasjameel/documentary-assets-mcp; documentary research)";

function clean(value) {
  if (typeof value !== "string") return "";
  return value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

async function getJson(url, headers = {}) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      "Api-User-Agent": USER_AGENT,
      ...headers
    }
  });

  if (!response.ok) {
    throw new Error(`Source returned HTTP ${response.status}`);
  }

  return response.json();
}

const handler = createMcpHandler(() => {
  const server = new McpServer({
    name: "documentary-assets-mcp",
    version: "1.0.0"
  });

  // 1. POLY HAVEN — free CC0 3D models
  server.registerTool(
    "search_poly_haven",
    {
      description:
        "Search Poly Haven's free CC0 3D models. Returns asset names, descriptions, tags and source pages.",
      inputSchema: z.object({
        query: z.string().min(2).describe("What 3D model to search for"),
        limit: z.number().int().min(1).max(10).optional()
      })
    },
    async ({ query, limit = 5 }) => {
      const data = await getJson(
        "https://api.polyhaven.com/assets?type=models"
      );

      const q = query.toLowerCase();
      const matches = Object.entries(data)
        .map(([id, item]) => ({ id, ...item }))
        .filter(item => {
          const searchable = [
            item.name,
            item.description,
            item.category,
            ...(item.tags || [])
          ].join(" ").toLowerCase();

          return searchable.includes(q);
        })
        .slice(0, limit)
        .map(item => ({
          name: item.name,
          description: item.description || "",
          category: item.category || "",
          tags: item.tags || [],
          source: `https://polyhaven.com/a/${item.id}`,
          license: "CC0"
        }));

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            source: "Poly Haven",
            results: matches,
            note: "Poly Haven assets are CC0. Credit the live API as Powered by Poly Haven."
          }, null, 2)
        }]
      };
    }
  );

  // 2. WIKIMEDIA COMMONS — historical images and media
  server.registerTool(
    "search_wikimedia_commons",
    {
      description:
        "Search Wikimedia Commons for historical photographs and other media. Returns file URLs, description pages, author and license information when available.",
      inputSchema: z.object({
        query: z.string().min(2).describe("Subject, person, place or historical event"),
        limit: z.number().int().min(1).max(10).optional()
      })
    },
    async ({ query, limit = 5 }) => {
      const url = new URL("https://commons.wikimedia.org/w/api.php");

      url.search = new URLSearchParams({
        action: "query",
        generator: "search",
        gsrsearch: query,
        gsrnamespace: "6",
        gsrlimit: String(limit),
        prop: "imageinfo",
        iiprop: "url|extmetadata",
        iiurlwidth: "1000",
        format: "json",
        formatversion: "2"
      }).toString();

      const data = await getJson(url.toString());
      const pages = data.query?.pages || [];

      const results = pages.map(page => {
        const info = page.imageinfo?.[0] || {};
        const meta = info.extmetadata || {};

        return {
          title: page.title || "",
          image_url: info.thumburl || info.url || "",
          original_file_url: info.url || "",
          source_page: info.descriptionurl || "",
          author: clean(meta.Artist?.value || ""),
          credit: clean(meta.Credit?.value || ""),
          license: clean(
            meta.LicenseShortName?.value ||
            meta.UsageTerms?.value ||
            "Check the source page"
          )
        };
      });

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            source: "Wikimedia Commons",
            results,
            note: "Check each file's source page for license terms, attribution and any restrictions before using it."
          }, null, 2)
        }]
      };
    }
  );

  // 3. INTERNET ARCHIVE — archival films, audio and records
  server.registerTool(
    "search_internet_archive",
    {
      description:
        "Search Internet Archive for archival films, audio, images and other records. Returns item pages and any available license metadata.",
      inputSchema: z.object({
        query: z.string().min(2).describe("Historical subject, event, place or topic"),
        media_type: z.enum(["all", "movies", "audio", "texts", "image"]).optional(),
        limit: z.number().int().min(1).max(10).optional()
      })
    },
    async ({ query, media_type = "all", limit = 5 }) => {
      const url = new URL("https://archive.org/advancedsearch.php");

      let searchQuery = query;
      if (media_type !== "all") {
        searchQuery += ` AND mediatype:${media_type}`;
      }

      url.search = new URLSearchParams({
        q: searchQuery,
        fl: [
          "identifier",
          "title",
          "mediatype",
          "year",
          "creator",
          "description",
          "licenseurl"
        ].join(","),
        rows: String(limit),
        page: "1",
        output: "json"
      }).toString();

      const data = await getJson(url.toString());
      const docs = data.response?.docs || [];

      const results = docs.map(item => ({
        title: item.title || "",
        identifier: item.identifier || "",
        media_type: item.mediatype || "",
        year: item.year || "",
        creator: item.creator || "",
        description: clean(
          Array.isArray(item.description)
            ? item.description.join(" ")
            : item.description || ""
        ),
        license: item.licenseurl || "Not specified in search metadata",
        source_page: item.identifier
          ? `https://archive.org/details/${item.identifier}`
          : ""
      }));

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            source: "Internet Archive",
            results,
            note: "Internet Archive contains items with different rights statuses. Check the individual item page and rights information before reuse."
          }, null, 2)
        }]
      };
    }
  );

  return server;
});

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({
        name: "Documentary Assets MCP",
        status: "running",
        endpoint: "/mcp",
        tools: [
          "search_poly_haven",
          "search_wikimedia_commons",
          "search_internet_archive"
        ]
      });
    }

    return handler.fetch(request);
  }
};
