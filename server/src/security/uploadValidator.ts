import path from 'node:path';

export interface PdfUploadValidationResult {
  valid: boolean;
  sanitizedFilename: string;
  reason?: string;
}

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/x-pdf',
  'application/acrobat',
  'application/octet-stream',
]);

export function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName || 'document.pdf');
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'document.pdf';
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export function validatePdfBuffer(
  buffer: Buffer,
  originalName: string,
  mimeType: string,
  maxBytes: number
): PdfUploadValidationResult {
  const sanitizedFilename = sanitizeFilename(originalName);

  if (!originalName.toLowerCase().endsWith('.pdf')) {
    return {
      valid: false,
      sanitizedFilename,
      reason: 'Only .pdf files are accepted.',
    };
  }

  if (mimeType && !ALLOWED_MIME_TYPES.has(mimeType.toLowerCase())) {
    return {
      valid: false,
      sanitizedFilename,
      reason: `Invalid MIME type "${mimeType}". Expected application/pdf.`,
    };
  }

  if (buffer.length === 0) {
    return {
      valid: false,
      sanitizedFilename,
      reason: 'Uploaded PDF file is empty.',
    };
  }

  if (buffer.length > maxBytes) {
    const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    return {
      valid: false,
      sanitizedFilename,
      reason: `File exceeds the maximum allowed size of ${maxMb} MB.`,
    };
  }

  // %PDF- can appear within the first 1024 bytes per PDF specification
  const headerSlice = buffer.subarray(0, Math.min(1024, buffer.length)).toString('latin1');
  if (!headerSlice.includes('%PDF-')) {
    return {
      valid: false,
      sanitizedFilename,
      reason: 'File header is not a valid PDF document (missing %PDF- signature).',
    };
  }

  return {
    valid: true,
    sanitizedFilename,
  };
}
