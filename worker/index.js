/* The site is static files. This script only runs for /api/* (see wrangler.jsonc). */
import { handleBooking } from "./book.js";

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/book") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405, headers: { "Allow": "POST" } });
      }
      return handleBooking(request, env);
    }
    return new Response("Not found", { status: 404 });
  }
};
