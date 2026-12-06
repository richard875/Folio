export type ArticleImage = { alt: string; src: string };

export type ArticleResult = {
  title: string;
  author: string;
  published: string;
  originalUrl: string;
  text: string;
  markdown: string;
  images: ArticleImage[];
  partial: boolean;
  /** The actual URL that was fetched (may differ from originalUrl for redirected sources like archive.is/newest). */
  sourceUrl?: string;
  /** Title supplied by the feed (save-batch), when available. */
  feedTitle?: string;
  /** Publication date supplied by the feed (save-batch), preferred over extraction when present. */
  feedPublishedAt?: string;
  /** Article update date from article:modified_time, when available. */
  updated?: string;
  /** ISO timestamp when the article was retrieved/saved. */
  retrieved?: string;
};
