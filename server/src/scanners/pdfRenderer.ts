import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { annotatePngWithBoxes, type BoxAnnotation } from './imageAnnotator.js';
import type { BoundingBox } from '../types.js';

class NodeCanvasFactory {
  create(width: number, height: number) {
    const canvas = createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
    const context = canvas.getContext('2d');
    return { canvas, context };
  }

  reset(canvasAndContext: { canvas: ReturnType<typeof createCanvas>; context: SKRSContext2D }, width: number, height: number) {
    canvasAndContext.canvas.width = Math.max(1, Math.ceil(width));
    canvasAndContext.canvas.height = Math.max(1, Math.ceil(height));
  }

  destroy(canvasAndContext: { canvas: ReturnType<typeof createCanvas> }) {
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
  }
}

export interface RenderedPdfPage {
  pageNumber: number;
  pngBuffer: Buffer;
  pixelWidth: number;
  pixelHeight: number;
  convertPdfRectToPixelBox: (pdfRect: [number, number, number, number]) => BoundingBox;
}

export async function loadPdfDocument(pdfBuffer: Buffer) {
  const data = new Uint8Array(pdfBuffer);
  const loadingTask = pdfjsLib.getDocument({
    data,
    verbosity: 0,
    isEvalSupported: false,
    useSystemFonts: true,
    canvasFactory: new NodeCanvasFactory(),
  } as Parameters<typeof pdfjsLib.getDocument>[0]);
  return loadingTask.promise;
}

export async function renderPdfPageToPng(
  pdfDoc: Awaited<ReturnType<typeof loadPdfDocument>>,
  pageNumber: number,
  scale = 1.5
): Promise<RenderedPdfPage> {
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const pixelWidth = Math.max(1, Math.ceil(viewport.width));
  const pixelHeight = Math.max(1, Math.ceil(viewport.height));

  const canvas = createCanvas(pixelWidth, pixelHeight);
  const context = canvas.getContext('2d');

  // Fill white background because PDFs are transparent by default
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, pixelWidth, pixelHeight);

  await page.render({
    canvasContext: context as unknown as CanvasRenderingContext2D,
    viewport,
  }).promise;

  const pngBuffer = canvas.toBuffer('image/png');

  const convertPdfRectToPixelBox = (pdfRect: [number, number, number, number]): BoundingBox => {
    const [vx1, vy1, vx2, vy2] = viewport.convertToViewportRectangle(pdfRect);
    const minX = Math.min(vx1, vx2);
    const minY = Math.min(vy1, vy2);
    const width = Math.max(18, Math.abs(vx2 - vx1));
    const height = Math.max(18, Math.abs(vy2 - vy1));
    return {
      x: Math.max(4, Math.min(pixelWidth - 20, Math.round(minX))),
      y: Math.max(4, Math.min(pixelHeight - 20, Math.round(minY))),
      width: Math.min(pixelWidth - 8, Math.round(width)),
      height: Math.min(pixelHeight - 8, Math.round(height)),
    };
  };

  return {
    pageNumber,
    pngBuffer,
    pixelWidth,
    pixelHeight,
    convertPdfRectToPixelBox,
  };
}

export async function renderAnnotatedPdfPage(
  renderedPage: RenderedPdfPage,
  annotations: BoxAnnotation[],
  bannerText?: string
): Promise<Buffer> {
  return annotatePngWithBoxes(renderedPage.pngBuffer, annotations, { bannerText });
}
