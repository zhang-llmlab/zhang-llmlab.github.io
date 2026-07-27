import rss from "@astrojs/rss";
import { getCollection } from "astro:content";
import { SITE } from "../site.config";

export async function GET(context: { site: URL }) {
  const posts = (await getCollection("posts"))
    .filter((item) => !item.data.draft)
    .map((post) => ({
      title: post.data.title,
      description: post.data.description,
      pubDate: post.data.pubDate,
      link: `/posts/${post.slug}/`
    }));

  const notes = (await getCollection("notes"))
    .filter((item) => !item.data.draft)
    .map((note) => ({
      title: `[笔记] ${note.data.title}`,
      description: note.data.description,
      pubDate: note.data.pubDate,
      link: `/notes/${note.slug}/`
    }));

  const items = [...posts, ...notes].sort(
    (a, b) => b.pubDate.valueOf() - a.pubDate.valueOf()
  );

  return rss({
    title: SITE.title,
    description: SITE.description,
    site: context.site,
    items,
    customData: `<language>zh-cn</language>`
  });
}
