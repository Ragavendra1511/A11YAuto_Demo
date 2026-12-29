import sharp from 'sharp';
import type { BoundingBox, IssueSeverity } from '../types.js';

export interface BoxAnnotation {
  issueNumber: number;
  box: BoundingBox;
  severity: IssueSeverity;
  labelPrefix?: string;
}

const SEVERITY_COLORS: Record<IssueSeverity, string> = {
  critical: '#B91C1C',
  serious: '#C2410C',
  moderate: '#A16207',
  minor: '#475569',
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function annotatePngWithBoxes(
  pngBuffer: Buffer,
  annotations: BoxAnnotation[],
  options?: { bannerText?: string }
): Promise<Buffer> {
  const metadata = await sharp(pngBuffer).metadata();
  const imgWidth = metadata.width || 1280;
  const imgHeight = metadata.height || 800;

  const svgParts: string[] = [];

  if (options?.bannerText) {
    const safeBanner = escapeXml(options.bannerText);
    svgParts.push(`
      <g>
        <rect x="16" y="16" width="${Math.min(imgWidth - 32, Math.max(260, safeBanner.length * 8.2 + 28))}" height="34" rx="6" fill="#0F172A" fill-opacity="0.92" stroke="#FFFFFF" stroke-width="2" />
        <text x="30" y="38" fill="#FFFFFF" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700">${safeBanner}</text>
      </g>
    `);
  }

  for (const item of annotations) {
    const color = SEVERITY_COLORS[item.severity] || '#B91C1C';
    const x = Math.max(4, Math.min(imgWidth - 14, Math.round(item.box.x)));
    const y = Math.max(4, Math.min(imgHeight - 14, Math.round(item.box.y)));
    const w = Math.max(18, Math.min(imgWidth - x - 4, Math.round(item.box.width)));
    const h = Math.max(18, Math.min(imgHeight - y - 4, Math.round(item.box.height)));

    const label = `${item.labelPrefix ?? '#'}${item.issueNumber}`;
    const badgeWidth = Math.max(32, label.length * 10 + 14);
    const badgeHeight = 24;

    // Place numbered badge at top-left outside the box; move it inside if it would be cut off
    const wouldBeCutOffTop = y < badgeHeight + 6;
    const badgeX = wouldBeCutOffTop
      ? Math.max(4, Math.min(imgWidth - badgeWidth - 4, x + 4))
      : Math.max(4, Math.min(imgWidth - badgeWidth - 4, x));
    const badgeY = wouldBeCutOffTop
      ? Math.min(imgHeight - badgeHeight - 4, y + 4)
      : y - badgeHeight - 3;

    // 3px box in the severity colour with a 2px white outer edge (7px white stroke underneath 3px colour stroke)
    svgParts.push(`
      <g>
        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${color}" fill-opacity="0.10" stroke="#FFFFFF" stroke-width="7" />
        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="none" stroke="${color}" stroke-width="3" />
        <rect x="${badgeX}" y="${badgeY}" width="${badgeWidth}" height="${badgeHeight}" rx="5" fill="${color}" stroke="#FFFFFF" stroke-width="2" />
        <text x="${badgeX + badgeWidth / 2}" y="${badgeY + 17}" text-anchor="middle" fill="#FFFFFF" font-family="Arial, Helvetica, sans-serif" font-size="13" font-weight="700">${escapeXml(label)}</text>
      </g>
    `);
  }

  if (svgParts.length === 0) {
    return pngBuffer;
  }

  const svgOverlay = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${imgWidth}" height="${imgHeight}" viewBox="0 0 ${imgWidth} ${imgHeight}">${svgParts.join('')}</svg>`
  );

  return sharp(pngBuffer)
    .composite([{ input: svgOverlay, top: 0, left: 0 }])
    .png()
    .toBuffer();
}
