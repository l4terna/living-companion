import type { NewsFeedSnapshot, NewsItem, NewsScope } from '@companion/contracts';
import crypto from 'node:crypto';
import type { AppConfig } from '../config.js';
import type { CompanionStore } from '../db/store.js';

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

function decodeXmlEntities(input: string): string {
  const unescaped = input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gu, '$1')
    .replace(/&amp;/gu, '&')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&#39;|&apos;/gu, "'")
    .replace(/&nbsp;/gu, ' ')
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/gu, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));

  return unescaped
    .replace(/<[^>]*>?/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function extractTag(block: string, tagName: string): string {
  const open = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'iu');
  const match = block.match(open);
  return match?.[1] ? decodeXmlEntities(match[1]) : '';
}

export function parseRssItems(xml: string, source: RssSource, nowIso: string, limit = 5): NewsItem[] {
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

    const hash = crypto.createHash('sha256').update(validUrl).digest('hex').slice(0, 10);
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

export function createSampleFallbackNews(nowIso: string): NewsItem[] {
  const baseDate = new Date(nowIso);
  const hoursAgo = (h: number) => new Date(baseDate.getTime() - h * 3600_000).toISOString();

  return [
    {
      id: 'news-sample-spb-1',
      title: 'В Петербурге обновили график навигации и вечерней подсветки мостов на Неве',
      summary:
        'Городские службы опубликовали актуальное расписание разводки мостов и сезонной подсветки набережных в центре города.',
      sourceName: 'Фонтанка.ру (демо-резерв)',
      url: 'https://www.fontanka.ru/',
      scope: 'city',
      publishedAt: hoursAgo(2),
      fetchedAt: nowIso,
      origin: 'sample_fallback',
      verified: true,
    },
    {
      id: 'news-sample-spb-2',
      title: 'На Петроградской стороне открыли отреставрированный двор-сад с читальной зоной',
      summary:
        'После реставрации фасадов открылся камерный общественный двор с деревянными скамейками и программой лекций о городской архитектуре.',
      sourceName: 'Городская хроника СПб (демо-резерв)',
      url: 'https://news.google.com/search?q=%D0%A1%D0%B0%D0%BD%D0%BA%D1%82-%D0%9F%D0%B5%D1%82%D0%B5%D1%80%D0%B1%D1%83%D1%80%D0%B3&hl=ru&gl=RU&ceid=RU:ru',
      scope: 'city',
      publishedAt: hoursAgo(5),
      fetchedAt: nowIso,
      origin: 'sample_fallback',
      verified: true,
    },
    {
      id: 'news-sample-ru-1',
      title: 'Российские музеи и независимые площадки объявили программу сезонных выставок звука и дизайна',
      summary:
        'В афишу вошли экспозиции промышленного дизайна, аналоговой акустики и архивной фотографии в Петербурге и Москве.',
      sourceName: 'ТАСС · Культура (демо-резерв)',
      url: 'https://tass.ru/kultura',
      scope: 'country',
      publishedAt: hoursAgo(7),
      fetchedAt: nowIso,
      origin: 'sample_fallback',
      verified: true,
    },
  ];
}

export class NewsService {
  constructor(
    private readonly config: AppConfig,
    private readonly store: CompanionStore,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async getSnapshot(forceRefresh = false): Promise<NewsFeedSnapshot> {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const cached = this.store.listNews();

    if (!forceRefresh && cached.length > 0) {
      const newestFetch = Date.parse(cached[0]!.fetchedAt);
      if (!Number.isNaN(newestFetch) && now - newestFetch < this.config.NEWS_CACHE_TTL_MS) {
        return {
          items: cached.map((item) => ({
            ...item,
            origin: item.origin === 'live_rss' ? 'cached_rss' : item.origin,
          })),
          origin: cached[0]!.origin === 'live_rss' ? 'cached_rss' : cached[0]!.origin,
          city: 'Санкт-Петербург',
          country: 'Россия',
          fetchedAt: cached[0]!.fetchedAt,
          warning:
            cached[0]!.origin === 'sample_fallback'
              ? 'Используются резервные примеры новостей (внешние RSS-ленты сейчас недоступны или отключены).'
              : null,
        };
      }
    }

    if (this.config.NEWS_OFFLINE_ONLY) {
      const samples = createSampleFallbackNews(nowIso);
      this.store.replaceNews(samples);
      return {
        items: samples,
        origin: 'sample_fallback',
        city: 'Санкт-Петербург',
        country: 'Россия',
        fetchedAt: nowIso,
        warning: 'Режим NEWS_OFFLINE_ONLY: показаны резервные примеры. Установите NEWS_OFFLINE_ONLY=false для живых RSS.',
      };
    }

    const settled = await Promise.allSettled(
      RSS_SOURCES.map((src) => this.fetchSource(src, nowIso)),
    );

    const freshItems: NewsItem[] = [];
    for (const result of settled) {
      if (result.status === 'fulfilled') {
        freshItems.push(...result.value);
      }
    }

    // Deduplicate by normalized title and keep a clean mix of city + country
    const seenTitles = new Set<string>();
    const unique: NewsItem[] = [];
    for (const item of freshItems) {
      const key = item.title.toLowerCase();
      if (seenTitles.has(key)) continue;
      seenTitles.add(key);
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

    if (cached.length > 0) {
      return {
        items: cached.map((i) => ({ ...i, origin: 'cached_rss' })),
        origin: 'cached_rss',
        city: 'Санкт-Петербург',
        country: 'Россия',
        fetchedAt: cached[0]!.fetchedAt,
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

    const text = await response.text();
    const bounded = text.length > MAX_RSS_BYTES ? text.slice(0, MAX_RSS_BYTES) : text;
    return parseRssItems(bounded, source, nowIso, source.scope === 'city' ? 4 : 3);
  }
}
