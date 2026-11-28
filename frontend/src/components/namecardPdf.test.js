// @vitest-environment node

import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readFile } from 'node:fs/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { buildNamecardPdf } from './namecardPdf';

async function createTemplate(label) {
  const document = await PDFDocument.create();
  const page = document.addPage([595, 842]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  page.drawText(label, { x: 24, y: 24, font, size: 12 });
  const bytes = await document.save();
  return {
    arrayBuffer: async () => bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ),
  };
}

async function createFontFile() {
  const bytes = await readFile(
    new URL('../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf', import.meta.url),
  );
  return {
    name: 'custom.ttf',
    arrayBuffer: async () => bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ),
  };
}

async function getPageText(document, pageNumber) {
  const page = await document.getPage(pageNumber);
  const content = await page.getTextContent();
  return content.items.map(item => item.str).join(' ');
}

describe('buildNamecardPdf', () => {
  it('creates alternating front/back pages with four names per front', async () => {
    const frontFile = await createTemplate('FRONT TEMPLATE');
    const backFile = await createTemplate('BACK TEMPLATE');
    const fontFile = await createFontFile();
    const participants = Array.from({ length: 5 }, (_, index) => ({
      id: `participant-${index + 1}`,
      first_name: `First${index + 1}`,
      last_name: `Last${index + 1}`,
    }));

    const bytes = await buildNamecardPdf({
      frontFile,
      backFile,
      fontFile,
      participants,
      adjustments: {},
    });
    const output = await getDocument({
      data: bytes,
      disableWorker: true,
      standardFontDataUrl: new URL('../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).href,
      useSystemFonts: true,
    }).promise;

    expect(output.numPages).toBe(4);
    const firstFront = await getPageText(output, 1);
    expect(firstFront).toContain('FRONT TEMPLATE');
    for (let index = 1; index <= 4; index += 1) {
      expect(firstFront).toContain(`First${index}`);
      expect(firstFront).toContain(`Last${index}`);
    }

    const firstBack = await getPageText(output, 2);
    expect(firstBack).toContain('BACK TEMPLATE');
    expect(firstBack).not.toContain('First');
    expect(await getPageText(output, 3)).toContain('First5');
    expect(await getPageText(output, 4)).toContain('BACK TEMPLATE');

    await output.destroy();
  });

  it('rejects front and back templates with different page sizes', async () => {
    const frontFile = await createTemplate('FRONT');
    const fontFile = await createFontFile();
    const differentSizeDocument = await PDFDocument.create();
    differentSizeDocument.addPage([500, 842]);
    const bytes = await differentSizeDocument.save();

    await expect(buildNamecardPdf({
      frontFile,
      backFile: {
        arrayBuffer: async () => bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ),
      },
      fontFile,
      participants: [{ id: 'one', first_name: 'Ada', last_name: 'Lovelace' }],
      adjustments: {},
    })).rejects.toThrow('matching page sizes');
  });
});
