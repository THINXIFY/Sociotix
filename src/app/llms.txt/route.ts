import { llmsTxt } from "@/lib/seo/llms";

/** /llms.txt (SEO-02): see lib/seo/llms.ts. */
export function GET() {
  return new Response(llmsTxt(), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
