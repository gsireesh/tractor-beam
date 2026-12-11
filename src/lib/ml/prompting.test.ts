import { describe, it, expect } from 'vitest';
import { constructSchemaNERPrompt, DEFAULT_NER_SYSTEM_PROMPT } from './prompting';
import type { Schema } from '@/lib/definitions.ts';

const baseSchema: Schema = {
  id: 's1',
  name: 'Invoices',
  classes: [
    {
      id: 'c1',
      name: 'Vendor',
      description: 'The company being paid',
      color: '#000',
      instances: [],
    },
  ],
};

describe('constructSchemaNERPrompt — entity tag format', () => {
  it('lists classes by full name, with no abbreviated tag', () => {
    const prompt = constructSchemaNERPrompt({
      ...baseSchema,
      classes: [
        { id: 'c1', name: 'Material', description: 'A substance', color: '#000', instances: [] },
        { id: 'c2', name: 'Material Type', description: 'A family', color: '#000', instances: [] },
      ],
    });
    expect(prompt).toContain('Material: A substance');
    expect(prompt).toContain('Material Type: A family');
    expect(prompt).not.toContain('(MAT)');
    expect(prompt).not.toContain('(MAT_TYP)');
  });

  it('shows the <ENT type="…"> format in the worked example', () => {
    expect(DEFAULT_NER_SYSTEM_PROMPT).toContain('<ENT type="Person">Pierre Vinken</ENT>');
    expect(DEFAULT_NER_SYSTEM_PROMPT).not.toContain('<PER>');
  });
});

describe('constructSchemaNERPrompt — task-global instructions', () => {
  it('omits the instructions block when instructions are absent', () => {
    const prompt = constructSchemaNERPrompt(baseSchema);
    expect(prompt).toContain(DEFAULT_NER_SYSTEM_PROMPT);
    expect(prompt).not.toContain('Context for this project');
  });

  it('omits the instructions block when instructions are blank/whitespace', () => {
    const prompt = constructSchemaNERPrompt({ ...baseSchema, instructions: '   \n  ' });
    expect(prompt).not.toContain('Context for this project');
  });

  it('injects instructions ahead of the schema when present', () => {
    const prompt = constructSchemaNERPrompt({
      ...baseSchema,
      instructions: 'These are invoices. Dates are DD/MM/YYYY.',
    });
    expect(prompt).toContain(
      'Context for this project:\n\nThese are invoices. Dates are DD/MM/YYYY.',
    );
    // Instructions land between the fixed system prompt and the schema listing.
    expect(prompt.indexOf('Context for this project')).toBeGreaterThan(
      prompt.indexOf(DEFAULT_NER_SYSTEM_PROMPT),
    );
    expect(prompt.indexOf('Context for this project')).toBeLessThan(
      prompt.indexOf('The schema is as follows'),
    );
  });
});
