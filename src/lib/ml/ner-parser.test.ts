import { describe, it, expect } from 'vitest';
import {
  buildClassResolver,
  extractEntities,
  normalizeClassName,
  parseSingleBlockNerOutput,
} from './ner-parser';
import type { Schema, SchemaClass, VisualBlock } from '@/lib/definitions.ts';

function cls(id: string, name: string): SchemaClass {
  return { id, name, description: '', color: '#000', instances: [] };
}

function schemaOf(...classes: SchemaClass[]): Schema {
  return { id: 's1', name: 'Test', classes };
}

// The pair that collided under the old 3-letter abbreviation (both became <MAT>).
const materials = schemaOf(cls('c1', 'Material'), cls('c2', 'Material Type'));

describe('extractEntities — <ENT type="…"> format', () => {
  it('keeps classes apart that used to share an abbreviated tag', () => {
    const out =
      'The <ENT type="Material">LiFePO4</ENT> cathode is an <ENT type="Material Type">olivine</ENT> phosphate.';
    expect(extractEntities(out, materials)).toEqual([
      { text: 'LiFePO4', className: 'Material', classId: 'c1' },
      { text: 'olivine', className: 'Material Type', classId: 'c2' },
    ]);
  });

  it('handles an apostrophe inside a double-quoted name', () => {
    const schema = schemaOf(cls('c1', "Author's affiliation"));
    const out = `<ENT type="Author's affiliation">Carnegie Mellon University</ENT>`;
    expect(extractEntities(out, schema)).toEqual([
      { text: 'Carnegie Mellon University', className: "Author's affiliation", classId: 'c1' },
    ]);
  });

  it('accepts single-quoted attributes', () => {
    const out = "<ENT type='Material'>graphite</ENT>";
    expect(extractEntities(out, materials)[0]?.classId).toBe('c1');
  });

  it('decodes XML entities in the type value', () => {
    const schema = schemaOf(cls('c1', 'R&D Cost'), cls('c2', 'Said "hi"'));
    const out =
      '<ENT type="R&amp;D Cost">$4M</ENT> and <ENT type="Said &quot;hi&quot;">hello</ENT> and <ENT type="R&#38;D Cost">$2M</ENT>';
    expect(extractEntities(out, schema).map((e) => e.classId)).toEqual(['c1', 'c2', 'c1']);
  });

  it('matches case, whitespace and Unicode-form differences', () => {
    const out =
      '<ENT type="material type">olivine</ENT> <ENT type="  Material  Type ">spinel</ENT> <ENT TYPE="MATERIAL">LCO</ENT>';
    expect(extractEntities(out, materials).map((e) => e.classId)).toEqual(['c2', 'c2', 'c1']);
  });

  it('is case-insensitive on the tag and attribute names', () => {
    expect(extractEntities('<ent Type="Material">LCO</ent>', materials)[0]?.classId).toBe('c1');
  });

  it('drops names that are not in the schema rather than guessing', () => {
    // Plural / paraphrase is NOT folded: that would be lossy.
    expect(extractEntities('<ENT type="Materials">LCO</ENT>', materials)).toEqual([]);
  });

  it('ignores the old abbreviated tag format', () => {
    expect(extractEntities('<MAT>LCO</MAT>', materials)).toEqual([]);
  });
});

describe('buildClassResolver — ambiguity', () => {
  it('uses exact matches even when the normalized form is ambiguous', () => {
    const resolve = buildClassResolver(schemaOf(cls('c1', 'Material'), cls('c2', 'material')));
    expect(resolve('Material')?.classId).toBe('c1');
    expect(resolve('material')?.classId).toBe('c2');
  });

  it('refuses an inexact spelling that could mean more than one class', () => {
    const resolve = buildClassResolver(schemaOf(cls('c1', 'Material'), cls('c2', 'material')));
    expect(resolve('MATERIAL')).toBeUndefined();
  });
});

describe('normalizeClassName', () => {
  it('folds only case, whitespace and compatibility forms', () => {
    expect(normalizeClassName('  Ｍaterial  Type ')).toBe('material type');
    expect(normalizeClassName('Material-Type')).toBe('material-type');
  });
});

describe('parseSingleBlockNerOutput', () => {
  it('locates each entity in the block and attaches its class', () => {
    const text = 'The LiFePO4 cathode is an olivine phosphate.';
    const block: VisualBlock = {
      blockId: 'p1_b0',
      pageNumber: 1,
      text,
      items: [
        { str: text, box: { pageNumber: 1, left: 0.1, top: 0.2, width: 0.44, height: 0.02 } },
      ],
      itemOffsets: [0],
    };
    const out =
      'The <ENT type="Material">LiFePO4</ENT> cathode is an <ENT type="Material Type">olivine</ENT> phosphate.';
    const anns = parseSingleBlockNerOutput(out, block, materials, 'file.pdf');
    expect(anns.map((a) => [a.text, a.className, a.blockId])).toEqual([
      ['LiFePO4', 'Material', 'p1_b0'],
      ['olivine', 'Material Type', 'p1_b0'],
    ]);
    expect(anns[0].coords).toHaveLength(1);
  });
});
