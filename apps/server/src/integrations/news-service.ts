import type { NewsFeedSnapshot, NewsItem, NewsScope } from '@companion/contracts';
import crypto from 'node:crypto';
import type { AppConfig } from '../config.js';
import type { CompanionStore } from '../db/store.js';
import { readBoundedText } from './llm-client.js';

interface RssSource {
  name: string;
  url: string;
  scope: NewsScope;
}

const RSS_SOURCES: RssSource[] = [
  {
    name: 'Бумага (СПб)',
    url: 'https://paperpaper.io/feed/',
    scope: 'city',
  },
  {
    name: 'Деловой Петербург',
    url: 'https://www.dp.ru/exportnews.xml',
    scope: 'city',
  },
  {
    name: 'Google News · СПб',
    url: 'https://news.google.com/rss/search?q=%D0%A1%D0%B0%D0%BD%D0%BA%D1%82-%D0%9F%D0%B5%D1%82%D0%B5%D1%80%D0%B1%D1%83%D1%80%D0%B3+%D0%B3%D0%BE%D1%80%D0%BE%D0%B4&hl=ru&gl=RU&ceid=RU:ru',
    scope: 'city',
  },
  {
    name: 'ТАСС (Россия)',
    url: 'https://tass.ru/rss/v2.xml',
    scope: 'country',
  },
];

const MAX_RSS_BYTES = 512 * 1024;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeOnce(input: string): string {
  return input.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/gu, (match, hex, dec, name) => {
    if (hex) {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }
    if (dec) {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }
    if (name) {
      return NAMED_ENTITIES[name.toLowerCase()] ?? match;
    }
    return match;
  });
}

export function decodeXmlEntities(input: string): string {
  const withoutCdata = input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gu, '$1');
  // Decode up to two layers (handles RSS feeds that escape HTML inside descriptions), then strip tags
  const decoded = decodeOnce(decodeOnce(withoutCdata));
  return decoded
    .replace(/<[^>]*>?/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function extractTag(block: string, tagName: string): string {
  const open = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'iu');
  const match = block.match(open);
  return match?.[1] ? decodeXmlEntities(match[1]) : '';
}

export function parseRssItems(
  xml: string,
  source: RssSource,
  nowIso: string,
  limit = 5,
): NewsItem[] {
  const items: NewsItem[] = [];
  const parts = xml.split(/<item(?:\s[^>]*)?>/iu).slice(1);

  for (const rawPart of parts) {
    if (items.length >= limit) break;
    const itemBlock = rawPart.split(/<\/item>/iu)[0] ?? '';
    const title = extractTag(itemBlock, 'title');
    const link = extractTag(itemBlock, 'link');
    const description = extractTag(itemBlock, 'description');
    const pubDateRaw = extractTag(itemBlock, 'pubDate');

    if (!title || !link) continue;
    let validUrl: string;
    try {
      const parsedUrl = new URL(link);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') continue;
      validUrl = parsedUrl.toString();
    } catch {
      continue;
    }

    const parsedDate = pubDateRaw ? new Date(pubDateRaw) : new Date(nowIso);
    const publishedAt = Number.isNaN(parsedDate.getTime()) ? nowIso : parsedDate.toISOString();
    const summary =
      description.length >= 16
        ? description.slice(0, 260)
        : `Материал из ленты «${source.name}». Откройте первоисточник, чтобы проверить детали.`;

    const hash = crypto.createHash('sha256').update(validUrl).digest('hex').slice(0, 12);
    items.push({
      id: `news-${hash}`,
      title: title.slice(0, 180),
      summary,
      sourceName: source.name,
      url: validUrl,
      scope: source.scope,
      publishedAt,
      fetchedAt: nowIso,
      origin: 'live_rss',
      verified: true,
    });
  }

  return items;
}

/**
 * Offline fallback sample news. Explicitly marked `verified: false` and `origin: 'sample_fallback'`
 * so demo examples are never mislabeled as live verified press.
 */
export function createSampleFallbackNews(nowIso: string): NewsItem[] {
  const baseDate = new Date(nowIso);
  const hoursAgo = (h: number) => new Date(baseDate.getTime() - h * 3600_000).toISOString();

  return [
    {
      id: 'news-sample-spb-1',
      title: 'В Петербурге обновили график навигации и вечерней подсветки мостов на Неве',
      summary:
        'Городские службы опубликовали актуальное расписание разводки мостов и сезонной подсветки набережных в центре города.',
      sourceName: 'Городская хроника СПб (офлайн-пример)',
      url: 'https://paperpaper.io/',
      scope: 'city',
      publishedAt: hoursAgo(2),
      fetchedAt: nowIso,
      origin: 'sample_fallback',
      verified: false,
    },
    {
      id: 'news-sample-spb-2',
      title: 'На Петроградской стороне открыли отреставрированный двор-сад с читальной зоной',
      summary:
        'После реставрации фасадов открылся камерный общественный двор с деревянными скамейками и программой лекций о городской архитектуре.',
      sourceName: 'Петербургский гид (офлайн-пример)',
      url: 'https://www.dp.ru/',
      scope: 'city',
      publishedAt: hoursAgo(5),
      fetchedAt: nowIso,
      origin: 'sample_fallback',
      verified: false,
    },
    {
      id: 'news-sample-ru-1',
      title: 'Российские музеи и независимые площадки объявили программу сезонных выставок звука и дизайна',
      summary:
        'В афишу вошли экспозиции промышленного дизайна, аналоговой акустики и архивной фотографии в Петербурге и Москве.',
      sourceName: 'ТАСС · Культура (офлайн-пример)',
      url: 'https://tass.ru/kultura',
      scope: 'country',
      publishedAt: hoursAgo(7),
      fetchedAt: nowIso,
      origin: 'sample_fallback',
      verified: false,
    },
  ];
}

export class NewsService {
  private inflightRefresh: Promise<NewsFeedSnapshot> | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly store: CompanionStore,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async getSnapshot(forceRefresh = false): Promise<NewsFeedSnapshot> {
    const now = Date.now();
    const cached = this.store.listNews();

    if (!forceRefresh && cached.length > 0) {
      const newestFetch = Date.parse(cached[0]!.fetchedAt);
      if (!Number.isNaN(newestFetch) && now - newestFetch < this.config.NEWS_CACHE_TTL_MS) {
        const isSampleOnly = cached.every((item) => item.origin === 'sample_fallback');
        const resolvedOrigin = isSampleOnly ? 'sample_fallback' : 'cached_rss';
        return {
          items: cached.map((item) => ({
            ...item,
            origin: item.origin === 'live_rss' ? 'cached_rss' : item.origin,
            verified: item.origin !== 'sample_fallback',
          })),
          origin: resolvedOrigin,
          city: 'Санкт-Петербург',
          country: 'Россия',
          fetchedAt: cached[0]!.fetchedAt,
          warning: isSampleOnly
            ? 'Показаны резервные примеры новостей (внешние RSS-ленты сейчас недоступны или отключены).'
            : null,
        };
      }
    }

    if (this.inflightRefresh) {
      return this.inflightRefresh;
    }

    this.inflightRefresh = this.performRefresh(cached).finally(() => {
      this.inflightRefresh = null;
    });
    return this.inflightRefresh;
  }

  private async performRefresh(cached: NewsItem[]): Promise<NewsFeedSnapshot> {
    const nowIso = new Date().toISOString();

    if (this.config.NEWS_OFFLINE_ONLY) {
      const samples = createSampleFallbackNews(nowIso);
      this.store.replaceNews(samples);
      return {
        items: samples,
        origin: 'sample_fallback',
        city: 'Санкт-Петербург',
        country: 'Россия',
        fetchedAt: nowIso,
        warning: 'Режим NEWS_OFFLINE_ONLY: показаны резервные примеры. Задайте NEWS_OFFLINE_ONLY=false для живых RSS.',
      };
    }

    const settled = await Promise.allSettled(
      RSS_SOURCES.map((src) => this.fetchSource(src, nowIso)),
    );

    const freshItems: NewsItem[] = [];
    for (let i = 0; i < settled.length; i += 1) {
      const result = settled[i]!;
      if (result.status === 'fulfilled') {
        freshItems.push(...result.value);
      } else {
        console.warn(
          `[news-service] RSS source failed (${RSS_SOURCES[i]!.name}):`,
          result.reason instanceof Error ? result.reason.message : String(result.reason),
        );
      }
    }

    // Deduplicate by BOTH id (URL hash) AND normalized title to prevent SQLite PK collisions
    const seenIds = new Set<string>();
    const seenTitles = new Set<string>();
    const unique: NewsItem[] = [];
    for (const item of freshItems) {
      const titleKey = item.title.toLowerCase();
      if (seenIds.has(item.id) || seenTitles.has(titleKey)) continue;
      seenIds.add(item.id);
      seenTitles.add(titleKey);
      unique.push(item);
    }

    const cityItems = unique.filter((i) => i.scope === 'city').slice(0, 5);
    const countryItems = unique.filter((i) => i.scope === 'country').slice(0, 3);
    const combined = [...cityItems, ...countryItems];

    if (combined.length > 0) {
      this.store.replaceNews(combined);
      return {
        items: combined,
        origin: 'live_rss',
        city: 'Санкт-Петербург',
        country: 'Россия',
        fetchedAt: nowIso,
        warning: null,
      };
    }

    // Only reuse cached RSS if cached items actually came from real RSS (never promote sample_fallback to cached_rss!)
    const realCached = cached.filter((i) => i.origin !== 'sample_fallback');
    if (realCached.length > 0) {
      return {
        items: realCached.map((i) => ({ ...i, origin: 'cached_rss', verified: true })),
        origin: 'cached_rss',
        city: 'Санкт-Петербург',
        country: 'Россия',
        fetchedAt: realCached[0]!.fetchedAt,
        warning: 'Не удалось обновить живые RSS-ленты — показан сохранённый локальный кеш.',
      };
    }

    const samples = createSampleFallbackNews(nowIso);
    this.store.replaceNews(samples);
    return {
      items: samples,
      origin: 'sample_fallback',
      city: 'Санкт-Петербург',
      country: 'Россия',
      fetchedAt: nowIso,
      warning: 'Внешние новостные ленты временно недоступны — показаны резервные примеры данных.',
    };
  }

  private async fetchSource(source: RssSource, nowIso: string): Promise<NewsItem[]> {
    const response = await this.fetcher(source.url, {
      method: 'GET',
      headers: {
        'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) LivingCompanion/1.0',
        accept: 'application/rss+xml, application/xml, text/xml',
      },
      signal: AbortSignal.timeout(this.config.NEWS_FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`RSS HTTP ${response.status} for ${source.name}`);
    }

    const xml = await readBoundedText(response, MAX_RSS_BYTES);
    return parseRssItems(xml, source, nowIso, source.scope === 'city' ? 4 : 3);
  }
}
