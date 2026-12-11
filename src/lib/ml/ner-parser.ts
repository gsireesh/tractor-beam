import type { VisualBlock, MlAnnotation, PdfBox } from '@/lib/definitions';
import type { Schema } from '@/lib/definitions';
type ClassRef = { className: string; classId: string };

const XML_ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
};

/** Decode the XML entities a model may write inside an attribute value (`&amp;`, `&#39;`, …). */
function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      return Number.isNaN(code) ? whole : String.fromCodePoint(code);
    }
    return XML_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/**
 * Normalize a class name for the fallback match. Only folds differences that
 * never distinguish two real class names: Unicode compatibility forms (NFKC —
 * e.g. full-width letters, non-breaking spaces), surrounding/repeated
 * whitespace, and letter case. Unlike the old 3-letter abbreviation, this keeps
 * every word and every character, so distinct names stay distinct.
 */
export function normalizeClassName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Build a lookup from a model-written `type` value to a schema class. Two tiers:
 *  1. Exact match on the class name (after XML-entity decoding).
 *  2. Normalized match, but ONLY when exactly one class normalizes to that key.
 *     If two classes differ only by case/whitespace ("Material" vs "material"),
 *     the normalized key is ambiguous and is not used — an inexact spelling then
 *     resolves to nothing rather than to an arbitrary class.
 */
export function buildClassResolver(schema: Schema): (typeValue: string) => ClassRef | undefined {
  const exact = new Map<string, ClassRef>();
  const normalized = new Map<string, ClassRef | null>(); // null = ambiguous
  for (const cls of schema.classes) {
    const ref = { className: cls.name, classId: cls.id };
    if (!exact.has(cls.name)) exact.set(cls.name, ref);
    const key = normalizeClassName(cls.name);
    normalized.set(key, normalized.has(key) ? null : ref);
  }
  return (typeValue) => {
    const decoded = decodeXmlEntities(typeValue);
    return exact.get(decoded) ?? normalized.get(normalizeClassName(decoded)) ?? undefined;
  };
}

// <ENT type="Class Name">entity</ENT>. The closing quote must match the opening
// one (backreference), so a name like "Author's affiliation" in double quotes
// survives. `s` lets entity text span newlines.
const ENT_PATTERN = /<ENT\s+type\s*=\s*(["'])(.*?)\1\s*>(.*?)<\/ENT>/gis;

export function extractEntities(
  content: string,
  schema: Schema,
): { text: string; className: string; classId: string }[] {
  const entities: { text: string; className: string; classId: string }[] = [];
  const resolve = buildClassResolver(schema);

  for (const match of content.matchAll(ENT_PATTERN)) {
    const [, , typeValue, text] = match;
    const cls = resolve(typeValue);
    if (cls) {
      entities.push({ text, className: cls.className, classId: cls.classId });
    } else {
      console.log(`[ner-parser] Unknown type="${typeValue}" with text "${text}" — not in schema`);
    }
  }

  return entities;
}

/** Boxes covering characters [startChar, endChar) of the block, clipped per item. */
function coordsForSpan(block: VisualBlock, startChar: number, endChar: number): PdfBox[] {
  const coords: PdfBox[] = [];
  for (let i = 0; i < block.itemOffsets.length; i++) {
    const itemStart = block.itemOffsets[i];
    const item = block.items[i];
    const itemEnd = itemStart + item.str.length;
    if (itemEnd > startChar && itemStart < endChar) {
      // Clip box to the portion of the item that overlaps the entity
      const charLen = item.str.length;
      if (charLen === 0) continue;
      const overlapStart = Math.max(startChar, itemStart) - itemStart;
      const overlapEnd = Math.min(endChar, itemEnd) - itemStart;
      const fracLeft = overlapStart / charLen;
      const fracRight = overlapEnd / charLen;
      coords.push({
        ...item.box,
        left: item.box.left + item.box.width * fracLeft,
        width: item.box.width * (fracRight - fracLeft),
      });
    }
  }
  return mergeAdjacentBoxes(coords);
}

export interface LocatedEntity {
  text: string;
  className: string;
  classId: string;
  /** Character offset in the block text where the entity starts. */
  start: number;
  /** Character offset just past the entity's end. */
  end: number;
}

/**
 * Find each tagged entity in the block text. Entities are searched for in
 * order, each starting where the previous located one ended, so a repeated
 * string maps to successive occurrences. An entity that can't be found (or that
 * `isLocatable` rejects) is skipped, and the search position doesn't move.
 *
 * This is the matching rule external consumers reproduce (see the
 * extraction-payload example requests), so it is kept free of PDF geometry.
 */
export function locateEntities(
  nerOutput: string,
  blockText: string,
  schema: Schema,
  isLocatable: (start: number, end: number) => boolean = () => true,
): LocatedEntity[] {
  const located: LocatedEntity[] = [];
  let searchFrom = 0;
  for (const entity of extractEntities(nerOutput, schema)) {
    const start = blockText.indexOf(entity.text, searchFrom);
    const end = start + entity.text.length;
    if (start === -1 || !isLocatable(start, end)) {
      console.log(`[ner-parser] Could not locate "${entity.text}" in block text`);
      continue;
    }
    located.push({ ...entity, start, end });
    searchFrom = end;
  }
  return located;
}

function mergeAdjacentBoxes(boxes: PdfBox[]): PdfBox[] {
  if (boxes.length <= 1) return boxes;

  const sorted = [...boxes].sort((a, b) => a.top - b.top || a.left - b.left);
  const merged: PdfBox[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (Math.abs(curr.top - prev.top) < 0.005 && curr.pageNumber === prev.pageNumber) {
      const right = Math.max(prev.left + prev.width, curr.left + curr.width);
      prev.width = right - prev.left;
      prev.height = Math.max(prev.height, curr.height);
    } else {
      merged.push(curr);
    }
  }

  return merged;
}

/**
 * Parse NER output for a single visual block.
 * The model returns the block text with entity XML tags inline.
 */
export function parseSingleBlockNerOutput(
  nerOutput: string,
  block: VisualBlock,
  schema: Schema,
  pdfUrl: string,
): MlAnnotation[] {
  // An entity counts as located only if it covers at least one item box, the
  // same rule as before locateEntities was split out.
  const located = locateEntities(
    nerOutput,
    block.text,
    schema,
    (start, end) => coordsForSpan(block, start, end).length > 0,
  );

  console.log(`[ner-parser] Block ${block.blockId}: located ${located.length} entities`);

  return located.map((entity) => ({
    id: crypto.randomUUID(),
    text: entity.text,
    className: entity.className,
    classId: entity.classId,
    coords: coordsForSpan(block, entity.start, entity.end),
    pdfUrl,
    blockId: block.blockId,
    createdAt: Date.now(),
  }));
}
