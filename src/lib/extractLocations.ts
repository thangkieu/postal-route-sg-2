export interface ExtractionResult {
  items: string[];
  postalCount: number;
  addressCount: number;
  duplicateCount: number;
  truncatedCount: number;
}

// Match standalone 6-digit Singapore postal codes (01xxxx - 83xxxx),
// avoiding 8-digit phone numbers (e.g. 91234567) or longer digit strings.
const SG_POSTAL_GLOBAL = /(?<!\d)(?:0[1-9]|[1-7]\d|8[0-3])\d{4}(?!\d)/g;

const ADDRESS_HINT_REGEX =
  /\b(?:blk|block|bldg|building|street|st|avenue|ave|road|rd|drive|dr|crescent|cres|close|cl|court|ct|lorong|lor|jalan|jln|bukit|bt|tanjong|tg|kampong|kg|central|ctrl|boulevard|blvd|parkway|pkwy|park|pk|place|pl|square|sq|terrace|ter|link|lk|lane|ln|highway|hwy|walk|way|view|gardens?|gdns?|estate|est|heights|hts|upper|upp|north|nth|south|sth)\b/i;

function cleanAddressFallback(line: string): string {
  return line
    .replace(/^\s*(?:\d+[.)]\s*|[-*•–—]\s*)/, '') // strip list bullets/numbers
    .replace(/\([^)]*\)/g, ' ') // strip parenthetical notes like "(no chilli)"
    .replace(/#\s*\d{1,3}\s*-\s*\d{1,5}[A-Za-z]?/g, ' ') // strip unit numbers
    .replace(/\b(?:unit|level|lvl)\s*[A-Za-z0-9-]+/gi, ' ')
    .replace(/,?\s*singapore\b.*$/gi, ' ')
    .replace(/\s+[-–—:]\s+/g, ' ')
    .replace(/[.,;]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Extracts Singapore 6-digit postal codes from messy pasted text
 * (WhatsApp rosters, Excel columns, emails, or comma-separated lists).
 * Falls back to keeping cleaned street/block addresses on lines with no postal code.
 */
export function extractLocationsFromText(
  raw: string,
  existingEntries: string[] = [],
  maxItems = 100
): ExtractionResult {
  const existingSet = new Set(existingEntries.map((e) => e.trim().toLowerCase()));
  const seenInBatch = new Set<string>();
  const items: string[] = [];

  let postalCount = 0;
  let addressCount = 0;
  let duplicateCount = 0;
  let truncatedCount = 0;

  const remainingBudget = Math.max(0, maxItems - existingEntries.length);

  const pushCandidate = (value: string, isPostal: boolean) => {
    const clean = value.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (existingSet.has(key) || seenInBatch.has(key)) {
      duplicateCount += 1;
      return;
    }
    if (items.length >= remainingBudget) {
      truncatedCount += 1;
      return;
    }
    seenInBatch.add(key);
    items.push(clean);
    if (isPostal) {
      postalCount += 1;
    } else {
      addressCount += 1;
    }
  };

  // Split by newlines, semicolons, or tabs (common Excel paste delimiters)
  const lines = raw
    .split(/[\r\n;]+/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    // 1. Pull out every valid 6-digit Singapore postal code on the line
    const postalMatches = line.match(SG_POSTAL_GLOBAL);
    if (postalMatches && postalMatches.length > 0) {
      for (const code of postalMatches) {
        pushCandidate(code, true);
      }
      continue;
    }

    // 2. Otherwise split comma-separated chunks (e.g. "Blk 287B Jurong East St 21, Blk 310 Bukit Batok St 32")
    const segments = line
      .split(/\t+/)
      .flatMap((seg) => {
        const trimmedSeg = seg.trim();
        // Keep a single address together if comma only separates trailing unit/note
        if (trimmedSeg.includes(',')) {
          const commaParts = trimmedSeg.split(',').map((p) => p.trim()).filter(Boolean);
          const addressLikeParts = commaParts.filter((p) => ADDRESS_HINT_REGEX.test(p));
          if (addressLikeParts.length >= 2) return commaParts;
        }
        return [trimmedSeg];
      })
      .map((s) => s.trim())
      .filter(Boolean);

    for (const seg of segments) {
      if (!ADDRESS_HINT_REGEX.test(seg)) continue;
      const cleaned = cleanAddressFallback(seg);
      // Avoid tiny fragments like "St" or "Block"
      if (cleaned.length >= 5 && /\d/.test(cleaned) || cleaned.split(/\s+/).length >= 2) {
        // If someone wrote "Mdm Tan - Blk 287B Jurong East St 21", start from "Blk" if present
        const blkIdx = cleaned.search(/\b(?:blk|block)\b/i);
        const finalAddr = blkIdx > 0 ? cleaned.slice(blkIdx).trim() : cleaned;
        pushCandidate(finalAddr, false);
      }
    }
  }

  return {
    items,
    postalCount,
    addressCount,
    duplicateCount,
    truncatedCount,
  };
}

export function formatExtractionSummary(res: ExtractionResult): string {
  const parts: string[] = [];
  if (res.postalCount > 0) {
    parts.push(`${res.postalCount} postal ${res.postalCount === 1 ? 'code' : 'codes'}`);
  }
  if (res.addressCount > 0) {
    parts.push(`${res.addressCount} ${res.addressCount === 1 ? 'address' : 'addresses'}`);
  }
  const head = parts.length > 0 ? parts.join(' · ') : '0 locations found';
  const extras: string[] = [];
  if (res.duplicateCount > 0) {
    extras.push(`${res.duplicateCount} duplicate${res.duplicateCount === 1 ? '' : 's'} skipped`);
  }
  if (res.truncatedCount > 0) {
    extras.push(`${res.truncatedCount} over limit`);
  }
  return extras.length > 0 ? `${head} · ${extras.join(', ')}` : head;
}

/**
 * Returns true if pasted text should be auto-extracted immediately
 * (multi-line, tabbed, contains multiple codes, or embeds a 6-digit code inside a longer message).
 */
export function shouldAutoExtractPaste(raw: string): boolean {
  if (/[\r\n\t;]/.test(raw)) return true;
  const postalMatches = raw.match(SG_POSTAL_GLOBAL) ?? [];
  if (postalMatches.length >= 2) return true;
  if (postalMatches.length === 1 && raw.trim() !== postalMatches[0]) return true;
  return false;
}

const UNIT_HASH_REGEX = /#\s*(\d{1,3}\s*-\s*\d{1,5}[A-Za-z]?)/;
const UNIT_WORD_REGEX = /\bunit\s*#?\s*(\d{1,3}\s*-\s*\d{1,5}[A-Za-z]?)\b/i;
const BLK_REGEX = /\b(?:blk|block)\s*\.?\s*(\d{1,4}[A-Za-z]?)\b/i;
const LEADING_NUM_REGEX = /^\s*(\d{1,4}[A-Za-z]?)(?=\s*(?:,|\/|\s+[A-Za-z]))/;

/**
 * Extracts a short unit or block/building label to display above a map pin
 * (e.g. "#05-123" if a floor-unit is present, or "113" / "287B" for HDB blocks/buildings).
 */
export function extractPinUnitLabel(params: {
  label?: string;
  query?: string;
  address?: string;
}): string | null {
  const candidates = [params.query, params.label, params.address].filter(
    (s): s is string => typeof s === 'string' && s.trim().length > 0
  );

  // 1. Explicit floor-unit number (#05-123 or unit 05-123)
  for (const text of candidates) {
    const hashMatch = text.match(UNIT_HASH_REGEX);
    if (hashMatch) {
      return `#${hashMatch[1].replace(/\s+/g, '').toUpperCase()}`;
    }
    const wordMatch = text.match(UNIT_WORD_REGEX);
    if (wordMatch) {
      return `#${wordMatch[1].replace(/\s+/g, '').toUpperCase()}`;
    }
  }

  // 2. Explicit block prefix (Blk 287B / Block 113)
  for (const text of candidates) {
    const blkMatch = text.match(BLK_REGEX);
    if (blkMatch) {
      return blkMatch[1].toUpperCase();
    }
  }

  // 3. Leading house/block number from address, query, or non-postal label
  const leadingCandidates = [params.address, params.query, params.label].filter(
    (s): s is string =>
      typeof s === 'string' &&
      s.trim().length > 0 &&
      !/^\d{6}$/.test(s.trim())
  );
  for (const text of leadingCandidates) {
    const m = text.match(LEADING_NUM_REGEX);
    if (m) {
      return m[1].toUpperCase();
    }
  }

  return null;
}
