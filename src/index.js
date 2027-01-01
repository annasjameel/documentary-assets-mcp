export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return Response.json({
        name: "Documentary Assets MCP",
        status: "running",
        libraries: [
          "Poly Haven",
          "Wikimedia Commons",
          "Internet Archive"
        ]
      });
    }

    return new Response("Not found", { status: 404 });
  }
};
