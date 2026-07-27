import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

/** 供搜索页离线/备用：标题、摘要、专题、关键词等，不做全文分词。
 *  只索引公开内容：posts 与 notes。作品集与 gated 严格排除。 */
export const GET: APIRoute = async () => {
  const posts = (await getCollection("posts")).filter((p) => !p.data.draft);
  const notes = (await getCollection("notes")).filter((n) => !n.data.draft);

  const items = [
    ...posts.map((p) => {
      const parts = [
        p.data.title,
        p.data.description ?? "",
        p.data.series ?? "",
        ...(p.data.keywords ?? []),
        ...(p.data.tags ?? [])
      ];
      return {
        kind: "post" as const,
        title: p.data.title,
        description: p.data.description ?? "",
        url: `/posts/${p.slug}`,
        haystack: parts.join("\n").toLowerCase()
      };
    }),
    ...notes.map((n) => {
      const parts = [
        n.data.title,
        n.data.description ?? "",
        n.data.subject,
        ...(n.data.tags ?? [])
      ];
      return {
        kind: "note" as const,
        title: n.data.title,
        description: n.data.description ?? "",
        url: `/notes/${n.slug}`,
        haystack: parts.join("\n").toLowerCase()
      };
    })
  ];

  return new Response(JSON.stringify({ items }), {
    headers: {
      "Content-Type": "application/json; charset=utf-8"
    }
  });
};
