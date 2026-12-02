import {
  BadRequestException,
  HttpStatus,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { BannedTermSeverity, ReportTargetType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { normalizeArabicText } from '../common/utils/normalize-arabic-text.util';
import { BANNED_TERMS_CHANGED_EVENT } from '../admin-moderation/admin-moderation.service';
import { ReportsService } from './reports.service';

export type ContentVerdict = 'OK' | 'FLAG' | 'BLOCK';

export interface ContentCheckResult {
  verdict: ContentVerdict;
}

export interface CompiledTermEntry {
  normalized: string;
  severity: BannedTermSeverity;
}

export const CONTENT_BLOCKED_MESSAGE = 'النص فيه كلمات غير مسموح بيها';
export const CONTENT_FILTER_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const PURE_NUMBER_TOKEN_RE = /^[\d٠-٩۰-۹]+$/;
const WORD_SPLIT_RE = /[^\p{L}\p{N}]+/u;
const COMPRESS_STRIP_RE = /[\s._-]+/g;

interface AhoNode {
  next: Map<string, number>;
  fail: number;
  output: BannedTermSeverity | null;
}

function higherSeverity(
  a: BannedTermSeverity | null | undefined,
  b: BannedTermSeverity | null | undefined,
): BannedTermSeverity | null {
  if (a === BannedTermSeverity.BLOCK || b === BannedTermSeverity.BLOCK) {
    return BannedTermSeverity.BLOCK;
  }
  if (a === BannedTermSeverity.FLAG || b === BannedTermSeverity.FLAG) {
    return BannedTermSeverity.FLAG;
  }
  return null;
}

/**
 * Lightweight Aho-Corasick automaton for O(N) multi-pattern substring scanning.
 * Supports 10,000+ patterns against 2,000-char text in sub-millisecond time.
 */
class AhoCorasickMatcher {
  private readonly nodes: AhoNode[] = [{ next: new Map(), fail: 0, output: null }];
  private hasPatterns = false;

  addPattern(pattern: string, severity: BannedTermSeverity): void {
    if (!pattern) return;
    let state = 0;
    for (let i = 0; i < pattern.length; i++) {
      const ch = pattern[i];
      let nextState = this.nodes[state].next.get(ch);
      if (nextState === undefined) {
        nextState = this.nodes.length;
        this.nodes.push({ next: new Map(), fail: 0, output: null });
        this.nodes[state].next.set(ch, nextState);
      }
      state = nextState;
    }
    this.nodes[state].output = higherSeverity(this.nodes[state].output, severity);
    this.hasPatterns = true;
  }

  build(): void {
    const queue: number[] = [];
    for (const [, nextState] of this.nodes[0].next) {
      this.nodes[nextState].fail = 0;
      queue.push(nextState);
    }

    let head = 0;
    while (head < queue.length) {
      const curr = queue[head++];
      for (const [ch, target] of this.nodes[curr].next) {
        queue.push(target);
        let fallback = this.nodes[curr].fail;
        while (fallback !== 0 && !this.nodes[fallback].next.has(ch)) {
          fallback = this.nodes[fallback].fail;
        }
        const failState = this.nodes[fallback].next.get(ch) ?? 0;
        this.nodes[target].fail = failState;
        this.nodes[target].output = higherSeverity(
          this.nodes[target].output,
          this.nodes[failState].output,
        );
      }
    }
  }

  scan(text: string): BannedTermSeverity | null {
    if (!this.hasPatterns || !text) return null;
    let state = 0;
    let best: BannedTermSeverity | null = null;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      while (state !== 0 && !this.nodes[state].next.has(ch)) {
        state = this.nodes[state].fail;
      }
      state = this.nodes[state].next.get(ch) ?? 0;
      const out = this.nodes[state].output;
      if (out) {
        best = higherSeverity(best, out);
        if (best === BannedTermSeverity.BLOCK) {
          return BannedTermSeverity.BLOCK;
        }
      }
    }
    return best;
  }
}

export class CompiledContentFilterIndex {
  private readonly exactWords = new Map<string, BannedTermSeverity>();
  private readonly phraseMatcher = new AhoCorasickMatcher();
  private readonly compressedMatcher = new AhoCorasickMatcher();

  constructor(entries: ReadonlyArray<CompiledTermEntry>) {
    for (const entry of entries) {
      const norm = entry.normalized.trim();
      if (!norm) continue;

      if (!norm.includes(' ')) {
        const prev = this.exactWords.get(norm);
        const merged = higherSeverity(prev, entry.severity);
        if (merged) {
          this.exactWords.set(norm, merged);
        }
      } else {
        // Wrap phrases with spaces so Aho-Corasick matches on whole-word boundaries
        this.phraseMatcher.addPattern(` ${norm} `, entry.severity);
      }

      const compressed = norm.replace(COMPRESS_STRIP_RE, '');
      if (compressed.length >= 4) {
        this.compressedMatcher.addPattern(compressed, entry.severity);
      }
    }

    this.phraseMatcher.build();
    this.compressedMatcher.build();
  }

  check(rawText: string): ContentCheckResult {
    if (!rawText || typeof rawText !== 'string') {
      return { verdict: 'OK' };
    }

    // Preserve pure numbers inside text (D18): replace standalone pure-digit tokens
    // before leetspeak mapping so prices/years/phone-like numbers never trigger false positives.
    const rawTokens = rawText.split(WORD_SPLIT_RE).filter(Boolean);
    const nonNumericTokens: string[] = [];
    let best: BannedTermSeverity | null = null;

    for (const rawTok of rawTokens) {
      if (PURE_NUMBER_TOKEN_RE.test(rawTok)) {
        continue;
      }
      const normTok = normalizeArabicText(rawTok);
      if (!normTok) continue;
      nonNumericTokens.push(normTok);

      // (1a) Single-word exact match on normalized token
      const wordHit = this.exactWords.get(normTok);
      if (wordHit) {
        best = higherSeverity(best, wordHit);
        if (best === BannedTermSeverity.BLOCK) {
          return { verdict: 'BLOCK' };
        }
      }
    }

    if (nonNumericTokens.length === 0) {
      return { verdict: 'OK' };
    }

    // (1b) Multi-word whole-word phrase match on normalized space-delimited tokens
    const normalizedSentence = ` ${nonNumericTokens.join(' ')} `;
    const phraseHit = this.phraseMatcher.scan(normalizedSentence);
    if (phraseHit) {
      best = higherSeverity(best, phraseHit);
      if (best === BannedTermSeverity.BLOCK) {
        return { verdict: 'BLOCK' };
      }
    }

    // (2) Compressed match (spaces, dots, dashes, underscores removed) for 4+ char terms
    // Strip standalone pure-digit tokens first so numbers stay allowed (D18)
    const strippedForCompress = rawText
      .replace(/(^|[\s._-])[\d٠-٩۰-۹]+(?=$|[\s._-])/g, '$1')
      .replace(COMPRESS_STRIP_RE, '');
    const compressed = normalizeArabicText(strippedForCompress).replace(COMPRESS_STRIP_RE, '');
    if (compressed.length >= 4) {
      const compHit = this.compressedMatcher.scan(compressed);
      if (compHit) {
        best = higherSeverity(best, compHit);
        if (best === BannedTermSeverity.BLOCK) {
          return { verdict: 'BLOCK' };
        }
      }
    }

    return { verdict: best ?? 'OK' };
  }
}

@Injectable()
export class ContentFilterService {
  private readonly logger = new Logger(ContentFilterService.name);
  private cachedIndex: CompiledContentFilterIndex | null = null;
  private cacheLoadedAt = 0;
  private inflightLoad: Promise<CompiledContentFilterIndex> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly reportsService?: ReportsService,
  ) {}

  @OnEvent(BANNED_TERMS_CHANGED_EVENT)
  invalidateCache(): void {
    this.cachedIndex = null;
    this.cacheLoadedAt = 0;
  }

  private async getIndex(): Promise<CompiledContentFilterIndex> {
    const now = Date.now();
    if (this.cachedIndex && now - this.cacheLoadedAt < CONTENT_FILTER_CACHE_TTL_MS) {
      return this.cachedIndex;
    }

    if (this.inflightLoad) {
      return this.inflightLoad;
    }

    this.inflightLoad = this.prisma.bannedTerm
      .findMany({
        select: { normalized: true, severity: true },
      })
      .then((rows) => {
        const compiled = new CompiledContentFilterIndex(rows);
        this.cachedIndex = compiled;
        this.cacheLoadedAt = Date.now();
        return compiled;
      })
      .finally(() => {
        this.inflightLoad = null;
      });

    return this.inflightLoad;
  }

  /**
   * Checks a single string against the cached banned-terms index.
   * Never logs or returns the matched term.
   */
  async check(text: string | null | undefined): Promise<ContentCheckResult> {
    if (!text || typeof text !== 'string' || !text.trim()) {
      return { verdict: 'OK' };
    }
    const index = await this.getIndex();
    return index.check(text);
  }

  /**
   * Checks a map of free-text fields.
   * - If any field hits BLOCK, throws 400 BadRequestException with repo-standard `fieldErrors`.
   * - Otherwise returns `{ flagged: boolean }`.
   */
  async assertFieldsAllowed(
    fields: Record<string, string | string[] | null | undefined>,
  ): Promise<{ flagged: boolean }> {
    const blockedFields: string[] = [];
    let flagged = false;

    for (const [field, value] of Object.entries(fields)) {
      if (value === null || value === undefined) continue;
      const samples = Array.isArray(value) ? value : [value];
      for (const sample of samples) {
        if (typeof sample !== 'string' || !sample.trim()) continue;
        const res = await this.check(sample);
        if (res.verdict === 'BLOCK') {
          if (!blockedFields.includes(field)) {
            blockedFields.push(field);
          }
          break;
        }
        if (res.verdict === 'FLAG') {
          flagged = true;
        }
      }
    }

    if (blockedFields.length > 0) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        message: CONTENT_BLOCKED_MESSAGE,
        error: 'Bad Request',
        fieldErrors: blockedFields.map((field) => ({
          field,
          code: 'CONTENT_BLOCKED',
        })),
      });
    }

    return { flagged };
  }

  /**
   * Creates a deduplicated automatic moderation report for FLAGged content.
   */
  async reportFlaggedContent(input: {
    targetType: ReportTargetType;
    targetId: string;
    targetModel?: string | null;
    targetOwnerId: string;
  }): Promise<void> {
    if (!this.reportsService) return;
    try {
      await this.reportsService.createAutoFilterReport(input);
    } catch (err) {
      this.logger.warn(
        `Failed to record auto-filter report for ${input.targetType}:${input.targetId}: ${(err as Error)?.message ?? String(err)}`,
      );
    }
  }
}
