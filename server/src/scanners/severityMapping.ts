import type { IssueSeverity } from '../types.js';

export interface VeraPdfClauseMetadata {
  severity: IssueSeverity;
  title: string;
  standardRef: string;
  remediation: string;
  helpUrl: string;
  isDocumentLevel: boolean;
}

/**
 * Team-defined severity and remediation mapping for veraPDF validation clauses
 * (PDF/UA-1 ISO 14289-1, PDF/UA-2 ISO 14289-2, and WCAG PDF profile).
 */
const CLAUSE_MAP: Array<{
  prefix: string;
  meta: VeraPdfClauseMetadata;
}> = [
  {
    prefix: '7.1',
    meta: {
      severity: 'critical',
      title: 'Document structure and tagging compliance failure',
      standardRef: 'PDF/UA-1 7.1 (WCAG 1.3.1)',
      remediation:
        'Ensure the PDF is tagged with a valid MarkInfo (/Marked true) and a complete logical structure tree mapping all real content.',
      helpUrl: 'https://docs.verapdf.org/validation/pdfua-1/',
      isDocumentLevel: false,
    },
  },
  {
    prefix: '7.2',
    meta: {
      severity: 'serious',
      title: 'Text and natural language semantics issue',
      standardRef: 'PDF/UA-1 7.2 (WCAG 3.1.1 / 3.1.2)',
      remediation:
        'Set a valid BCP-47 language tag in the document Catalog /Lang entry and specify /Lang on passages in another language.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF16',
      isDocumentLevel: true,
    },
  },
  {
    prefix: '7.3',
    meta: {
      severity: 'critical',
      title: 'Missing alternative description on figure or non-text element',
      standardRef: 'PDF/UA-1 7.3 (WCAG 1.1.1)',
      remediation:
        'Add meaningful /Alt text to every Figure structure element, or tag purely decorative graphics as Artifacts.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF1',
      isDocumentLevel: false,
    },
  },
  {
    prefix: '7.4',
    meta: {
      severity: 'serious',
      title: 'Heading hierarchy or structure nesting issue',
      standardRef: 'PDF/UA-1 7.4 (WCAG 1.3.1 / 2.4.6)',
      remediation:
        'Use numbered heading tags (H1-H6) sequentially without skipping levels, and ensure headings reflect document structure.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF9',
      isDocumentLevel: false,
    },
  },
  {
    prefix: '7.5',
    meta: {
      severity: 'serious',
      title: 'Table headers or cell association missing',
      standardRef: 'PDF/UA-1 7.5 (WCAG 1.3.1)',
      remediation:
        'Ensure data tables use TH tags with Scope (Row/Column) or explicit Headers attributes linking TD cells to headers.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF6',
      isDocumentLevel: false,
    },
  },
  {
    prefix: '7.6',
    meta: {
      severity: 'moderate',
      title: 'List structure tagging error',
      standardRef: 'PDF/UA-1 7.6 (WCAG 1.3.1)',
      remediation:
        'Tag lists with L, LI, Lbl, and LBody structure elements rather than plain paragraph tags.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF21',
      isDocumentLevel: false,
    },
  },
  {
    prefix: '7.18',
    meta: {
      severity: 'serious',
      title: 'Annotation or link lacks accessible alternative text',
      standardRef: 'PDF/UA-1 7.18 (WCAG 2.4.4 / 4.1.2)',
      remediation:
        'Ensure Link and other annotations are nested inside appropriate structure tags and provide descriptive /Contents or /Alt text.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF11',
      isDocumentLevel: false,
    },
  },
  {
    prefix: '7.21',
    meta: {
      severity: 'serious',
      title: 'Font embedding or Unicode character mapping missing',
      standardRef: 'PDF/UA-1 7.21 (WCAG 1.3.1)',
      remediation:
        'Embed all fonts and include valid ToUnicode CMaps so assistive technology can extract characters reliably.',
      helpUrl: 'https://docs.verapdf.org/validation/pdfua-1/',
      isDocumentLevel: true,
    },
  },
  {
    prefix: '6.7',
    meta: {
      severity: 'moderate',
      title: 'Document metadata or title requirement missing',
      standardRef: 'PDF/UA-1 7.1 / Metadata (WCAG 2.4.2)',
      remediation:
        'Provide a descriptive document title in XMP metadata (dc:title) and set ViewerPreferences DisplayDocTitle to true.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF18',
      isDocumentLevel: true,
    },
  },
  {
    prefix: '8.',
    meta: {
      severity: 'serious',
      title: 'PDF/UA-2 logical structure or semantic validation error',
      standardRef: 'PDF/UA-2 ISO 14289-2',
      remediation:
        'Update the PDF 2.0 structure tree and namespace attributes to conform to ISO 14289-2 requirements.',
      helpUrl: 'https://docs.verapdf.org/validation/pdfua-2/',
      isDocumentLevel: false,
    },
  },
];

export function mapVeraPdfClause(
  specification: string,
  clause: string,
  testNumber?: string | number
): VeraPdfClauseMetadata {
  const normalizedClause = clause.trim();
  const match = CLAUSE_MAP.find((entry) => normalizedClause.startsWith(entry.prefix));
  if (match) {
    return {
      ...match.meta,
      standardRef: testNumber
        ? `${specification || 'PDF/UA'} ${normalizedClause}-${testNumber}`
        : match.meta.standardRef,
    };
  }

  return {
    severity: 'moderate',
    title: `PDF validation rule ${normalizedClause} failed`,
    standardRef: `${specification || 'PDF/UA'} ${normalizedClause}${testNumber ? `-${testNumber}` : ''}`,
    remediation:
      'Inspect the referenced PDF structure object or metadata entry in a PDF accessibility remediation tool (e.g., Acrobat Pro or PAC) and update tags/attributes accordingly.',
    helpUrl: 'https://docs.verapdf.org/validation/',
    isDocumentLevel: !normalizedClause.startsWith('7.3') && !normalizedClause.startsWith('7.18'),
  };
}
